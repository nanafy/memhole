import { isHelperFile, typedChatKey, type DocRow, type SqliteBackend } from "./backend.ts";
import type { Encoder } from "./encoder.ts";
import { excerpt } from "./excerpt.ts";
import { hybridSearch } from "./search.ts";
import { LINES_MAX } from "./names.mjs";
import { askedFor, startedBy, startedChats } from "./started.mjs";
import { FIRST_INDEX_NOTE, searchFilters, sentBy, type ReadMode, type SearchError } from "./tools.ts";
import { UNREADABLE, currentGate } from "./visibility.ts";

export type TimelineArgs = { queries?: string[]; chat?: number; project?: string; agent?: string; since?: string; until?: string; lines?: number };
export type TimelineLine = { id: number; ts: string | null; who: string; where: string; text: string };
export type TimelineReply = { lines: TimelineLine[]; chat?: number; more_before?: number; more_after?: number; chats?: TimelineChat[]; subagents?: TimelineSubagent[]; more_subagents?: number; note?: string };
export type TimelineSubagent = { id: number; at: string; name: string; under?: string };
export type TimelineChat = { id: number; lines: number; typed: number };

const REPLY_CHARS = 40_000, LINE_MAX = 600;
const CHAT_LINES = 3, CHATS_NAMED = 3;
const SUBAGENTS_NAMED = 100;

type Row = Pick<DocRow, "id" | "ts" | "source" | "role" | "agent" | "project" | "machine" | "text" | "path"> & { passage?: string };

const whoSaid = (r: Row, subagent?: string) => (r.role === "user" ? (subagent || isHelperFile(r.path) ? "agent-prompt" : "user")
  : r.source === "memory" ? "note" : subagent ? `subagent ${subagent}` : r.agent);

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

function shape(be: SqliteBackend, rows: Row[]): TimelineLine[] {
  const names = be.machineNames(), started = startedChats();
  const subagents = new Map(be.docMeta(rows.map((r) => r.id)).map((m) => [m.id, started.get(m.session_id ?? "")?.name]));
  const width = Math.min(LINE_MAX, Math.floor(REPLY_CHARS / Math.max(1, rows.length)));
  return rows.map((r) => {
    const { machine } = sentBy(names, r.machine);
    return { id: r.id, ts: r.ts, who: whoSaid(r, subagents.get(r.id)), where: machine ? `${r.project} on ${machine}` : r.project, text: excerpt(flat(r.text), r.passage && flat(r.passage), width) };
  });
}

export function interleave<T extends { id: number }>(lists: T[][], n: number): T[] {
  const out = new Map<number, T>();
  const deepest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < deepest; i++) for (const l of lists) {
    if (out.size >= n) return [...out.values()];
    if (i < l.length && !out.has(l[i].id)) out.set(l[i].id, l[i]);
  }
  return [...out.values()];
}

export async function timelineTool(be: SqliteBackend, args: TimelineArgs, mode: ReadMode = {}, encoder?: Encoder): Promise<TimelineReply | SearchError | { error: string }> {
  const gate = currentGate(be, mode.private, mode.folder);
  if (!gate) return { error: UNREADABLE };
  if (!args.queries?.length === (args.chat === undefined)) return { error: "pass queries, or chat with the id of any turn in one chat" };
  const n = args.lines ?? LINES_MAX;
  if (args.chat !== undefined) return typedIn(be, args.chat, n, gate.visible);

  const filters = searchFilters(be, args, gate);
  if ("error" in filters) return filters;
  const lists = [];
  for (const q of new Set(args.queries)) lists.push(await hybridSearch(be, q, n, filters, "relevance", false, encoder));
  const rows = interleave(lists, n);
  rows.sort((a, b) => (a.ts ?? "~").localeCompare(b.ts ?? "~") || a.id - b.id);
  const chats = mainChats(be, rows, gate.visible);
  return { lines: shape(be, rows), ...(chats.length ? { chats } : {}), ...(be.firstIndexPending() ? { note: FIRST_INDEX_NOTE } : {}) };
}

function mainChats(be: SqliteBackend, rows: Row[], visible: Visible): TimelineChat[] {
  const session = new Map(be.docMeta(rows.map((r) => r.id)).map((m) => [m.id, m.session_id]));
  const chats = new Map<string, { path: string; session_id: string; ids: number[] }>();
  for (const { id, ts, path } of rows) {
    const session_id = session.get(id);
    if (!session_id || !ts) continue;
    const key = typedChatKey(path, session_id), chat = chats.get(key) ?? { path, session_id, ids: [] };
    chat.ids.push(id);
    chats.set(key, chat);
  }
  return [...chats.values()].filter((c) => c.ids.length >= CHAT_LINES).sort((a, b) => b.ids.length - a.ids.length).slice(0, CHATS_NAMED).flatMap((c) => {
    const typed = typedRows(be, c, visible).length;
    return typed > 1 ? [{ id: c.ids[0], lines: c.ids.length, typed }] : [];
  });
}

type Visible = (ids: number[]) => Set<number>;
function typedRows(be: SqliteBackend, row: { path: string; session_id: string | null }, visible: Visible): { id: number; ts: string }[] {
  const typed = be.typedInChat(row.path, row.session_id!);
  const shown = visible(typed.map((r) => r.id));
  return typed.filter((r) => shown.has(r.id));
}

function typedIn(be: SqliteBackend, id: number, n: number, visible: Visible): TimelineReply | { error: string } {
  const row = be.getDoc(id);
  if (!row || !visible([id]).has(id)) return { error: `no doc with id ${id}` };
  if (!row.session_id || !row.ts) return { error: `${id} is a note and belongs to no chat; memory_zoom reads it` };
  const rows = typedRows(be, row, visible), started = startedChats().get(row.session_id);
  const before = rows.filter((r) => r.ts < row.ts! || (r.ts === row.ts && r.id <= id)).length;
  const start = Math.max(0, Math.min(before - Math.ceil(n / 2), rows.length - n));
  const page = rows.slice(start, start + n), full = be.hydrateDocs(page.map((r) => r.id));
  return { chat: id, lines: shape(be, page.flatMap((r) => full.get(r.id) ?? [])), more_before: start, more_after: rows.length - start - page.length, ...subagentsOf(be, row.session_id, visible),
    ...(started ? { note: `${id} is in the chat of the subagent ${started.name}, ` + (rows.length
      ? "so these are the messages of the chat that started it. memory_zoom reads its own."
      : "and the chat that started it is not in this index or not open to you. memory_zoom reads its own.") } : {}) };
}

function subagentsOf(be: SqliteBackend, session: string, visible: Visible): Pick<TimelineReply, "subagents" | "more_subagents"> {
  const seen = (chat: string) => { const ids = be.sessionTurns(chat).map((t) => t.id), shown = visible(ids); return ids.find((id) => shown.has(id)); };
  const top = startedChats().get(session)?.by ?? session, all = startedBy(top);
  if (!all.length || seen(top) === undefined) return {};
  const first = new Map(all.map((c) => [c.chat, seen(c.chat)]));
  const subagents = all.flatMap((c) => { const id = first.get(c.chat); return id === undefined ? [] : [{ id, at: c.at, name: c.name, ...askedFor(c, (chat) => first.get(chat) !== undefined) }]; });
  if (!subagents.length) return {};
  const more_subagents = Math.max(0, subagents.length - SUBAGENTS_NAMED);
  return { subagents: subagents.slice(more_subagents), ...(more_subagents ? { more_subagents } : {}) };
}

export function renderTimeline(res: TimelineReply | SearchError | { error: string }): string {
  if ("error" in res) return JSON.stringify(res);
  const { lines, chat, more_before = 0, more_after = 0, chats, subagents, more_subagents = 0, note } = res;
  const what = chat === undefined ? "turns that match any of the queries" : `messages the user typed in the chat of ${chat}`;
  const out = [`${lines.length} ${what}, oldest first. Each line: id, time (UTC), who, text. A … marks text left out: memory_zoom with ids opens several lines in full.`];
  if (lines.some((l) => l.who === "agent-prompt")) out.push("agent-prompt is a task an agent wrote for its helper. The user did not type it.");
  if (note) out.push(note);
  if (more_before) out.push(`${more_before} earlier message(s) are not shown; pass chat ${lines[0].id} to read them.`);
  let where = "";
  for (const l of lines) {
    if (l.where !== where) out.push(`[${where = l.where}]`);
    out.push(`${l.id} ${l.ts ? l.ts.slice(0, 16).replace("T", " ") : "no date"} ${l.who}: ${l.text}`);
  }
  if (more_after) out.push(`${more_after} later message(s) are not shown; pass chat ${lines[lines.length - 1].id} to read them.`);
  if (subagents) {
    out.push(`Subagents this chat started, each with the id of its first turn, which memory_zoom opens${more_subagents ? ` (${more_subagents} earlier ones are not shown)` : ""}:`);
    for (const s of subagents) out.push(`${s.id} ${s.at.slice(0, 16).replace("T", " ")} ${s.name}${s.under ? `, for ${s.under}` : ""}`);
  }
  if (chats) out.push(`These chats gave the most lines. To read in order what the user typed in one, call memory_timeline with its chat: ${chats.map((c) => `chat ${c.id} (${c.lines} lines here, ${c.typed} typed messages)`).join(", ")}.`);
  return out.join("\n");
}
