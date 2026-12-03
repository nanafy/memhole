import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { copyFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { EMBED_DIM, ftsTable, vecHasMetadata, vecIsChunked } from "../db.ts";
import { chunkText, CHUNK_SIZE, CHUNK_OVERLAP } from "../chunk.ts";
import { embedBatch } from "../ingest.ts";
import { getConfig } from "../config.ts";

const DB_PATH = resolve(process.argv[2] ?? getConfig().dbPath);
const EMBED_BATCH = 200;
const mb = (b: number) => (b / 1024 / 1024).toFixed(1) + " MB";
const f32From = (buf: Buffer) => new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);

async function main() {
  console.log(`migrating ${DB_PATH}`);
  const db = new Database(DB_PATH);
  sqliteVec.load(db);

  if (!vecHasMetadata(db)) { console.error("run migrate:vec-meta first (vec lacks project/source)."); db.close(); process.exit(1); }
  if (vecIsChunked(db)) { console.log("already chunk-level (chunks table exists) — nothing to do."); db.close(); process.exit(0); }

  const docCount = (db.prepare("SELECT COUNT(*) n FROM docs").get() as any).n;
  const vecCount = (db.prepare("SELECT COUNT(*) n FROM vec").get() as any).n;
  console.log(`docs: ${docCount.toLocaleString()} | vec: ${vecCount.toLocaleString()} | chunk ~${CHUNK_SIZE}/${CHUNK_OVERLAP}`);
  if (docCount !== vecCount) throw new Error(`docs (${docCount}) != vec (${vecCount}) — index already inconsistent; aborting before any change.`);

  try { await embedBatch(["ping"]); }
  catch (e: any) { throw new Error(`GPU embed server not reachable — start it first (npx tsx scripts/embed-server.mjs start).\n(${e.message})`); }

  const backup = `${DB_PATH}.pre-chunks.${Date.now()}.bak`;
  console.log(`backing up -> ${backup} (${mb(statSync(DB_PATH).size)})`);
  db.pragma("wal_checkpoint(FULL)");
  copyFileSync(DB_PATH, backup);

  console.log("slicing messages into passages + staging vectors...");
  db.exec(`DROP TABLE IF EXISTS chunks; DROP TABLE IF EXISTS _chunkvec;`);
  db.exec(`CREATE TABLE chunks (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, text TEXT NOT NULL);`);
  db.exec(`CREATE TABLE _chunkvec (cid INTEGER PRIMARY KEY, embedding BLOB NOT NULL, project TEXT, source TEXT);`);

  const insChunk = db.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)");
  const insStage = db.prepare("INSERT INTO _chunkvec(cid, embedding, project, source) VALUES (?, ?, ?, ?)");
  const oldVec = db.prepare("SELECT embedding FROM vec WHERE rowid = ?");

  let pending: { cid: number; text: string; project: string; source: string }[] = [];
  let embedded = 0, copied = 0, chunkTotal = 0;
  const flushEmbeds = db.transaction((items: typeof pending, vecs: number[][]) => {
    for (let i = 0; i < items.length; i++) insStage.run(BigInt(items[i].cid), new Float32Array(vecs[i]), items[i].project, items[i].source);
  });
  const drainPending = async () => {
    while (pending.length >= EMBED_BATCH) {
      const batch = pending.splice(0, EMBED_BATCH);
      const vecs = await embedBatch(batch.map((c) => c.text));
      flushEmbeds(batch, vecs);
      embedded += batch.length;
      process.stdout.write(`\r  staged ${(embedded + copied).toLocaleString()} chunks (${embedded.toLocaleString()} embedded, ${copied.toLocaleString()} copied)   `);
    }
  };

  const docs = db.prepare("SELECT id, text, project, source FROM docs ORDER BY id").all() as
    { id: number; text: string; project: string; source: string }[];
  const insChunkRows = db.transaction((rows: { doc_id: number; text: string }[]) => rows.map((r) => insChunk.run(r.doc_id, r.text).lastInsertRowid as number));

  for (const doc of docs) {
    const pieces = chunkText(doc.text);
    const cids = insChunkRows(pieces.map((t) => ({ doc_id: doc.id, text: t })));
    chunkTotal += pieces.length;
    if (pieces.length === 1 && doc.text.length <= CHUNK_SIZE) {
      const row = oldVec.get(doc.id) as { embedding: Buffer } | undefined;
      if (row) { insStage.run(BigInt(cids[0]), row.embedding, doc.project, doc.source); copied++; continue; }
    }
    for (let i = 0; i < pieces.length; i++) pending.push({ cid: cids[i], text: pieces[i], project: doc.project, source: doc.source });
    await drainPending();
  }
  if (pending.length) { const vecs = await embedBatch(pending.map((c) => c.text)); flushEmbeds(pending, vecs); embedded += pending.length; }
  console.log(`\n  staged ${chunkTotal.toLocaleString()} chunks (${embedded.toLocaleString()} embedded, ${copied.toLocaleString()} copied)`);

  console.log("indexing chunks(doc_id)...");
  db.exec("CREATE INDEX IF NOT EXISTS chunks_doc ON chunks(doc_id);");

  const stagedVec = (db.prepare("SELECT COUNT(*) n FROM _chunkvec").get() as any).n;
  const stagedChunks = (db.prepare("SELECT COUNT(*) n FROM chunks").get() as any).n;
  if (stagedVec !== stagedChunks) throw new Error(`staged ${stagedVec} vectors for ${stagedChunks} chunks — mismatch; old index untouched, backup at ${backup}`);
  const missing = (db.prepare("SELECT COUNT(*) n FROM docs d WHERE NOT EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id = d.id)").get() as any).n;
  if (missing !== 0) throw new Error(`${missing} docs have no chunk — refusing to swap; backup at ${backup}`);

  console.log("rebuilding vec + fts at chunk level...");
  db.exec(`DROP TABLE vec;`);
  db.exec(`CREATE VIRTUAL TABLE vec USING vec0(embedding float[${EMBED_DIM}], project text, source text);`);
  db.exec(`DROP TABLE fts;`);
  db.exec(ftsTable("fts"));

  const insVec = db.prepare("INSERT INTO vec(rowid, embedding, project, source) VALUES (?, ?, ?, ?)");
  const insFts = db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)");
  const readStage = db.prepare("SELECT cid, embedding, project, source FROM _chunkvec WHERE cid > ? ORDER BY cid LIMIT ?");
  const readText = db.prepare("SELECT id, text FROM chunks WHERE id > ? ORDER BY id LIMIT ?");
  const writeVec = db.transaction((rows: { cid: number; embedding: Buffer; project: string; source: string }[]) => {
    for (const r of rows) insVec.run(BigInt(r.cid), f32From(r.embedding), r.project, r.source);
  });
  const writeFts = db.transaction((rows: { id: number; text: string }[]) => {
    for (const r of rows) insFts.run(BigInt(r.id), r.text);
  });

  for (const [read, write, label] of [[readStage, writeVec, "vec"], [readText, writeFts, "fts"]] as const) {
    let cursor = 0, moved = 0;
    for (;;) {
      const rows = read.all(cursor, 5000) as any[];
      if (!rows.length) break;
      write(rows);
      moved += rows.length;
      cursor = rows[rows.length - 1].cid ?? rows[rows.length - 1].id;
      process.stdout.write(`\r  ${label}: ${moved.toLocaleString()}/${stagedChunks.toLocaleString()}   `);
    }
    console.log();
  }

  const vecN = (db.prepare("SELECT COUNT(*) n FROM vec").get() as any).n;
  const ftsN = (db.prepare("SELECT COUNT(*) n FROM fts").get() as any).n;
  if (vecN !== stagedChunks || ftsN !== stagedChunks) throw new Error(`rebuilt vec=${vecN} fts=${ftsN}, expected ${stagedChunks}; staging kept, backup at ${backup}`);
  if (!vecHasMetadata(db)) throw new Error(`vec lost its metadata columns; backup at ${backup}`);
  if (!vecIsChunked(db)) throw new Error(`chunks table missing after rebuild; backup at ${backup}`);
  const spot = db.prepare(`
    SELECT COUNT(*) n FROM vec v JOIN chunks c ON c.id = v.rowid JOIN docs d ON d.id = c.doc_id
     WHERE v.project IS NOT d.project OR v.source IS NOT d.source
  `).get() as any;
  if (spot.n !== 0) throw new Error(`${spot.n} chunk vectors have metadata disagreeing with their parent doc; backup at ${backup}`);

  db.exec(`DROP TABLE _chunkvec;`);
  if ((db.pragma("user_version", { simple: true }) as number) < 2) db.pragma("user_version = 2");
  console.log(`verified ${vecN.toLocaleString()} chunk vectors + fts rows across ${docCount.toLocaleString()} messages, metadata matches parents. schema version now ${db.pragma("user_version", { simple: true })}`);

  console.log("vacuuming...");
  db.close();
  try { const vac = new Database(DB_PATH); sqliteVec.load(vac); vac.exec("VACUUM"); vac.close(); }
  catch (e: any) { console.log(`  skipped (${e.message}) — reclaim later with: sqlite3 "${DB_PATH}" "VACUUM;"`); }

  console.log(`done. db now ${mb(statSync(DB_PATH).size)}. Backup retained at ${backup}`);
}

main().catch((e) => { console.error("\nMIGRATE-CHUNKS FAILED:", e.message ?? e); process.exit(1); });
