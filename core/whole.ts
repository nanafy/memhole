import { chatKey, type DocRow, type SqliteBackend } from "./backend.ts";
import { leanReply } from "./lean-reply.ts";
import { startedChats } from "./started.mjs";

type Message = Omit<DocRow, "machine"> & { chat: number; machine?: string; subagent?: string };
export type WholeReply = { whole: true; results: Message[]; omitted: number[]; note?: string };

const MAX_BYTES = 20 * 1024;
const advice = /\b(?:you (?:had |have )?(?:told|said|suggested|recommended|mentioned|gave|provided|listed|wrote|advised|explained)|our (?:previous|earlier|last|prior)|your (?:answer|response|advice|suggestion|recommendation)|did you|you say)\b/i;

export function wholeReply(
  be: SqliteBackend, query: string, hits: DocRow[], visible: (ids: number[]) => Set<number>,
  origin: (machine: string | null) => { machine?: string }, since?: string, until?: string, note?: string, dense: number[] = [],
): WholeReply {
  const seeds = hits.map(h => h.id);
  const ids = [...new Set([...seeds, ...dense])];
  const sessions = new Map(be.docMeta(ids).map(m => [m.id, m.session_id]));
  const chats = new Map<string, number>();
  const timelines = new Map<number, number[]>();
  const rows = new Map<number, Message>();
  const nearby: number[][] = [[], []];
  const started = startedChats();
  const add = (r: DocRow, chat: number, session?: string | null) => {
    const { id, source, project, agent, path, ts, role, text } = r;
    const subagent = session ? started.get(session)?.name : undefined;
    rows.set(id, { id, source, project, agent, path, ts, role, text, chat, ...(subagent ? { subagent } : {}), ...origin(r.machine) });
  };
  const allowed = visible(ids);
  const addMatch = (hit: DocRow) => {
    const session = sessions.get(hit.id);
    const key = JSON.stringify([session ? chatKey(hit.path, session) : hit.id, hit.project, hit.agent, hit.machine]);
    const chat = chats.get(key) ?? chats.size + 1;
    chats.set(key, chat);
    add(hit, chat, session);
    return { session, chat };
  };
  for (const hit of hits) {
    if (!allowed.has(hit.id)) continue;
    const { session, chat } = addMatch(hit);
    if (!session || !hit.ts) continue;
    let seq = timelines.get(chat);
    if (!seq) {
      const ids = be.sessionSeq(hit.path, session, false, true)
        .filter(t => (!since || t.ts >= since) && (!until || t.ts < until)).map(t => t.id);
      const shown = visible(ids);
      seq = ids.filter(id => shown.has(id));
      timelines.set(chat, seq);
    }
    const i = seq.indexOf(hit.id);
    if (i < 0) continue;
    const window = seq.slice(Math.max(0, i - 2), i + 3).filter(id => !rows.has(id));
    for (const r of be.hydrateDocs(window).values()) {
      if (r.project === hit.project && r.agent === hit.agent && r.machine === hit.machine && r.role === "user") add(r, chat, session);
    }
    for (const j of [i - 1, i + 1, i - 2, i + 2]) {
      const id = seq[j];
      if (rows.get(id)?.chat === chat) nearby[Math.abs(j - i) - 1].push(id);
    }
  }

  const remaining = dense.filter(id => allowed.has(id) && !rows.has(id));
  const extra = be.hydrateDocs(remaining);
  for (const id of remaining) {
    const row = extra.get(id);
    if (row?.source === "transcript" && row.role === "user") addMatch(row);
  }
  const users = [...new Set([...seeds, ...dense, ...nearby.flat()])].filter(id => rows.has(id) && rows.get(id)?.role !== "assistant");
  const replies = seeds.filter(id => rows.get(id)?.role === "assistant");
  const order = !users.length ? replies : advice.test(query)
    ? [...replies.slice(0, 3), ...users.slice(0, 6), ...replies.slice(3, 5), ...users.slice(6)]
    : [...users.slice(0, 12), ...replies.slice(0, 1), ...users.slice(12)];
  const reply: WholeReply = { whole: true, results: [], omitted: [], note };
  const reserve = Buffer.byteLength(JSON.stringify(order));
  for (const id of order) {
    const row = rows.get(id)!;
    if (row.text.length <= MAX_BYTES) {
      reply.results.push(row);
      if (Buffer.byteLength(leanReply(reply)) <= MAX_BYTES - reserve) continue;
      reply.results.pop();
    }
    reply.omitted.push(id);
  }
  reply.results.sort((a, b) => (a.ts ?? "").localeCompare(b.ts ?? "") || a.id - b.id);
  return reply;
}
