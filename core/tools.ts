import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { dirname, isAbsolute } from "node:path";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { WHOLE_EXCHANGES, talkOf, wholeReply, type WholeReply } from "./whole.ts";
import { checkAnswer, type AnswerCheck } from "./answer-check.ts";
import { RERANK_TOP, hybridSearch, rerankDocs, zoom, type Hit, type SortOrder } from "./search.ts";
import { MAX_POOLED, SOURCES } from "./names.mjs";
import { scanIdentifiers } from "./about.ts";
import { assertSchema, createIndex, hasDocs, openDb } from "./db.ts";
import { projectScope } from "./projects.ts";
import { getConfig, readIndexSettings } from "./config.ts";
import { SqliteBackend, isHelperFile, type Filters } from "./backend.ts";
import { askedFor, startedChats } from "./started.mjs";
import type { Encoder } from "./encoder.ts";
import { chatHits, nearness, type ChatHit, type Label } from "./exchange-hits.ts";
import type { ExchangeMessage, Ranking } from "./exchanges.ts";
import { namedDays } from "./named-days.ts";
import { searchEncoder } from "./onnx-thread.ts";
import { excerpt, gather } from "./excerpt.ts";
import { WINDOW } from "./sentences.ts";
import { SINCE_TOP_K, depthK, deepResponse, sinceTopNote } from "./deep-directive.ts";
import { settingNumber, settingText } from "./settings.ts";
import { shownMessages } from "./whole-turns.mjs";
import { UNREADABLE, currentGate, makeGate, privateMode, readRules, type Gate, type SearchGate } from "./visibility.ts";
import { EMBED } from "./models.ts";
import { LIMITS, POOL, fullReply, groupsOf, keptPairs, listReply, offerPool, type Group, type Marked, type Offers, type PoolGroup, type Repeats, type RepeatsReply, type View } from "./repeats.ts";
import { dropUnclaimedDraft, editMarks, liveMarks, marksPath, readMarks, type RepeatMark, type Verdict } from "./repeat-marks.ts";
import { label, writeBeam } from "./repeat-beam.ts";
import { offerState } from "./repeat-due.ts";
import { dropDraft, keepDraft, readDraft, savePath } from "./repeat-drafts.ts";
import { answerOffer, draftOffer } from "./repeat-answer.ts";
import { moveSaved, removeSaved, samePath, savedPlaces, savedRows, type Place, type SavedReply, type SavedRow } from "./saved.ts";

const sessionsOf = (be: SqliteBackend, rows: { id: number }[]): Map<number, string> =>
  new Map(be.docMeta(rows.map((r) => r.id)).flatMap((m) => (m.session_id ? [[m.id, m.session_id]] : [])));

export type ReadMode = { private?: boolean; folder?: string; publicOnly?: boolean };

export const SNIPPET_CHARS = 1200;
const snippet = (text: string, passage: string | undefined, sentences?: [number, number][]) => {
  const limit = settingNumber("snippetChars", sentences ? WINDOW : SNIPPET_CHARS);
  return text.length <= limit ? text : sentences ? gather(text, sentences, limit) : excerpt(text, passage, limit);
};

export type SearchArgs = {
  query: string;
  k?: number;
  source?: (typeof SOURCES)[number];
  project?: string;
  agent?: string;
  since?: string;
  until?: string;
  sort?: SortOrder;
  rerank?: boolean;
  depth?: "normal" | "deep" | "whole";
};

const DAY_MS = 86_400_000;
const WHEN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

function bound(text: string, endOfDay: boolean): string | null {
  if (!WHEN.test(text)) return null;
  const day = text.slice(0, 10);
  const midnight = new Date(`${day}T00:00:00Z`);
  if (isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== day) return null;
  const dateOnly = text.length === 10;
  const ms = Date.parse(dateOnly ? `${text}T00:00:00Z` : /Z$|[+-]\d{2}:\d{2}$/.test(text) ? text : `${text}Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(dateOnly && endOfDay ? ms + DAY_MS : ms).toISOString();
}

export type SearchHit = {
  id: number; source: string; agent: string; project: string; role: string | null; ts: string | null;
  path: string; session?: string; score: number; identifiers: string[]; text: string; machine?: string;
  subagent?: string;
};

export const sentBy = (names: Map<string, string>, machine: string | null): { machine?: string } =>
  machine === null ? {} : { machine: names.get(machine) ?? machine.slice(0, 8) };

const subagentOf = (session?: string): { subagent?: string } => {
  const name = session && startedChats().get(session)?.name;
  return name ? { subagent: name } : {};
};

export const FIRST_INDEX_NOTE =
  "The first index of this machine's chats has not finished, so these hits come from part of them; " +
  "a turn missing here may still be indexed. Search again when it ends.";

export type SearchError = { error: string; requested: string; known_keys: string[]; hint: string };
export type SinceTopHit<H = SearchHit> = H | { id: number; ts: string | null; in_results: true };
export type SinceTop<H = SearchHit> = { from: string; today: string; note: string; results: SinceTopHit<H>[] };
export type DeepReply<H = SearchHit> = { depth: "deep"; keep_going: string; results: H[]; since_top?: SinceTop<H> };
export type SearchResult = SearchHit[] | ChatHit[] | DeepReply | DeepReply<ChatHit> | WholeReply | SearchError;

export type RerankArgs = { query: string; ids: number[]; k?: number };
export type RerankHit = Omit<SearchHit, "score"> & { rank: number };
export type RerankResult = { results: RerankHit[]; not_found: number; note?: string } | { error: string };

export type ZoomArgs = { id: number; before?: number; after?: number };
export type ZoomTurn = { id: number; role: string | null; ts: string | null; target?: true; truncated?: true; text: string };
export type ZoomManyResult = { opened: ({ id: number } & Exclude<ZoomResult, { error: string }>)[]; not_found: number[]; left_out: number[] } | { error: string };
export type ZoomSubagent = { name: string; started_after?: number; under?: string };
export type ZoomResult = { more_before: number; more_after: number; hint: string; subagent?: ZoomSubagent; turns: ZoomTurn[] } | { error: string };

export function openReadBackend(): SqliteBackend {
  const { dbPath } = getConfig();
  if (!existsSync(dbPath)) {
    mkdirSync(dirname(dbPath), { recursive: true });
    createIndex(dbPath);
  }
  let db = new Database(dbPath, { readonly: true });
  if (!hasDocs(db)) {
    db.close();
    openDb(dbPath).close();
    db = new Database(dbPath, { readonly: true });
  }
  db.pragma("mmap_size = 2147418112");
  sqliteVec.load(db);
  assertSchema(db);
  return new SqliteBackend(db);
}

export function searchFilters(backend: SqliteBackend, args: Pick<SearchArgs, "project" | "agent" | "since" | "until">, gate: SearchGate): Filters | SearchError {
  let projectKeys: string[] | undefined;
  if (args.project) {
    const shown = backend.projects(gate);
    const { keys, suggestions } = projectScope(shown, args.project, gate.aliasPairs);
    if (keys.length === 0) {
      return {
        error: `no project matches "${args.project}"`,
        requested: args.project,
        known_keys: suggestions,
        hint: "the project filter matched no rows — pick one of known_keys, or omit project to search the whole corpus",
      };
    }
    projectKeys = keys;
  }
  let agent: string | undefined;
  if (args.agent) {
    const agents = backend.distinctAgents();
    agent = agents.find((a) => a.toLowerCase() === args.agent!.toLowerCase());
    if (!agent) {
      return {
        error: `no agent matches "${args.agent}"`,
        requested: args.agent,
        known_keys: agents,
        hint: "the agent filter matched no rows; pick one of known_keys, or omit agent to search every agent",
      };
    }
  }
  const since = args.since === undefined ? undefined : bound(args.since, false) ?? undefined;
  const until = args.until === undefined ? undefined : bound(args.until, true) ?? undefined;
  for (const [name, given, got] of [["since", args.since, since], ["until", args.until, until]] as const) {
    if (given !== undefined && !got) {
      return { error: `${name} is not a date: "${given}"`, requested: given, known_keys: [], hint: `give ${name} as 2026-09-01 or 2026-09-01T12:00:00Z` };
    }
  }
  if (since && until && since >= until) {
    return { error: "since is not before until", requested: `${args.since} .. ${args.until}`, known_keys: [], hint: "the window is empty; put the earlier date in since" };
  }
  return { projectKeys, agent, since, until, gate };
}

const NOT_YET = (query: string): SearchError => ({
  error: "the first index has not finished",
  requested: query,
  known_keys: [],
  hint: "memhole is still reading this machine's chats for the first time, so no hits does not mean it was never discussed; " +
    "search again when the first index ends (memory_stats counts the rows indexed so far)",
});

const LATER_FROM = 12, SAME_TOPIC = 3;
const MINE_K = 1.5;

async function nearestExchanges(backend: SqliteBackend, args: SearchArgs, filters: Filters, n: number, encoder: Encoder = searchEncoder): Promise<Ranking & { after: (time: number, n: number) => Ranking }> {
  const pending = encoder.embedQuery(args.query);
  pending.catch(() => {});
  const day = args.since || args.until ? null : namedDays(args.query, Date.now()), rank = backend.rankExchanges(args.query, filters, day), qvec = await pending;
  return { ...rank(qvec, n), after: (time, n) => backend.rankExchanges(args.query, { ...filters, since: new Date(time + 1).toISOString() }, day)(qvec, n) };
}

function labels(backend: SqliteBackend): Label {
  const names = backend.machineNames();
  return (row) => {
    const session = backend.docMeta([row.id])[0]?.session_id ?? undefined, sub = subagentOf(session);
    return { ...(session ? { session } : {}), ...sub, ...sentBy(names, row.machine), role: row.role === "user" && (sub.subagent || isHelperFile(row.path)) ? "agent-prompt" : row.role ?? "note" };
  };
}

async function searchWhole(backend: SqliteBackend, args: SearchArgs, filters: Filters, encoder?: Encoder): Promise<WholeReply | SearchError> {
  const talks = backend.hasSentences(filters)
    ? (await nearestExchanges(backend, args, filters, args.k ?? WHOLE_EXCHANGES, encoder)).exchanges.map(talkOf)
    : (await hybridSearch(backend, args.query, args.k ?? RERANK_TOP, filters, "relevance", args.rerank ?? true, encoder)).map((h) => (h.role === "user" ? { said: [h.id], replies: [] } : { said: backend.askedBefore(h, filters), replies: [h.id] }));
  const partial = backend.firstIndexPending(), reply = wholeReply(backend, args.query, talks, labels(backend), partial ? FIRST_INDEX_NOTE : undefined);
  trace(args, reply.results.map((m) => m.id));
  return partial && !talks.length ? NOT_YET(args.query) : reply;
}

async function searchExchanges(backend: SqliteBackend, args: SearchArgs, filters: Filters, deep: boolean, encoder?: Encoder): Promise<ChatHit[] | DeepReply<ChatHit> | SearchError> {
  const usual = depthK(args.depth, args.k), found = await nearestExchanges(backend, args, filters, args.k ?? Math.round(usual * MINE_K), encoder), first = found.mine ? found.exchanges : found.exchanges.slice(0, usual);
  const label = labels(backend), results = chatHits(backend, first, found, label), partial = backend.firstIndexPending();
  trace(args, shownMessages(results).map((m) => m.id));
  if (partial && !results.length) return NOT_YET(args.query);
  if (!deep) return results;
  const reply = deepResponse(results, partial ? FIRST_INDEX_NOTE : undefined) as DeepReply<ChatHit>;
  const nearest = (all: ExchangeMessage[]) => all.reduce((a, b) => (nearness(b, found.mine) > nearness(a, found.mine) ? b : a)), top = first[0]?.messages() ?? [], best = top.length ? nearest(top).at : 0;
  if (!(best > 0)) return reply;
  const from = new Date(best).toISOString(), today = new Date(), later = found.after(best, LATER_FROM);
  const its = new Set(top.map((m) => m.id)), shown = new Set(shownMessages(results).map((m) => m.id)), others = later.exchanges.filter((x) => !x.messages().some((m) => its.has(m.id)));
  const after = others.filter((x) => x.score > others[0].score - SAME_TOPIC).sort((a, b) => b.last - a.last).slice(0, SINCE_TOP_K);
  reply.since_top = {
    from, today: today.toISOString().slice(0, 10), note: sinceTopNote(today, from, after.length, filters.until),
    results: after.flatMap((x): SinceTopHit<ChatHit>[] => {
      const above = x.messages().filter((m) => shown.has(m.id)), one = above.length ? nearest(above) : undefined;
      return one ? [{ id: one.id, ts: new Date(one.at).toISOString(), in_results: true }] : chatHits(backend, [x], later, label, true);
    }),
  };
  return reply;
}

function trace(args: SearchArgs, ids: number[]): void {
  const path = settingText("tracePath");
  if (!path) return;
  try { appendFileSync(path, JSON.stringify({ q: args.query, project: args.project ?? null, ids }) + "\n"); } catch {  }
}

export async function searchTool(backend: SqliteBackend, args: SearchArgs, mode: ReadMode = {}, encoder?: Encoder): Promise<SearchResult> {
  const gate = currentGate(backend, mode.private, mode.folder);
  if (!gate) return { error: UNREADABLE, requested: args.query, known_keys: [], hint: "fix the JSON in config.json (memhole config shows its path)" };
  const filters = searchFilters(backend, args, gate);
  if ("error" in filters) return filters;
  if (args.depth === "whole" && ((args.source && args.source !== "transcript") || (args.sort && args.sort !== "relevance"))) {
    return { error: "whole search needs transcript relevance matches", requested: args.query, known_keys: [],
      hint: "omit source and sort for whole search, or use normal or deep for other sources and sort orders" };
  }
  if (args.source === "tool" && !backend.laneHasPassages("tool")) {
    const { tools } = readIndexSettings();
    return {
      error: "no tool output is searchable",
      requested: "tool",
      known_keys: ["memory", "transcript", "history"],
      hint: tools.length
        ? `index.tools is ${JSON.stringify(tools)}, but no sweep has embedded tool output yet; memory_refresh runs one now`
        : "tool output is stored, but config.json index.tools is empty; call memory_setup with tools 'apps' or 'all' " +
          "(or run memhole setup --tools apps), then memory_refresh. Leave source out to search conversations and notes",
    };
  }
  if (args.source === "document" && !backend.laneHasPassages("document")) {
    return {
      error: "no documents are searchable",
      requested: "document",
      known_keys: ["memory", "transcript", "history"],
      hint: "documents (PDFs) are read from the notes folders in config.json index.folders; add one with memhole folders add " +
        "or memory_setup addFolders, then memory_refresh. Leave source out to search conversations and notes",
    };
  }
  if (args.depth === "whole") return searchWhole(backend, args, { ...filters, source: "transcript" }, encoder);
  const deep = args.depth !== "normal";
  if ((args.sort ?? "relevance") === "relevance" && backend.hasSentences({ source: args.source })) return searchExchanges(backend, args, { ...filters, source: args.source }, deep, encoder);
  const hits = await hybridSearch(backend, args.query, depthK(args.depth, args.k, backend.hasSentences({ source: args.source })), { ...filters, source: args.source }, args.sort ?? "relevance", args.rerank ?? true, encoder);
  trace(args, hits.map((h) => h.id));
  const names = backend.machineNames();
  const shaped = (list: Hit[]): SearchHit[] => { const sessions = sessionsOf(backend, list); return list.map((h) => shape(h, sessions)); };
  const shape = (h: Hit, sessions: Map<number, string>): SearchHit => ({
    id: h.id,
    source: h.source, agent: h.agent, project: h.project, role: h.role, ts: h.ts,
    path: h.path, session: sessions.get(h.id), score: Number(h.rrf.toFixed(4)),
    identifiers: scanIdentifiers(h.text),
    text: snippet(h.text, h.passage, h.sentences),
    ...subagentOf(sessions.get(h.id)), ...sentBy(names, h.machine),
  });
  const partial = backend.firstIndexPending();
  if (partial && hits.length === 0) return NOT_YET(args.query);
  const results: SearchHit[] = shaped(hits);
  if (!deep) return results;
  const reply: DeepReply = deepResponse(results, partial ? FIRST_INDEX_NOTE : undefined);
  const top = results[0]?.ts;
  if ((args.sort ?? "relevance") === "relevance" && top) {
    const later = await hybridSearch(backend, args.query, SINCE_TOP_K + 1, {
      ...filters, source: args.source, since: top,
    }, "recent", false, encoder);
    const shown = new Set(results.map((r) => r.id));
    const after = later.filter((h) => h.id !== results[0].id && h.ts !== null && h.ts > top).slice(0, SINCE_TOP_K);
    const fresh = new Map(shaped(after.filter((h) => !shown.has(h.id))).map((h) => [h.id, h]));
    const today = new Date();
    reply.since_top = {
      from: top, today: today.toISOString().slice(0, 10), note: sinceTopNote(today, top, after.length, filters.until),
      results: after.map((h) => fresh.get(h.id) ?? { id: h.id, ts: h.ts, in_results: true as const }),
    };
  }
  return reply;
}

export function checkTool(backend: SqliteBackend, args: RerankArgs & { check: AnswerCheck }, mode: ReadMode = {}) {
  const gate = currentGate(backend, mode.private, mode.folder, mode.publicOnly);
  if (!gate) return { error: UNREADABLE };
  const ids = [...new Set(args.ids)];
  if (!ids.length || ids.length > MAX_POOLED) return { error: `pass 1 to ${MAX_POOLED} ids` };
  const { since, until } = args.check;
  const start = since === undefined ? undefined : bound(since, false);
  const end = until === undefined ? new Date().toISOString() : bound(until, true);
  if (!end || start === null || (start && start >= end)) return { error: "invalid review window" };
  return checkAnswer(backend, args.query, ids, args.check, gate, start, end);
}

export async function rerankTool(backend: SqliteBackend, args: RerankArgs, mode: ReadMode = {}, encoder?: Encoder): Promise<RerankResult> {
  const gate = currentGate(backend, mode.private, mode.folder);
  if (!gate) return { error: UNREADABLE };
  const ids = [...new Set(args.ids)];
  if (ids.length === 0 || ids.length > MAX_POOLED) return { error: `pass 1 to ${MAX_POOLED} distinct ids, not ${ids.length}` };
  const { docs, passages, reranked } = await rerankDocs(backend, args.query, ids, gate.visible, encoder);
  const names = backend.machineNames();
  const sessions = sessionsOf(backend, docs);
  const results: RerankHit[] = docs.slice(0, depthK(undefined, args.k)).map((d, i) => ({
    id: d.id,
    source: d.source, agent: d.agent, project: d.project, role: d.role, ts: d.ts,
    path: d.path, session: sessions.get(d.id), rank: i + 1,
    identifiers: scanIdentifiers(d.text),
    text: snippet(d.text, passages.get(d.id)),
    ...subagentOf(sessions.get(d.id)), ...sentBy(names, d.machine),
  }));
  return { results, not_found: ids.length - docs.length, ...(reranked ? {} : { note: "the reranker failed, so the hits keep the order given" }) };
}

export function zoomTool(backend: SqliteBackend, args: ZoomArgs, mode: ReadMode = {}): ZoomResult {
  const gate = currentGate(backend, mode.private, mode.folder, mode.publicOnly);
  if (!gate) return { error: UNREADABLE };
  const res = zoom(backend, args.id, { before: args.before, after: args.after, gate: gate.visible });
  if (!res) return { error: `no doc with id ${args.id}` };
  const row = backend.getDoc(args.id)!, started = startedChats().get(row.session_id ?? "");
  const before = started ? backend.sessionTurns(started.by).filter((t) => t.ts <= started.at).map((t) => t.id) : [];
  const shown = gate.visible(before);
  const turns: ZoomTurn[] = res.window.map((t) => ({
    id: t.id, role: t.role === "user" && (started || isHelperFile(row.path)) ? "agent-prompt" : t.role, ts: t.ts,
    target: t.target || undefined, truncated: t.truncated || undefined,
    text: t.text,
  }));
  return {
    more_before: res.moreBefore,
    more_after: res.moreAfter,
    hint: res.moreBefore || res.moreAfter
      ? `clipped window — ${res.moreBefore} earlier / ${res.moreAfter} later turn(s) not shown; ` +
        `zoom on id ${turns[0].id} (before) or id ${turns[turns.length - 1].id} (after) to continue`
      : "complete session — nothing outside this window",
    ...(started ? { subagent: { name: started.name, started_after: before.filter((id) => shown.has(id)).at(-1), ...askedFor(started, (chat) => gate.visible(backend.sessionTurns(chat).map((t) => t.id)).size > 0) } } : {}),
    turns,
  };
}

const ZOOM_MANY_CHARS = 40_000;

export function zoomManyTool(backend: SqliteBackend, args: { ids: number[]; before?: number; after?: number }, mode: ReadMode = {}): ZoomManyResult {
  const opened: Exclude<ZoomManyResult, { error: string }>["opened"] = [], not_found: number[] = [], left_out: number[] = [];
  let used = 0;
  for (const id of new Set(args.ids)) {
    const res = zoomTool(backend, { id, before: args.before ?? 0, after: args.after ?? 0 }, mode);
    if ("error" in res) {
      if (res.error === UNREADABLE) return res;
      not_found.push(id);
      continue;
    }
    const size = res.turns.reduce((sum, t) => sum + t.text.length, 0);
    if (opened.length && used + size > ZOOM_MANY_CHARS) { left_out.push(id); continue; }
    used += size;
    opened.push({ id, ...res });
  }
  return { opened, not_found, left_out };
}

export type RepeatsArgs = { ids?: number[]; after?: string; all?: boolean };
export type RepeatsMarkArgs = { id?: number; verdict: Verdict | "clear"; target?: string; inbox?: boolean };

async function repeatsNow(backend: SqliteBackend, mode: ReadMode, publicOnly = false): Promise<{ error: string } | { gate: Gate; marks: Map<string, RepeatMark>; setup?: string; offers: Offers; found: Repeats }> {
  const rules = readRules();
  if (!rules) return { error: UNREADABLE };
  if (EMBED.repeatCut === undefined) return { error: `no cut-off measured for this model (${EMBED.id}), so no repeats are listed` };
  let marks: Map<string, RepeatMark>, setup: string | undefined, offers: Offers;
  try {
    const file = readMarks();
    const { saved, dismissed, next } = offerState(file);
    marks = liveMarks(file); setup = file.setup; offers = { saved, dismissed, ...(next ? { next } : {}) };
  } catch (e) { return { error: (e as Error).message }; }
  const privateOn = !publicOnly && privateMode(rules, mode.private, mode.folder);
  const gate = makeGate(backend, rules, privateOn);
  const pairs = await keptPairs(backend, gate, JSON.stringify([backend.revision(), gate.cacheKey]));
  return { gate, marks, setup, offers, found: groupsOf(pairs, new Set(marks.keys())) };
}

export async function repeatsTool(backend: SqliteBackend, args: RepeatsArgs, mode: ReadMode = {}, limits = LIMITS): Promise<RepeatsReply> {
  const now = await repeatsNow(backend, mode);
  if ("error" in now) return now;
  const note = backend.firstIndexPending() ? "The first index of this machine's chats has not finished, so these groups come from part of them." : undefined;
  const view: View = { marks: now.marks, all: args.all, lim: limits, marksFile: marksPath(), setup: now.setup, offers: now.offers, note };
  return args.ids?.length ? fullReply(backend, now.gate, now.found, args.ids, view) : listReply(backend, now.gate, now.found, args.after, view);
}

const waitingPath = (mark?: RepeatMark) => mark?.fix ?? (mark?.verdict === "offered" ? mark.target : undefined);

function waitingGroups(backend: SqliteBackend, now: { gate: Gate; found: Repeats; marks: Map<string, RepeatMark> }) {
  const groups = now.found.groups.filter((g) => waitingPath(now.marks.get(g.key)));
  const page = listReply(backend, now.gate, { ...now.found, groups }, undefined, {
    marks: now.marks, all: true, lim: { ...LIMITS, page: Math.max(1, groups.length) },
  });
  return "list" in page ? page.list.map((g) => {
    const mark = now.marks.get(g.key)!;
    return { ...g, about: label(waitingPath(mark)!), ...(mark.unsure ? { unsure: true as const } : {}) };
  }) : [];
}

export async function repeatsInboxTool(backend: SqliteBackend, args: { ids?: number[]; draft_id?: number } = {}) {
  const now = await repeatsNow(backend, {}, true);
  if ("error" in now) return now;
  if (args.ids?.length) return fullReply(backend, now.gate, now.found, args.ids);
  if (args.draft_id !== undefined) {
    const group = now.found.groups.find((g) => g.lead === args.draft_id);
    const file = group && waitingPath(now.marks.get(group.key));
    return (file && readDraft(file)) || { error: "no draft waits for this group" };
  }
  const candidates = offerPool(backend, now.gate, now.found, now.marks)
    .map(({ said, ...group }) => ({ ...group, text: said.at(-1)?.text, text_id: said.at(-1)?.id }));
  const waiting = waitingGroups(backend, now).flatMap(({ id, chats, asks, text, file, fix, about, unsure }) => {
    const draft = readDraft((fix ?? file)!);
    return draft ? [{ id, chats, asks, text, kind: draft.kind, name: draft.name, about, unsure, replaces: fix ? file : undefined }] : [];
  });
  return { candidates, waiting };
}

export async function repeatsInboxDraft(backend: SqliteBackend, id: number, draft: Omit<RepeatsOfferArgs, "id"> & { unsure?: boolean }) {
  const now = await repeatsNow(backend, {}, true);
  if ("error" in now) return now;
  const group = offerPool(backend, now.gate, now.found, now.marks).find((g) => g.id === id);
  if (!group) return { error: "this repeat is no longer a new inbox candidate; reload the inbox" };
  return draftOffer(group.key, draft.kind, draft.name, draft.text, undefined, draft.unsure, true);
}

export async function repeatsMarkTool(backend: SqliteBackend, args: RepeatsMarkArgs, mode: ReadMode = {}): Promise<Marked> {
  const now = await repeatsNow(backend, mode, args.inbox);
  if ("error" in now) return now;
  if (args.id === undefined && args.verdict !== "seen") return { error: "only seen takes no id: it marks every group that has no mark yet" };
  const groups = now.found.groups.filter((g) => args.id === undefined || g.members.some((m) => m.id === args.id));
  if (args.id !== undefined && !groups.length) return { error: `id ${args.id} is in no group; memory_repeats lists them` };
  if (args.inbox && (args.id === undefined || !["saved", "dismissed", "clear"].includes(args.verdict))) return { error: "inbox answers need a group id and saved, dismissed or clear" };
  const filed = args.verdict === "saved" || args.verdict === "offered";
  if (filed && !(args.target && isAbsolute(args.target) && existsSync(args.target))) {
    return { error: `${args.verdict} needs target: the absolute path of the file the group was saved to, which must exist` };
  }
  const at = new Date().toISOString(), verdict = args.verdict, marked: number[] = [], answered: string[] = [];
  let recorded = verdict;
  try {
    const file = editMarks((f) => {
      const live = args.id === undefined ? liveMarks(f) : undefined;
      for (const g of groups) {
        if (live?.has(g.key)) continue;
        const old = f.marks[g.key];
        const offer = args.inbox ? waitingPath(old) : undefined;
        const draft = offer && readDraft(offer);
        if (args.inbox) {
          if (verdict === "clear" && old?.verdict !== "dismissed") throw new Error("only a dismissal can be undone from the inbox");
          if (verdict === "saved" && (!draft || offer === args.target)) throw new Error("save the waiting draft to its approved destination before marking it saved");
          if (verdict === "dismissed" && old && !offer) throw new Error("the group was already answered");
        }
        if (old?.verdict === "offered" && old.target && old.target !== args.target) answered.push(old.target);
        if (old?.fix) answered.push(old.fix);
        if (verdict === "clear") delete f.marks[g.key];
        else if (args.inbox && verdict === "dismissed" && old?.fix) {
          recorded = "saved";
          f.marks[g.key] = { verdict: recorded, at, target: old.target, via: "offer", kind: "rule" };
        } else f.marks[g.key] = { verdict, at, ...(filed ? { target: args.target } : {}), ...(draft ? { via: "offer", kind: draft.kind } : {}) };
        marked.push(g.lead);
      }
      if (args.id === undefined) f.setup ??= at;
    });
    for (const draft of answered) dropUnclaimedDraft(draft);
    const counted = liveMarks(file);
    return { marked, verdict: recorded, marks: counted.size, marks_file: marksPath(), ...beamOf(now.found.groups, counted) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export type RepeatsOfferArgs = { id: number; kind: string; name: string; text: string };

export async function repeatsOfferTool(backend: SqliteBackend, args: RepeatsOfferArgs, mode: ReadMode = {}): Promise<Marked> {
  const held = await repeatsFile(backend, args.id, mode);
  if ("error" in held) return held;
  if (held.verdict === "saved" && held.file && args.kind === "rule" && savePath("rule", args.name) === held.file) return offerFix(args, held.file, held.key!);
  if (held.verdict && held.verdict !== "offered") return { error: `the group of id ${args.id} is ${held.verdict} already, and an offer never replaces a verdict` };
  let draft: string;
  try { draft = keepDraft(args.kind, args.name, args.text); } catch (e) { return { error: (e as Error).message }; }
  const res = await repeatsMarkTool(backend, { id: args.id, verdict: "offered", target: draft }, mode);
  return "error" in res ? res : { ...res, file: draft };
}

function offerFix(args: RepeatsOfferArgs, rule: string, key: string): Marked {
  try {
    const draft = keepDraft("rule", args.name, args.text, undefined, rule);
    const file = editMarks((f) => { const m = f.marks[key]; if (m?.verdict === "saved") m.fix = draft; });
    if (file.marks[key]?.fix !== draft) { dropDraft(draft); return { error: "the saved rule's verdict changed meanwhile, so no fix is offered" }; }
    return { marked: [args.id], verdict: "saved", marks: liveMarks(file).size, marks_file: marksPath(), file: draft };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function repeatsSaveTool(backend: SqliteBackend, args: { id: number }, mode: ReadMode = {}): Promise<Marked> {
  const now = await repeatsNow(backend, mode);
  if ("error" in now) return now;
  const group = now.found.groups.find((g) => g.members.some((m) => m.id === args.id));
  if (!group) return { error: `id ${args.id} is in no group; memory_repeats lists them` };
  const res = answerOffer(group.key, "save");
  if ("error" in res) return { error: `no draft waits for the group of id ${args.id}: ${res.error}` };
  return { marked: [group.lead], verdict: "saved", marks: res.marks, marks_file: res.marks_file, file: res.file, ...beamOf(now.found.groups) };
}

function beamOf(groups: Group[], marks?: ReadonlyMap<string, RepeatMark>): { beam?: string } {
  let beam: string;
  try { beam = writeBeam(groups, marks ?? liveMarks(readMarks())); } catch (e) { beam = `The repeats rules file was not rewritten: ${(e as Error).message}`; }
  return beam ? { beam } : {};
}

export async function repeatsBeamTool(backend: SqliteBackend, mode: ReadMode = {}): Promise<{ beam: string } | { error: string }> {
  const now = await repeatsNow(backend, mode);
  if ("error" in now) return now;
  return { beam: beamOf(now.found.groups).beam ?? "" };
}

export type PoolReply = { candidates: PoolGroup[]; have: { kind: string; name: string; about: string }[]; beam?: string } | { error: string };

export async function repeatsPoolTool(backend: SqliteBackend, before?: string, mode: ReadMode = {}, places: Place[] = savedPlaces(process.cwd()), lim = POOL): Promise<PoolReply> {
  const now = await repeatsNow(backend, mode, !mode.private);
  if ("error" in now) return now;
  if (!now.setup) return { error: "new repeats have no start yet; repeats due records it" };
  const pool = offerPool(backend, now.gate, now.found, now.marks, lim);
  const grew = !before || pool.some((g) => g.last_at > before);
  const have = savedRows(places, [], now.marks).filter((r) => r.kind !== "note").map((r) => ({ kind: r.kind, name: r.name, about: label(r.path) }));
  return { candidates: grew ? pool : [], have, ...beamOf(now.found.groups, now.marks) };
}

export async function repeatsFile(backend: SqliteBackend, id: number, mode: ReadMode = {}): Promise<{ file?: string; verdict?: Verdict; fix?: string; key?: string } | { error: string }> {
  const now = await repeatsNow(backend, mode);
  if ("error" in now) return now;
  const group = now.found.groups.find((g) => g.members.some((m) => m.id === id));
  if (!group) return { error: `id ${id} is in no group; memory_repeats lists them` };
  const mark = now.marks.get(group.key);
  return { file: mark?.target, verdict: mark?.verdict, fix: mark?.fix, key: group.key };
}

export async function savedTool(backend: SqliteBackend, mode: ReadMode = {}, places: Place[] = savedPlaces(process.cwd())): Promise<SavedReply> {
  let marks: Map<string, RepeatMark>;
  try { marks = liveMarks(readMarks()); } catch (e) { return { error: (e as Error).message }; }
  const described = (rows: SavedRow[]) => rows.map((r) => ({ ...r, about: label(r.path) }));
  if (![...marks.values()].some((m) => m.verdict === "saved" || m.verdict === "offered")) return { rows: described(savedRows(places, [], marks)), waiting: [] };
  const now = await repeatsNow(backend, mode);
  if ("error" in now) return now;
  return { rows: described(savedRows(places, now.found.groups, now.marks)), waiting: waitingGroups(backend, now) };
}

export function savedOpenTool(path: string, places: Place[] = savedPlaces(process.cwd())): { opened: string } | { error: string } {
  try {
    const row = savedRows(places, [], liveMarks(readMarks())).find((r) => samePath(r.path) === samePath(path));
    return row ? { opened: row.path } : { error: `${path} is no file in the saved list` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function savedMoveTool(backend: SqliteBackend, path: string, off: boolean, mode: ReadMode = {}, places: Place[] = savedPlaces(process.cwd())): Promise<{ moved: string; to: string; beam?: string } | { error: string }> {
  try {
    readMarks();
    const res = moveSaved(places, path, off);
    if ("error" in res) return res;
    const keys = Object.entries(readMarks().marks).filter(([, m]) => m.verdict === "saved" && m.target && samePath(m.target) === samePath(res.moved)).map(([key]) => key);
    if (!keys.length) return res;
    editMarks((f) => { for (const key of keys) { const m = f.marks[key]; m.target = res.to; if (off) m.off = true; else delete m.off; } });
    const now = await repeatsNow(backend, mode);
    return { ...res, ...("error" in now ? {} : { beam: writeBeam(now.found.groups, now.marks) }) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function savedRemoveTool(backend: SqliteBackend, path: string, mode: ReadMode = {}, places: Place[] = savedPlaces(process.cwd())): Promise<{ removed: string; cleared: number; beam?: string } | { error: string }> {
  try {
    const marks = readMarks().marks;
    const res = removeSaved(places, path);
    if ("error" in res) return res;
    const keys = Object.entries(marks).filter(([, m]) => m.verdict === "saved" && m.target && samePath(m.target) === samePath(res.removed)).map(([key]) => key);
    if (!keys.length) return { removed: res.removed, cleared: 0 };
    editMarks((f) => { for (const key of keys) delete f.marks[key]; });
    const now = await repeatsNow(backend, mode);
    return { removed: res.removed, cleared: keys.length, ...("error" in now ? {} : { beam: writeBeam(now.found.groups, now.marks) }) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
