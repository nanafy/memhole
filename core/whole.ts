import { chatKey, isHelperFile, type DocRow, type SqliteBackend } from "./backend.ts";
import { nearness, type Label } from "./exchange-hits.ts";
import { answeredByMe, type RankedExchange } from "./exchanges.ts";
import { leanReply } from "./lean-reply.ts";

export type WholeMessage = Omit<DocRow, "machine"> & { chat: number; machine?: string; subagent?: string; session?: string };
export type WholeReply = { whole: true; results: WholeMessage[]; omitted: number[]; note?: string };
export type Talk = { said: number[]; replies: number[] };

export const WHOLE_EXCHANGES = 120;
const MAX_BYTES = 20 * 1024;
export const OMITTED = 12;
const SAID_SHARE = 1 / 3;

export function talkOf(x: RankedExchange): Talk {
  const all = x.messages();
  return { said: all.filter((m) => m.said).map((m) => m.id), replies: all.filter((m) => !m.said).sort((a, b) => nearness(b) - nearness(a)).slice(0, 3).map((m) => m.id) };
}

const inTurns = (a: number[], b: number[]) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter((id) => id !== undefined);

export function wholeReply(be: SqliteBackend, query: string, talks: Talk[], label: Label, note?: string): WholeReply {
  const said = talks.flatMap((t) => t.said), replies = talks.flatMap((t, place) => t.replies.map((id, i) => ({ id, at: place + 2 * i }))).sort((a, b) => a.at - b.at).map((r) => r.id);
  const asked = new Set(said), theirs = answeredByMe(query), order = [...new Set(theirs ? [...said.slice(0, 12), ...replies.slice(0, 1), ...said.slice(12), ...replies] : inTurns([...asked], replies))];
  const rows = be.hydrateDocs(order), reply: WholeReply = { whole: true, results: [], omitted: [], note };
  const room = MAX_BYTES - OMITTED * (String(Math.max(0, ...order)).length + 1);
  const chats = new Map<string, number>(), message = (row: DocRow): WholeMessage => {
    const { id, source, project, agent, path, ts, text } = row, of = label(row), key = JSON.stringify([chatKey(path, of.session ?? ""), project, agent, row.machine]);
    if (!chats.has(key)) chats.set(key, chats.size + 1);
    return { id, source, project, agent, path, ts, text, ...of, chat: chats.get(key)! };
  };
  const own = new Set(order.filter((id) => { const row = rows.get(id); return row && asked.has(id) && !isHelperFile(row.path) && !label(row).subagent; }));
  const need = Buffer.byteLength(leanReply({ whole: true, results: [...own].map((id) => message(rows.get(id)!)), omitted: [] })), forOthers = theirs ? room : room - Math.min(SAID_SHARE * room, need);
  chats.clear();
  const queue = [...order], held: number[] = [], left = new Set<number>();
  let size = 0, others = 0, toCome = own.size;
  for (let id = queue.shift(); id !== undefined; id = toCome ? queue.shift() : held.shift() ?? queue.shift()) {
    const row = rows.get(id), isOwn = own.has(id);
    if (!row) continue;
    if (isOwn) toCome--;
    const long = Buffer.byteLength(JSON.stringify(row.text));
    if (!isOwn && toCome && id !== replies[0] && others + long > forOthers) { held.push(id); continue; }
    if (size + long <= room) {
      reply.results.push(message(row));
      const now = Buffer.byteLength(leanReply(reply));
      if (now <= room) { if (!isOwn) others += now - size; size = now; continue; }
      reply.results.pop();
    }
    left.add(id);
  }
  reply.omitted = order.filter((id) => left.has(id)).slice(0, OMITTED);
  reply.results.sort((a, b) => (a.ts ?? "").localeCompare(b.ts ?? "") || a.id - b.id);
  return reply;
}
