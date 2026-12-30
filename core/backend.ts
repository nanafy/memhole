import { win32 } from "node:path";
import { randomUUID } from "node:crypto";
import { EMBED_DIM, FIRST_INDEX, openDb, hasAgentShape, type Database_ } from "./db.ts";
import { chatKey, isHelperFile, mainFile } from "./chat-key.ts";
import { getConfig } from "./config.ts";
import { IN_CALL } from "./markers.mjs";
import { denseKnnFast, windowClauses } from "./dense-fast.ts";
import { rankExchanges } from "./exchanges.ts";
import { ALL_LANES, CONVERSATION_LANE, isLaneSource, laneOf, type LaneSource } from "./lanes.ts";
import { bestSentences, docsOf, fillSentences, sentenceKnn, sentencesReady } from "./sentences.ts";
import { startedBy, startedChats } from "./started.mjs";
import { respaceKeywords, spaced } from "./unspaced.ts";
import { syncScope, syncs, type SyncScope } from "./sync-rows.ts";
import type { Gate, SearchGate } from "./visibility.ts";
import { valuesOf, folderFilter, visibleProjects, type folderRule } from "./index-values.mjs";
import { MIRROR_SOURCES as MIRROR } from "./names.mjs";
import type { Row } from "./readers/types.ts";

export type Filters = {
  source?: string; projectKeys?: string[]; agent?: string;
  excludeProjects?: string[];
  since?: string; until?: string;
  gate?: Pick<SearchGate, "visible" | "hidden" | "folders">;
};
export type DocMeta = { id: number; hash: string; project: string; session_id: string | null; ts: string | null };
export type MarkerRow = { session_id: string | null; path: string; ts: string | null; text: string };

export type DocRow = { id: number; source: string; project: string; role: string | null; path: string; ts: string | null; text: string; agent: string; machine: string | null };
export type ZoomRow = { id: number; session_id: string | null; role: string | null; ts: string | null; path: string; text: string; kind: string };
export type TurnRow = { id: number; role: string | null; ts: string | null; text: string };
export type IndexRow = { id: number; ts: string | null; source: string; text: string };
export type WriteRow = {
  folder?: Row["folder"];
  source: string; project: string; session_id: string | null; role: string | null;
  ts: string | null; path: string; text: string; hash: string; kind: string; agent: string;
  tool?: string | null;
  key?: string | null;
};
export type RemovalRow = { id: number; source: string; project: string; agent: string; path: string; hash: string; session_id: string | null; role: string | null; ts: string | null; text: string; key: string | null; kind: string; tool: string | null };
export type OutboxRow = { seq: number; opid: string | null; op: "put" | "del" | "rule"; hash: string | null; body: string | null };
export type OwnRow = {
  hash: string; key: string | null; source: string; project: string; session_id: string | null; role: string | null;
  ts: string | null; path: string; text: string; kind: string; agent: string; tool: string | null;
};
export type ToolDoc = { id: number; tool: string; text: string; project: string; source: string; agent: string };
export type BacklogRow = { id: number; text: string; project: string; source: string; agent: string };
export type PulledChange =
  | { op: "put"; hash: string; key: string | null; machine: string | null; row: Omit<OwnRow, "hash" | "key"> }
  | { op: "del"; hash: string; why: "replace" | "rm"; key: string | null; machine: string | null }
  | { op: "retire"; machine: string };
export type TypedRow = { id: number; ts: string; chat: string; text: string; cid: number; hash: string };
export type Passage = { text: string; vec: Float32Array | null };

export const typedChatKey = (path: string, session: string): string => {
  const top = startedChats().get(session)?.by ?? session;
  return top !== session || startedBy(top).length ? top : chatKey(mainFile(path), session);
};

const OWN_USER = `kind = 'conversation' AND role = 'user' AND path NOT LIKE '%/subagents/%agent-%.jsonl'
  AND text NOT LIKE '<%' AND text NOT LIKE '[%' AND text NOT LIKE 'Caveat%' AND text NOT LIKE 'This session is being continued%'`;

export { chatKey, isHelperFile, mainFile };

export type Counts = {
  total: number; searchable: number; chunks: number;
  byKind: { kind: string; n: number; chars: number }[];
  bySource: { source: string; n: number }[];
};

const laneTables = (f: Filters) => laneOf(f.source);

const MIRROR_SOURCES = `(${MIRROR.map((s) => `'${s}'`).join(", ")})`;
const OWN_OR_TURN = `(machine IS NULL OR source NOT IN ${MIRROR_SOURCES})`;

export type PurgeWhy = "replace" | "rm" | "local";

export type Backend = SqliteBackend;

const LAST_ID = "last_doc_id";
const INSERT_DOC = `INSERT INTO docs(id,source,project,session_id,role,ts,path,hash,text,kind,agent,tool,key,machine,folder)
  VALUES (1 + max(IFNULL((SELECT max(id) FROM docs), 0), IFNULL((SELECT CAST(value AS INTEGER) FROM meta WHERE key = '${LAST_ID}'), 0)),
    @source,@project,@session_id,@role,@ts,@path,@hash,@text,@kind,@agent,@tool,@key,@machine,@folder)`;

export class SqliteBackend {
  constructor(private db: Database_) {}

  private filterClause(f: Filters): { clauses: string[]; args: unknown[] } {
    const clauses: string[] = [];
    const args: unknown[] = [];
    if (f.projectKeys?.length) {
      clauses.push(`project IN (${f.projectKeys.map(() => "?").join(",")})`);
      args.push(...f.projectKeys);
    }
    if (f.excludeProjects?.length) {
      clauses.push(`project NOT IN (${f.excludeProjects.map(() => "?").join(",")})`);
      args.push(...f.excludeProjects);
    }
    if (f.source && !isLaneSource(f.source)) { clauses.push("source = ?"); args.push(f.source); }
    if (f.agent && hasAgentShape(this.db)) { clauses.push("agent = ?"); args.push(f.agent); }
    const window = windowClauses(f);
    clauses.push(...window.clauses); args.push(...window.args);
    const conditions = clauses.map((c) => "d." + c);
    if (f.gate?.folders) { conditions.push(f.gate.folders.sql); args.push(...f.gate.folders.args); }
    return { clauses: conditions, args };
  }

  private legacyAgentMiss(f: Filters): boolean {
    return !!f.agent && f.agent !== "claude" && !hasAgentShape(this.db);
  }

  denseKnn(qvec: Float32Array, k: number, f: Filters): number[] {
    if (this.legacyAgentMiss(f)) return [];
    const { vec } = laneTables(f);
    if (isLaneSource(f.source) && !this.hasLaneChunks(vec)) return [];
    return denseKnnFast(this.db, vec, qvec, k, f);
  }

  hasSentences(f: Filters = {}): boolean {
    return !isLaneSource(f.source) && sentencesReady(this.db);
  }

  sentenceKnn(qvec: Float32Array, k: number, f: Filters): number[] {
    return sentenceKnn(this.db, qvec, k, f);
  }

  rankExchanges(...args: Parameters<typeof rankExchanges> extends [unknown, ...infer R] ? R : never): ReturnType<typeof rankExchanges> {
    return rankExchanges(this.db, ...args);
  }

  bestSentences(...args: Parameters<typeof bestSentences> extends [unknown, ...infer R] ? R : never): ReturnType<typeof bestSentences> {
    return bestSentences(this.db, ...args);
  }

  respaceKeywords(log: (s: string) => void): number { return respaceKeywords(this.db, log); }

  fillSentences(...args: Parameters<typeof fillSentences> extends [unknown, ...infer R] ? R : never): Promise<number> {
    return fillSentences(this.db, ...args);
  }

  private hasLaneChunks(vec: string): boolean {
    return this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(`${vec}_chunks`) !== undefined;
  }

  bm25(matchQuery: string, k: number, f: Filters): number[] {
    if (this.legacyAgentMiss(f)) return [];
    const { clauses, args } = this.filterClause(f);
    const { fts } = laneTables(f);
    const stmt = clauses.length
      ? `SELECT ${fts}.rowid AS cid FROM ${fts} JOIN chunks c ON c.id = ${fts}.rowid JOIN docs d ON d.id = c.doc_id
            WHERE ${fts} MATCH ? AND ${clauses.join(" AND ")}
            ORDER BY bm25(${fts}) LIMIT ?`
      : `SELECT ${fts}.rowid AS cid FROM ${fts} WHERE ${fts} MATCH ? ORDER BY bm25(${fts}) LIMIT ?`;
    try {
      return (this.db.prepare(stmt).all(matchQuery, ...args, k) as { cid: number }[]).map((r) => r.cid);
    } catch {
      return [];
    }
  }

  phraseDocs(words: string[]): number[] {
    if (!this.phraseQueries) {
      this.phraseQueries = [];
      for (const l of ALL_LANES) {
        try { this.phraseQueries.push(this.db.prepare(`SELECT DISTINCT c.doc_id FROM ${l.fts} JOIN chunks c ON c.id = ${l.fts}.rowid WHERE ${l.fts} MATCH ?`).pluck()); }
        catch {  }
      }
    }
    const run = words.join(" "), phrase = [...new Set([spaced(run), run])].map((p) => `"${p}"`).join(" OR "), out = new Set<number>();
    for (const q of this.phraseQueries) for (const id of q.all(phrase) as number[]) out.add(id);
    return [...out];
  }
  private phraseQueries?: ReturnType<Database_["prepare"]>[];

  chunkDocs(cids: number[]): Map<number, number> {
    if (!cids.length) return new Map();
    const rows = this.db
      .prepare(`SELECT id, doc_id FROM chunks WHERE id IN (${cids.map(() => "?").join(",")})`)
      .all(...cids) as { id: number; doc_id: number }[];
    return new Map(rows.map((r) => [r.id, r.doc_id]));
  }

  chunkTexts(cids: number[]): Map<number, string> {
    if (!cids.length) return new Map();
    const rows = this.db
      .prepare(`SELECT id, text FROM chunks WHERE id IN (${cids.map(() => "?").join(",")})`)
      .all(...cids) as { id: number; text: string }[];
    return new Map(rows.map((r) => [r.id, r.text]));
  }

  hydrateDocs(ids: number[], ownUserOnly = false): Map<number, DocRow> {
    const m = new Map<number, DocRow>();
    if (!ids.length) return m;
    if (ownUserOnly) {
      const started = startedChats();
      ids = this.docMeta(ids).filter((d) => !d.session_id || !started.has(d.session_id)).map((d) => d.id);
      if (!ids.length) return m;
    }
    const agent = hasAgentShape(this.db) ? "agent" : "'claude' AS agent";
    const rows = this.db
      .prepare(`SELECT id, source, project, role, path, ts, text, ${agent}, ${this.machineColumn()} FROM docs
        WHERE id IN (${ids.map(() => "?").join(",")})${ownUserOnly ? " AND " + OWN_USER : ""}`)
      .all(...ids) as DocRow[];
    for (const r of rows) m.set(r.id, r);
    return m;
  }

  private hasMachine?: boolean;
  private machineColumn(): string {
    this.hasMachine ??= (this.db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).some((c) => c.name === "machine");
    return this.hasMachine ? "machine" : "NULL AS machine";
  }

  private hasKey?: boolean;
  private byChat?: string;
  private twins(column: "id" | "hash", values: Iterable<number | string>): number[] {
    const named = JSON.stringify([...values]);
    this.hasKey ??= (this.db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).some((c) => c.name === "key");
    if (!this.hasKey || named === "[]") return [];
    this.byChat ??= this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='index' AND name='docs_session'").get() ? "INDEXED BY docs_session" : "";
    return this.db.prepare(`WITH a AS MATERIALIZED (SELECT id, session_id, path, key, tool FROM docs WHERE ${column} IN (SELECT value FROM json_each(?)) AND key IS NOT NULL)
      SELECT b.id FROM (SELECT DISTINCT session_id FROM a) s CROSS JOIN docs b ${this.byChat} ON b.session_id IS s.session_id
      CROSS JOIN a ON a.session_id IS b.session_id AND a.key = b.key AND a.id <> b.id AND (b.session_id IS NOT NULL OR a.path = b.path) AND (a.tool = '${IN_CALL}' OR b.tool = '${IN_CALL}')`).pluck().all(named) as number[];
  }

  withTwins(ids: number[]): number[] {
    return [...new Set([...ids, ...this.twins("id", ids)])];
  }

  twinsOfHashes(hashes: Iterable<string>): Set<number> {
    return new Set(this.twins("hash", hashes));
  }

  docHashes(ids: number[]): Map<number, string> {
    if (!ids.length) return new Map();
    const rows = this.db
      .prepare(`SELECT id, hash FROM docs WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY id`)
      .all(...ids) as { id: number; hash: string }[];
    return new Map(rows.map((r) => [r.id, r.hash]));
  }

  ownDocs(ids: number[]): Set<number> {
    if (!ids.length) return new Set();
    const rows = this.db
      .prepare(`SELECT id, ${this.machineColumn()} FROM docs WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as { id: number; machine: string | null }[];
    return new Set(rows.filter((r) => r.machine === null).map((r) => r.id));
  }

  machineNames(): Map<string, string> {
    try {
      return new Map(Object.entries(JSON.parse(this.syncMeta("sync_machines") ?? "{}") as Record<string, string>));
    } catch {
      return new Map();
    }
  }

  docMeta(ids: number[], folders?: Gate["folders"]): DocMeta[] {
    const out: DocMeta[] = [];
    for (let i = 0; i < ids.length; i += 900) {
      const part = ids.slice(i, i + 900);
      const rows = this.db.prepare(`SELECT id, hash, project, session_id, ts${folders ? ", " + folders.column : ""} FROM docs WHERE id IN (${part.map(() => "?").join(",")})`).all(...part) as (DocMeta & { folder?: number | null })[];
      out.push(...(folders ? rows.filter((r) => folders.admits(r.project, r.folder)) : rows));
    }
    return out;
  }

  docsOf(sessions: Parameters<typeof docsOf>[1]): number[] {
    return docsOf(this.db, sessions);
  }

  docsWithHash(hashes: Iterable<string>): number[] {
    const ids = this.db.prepare("SELECT id FROM docs WHERE hash = ?").pluck();
    return [...hashes].flatMap((h) => ids.all(h) as number[]);
  }

  markerRows(suffix: string): MarkerRow[] {
    const names = valuesOf(this.db, "tool").filter((t) => t.endsWith(suffix));
    if (!names.length) return [];
    return this.db
      .prepare(`SELECT session_id, path, ts, text FROM docs WHERE tool IN (${names.map(() => "?").join(",")}) ORDER BY ts, id`)
      .all(...names) as MarkerRow[];
  }

  lastUserTs(path: string, session: string, ts: string): string | null {
    const last = (where: string, ...keys: string[]) => (this.db
      .prepare(`SELECT max(ts) AS ts FROM docs WHERE ${where} AND role = 'user' AND kind = 'conversation' AND tool IS NULL AND ts <= ?`)
      .get(...keys, ts) as { ts: string | null }).ts;
    return last("path = ? AND session_id = ?", path, session) ?? last("session_id = ?", session);
  }

  maxDocId(): number {
    return (this.db.prepare("SELECT max(id) AS m FROM docs").get() as { m: number | null }).m ?? 0;
  }

  typed(folders?: Gate["folders"]): TypedRow[] {
    const started = startedChats();
    return (this.db.prepare(`
      WITH u AS (SELECT id, ts, COALESCE(session_id, path) AS chat, project, text, hash FROM docs d WHERE ${OWN_USER} AND ts IS NOT NULL${folders ? " AND " + folders.sql : ""})
      SELECT u.id, u.ts, u.chat, u.text, u.hash, MIN(c.id) AS cid FROM u JOIN chunks c ON c.doc_id = u.id
      GROUP BY u.id ORDER BY u.id`).all(...(folders?.args ?? [])) as TypedRow[]).filter((r) => !started.has(r.chat));
  }

  passageVectors(cids: number[]): Float32Array {
    const vec = this.db.prepare("SELECT embedding FROM vec WHERE rowid = ?").pluck();
    const out = new Float32Array(cids.length * EMBED_DIM);
    cids.forEach((cid, i) => { const b = vec.get(cid) as Buffer | undefined; if (b) out.set(new Float32Array(b.buffer, b.byteOffset, EMBED_DIM), i * EMBED_DIM); });
    return out;
  }

  docPassages(docIds: number[]): Map<number, Passage[]> {
    const out = new Map<number, Passage[]>();
    if (docIds.length === 0) return out;
    const rows = this.db.prepare(`SELECT id, doc_id, text FROM chunks WHERE doc_id IN (${docIds.map(() => "?").join(",")}) ORDER BY id`)
      .all(...docIds) as { id: number; doc_id: number; text: string }[];
    const lanes = ALL_LANES.filter((l) => this.hasLaneChunks(l.vec)).map((l) => this.db.prepare(`SELECT embedding FROM ${l.vec} WHERE rowid = ?`).pluck());
    for (const r of rows) {
      let b: Buffer | undefined;
      for (const lane of lanes) if ((b = lane.get(r.id) as Buffer | undefined)) break;
      const list = out.get(r.doc_id) ?? [];
      list.push({ text: r.text, vec: b ? new Float32Array(b.buffer, b.byteOffset, EMBED_DIM) : null });
      out.set(r.doc_id, list);
    }
    return out;
  }

  getDoc(id: number): ZoomRow | undefined {
    return this.db.prepare("SELECT id, session_id, role, ts, path, text, kind FROM docs WHERE id = ?").get(id) as ZoomRow | undefined;
  }

  sessionSeq(path: string, sessionId: string, withTools: boolean, chatOnly = false): { id: number; ts: string }[] {
    const rows = this.db
      .prepare("SELECT id, ts, path FROM docs WHERE session_id = ? AND ts IS NOT NULL AND kind <> 'refusal' AND (? OR kind <> 'tool')" +
        (chatOnly ? " AND kind = 'conversation' AND source = 'transcript'" : "") + " ORDER BY ts, id")
      .all(sessionId, withTools ? 1 : 0) as { id: number; ts: string; path: string }[];
    const own = chatKey(path, sessionId);
    return rows.filter((r) => chatKey(r.path, sessionId) === own).map(({ id, ts }) => ({ id, ts }));
  }

  askedBefore(reply: DocRow, f: Filters): number[] {
    const session = this.docMeta([reply.id])[0]?.session_id, chat = chatKey(reply.path, session), { clauses, args } = this.filterClause(f);
    const said = this.db.prepare("SELECT id, path FROM docs WHERE session_id = ? AND role = 'user' AND kind = 'conversation' AND (ts, id) < (?, ?) ORDER BY ts DESC, id DESC");
    for (const r of said.iterate(session, reply.ts, reply.id) as Iterable<{ id: number; path: string }>) if (chatKey(r.path, session) === chat) {
      const left = this.db.prepare(`SELECT 1 FROM docs d WHERE ${["d.id = ?", ...clauses].join(" AND ")}`).get(r.id, ...args);
      return left && (!f.gate || f.gate.visible([r.id]).has(r.id)) ? [r.id] : [];
    }
    return [];
  }

  sessionTurns(sessionId: string): { id: number; ts: string }[] {
    return this.db.prepare("SELECT id, ts FROM docs WHERE session_id = ? AND ts IS NOT NULL AND kind = 'conversation' AND path NOT LIKE '%/subagents/%agent-%.jsonl' ORDER BY ts, id")
      .all(sessionId) as { id: number; ts: string }[];
  }

  typedInChat(path: string, sessionId: string): { id: number; ts: string }[] {
    const session = startedChats().get(sessionId)?.by ?? sessionId;
    const whole = startedBy(session).length > 0, own = chatKey(mainFile(path), session);
    return (this.db.prepare(`SELECT id, ts, path FROM docs WHERE session_id = ? AND ts IS NOT NULL AND ${OWN_USER} ORDER BY ts, id`)
      .all(session) as { id: number; ts: string; path: string }[])
      .filter((r) => whole || chatKey(r.path, session) === own).map(({ id, ts }) => ({ id, ts }));
  }

  sessionTimeline(sessionId: string): { id: number; role: string | null; kind: string; ts: string | null; text: string }[] {
    return this.db
      .prepare("SELECT id, role, kind, ts, text FROM docs WHERE session_id = ? AND kind IN ('conversation', 'refusal') ORDER BY ts, id")
      .all(sessionId) as { id: number; role: string | null; kind: string; ts: string | null; text: string }[];
  }

  archiveRefusals(ids: number[]): number {
    if (!ids.length) return 0;
    const upd = this.db.prepare("UPDATE docs SET kind = 'refusal' WHERE id = ? AND kind = 'conversation'");
    const selChunkIds = this.db.prepare("SELECT id FROM chunks WHERE doc_id = ?");
    const delChunk = this.db.prepare("DELETE FROM chunks WHERE id = ?");
    const unwait = this.db.prepare("DELETE FROM sync_backlog WHERE id = ?");
    const dels = ALL_LANES.filter((l) => this.hasLaneChunks(l.vec)).flatMap((l) => [l.vec, l.fts]).map((t) => this.db.prepare(`DELETE FROM ${t} WHERE rowid = ?`));
    let changed = 0;
    this.db.transaction(() => {
      for (const id of ids) {
        if (upd.run(id).changes === 0) continue;
        changed++;
        for (const { id: cid } of selChunkIds.all(id) as { id: number }[]) {
          for (const del of dels) del.run(BigInt(cid));
          delChunk.run(cid);
        }
        unwait.run(id);
      }
    })();
    return changed;
  }

  refusalDocs(ids: number[]): { id: number; text: string; project: string; source: string; agent: string }[] {
    const get = this.db.prepare("SELECT id, text, project, source, agent FROM docs WHERE id = ? AND kind = 'refusal'");
    return ids.flatMap((id) => (get.get(id) as { id: number; text: string; project: string; source: string; agent: string } | undefined) ?? []);
  }

  restoreRefusals(rows: { id: number; project: string; source: string; agent: string }[], perRowChunks: string[][], vecs: number[][]): void {
    const upd = this.db.prepare("UPDATE docs SET kind = 'conversation' WHERE id = ? AND kind = 'refusal'");
    this.db.transaction(() => {
      for (const r of rows) if (upd.run(r.id).changes === 0) throw new Error(`#${r.id} is no longer archived`);
      this.addChunks(rows, perRowChunks, vecs);
    })();
  }

  hydrateTurn(id: number): TurnRow | undefined {
    return this.db.prepare("SELECT id, role, ts, text FROM docs WHERE id = ?").get(id) as TurnRow | undefined;
  }

  indexDiscussion(keys: string[], like: string, limit: number, snippet: number, folders?: Gate["folders"]): { total: number; rows: IndexRow[] } {
    const ph = keys.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT id, ts, source, substr(text, 1, ${snippet}) AS text, COUNT(*) OVER () AS total FROM docs d
          WHERE project IN (${ph})${folders ? " AND " + folders.sql : ""} AND +kind = 'conversation' AND source <> 'document' AND text LIKE ? ESCAPE '\\'
          ORDER BY ts IS NULL, ts ASC LIMIT ?`,
      )
      .all(...keys, ...(folders?.args ?? []), like, limit) as (IndexRow & { total: number })[];
    return { total: rows[0]?.total ?? 0, rows: rows.map(({ total, ...r }) => r) };
  }

  private hashStmt?: ReturnType<Database_["prepare"]>;
  hasHash(hash: string): boolean {
    this.hashStmt ??= this.db.prepare("SELECT 1 FROM docs WHERE hash = ? LIMIT 1");
    return this.hashStmt.get(hash) !== undefined;
  }

  private tombStmt?: ReturnType<Database_["prepare"]>;
  isTombed(hash: string): boolean {
    this.tombStmt ??= this.db.prepare("SELECT 1 FROM sync_tomb WHERE hash = ?");
    return this.tombStmt.get(hash) !== undefined;
  }

  private syncOn(): boolean {
    return this.db.prepare("SELECT 1 FROM meta WHERE key = 'sync_machine'").get() !== undefined;
  }

  private folderIds() {
    const ids = new Map<string, number>();
    const get = this.db.prepare("SELECT id FROM folders WHERE project=? AND paths=?").pluck();
    const add = this.db.prepare("INSERT INTO folders(project,paths) VALUES (?,?)");
    return (project: string, folder: Row["folder"]) => {
      if (!folder) return null;
      const paths = [...new Set((Array.isArray(folder) ? folder : [folder]).filter((p) => typeof p === "string" && win32.isAbsolute(p)))];
      if (folder.length && !paths.length) return null;
      const value = JSON.stringify(paths), key = project + "\n" + value;
      if (!ids.has(key)) ids.set(key, Number(get.get(project, value) ?? add.run(project, value).lastInsertRowid));
      return ids.get(key)!;
    };
  }

  writeRows(rows: WriteRow[], perRowChunks: string[][], vecs: number[][], opts: { queue?: boolean; machine?: string | null } = {}): void {
    const insDoc = this.db.prepare(INSERT_DOC), folderId = this.folderIds();
    const insOut = this.db.prepare("INSERT OR IGNORE INTO sync_out(op, hash) VALUES ('put', ?)");
    const gone = this.db.prepare("SELECT 1 FROM forgotten WHERE session = ?").pluck();
    this.db.transaction(() => {
      let at = 0;
      const kept: { row: WriteRow; chunks: string[]; vecs: number[][] }[] = [];
      rows.forEach((row, i) => {
        const chunks = perRowChunks[i], own = vecs.slice(at, (at += chunks.length));
        if (!(row.session_id && gone.get(row.session_id))) kept.push({ row, chunks, vecs: own });
      });
      const scope = opts.queue && this.syncOn() ? syncScope() : null;
      const add = this.chunkInserter(kept.flatMap((k) => k.vecs));
      for (const { row: r, chunks } of kept) {
        add(insDoc.run({ ...r, folder: opts.machine ? null : folderId(r.project, r.folder), tool: r.tool ?? null, key: r.key ?? null, machine: opts.machine ?? null }).lastInsertRowid, r, chunks);
        if (scope && syncs(r, scope)) insOut.run(r.hash);
      }
    }).immediate();
  }

  publishFolderFills(): void {
    this.db.exec("UPDATE OR REPLACE meta SET key='place_revision' WHERE key='places_filled'");
  }

  private placesChanged(): void { this.setSyncMeta("place_revision", randomUUID()); }

  fillKeys(rows: Row[]): void {
    if (!rows.length) return;
    const folderId = this.folderIds();
    const missing = this.db.prepare(`SELECT id, project, folder FROM docs WHERE hash=@hash AND machine IS NULL AND +session_id IS @session_id
      AND (coalesce(session_id, '?') <> '?' OR path = @path)
      AND ((key IS NULL AND @key IS NOT NULL) OR (folder IS NULL AND @hasFolder))`);
    const set = this.db.prepare("UPDATE docs SET key=coalesce(key,?), folder=coalesce(folder,?) WHERE id=?");
    this.db.transaction(() => {
      let changed = false;
      for (const r of rows) {
        const key = r.key ?? null;
        for (const m of missing.all({ hash: r.hash, path: r.path, session_id: r.session_id, key, hasFolder: +!!r.folder }) as { id: number; project: string; folder: number | null }[]) {
          const place = m.folder ?? folderId(m.project, r.folder);
          if (place || key) set.run(key, place, m.id);
          if (place && !m.folder) changed = true;
        }
      }
      if (changed) this.db.prepare("INSERT OR IGNORE INTO meta(key,value) VALUES ('places_filled',?)").run(randomUUID());
    }).immediate();
  }

  purgeTombed(): number {
    const ids = this.db.prepare("SELECT id FROM docs WHERE hash IN (SELECT hash FROM sync_tomb)").pluck().all() as number[];
    this.purgeDocs(ids, "local");
    return ids.length;
  }

  recordRemoval(rows: { id: number; key: string | null }[], scrub: { key: string; file: string }[]): void {
    const sel = this.db.prepare("SELECT hash, key FROM docs WHERE id = ?");
    const tomb = this.db.prepare("INSERT INTO sync_tomb(hash, key) VALUES (?, ?) ON CONFLICT(hash) DO UPDATE SET key = COALESCE(sync_tomb.key, excluded.key)");
    const out = this.db.prepare("INSERT INTO sync_out(op, hash, body) VALUES ('del', ?, ?)");
    const wait = this.db.prepare("INSERT OR IGNORE INTO sync_scrub(key, file) VALUES (?, ?)");
    this.db.transaction(() => {
      const syncing = this.syncOn();
      for (const r of rows) {
        const row = sel.get(r.id) as { hash: string; key: string | null } | undefined;
        if (!row) continue;
        const key = r.key ?? row.key;
        tomb.run(row.hash, key);
        if (syncing) out.run(row.hash, JSON.stringify({ why: "rm", key }));
      }
      for (const s of scrub) wait.run(s.key, s.file);
    })();
  }

  scrubsWaiting(): { key: string; file: string }[] {
    return this.db.prepare("SELECT key, file FROM sync_scrub ORDER BY file").all() as { key: string; file: string }[];
  }

  keysWaiting(): Set<string> {
    return new Set(this.db.prepare("SELECT DISTINCT key FROM sync_scrub").pluck().all() as string[]);
  }

  scrubbed(key: string, file: string): void {
    this.db.prepare("DELETE FROM sync_scrub WHERE key = ? AND file = ?").run(key, file);
  }

  scrubsFound(keys: string[], found: { key: string; file: string }[]): void {
    const wait = this.db.prepare("INSERT OR IGNORE INTO sync_scrub(key, file) VALUES (?, ?)");
    const searched = this.db.prepare("DELETE FROM sync_scrub WHERE key = ? AND file = ''");
    this.db.transaction(() => {
      for (const s of found) wait.run(s.key, s.file);
      for (const k of keys) searched.run(k);
    })();
  }

  unchunkedToolRows(): { id: number; tool: string }[] {
    return this.db
      .prepare("SELECT id, tool FROM docs d WHERE kind = 'tool' AND tool IS NOT NULL AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id = d.id) ORDER BY id")
      .all() as { id: number; tool: string }[];
  }

  laneHasPassages(source: LaneSource): boolean {
    try {
      return this.db.prepare(`SELECT 1 FROM ${laneOf(source).fts} LIMIT 1`).get() !== undefined;
    } catch {
      return false;
    }
  }

  toolRowsBefore(ts: string): { id: number; tool: string | null; ts: string }[] {
    return this.db.prepare("SELECT id, tool, ts FROM docs WHERE kind = 'tool' AND ts < ?").all(ts) as { id: number; tool: string | null; ts: string }[];
  }

  toolDocs(ids: number[]): ToolDoc[] {
    if (!ids.length) return [];
    return this.db
      .prepare(`SELECT id, tool, text, project, source, agent FROM docs WHERE kind = 'tool' AND id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as ToolDoc[];
  }

  addChunks(rows: { id: number; project: string; source: string; agent: string }[], perRowChunks: string[][], vecs: number[][]): void {
    this.db.transaction(() => {
      const add = this.chunkInserter(vecs);
      rows.forEach((r, i) => add(r.id, r, perRowChunks[i]));
    })();
  }

  private chunkInserter(vecs: number[][]) {
    const insChunk = this.db.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)");
    const lane = (t: { vec: string; fts: string }) => ({
      vec: this.db.prepare(`INSERT INTO ${t.vec}(rowid, embedding, project, source, agent) VALUES (?, ?, ?, ?, ?)`),
      fts: this.db.prepare(`INSERT INTO ${t.fts}(rowid, text) VALUES (?, ?)`),
    });
    const byTables = new Map<string, ReturnType<typeof lane>>();
    let k = 0;
    return (docId: number | bigint, owner: { project: string; source: string; agent: string }, texts: string[]) => {
      const t = laneOf(owner.source);
      const ins = byTables.get(t.vec) ?? byTables.set(t.vec, lane(t)).get(t.vec)!;
      for (const ctext of texts) {
        const cid = insChunk.run(BigInt(docId), ctext).lastInsertRowid as number | bigint;
        ins.vec.run(BigInt(cid), new Float32Array(vecs[k++]), owner.project, owner.source, owner.agent);
        ins.fts.run(BigInt(cid), spaced(ctext));
      }
    };
  }

  memRowsByPath(path: string, agent: string): { id: number | bigint; hash: string; ts: string | null }[] {
    return this.db.prepare(`SELECT id, hash, ts FROM docs WHERE source IN ${MIRROR_SOURCES} AND path=? AND +agent=? AND machine IS NULL`).all(path, agent) as { id: number | bigint; hash: string; ts: string | null }[];
  }

  setDocTs(id: number | bigint, ts: string): void {
    this.db.prepare("UPDATE docs SET ts=? WHERE id=?").run(ts, id);
  }

  firstIndexPending(): boolean {
    return !!this.db.prepare("SELECT 1 FROM meta WHERE key = ?").get(FIRST_INDEX);
  }

  markFirstIndexDone(): void {
    this.db.prepare("DELETE FROM meta WHERE key = ?").run(FIRST_INDEX);
  }

  fileMarks(): Map<string, string> {
    const rows = this.db.prepare("SELECT path, mark FROM file_marks").all() as { path: string; mark: string }[];
    return new Map(rows.map((r) => [r.path, r.mark]));
  }

  saveFileMarks(marks: Map<string, string>, keep = false): void {
    const ins = this.db.prepare("INSERT OR REPLACE INTO file_marks(path, mark) VALUES (?, ?)");
    this.db.transaction(() => {
      if (!keep) this.db.prepare("DELETE FROM file_marks").run();
      for (const [path, mark] of marks) ins.run(path, mark);
    })();
  }

  allMemRows(): { id: number | bigint; path: string; agent: string }[] {
    return this.db.prepare(`SELECT id, path, agent FROM docs WHERE source IN ${MIRROR_SOURCES} AND machine IS NULL`).all() as { id: number | bigint; path: string; agent: string }[];
  }

  private dropUnusedFolders() {
    this.db.exec("DELETE FROM folders WHERE NOT EXISTS (SELECT 1 FROM docs WHERE folder=folders.id)");
  }

  purgeDocs(ids: (number | bigint)[], why: PurgeWhy, keys: (string | null)[] = []): void {
    const selRow = this.db.prepare("SELECT hash, source, agent, tool, machine, key FROM docs WHERE id=?");
    const selChunkIds = this.db.prepare("SELECT id FROM chunks WHERE doc_id=?");
    const delChunk = this.db.prepare("DELETE FROM chunks WHERE id=?");
    const delDoc = this.db.prepare("DELETE FROM docs WHERE id=?");
    const unwait = this.db.prepare("DELETE FROM sync_backlog WHERE id=?");
    const dels = ALL_LANES.flatMap((l) => [l.vec, l.fts]).map((t) => this.db.prepare(`DELETE FROM ${t} WHERE rowid=?`));
    const tomb = this.db.prepare("INSERT INTO sync_tomb(hash, key) VALUES (?, ?) ON CONFLICT(hash) DO UPDATE SET key = COALESCE(sync_tomb.key, excluded.key)");
    const insOut = this.db.prepare("INSERT INTO sync_out(op, hash, body) VALUES ('del', ?, ?)");
    const lastId = this.db.prepare(`INSERT INTO meta(key, value) SELECT '${LAST_ID}', CAST(max(id) AS TEXT) FROM docs HAVING max(id) IS NOT NULL
      ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(excluded.value AS INTEGER) > CAST(value AS INTEGER)`);
    const tx = this.db.transaction((toPurge: (number | bigint)[]) => {
      lastId.run();
      const scope = why !== "local" && this.syncOn() ? syncScope() : null;
      toPurge.forEach((id, i) => {
        const row = selRow.get(id) as { hash: string; source: string; agent: string; tool: string | null; machine: string | null; key: string | null } | undefined;
        if (!row) return;
        const key = keys[i] ?? row.key;
        if (why === "rm") tomb.run(row.hash, key);
        if (scope && (why === "rm" || (row.machine === null && syncs(row, scope)))) insOut.run(row.hash, JSON.stringify({ why, key }));
        for (const { id: cid } of selChunkIds.all(id) as { id: number }[]) {
          for (const del of dels) del.run(BigInt(cid));
          delChunk.run(cid);
        }
        delDoc.run(id);
        unwait.run(id);
      });
      if (toPurge.length) this.dropUnusedFolders();
    });
    tx(ids);
  }

  sessionRows(session: string): { id: number; hash: string; key: string | null; ts: string | null; tool: string | null }[] {
    return this.db.prepare("SELECT id, hash, key, ts, tool FROM docs WHERE session_id = ?").all(session) as { id: number; hash: string; key: string | null; ts: string | null; tool: string | null }[];
  }

  sessionDocs(session: string): (Row & { id: number })[] {
    return this.db.prepare("SELECT id, source, project, session_id, role, ts, path, text, hash, kind, agent, tool, key FROM docs WHERE session_id = ?").all(session) as (Row & { id: number })[];
  }

  forgottenTable(): string[] {
    return this.db.prepare("SELECT session FROM forgotten").pluck().all() as string[];
  }

  tombChats(chats: { session: string; agent: string | null }[]): void {
    const ins = this.db.prepare("INSERT INTO forgotten(session, agent) VALUES (?, ?) ON CONFLICT(session) DO UPDATE SET agent = COALESCE(forgotten.agent, excluded.agent)");
    this.db.transaction(() => { for (const c of chats) ins.run(c.session, c.agent); })();
  }

  hashesElsewhere(hashes: string[], session: string | string[]): Set<string> {
    const out = new Set<string>();
    const own = typeof session === "string" ? [session] : session;
    const q = this.db.prepare(`SELECT 1 FROM docs WHERE hash = ? AND (session_id IS NULL OR session_id NOT IN (${own.map(() => "?").join(",")})) LIMIT 1`);
    for (const h of hashes) if (q.get(h, ...own)) out.add(h);
    return out;
  }

  forgetRows(tomb: { hash: string; key: string | null }[], purge: number[], move: { id: number; session: string; path: string; project: string }[]): void {
    const ins = this.db.prepare("INSERT INTO sync_tomb(hash, key) VALUES (?, ?) ON CONFLICT(hash) DO NOTHING");
    const out = this.db.prepare("INSERT INTO sync_out(op, hash, body) VALUES ('del', ?, ?)");
    const folderId = this.folderIds();
    const paths = this.db.prepare("SELECT paths FROM folders WHERE id=(SELECT folder FROM docs WHERE id=?)").pluck();
    const mv = this.db.prepare("UPDATE docs SET session_id = ?, path = ?, project = ?, folder = ? WHERE id = ?");
    const chunks = this.db.prepare("SELECT id FROM chunks WHERE doc_id = ?");
    const revise = this.db.prepare("INSERT OR REPLACE INTO sentences(chunk_id, bits, own) SELECT chunk_id, bits, own FROM sentences WHERE chunk_id = ?");
    const vecProject = ALL_LANES.map((l) => this.db.prepare(`UPDATE ${l.vec} SET project = ? WHERE rowid = ?`));
    this.db.transaction(() => {
      const syncing = this.syncOn();
      for (const t of tomb) {
        if (ins.run(t.hash, t.key).changes && syncing) out.run(t.hash, JSON.stringify({ why: "rm", key: t.key }));
      }
      this.purgeDocs(purge, "local");
      for (const m of move) {
        const prior = paths.get(m.id) as string | undefined;
        mv.run(m.session, m.path, m.project, prior ? folderId(m.project, JSON.parse(prior)) : null, m.id);
        for (const { id: cid } of chunks.all(m.id) as { id: number }[]) { for (const v of vecProject) v.run(m.project, BigInt(cid)); revise.run(cid); }
      }
      if (move.length) { this.dropUnusedFolders(); this.placesChanged(); }
    }).immediate();
  }

  optimizeKeywords(): void {
    for (const l of ALL_LANES) this.db.prepare(`INSERT INTO ${l.fts}(${l.fts}) VALUES ('optimize')`).run();
  }

  checkpointTruncate(): boolean {
    const r = this.db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
    return r[0]?.busy === 0;
  }

  syncMeta(key: string): string | null {
    return (this.db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(key) as string | undefined) ?? null;
  }

  setSyncMeta(key: string, value: string | null): void {
    if (value === null) this.db.prepare("DELETE FROM meta WHERE key = ?").run(key);
    else this.db.prepare("INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  outboxWaiting(): Record<string, number> {
    const rows = this.db.prepare("SELECT op, COUNT(*) n FROM sync_out WHERE sent = 0 GROUP BY op").all() as { op: string; n: number }[];
    return Object.fromEntries(rows.map((r) => [r.op, r.n]));
  }

  outboxPending(limit: number): OutboxRow[] {
    return this.db.prepare(`
      SELECT seq, opid, op, hash, body FROM sync_out o WHERE sent = 0
      ORDER BY CASE
        WHEN op = 'rule' THEN 0
        WHEN op = 'put' AND EXISTS (SELECT 1 FROM docs d WHERE d.hash = o.hash AND d.tool LIKE '%memory_private') THEN 1
        WHEN op = 'del' AND opid IS NOT 'again' THEN 2
        WHEN op = 'del' THEN 3
        ELSE 4 END, seq
      LIMIT ?`).all(limit) as OutboxRow[];
  }

  outboxAccepted(seqs: number[]): void {
    const done = this.db.prepare("DELETE FROM sync_out WHERE seq = ? AND op = 'put'");
    const sent = this.db.prepare("UPDATE sync_out SET sent = 1 WHERE seq = ? AND op <> 'put'");
    this.db.transaction(() => { for (const s of seqs) { done.run(s); sent.run(s); } })();
  }

  ownRows(hashes: string[]): OwnRow[] {
    const out: OwnRow[] = [];
    for (let i = 0; i < hashes.length; i += 5000) {
      const part = hashes.slice(i, i + 5000);
      out.push(...(this.db.prepare(
        `SELECT hash, key, source, project, session_id, role, ts, path, text, kind, agent, tool FROM docs WHERE ${OWN_OR_TURN} AND hash IN (${part.map(() => "?").join(", ")}) ORDER BY machine IS NULL DESC`,
      ).all(...part) as OwnRow[]));
    }
    const seen = new Set<string>();
    return out.filter((r) => !seen.has(r.hash) && !!seen.add(r.hash));
  }

  ownOffers(scope: SyncScope, everyMachine = false): { hash: string; mirror: boolean }[] {
    const rows = this.db.prepare(`SELECT hash, source, agent, tool, session_id, ts, source IN ${MIRROR_SOURCES} AS mirror FROM docs WHERE ${everyMachine ? OWN_OR_TURN : "machine IS NULL"}`)
      .all() as { hash: string; source: string; agent: string; tool: string | null; session_id: string | null; ts: string | null; mirror: number }[];
    return rows.filter((r) => syncs(r, scope)).map((r) => ({ hash: r.hash, mirror: !!r.mirror }));
  }

  holdsOwn(hash: string): boolean {
    return this.db.prepare(`SELECT 1 FROM docs WHERE hash = ? AND ${OWN_OR_TURN} LIMIT 1`).get(hash) !== undefined;
  }

  queueRules(list: string, action: "add" | "remove", values: string[], hlc: [number, number]): void {
    if (!values.length || !this.syncOn()) return;
    const ins = this.db.prepare("INSERT INTO sync_out(opid, op, body) VALUES (?, 'rule', ?)");
    this.db.transaction(() => { for (const value of values) ins.run(randomUUID(), JSON.stringify({ list, action, value, hlc })); })();
  }

  queuePuts(hashes: string[]): void {
    const ins = this.db.prepare("INSERT OR IGNORE INTO sync_out(op, hash) VALUES ('put', ?)");
    this.db.transaction(() => { for (const h of hashes) ins.run(h); })();
  }

  adoptMachine(from: string | null, to: string): void {
    this.db.transaction(() => {
      if (this.syncMeta("sync_machine") !== to) this.setSyncMeta("sync_marks_due", to);
      if (from !== null) {
        this.db.prepare("UPDATE docs SET machine = ?, folder = NULL WHERE machine IS NULL").run(from);
        this.db.prepare("UPDATE docs SET machine = NULL WHERE machine = ?").run(to);
        this.dropUnusedFolders();
        this.placesChanged();
      }
      this.setSyncMeta("sync_machine", to);
      this.setSyncMeta("sync_reoffer_due", this.syncMeta("sync_reoffer_due") ?? "now");
    })();
  }

  get file(): string {
    return this.db.name;
  }

  idsOfHashes(hashes: string[]): number[] {
    const byHash = this.db.prepare("SELECT id FROM docs WHERE hash = ?").pluck();
    return hashes.flatMap((h) => byHash.all(h) as number[]);
  }

  applyPulled(changes: PulledChange[], cursor: number): number {
    const parts = syncScope().parts;
    const tombed = this.db.prepare("SELECT 1 FROM sync_tomb WHERE hash = ?");
    const forgotten = this.db.prepare("SELECT 1 FROM forgotten WHERE session = ?");
    const anyRow = this.db.prepare("SELECT 1 FROM docs WHERE hash = ? LIMIT 1");
    const note = this.db.prepare(`SELECT id FROM docs WHERE hash = ? AND machine IS ? AND source IN ${MIRROR_SOURCES}`).pluck();
    const byHash = this.db.prepare("SELECT id, key FROM docs WHERE hash = ?");
    const notesOf = this.db.prepare(`SELECT id FROM docs WHERE machine = ? AND source IN ${MIRROR_SOURCES}`).pluck();
    const insDoc = this.db.prepare(INSERT_DOC);
    const waiting = this.db.prepare("INSERT OR IGNORE INTO sync_backlog(id) VALUES (?)");
    const tomb = this.db.prepare("INSERT INTO sync_tomb(hash, key) VALUES (?, ?) ON CONFLICT(hash) DO UPDATE SET key = COALESCE(sync_tomb.key, excluded.key)");
    const search = this.db.prepare("INSERT OR IGNORE INTO sync_scrub(key, file) VALUES (?, '')");
    const keep = this.db.prepare("INSERT INTO sync_out(op, hash, body, sent) VALUES ('del', ?, ?, 1)");
    let stored = 0;
    this.db.transaction(() => {
      for (const c of changes) {
        if (c.op === "put") {
          if (tombed.get(c.hash) || (c.row.session_id && (forgotten.get(c.row.session_id) || parts?.get(c.row.session_id)?.has(c.hash)))) continue;
          const mirror = c.row.source === "memory" || c.row.source === "document";
          if (mirror ? note.get(c.hash, c.machine) !== undefined : anyRow.get(c.hash)) continue;
          const id = insDoc.run({ ...c.row, folder: null, hash: c.hash, key: c.key, machine: c.machine }).lastInsertRowid;
          if (c.row.kind === "conversation") waiting.run(id);
          stored++;
        } else if (c.op === "del" && c.why === "rm") {
          const fresh = !tombed.get(c.hash);
          const rows = byHash.all(c.hash) as { id: number; key: string | null }[];
          tomb.run(c.hash, c.key);
          if (fresh) keep.run(c.hash, JSON.stringify({ why: "rm", key: c.key }));
          if (fresh) for (const key of new Set([c.key, ...rows.map((r) => r.key)])) if (key) search.run(key);
          this.purgeDocs(this.withTwins(rows.map((r) => r.id)), "local");
        } else if (c.op === "del") {
          this.purgeDocs(note.all(c.hash, c.machine) as number[], "local");
        } else {
          this.purgeDocs(notesOf.all(c.machine) as number[], "local");
        }
      }
      this.setSyncMeta("sync_cursor", String(cursor));
    })();
    return stored;
  }

  backlogRows(limit: number, after = 0): BacklogRow[] {
    return this.db.prepare("SELECT d.id, d.text, d.project, d.source, d.agent FROM sync_backlog b JOIN docs d ON d.id = b.id WHERE b.id > ? ORDER BY b.id LIMIT ?").all(after, limit) as BacklogRow[];
  }

  finishBacklog(rows: BacklogRow[], perRowChunks: string[][], vecs: number[][]): void {
    const del = this.db.prepare("DELETE FROM sync_backlog WHERE id = ?");
    this.db.transaction(() => {
      const add = this.chunkInserter(vecs);
      rows.forEach((r, i) => { add(r.id, r, perRowChunks[i]); del.run(r.id); });
    })();
  }

  pruneBacklog(): number {
    return this.db.prepare(
      `DELETE FROM sync_backlog WHERE NOT EXISTS (SELECT 1 FROM docs d WHERE d.id = sync_backlog.id AND d.kind = 'conversation')
         OR EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id = sync_backlog.id)`,
    ).run().changes;
  }

  backlogCount(): number {
    return this.db.prepare("SELECT COUNT(*) FROM sync_backlog").pluck().get() as number;
  }

  resendKept(): number {
    return this.db.prepare(
      `UPDATE sync_out SET sent = 0, opid = CASE WHEN op = 'del' THEN 'again' ELSE opid END WHERE sent = 1
         AND NOT (op = 'del' AND json_extract(body, '$.why') = 'replace' AND hash IN (SELECT hash FROM docs WHERE machine IS NULL))`,
    ).run().changes;
  }

  removalRows(ids: number[]): RemovalRow[] {
    if (!ids.length) return [];
    const agent = hasAgentShape(this.db) ? "agent" : "'claude' AS agent";
    return this.db
      .prepare(`SELECT id, source, project, ${agent}, path, hash, session_id, role, ts, text, key, kind, tool FROM docs WHERE id IN (${ids.map(() => "?").join(",")})`)
      .all(...ids) as RemovalRow[];
  }

  revision() {
    return this.db.pragma("data_version", { simple: true }) + ":" + this.db.prepare("SELECT total_changes()").pluck().get();
  }

  folderGate(rule: ReturnType<typeof folderRule>) {
    const f = folderFilter(this.db, rule);
    if (!f) return;
    const db = this.db;
    const hidden = () => db.prepare(`SELECT id FROM docs d WHERE NOT (${f.sql})`).pluck().all(...f.args) as number[];
    return { ...f, hidden };
  }

  private names?: { key: string; projects: string[] };
  projects(gate: Gate, wanted?: Set<string>): string[] {
    if (wanted || !gate.cacheKey) return visibleProjects(this.db, gate, wanted);
    const key = gate.cacheKey + this.revision();
    if (this.names?.key !== key) this.names = { key, projects: visibleProjects(this.db, gate) };
    return this.names.projects;
  }

  distinctAgents(): string[] {
    if (!hasAgentShape(this.db)) return ["claude"];
    return valuesOf(this.db, "agent");
  }

  memCountUnder(agent: string, project: string, prefix: string): number {
    if (!hasAgentShape(this.db)) return 0;
    const row = this.db.prepare(`SELECT COUNT(*) AS n FROM docs WHERE source IN ${MIRROR_SOURCES} AND agent=? AND project=? AND substr(path, 1, length(?)) = ?`).get(agent, project, prefix, prefix) as { n: number };
    return row.n;
  }

  total(): number {
    return (this.db.prepare("SELECT COUNT(*) n FROM docs").get() as { n: number }).n;
  }

  sourceCounts(): Counts["bySource"] {
    return this.db.prepare("SELECT source, COUNT(*) n FROM docs GROUP BY source").all() as Counts["bySource"];
  }

  counts(): Counts {
    const total = this.total();
    const byKind = this.db
      .prepare("SELECT kind, COUNT(*) n, SUM(LENGTH(text)) chars FROM docs GROUP BY kind ORDER BY n DESC")
      .all() as { kind: string; n: number; chars: number }[];
    const searchable = (this.db.prepare("SELECT COUNT(DISTINCT doc_id) n FROM chunks").get() as { n: number }).n;
    const bySource = this.sourceCounts();
    const chunks = (this.db.prepare("SELECT COUNT(*) n FROM chunks").get() as { n: number }).n;
    return { total, searchable, chunks, byKind, bySource };
  }

  close(): void {
    this.db.close();
  }
}

export function makeBackend(dbPath?: string): SqliteBackend {
  return new SqliteBackend(openDb(dbPath ?? getConfig().dbPath));
}
