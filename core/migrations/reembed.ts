import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { copyFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { EMBED_DIM, SCHEMA_VERSION, ftsTable, hasAgentShape, readMeta, writeMeta } from "../db.ts";
import { acquireIngestLock, embedderPicker, passagesFor, releaseOnSignal, stopIndexServer, toolEmbedded } from "../ingest.ts";
import { EMBED } from "../models.ts";
import { getConfig, readIndexSettings } from "../config.ts";
import { ALL_LANES, CONVERSATION_LANE, LANES, laneOf } from "../lanes.ts";
import { dropSentences } from "../sentences.ts";
import { spaced } from "../unspaced.ts";

const DB_PATH = resolve(process.argv[2] ?? getConfig().dbPath);
process.env.MEMHOLE_DB = DB_PATH;
const BATCH = 200;
const mb = (b: number) => (b / 1024 / 1024).toFixed(1) + " MB";
const f32From = (buf: Buffer) => new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);

type Passage = { docId: number; text: string; project: string; source: string; agent: string };

async function reembed() {
  console.log(`re-embedding ${DB_PATH} with ${EMBED.id} (${EMBED.dim}-d)`);
  const db = new Database(DB_PATH);
  sqliteVec.load(db);
  const was = readMeta(db);
  console.log(`  index currently names: ${was ? `${was.embed_model} (${was.embed_dim}-d)` : "(no meta — pre-version-4 file)"}`);
  if (!hasAgentShape(db)) throw new Error("this index predates schema 5; run npm run migrate:agent first");

  const embed = await embedderPicker((s) => process.stdout.write(s), undefined, () => true)();
  const tools = readIndexSettings().tools;

  const docCount = (db.prepare("SELECT COUNT(*) n FROM docs").get() as { n: number }).n;
  const convCount = (db.prepare("SELECT COUNT(*) n FROM docs WHERE kind = 'conversation'").get() as { n: number }).n;
  console.log(`  docs ${docCount.toLocaleString()} (${convCount.toLocaleString()} conversation -> will be chunked + embedded)`);

  const backup = `${DB_PATH}.pre-reembed.${Date.now()}.bak`;
  console.log(`backing up -> ${backup} (${mb(statSync(DB_PATH).size)})`);
  db.pragma("wal_checkpoint(FULL)");
  copyFileSync(DB_PATH, backup);

  db.exec("DROP TABLE IF EXISTS _re_chunks; DROP TABLE IF EXISTS _re_vec;");
  db.exec("CREATE TABLE _re_chunks (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, text TEXT NOT NULL)");
  db.exec("CREATE TABLE _re_vec (cid INTEGER PRIMARY KEY, embedding BLOB NOT NULL, project TEXT, source TEXT, agent TEXT)");
  const insChunk = db.prepare("INSERT INTO _re_chunks(doc_id, text) VALUES (?, ?)");
  const insVec = db.prepare("INSERT INTO _re_vec(cid, embedding, project, source, agent) VALUES (?, ?, ?, ?, ?)");
  const stage = db.transaction((items: Passage[], vecs: number[][]) => {
    for (let i = 0; i < items.length; i++) {
      const cid = insChunk.run(items[i].docId, items[i].text).lastInsertRowid;
      insVec.run(cid, new Float32Array(vecs[i]), items[i].project, items[i].source, items[i].agent);
    }
  });

  const t0 = Date.now();
  let pending: Passage[] = [];
  let staged = 0;
  const drain = async (all = false) => {
    while (pending.length >= BATCH || (all && pending.length)) {
      const batch = pending.splice(0, BATCH);
      stage(batch, await embed(batch.map((c) => c.text)));
      staged += batch.length;
      process.stdout.write(`\r  embedded ${staged.toLocaleString()} chunks  ${(staged / ((Date.now() - t0) / 1000)).toFixed(0)}/s   `);
    }
  };
  const readDocs = db.prepare(
    "SELECT id, text, project, source, kind, agent, tool, EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id = docs.id) AS chunked FROM docs WHERE id > ? ORDER BY id LIMIT 2000",
  );
  let docCursor = 0;
  for (;;) {
    const page = readDocs.all(docCursor) as { id: number; text: string; project: string; source: string; kind: string; agent: string; tool: string | null; chunked: number }[];
    if (!page.length) break;
    for (const doc of page) {
      const passages = passagesFor(doc, doc.chunked ? ["*"] : tools);
      for (const text of passages) pending.push({ docId: doc.id, text, project: doc.project, source: doc.source, agent: doc.agent });
      await drain();
    }
    docCursor = page[page.length - 1].id;
  }
  await drain(true);
  console.log();

  const stagedChunks = (db.prepare("SELECT COUNT(*) n FROM _re_chunks").get() as { n: number }).n;
  const stagedVecs = (db.prepare("SELECT COUNT(*) n FROM _re_vec").get() as { n: number }).n;
  if (stagedChunks !== stagedVecs) throw new Error(`staged ${stagedVecs} vectors for ${stagedChunks} chunks; old index untouched, backup at ${backup}`);
  db.exec("CREATE INDEX _re_chunks_doc ON _re_chunks(doc_id)");
  const missing = (db.prepare("SELECT COUNT(*) n FROM docs d WHERE d.kind = 'conversation' AND NOT EXISTS (SELECT 1 FROM _re_chunks c WHERE c.doc_id = d.id)").get() as { n: number }).n;
  if (missing !== 0) throw new Error(`${missing} conversation docs have no chunk; refusing to swap; backup at ${backup}`);
  const archivedWithChunks = (db.prepare("SELECT COUNT(*) n FROM _re_chunks c JOIN docs d ON d.id = c.doc_id WHERE d.kind NOT IN ('conversation', 'tool')").get() as { n: number }).n;
  if (archivedWithChunks !== 0) throw new Error(`${archivedWithChunks} archived docs got a chunk; refusing to swap; backup at ${backup}`);
  const toolRows = db.prepare(
    "SELECT d.tool, EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id = d.id) AS was, EXISTS (SELECT 1 FROM _re_chunks c WHERE c.doc_id = d.id) AS now FROM docs d WHERE d.kind = 'tool'",
  ).all() as { tool: string | null; was: number; now: number }[];
  const wrongTools = toolRows.filter((r) => !!r.now !== (!!r.was || toolEmbedded(r.tool ?? "", tools))).length;
  if (wrongTools !== 0) throw new Error(`${wrongTools} tool docs disagree with the index.tools setting; refusing to swap; backup at ${backup}`);
  console.log(`  staged ${stagedChunks.toLocaleString()} chunks + vectors, every conversation doc represented, no archived doc indexed, tool docs match the settings`);

  console.log("rebuilding chunks and every lane's vector and keyword tables...");
  dropSentences(db);
  db.exec(`${ALL_LANES.map((l) => `DROP TABLE IF EXISTS ${l.vec}; DROP TABLE IF EXISTS ${l.fts};`).join(" ")} DROP TABLE IF EXISTS chunks;`);
  db.exec(`CREATE TABLE chunks (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, text TEXT NOT NULL)`);
  for (const l of ALL_LANES) {
    db.exec(`CREATE VIRTUAL TABLE ${l.vec} USING vec0(embedding float[${EMBED_DIM}], project text, source text, agent text)`);
    db.exec(ftsTable(l.fts));
  }
  const insC = db.prepare("INSERT INTO chunks(id, doc_id, text) VALUES (?, ?, ?)");
  const inserters = new Map(ALL_LANES.map((l) => [l.vec, {
    vec: db.prepare(`INSERT INTO ${l.vec}(rowid, embedding, project, source, agent) VALUES (?, ?, ?, ?, ?)`),
    fts: db.prepare(`INSERT INTO ${l.fts}(rowid, text) VALUES (?, ?)`),
  }]));
  const readStage = db.prepare(
    "SELECT c.id, c.doc_id, c.text, v.embedding, v.project, v.source, v.agent FROM _re_chunks c JOIN _re_vec v ON v.cid = c.id WHERE c.id > ? ORDER BY c.id LIMIT ?",
  );
  const write = db.transaction((rows: { id: number; doc_id: number; text: string; embedding: Buffer; project: string; source: string; agent: string }[]) => {
    for (const r of rows) {
      const lane = inserters.get(laneOf(r.source).vec)!;
      insC.run(BigInt(r.id), r.doc_id, r.text);
      lane.vec.run(BigInt(r.id), f32From(r.embedding), r.project, r.source, r.agent);
      lane.fts.run(BigInt(r.id), spaced(r.text));
    }
  });
  let cursor = 0, moved = 0;
  for (;;) {
    const rows = readStage.all(cursor, 5000) as any[];
    if (!rows.length) break;
    write(rows);
    moved += rows.length;
    cursor = rows[rows.length - 1].id;
    process.stdout.write(`\r  moved ${moved.toLocaleString()}/${stagedChunks.toLocaleString()}   `);
  }
  console.log();
  db.exec("CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id)");

  const n = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n;
  const vecs = ALL_LANES.reduce((s, l) => s + n(l.vec), 0), texts = ALL_LANES.reduce((s, l) => s + n(l.fts), 0);
  if (n("chunks") !== stagedChunks || vecs !== stagedChunks || texts !== stagedChunks) {
    throw new Error(`rebuilt chunks=${n("chunks")} vectors=${vecs} keyword rows=${texts} across the lanes, expected ${stagedChunks}; staging kept, backup at ${backup}`);
  }
  const laneOfSource = `CASE d.source ${Object.entries(LANES).map(([s, l]) => `WHEN '${s}' THEN '${l.vec}'`).join(" ")} ELSE '${CONVERSATION_LANE.vec}' END`;
  const spot = (db.prepare(
    `SELECT COUNT(*) n FROM (${ALL_LANES.map((l) => `SELECT rowid, project, source, agent, '${l.vec}' AS lane FROM ${l.vec}`).join(" UNION ALL ")}) v
       JOIN chunks c ON c.id = v.rowid JOIN docs d ON d.id = c.doc_id
      WHERE v.project IS NOT d.project OR v.source IS NOT d.source OR v.agent IS NOT d.agent OR v.lane <> ${laneOfSource}`,
  ).get() as { n: number }).n;
  if (spot !== 0) throw new Error(`${spot} chunk vectors disagree with their parent doc or sit in the wrong lane; backup at ${backup}`);
  writeMeta(db);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);
  db.exec("DROP TABLE _re_chunks; DROP TABLE _re_vec;");
  console.log(`verified ${stagedChunks.toLocaleString()} chunks across ${convCount.toLocaleString()} conversation docs; meta now names ${EMBED.id}`);

  console.log("vacuuming...");
  db.close();
  try { const vac = new Database(DB_PATH); sqliteVec.load(vac); vac.exec("VACUUM"); vac.close(); }
  catch (e: any) { console.log(`  skipped (${e.message}) — reclaim later with: sqlite3 "${DB_PATH}" "VACUUM;"`); }
  console.log(`done in ${((Date.now() - t0) / 60000).toFixed(1)}m. db now ${mb(statSync(DB_PATH).size)}. Backup retained at ${backup}`);
}

async function main() {
  releaseOnSignal(DB_PATH);
  const release = acquireIngestLock(DB_PATH);
  try { await reembed(); } finally {
    try { stopIndexServer(DB_PATH); } catch {  }
    release();
  }
}

main().catch((e) => { console.error("\nREEMBED FAILED:", e.message ?? e); process.exit(1); });
