import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { closeSync, existsSync, linkSync, openSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { EMBED } from "./models.ts";
import { LANES } from "./lanes.ts";
import { openSentences } from "./sentences.ts";
import { MIGRATE_WHERE } from "./entries.mjs";

export const EMBED_DIM = EMBED.dim;

export const SCHEMA_VERSION = 5;

export type Database_ = InstanceType<typeof Database>;

export const ftsTable = (name: string) =>
  `CREATE VIRTUAL TABLE IF NOT EXISTS ${name} USING fts5(text, content = '', contentless_delete = 1, tokenize = 'porter unicode61')`;

export function schemaVersion(db: Database_): number {
  return db.pragma("user_version", { simple: true }) as number;
}

export function readMeta(db: Database_): { embed_model: string; embed_dim: number } | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta'").get()) return null;
  const rows = db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[];
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  return { embed_model: m.embed_model ?? "", embed_dim: Number(m.embed_dim ?? 0) };
}

export const FIRST_INDEX = "first_index";

export function writeMeta(db: Database_): void {
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const up = db.prepare("INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  up.run("embed_model", EMBED.id);
  up.run("embed_dim", String(EMBED.dim));
}

export function legacySchemaComplete(db: Database_): boolean {
  const hasKind = (db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).some((c) => c.name === "kind");
  return vecHasMetadata(db) && vecIsChunked(db) && hasKind;
}

export class OtherModel extends Error {
  constructor(readonly model: string, readonly dim: number, message: string) { super(message); }
}

export function assertSchema(db: Database_): void {
  let v = schemaVersion(db);
  if (v === 0 && legacySchemaComplete(db)) v = 3;
  if (v < 3) {
    throw new Error(
      `memory.db schema version is ${v}; this code needs ${SCHEMA_VERSION}.\n` +
        "Run the migrations in order, each stamps its version: npm run migrate:vec-meta (1), " +
        "npm run migrate:chunks (2), npm run migrate:kind (3), npm run migrate:agent (5). Every step takes a .bak first. " +
        "(npm run migrate:stamp reports which one is missing.) " + MIGRATE_WHERE,
    );
  }
  const meta = readMeta(db);
  if (meta && (meta.embed_model !== EMBED.id || meta.embed_dim !== EMBED.dim)) {
    throw new OtherModel(meta.embed_model, meta.embed_dim,
      `memory.db was embedded with "${meta.embed_model}" (${meta.embed_dim}-d) but this code runs ` +
        `"${EMBED.id}" (${EMBED.dim}-d). Querying it would return noise. Re-embed the index from docs.text: ` +
        "npm run migrate:reembed. " + MIGRATE_WHERE,
    );
  }
  const target = hasAgentShape(db) ? SCHEMA_VERSION : 4;
  if (!meta || v < target) {
    try {
      writeMeta(db);
      db.pragma(`user_version = ${Math.max(schemaVersion(db), target)}`);
    } catch {  }
  }
}

export function vecHasMetadata(db: Database_): boolean {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='vec'").get() as
    | { sql: string }
    | undefined;
  if (!row) return false;
  return /\bproject\s+text\b/i.test(row.sql) && /\bsource\s+text\b/i.test(row.sql);
}

export function vecIsChunked(db: Database_): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunks'").get();
}

export function hasAgentShape(db: Database_): boolean {
  const cols = (db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).map((c) => c.name);
  const vec = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='vec'").get() as { sql: string } | undefined;
  return cols.includes("agent") && cols.includes("tool") && !!vec && /\bagent\s+text\b/i.test(vec.sql);
}

export function openDb(path: string): Database_ {
  if (!existsSync(path)) createIndex(path);
  const db = new Database(path);
  try { toWal(db); } catch (e) { db.close(); throw e; }
  db.pragma("secure_delete = ON");
  sqliteVec.load(db);
  try {
    if (db.transaction(() => (hasDocs(db) ? false : (build(db), true))).immediate()) return db;
    assertSchema(db);
    if (schemaVersion(db) < SCHEMA_VERSION) {
      throw new Error(
        `memory.db schema version is ${schemaVersion(db)}; writing needs ${SCHEMA_VERSION}. ` +
          "Run npm run migrate:agent (every sweep also runs it). It takes a .bak first. " + MIGRATE_WHERE,
      );
    }
    init(db);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}

export function hasDocs(db: Database_): boolean {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='docs'").get();
}

export function createIndex(path: string): void {
  const tmp = `${path}.new-${randomUUID()}`;
  try {
    const db = new Database(tmp);
    try {
      db.pragma("journal_mode = WAL");
      sqliteVec.load(db);
      db.transaction(() => build(db)).immediate();
    } finally {
      db.close();
    }
    try { linkSync(tmp, path); } catch {  }
  } finally {
    for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) { try { rmSync(f, { force: true }); } catch {  } }
  }
  if (!existsSync(path)) closeSync(openSync(path, "a"));
}

function toWal(db: Database_): void {
  const deadline = Date.now() + 5000;
  for (let i = 1; ; i++) {
    try { db.pragma("journal_mode = WAL"); return; }
    catch (e) {
      if (!String((e as { code?: string }).code).startsWith("SQLITE_BUSY") || Date.now() > deadline) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(10 * i, 100));
    }
  }
}

function build(db: Database_): void {
  init(db);
  writeMeta(db);
  db.prepare("INSERT INTO meta(key, value) VALUES (?, 'pending')").run(FIRST_INDEX);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
}

function init(db: Database_): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS docs (
      id         INTEGER PRIMARY KEY,     -- == rowid, shared with vec + fts
      source     TEXT NOT NULL,           -- 'memory' | 'transcript'
      project    TEXT NOT NULL,           -- e.g. 'C--code-acme'
      session_id TEXT,                    -- transcript only
      role       TEXT,                    -- 'user' | 'assistant' (transcript only)
      ts         TEXT,                    -- ISO timestamp (transcript only)
      path       TEXT NOT NULL,           -- source file
      hash       TEXT NOT NULL,           -- content hash for incremental re-ingest
      text       TEXT NOT NULL,           -- the chunk text
      -- WHAT this row is, as opposed to where it came from (the source column). Only 'conversation' is
      -- chunked/embedded/BM25-indexed; anything else is ARCHIVED here and has no chunk, which is
      -- what makes it unreachable from search. See core/classify.ts for the rule and the numbers.
      kind       TEXT NOT NULL DEFAULT 'conversation',
      agent      TEXT NOT NULL DEFAULT 'claude',   -- the reader that wrote the row: 'claude' | 'codex' | 'pi' | 'opencode' | 'antigravity' | 'hermes' | 'notes'
      tool       TEXT                              -- the tool name on a tool-output row, else NULL
    );
    CREATE INDEX IF NOT EXISTS docs_hash ON docs(hash);
    CREATE INDEX IF NOT EXISTS docs_source ON docs(source);
    CREATE INDEX IF NOT EXISTS docs_project ON docs(project);
    CREATE INDEX IF NOT EXISTS docs_kind ON docs(kind);
    CREATE INDEX IF NOT EXISTS docs_agent ON docs(agent);
    CREATE INDEX IF NOT EXISTS docs_tool ON docs(tool);
    -- zoom windows by (path, session_id); the memory reconcile looks rows up by path.
    CREATE INDEX IF NOT EXISTS docs_path ON docs(path);
    -- since/until: a time window reads this index, not every row's text (300 ms -> 8 ms on 246k rows).
    CREATE INDEX IF NOT EXISTS docs_ts ON docs(ts);
    -- a private span opens at the session's last user turn before its marker.
    CREATE INDEX IF NOT EXISTS docs_session ON docs(session_id);
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS chunks (
      id     INTEGER PRIMARY KEY,   -- == rowid, shared with vec + fts
      doc_id INTEGER NOT NULL,      -- parent message (docs.id)
      text   TEXT NOT NULL          -- the passage text (what was embedded + BM25-indexed)
    );
    CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id);
  `);

  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS vec USING vec0(
      embedding float[${EMBED_DIM}],
      project text,
      source text,
      agent text
    );
  `);

  db.exec(ftsTable("fts"));

  for (const lane of Object.values(LANES)) {
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ${lane.vec} USING vec0(embedding float[${EMBED_DIM}], project text, source text, agent text);`);
    db.exec(ftsTable(lane.fts));
  }

  openSentences(db);

  db.exec("CREATE TABLE IF NOT EXISTS file_marks (path TEXT PRIMARY KEY, mark TEXT NOT NULL)");

  db.transaction(() => {
    const cols = new Set((db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).map((c) => c.name));
    db.exec("CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY AUTOINCREMENT, project TEXT NOT NULL, paths TEXT NOT NULL, UNIQUE(project, paths))");
    if (!cols.has("folder")) db.exec("ALTER TABLE docs ADD COLUMN folder INTEGER");
    db.exec("CREATE INDEX IF NOT EXISTS docs_folder ON docs(folder) WHERE folder IS NOT NULL");
    for (const col of ["machine", "key"]) if (!cols.has(col)) db.exec(`ALTER TABLE docs ADD COLUMN ${col} TEXT`);
  }).immediate();
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_out (seq INTEGER PRIMARY KEY AUTOINCREMENT, opid TEXT, op TEXT NOT NULL, hash TEXT, body TEXT, sent INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS sync_tomb (hash TEXT PRIMARY KEY, key TEXT) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS sync_scrub (key TEXT NOT NULL, file TEXT NOT NULL, PRIMARY KEY (key, file)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS sync_backlog (id INTEGER PRIMARY KEY);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS forgotten (session TEXT PRIMARY KEY, agent TEXT) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS docs_forgotten BEFORE INSERT ON docs
      WHEN NEW.session_id IS NOT NULL AND EXISTS (SELECT 1 FROM forgotten WHERE session = NEW.session_id)
      BEGIN SELECT RAISE(ABORT, 'memhole: this chat is forgotten; update memhole to 1.22 or newer'); END;
  `);
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'sync_out_put'").get()) return;
    db.exec(`
      DELETE FROM sync_out WHERE op = 'put' AND seq NOT IN (SELECT MIN(seq) FROM sync_out WHERE op = 'put' GROUP BY hash);
      CREATE UNIQUE INDEX sync_out_put ON sync_out(hash) WHERE op = 'put';
    `);
  }).immediate();
}

