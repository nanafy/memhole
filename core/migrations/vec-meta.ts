import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { copyFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { EMBED_DIM, vecHasMetadata } from "../db.ts";
import { getConfig } from "../config.ts";

const DB_PATH = resolve(process.argv[2] ?? getConfig().dbPath);
const BATCH = 5000;
const mb = (b: number) => (b / 1024 / 1024).toFixed(1) + " MB";

const db = new Database(DB_PATH);
sqliteVec.load(db);

if (vecHasMetadata(db)) {
  console.log("vec already carries project/source metadata — nothing to do.");
  db.close();
  process.exit(0);
}

const vecCount = (db.prepare("SELECT COUNT(*) n FROM vec").get() as any).n;
const docCount = (db.prepare("SELECT COUNT(*) n FROM docs").get() as any).n;
console.log(`vec rows: ${vecCount.toLocaleString()} | docs rows: ${docCount.toLocaleString()}`);

const backup = `${DB_PATH}.pre-vec-meta.${Date.now()}.bak`;
console.log(`backing up -> ${backup} (${mb(statSync(DB_PATH).size)})`);
db.pragma("wal_checkpoint(FULL)");
copyFileSync(DB_PATH, backup);

console.log("staging vectors...");
db.exec(`DROP TABLE IF EXISTS _vec_migrate;`);
db.exec(`CREATE TABLE _vec_migrate (id INTEGER PRIMARY KEY, embedding BLOB NOT NULL, project TEXT, source TEXT);`);
db.exec(`
  INSERT INTO _vec_migrate(id, embedding, project, source)
  SELECT v.rowid, v.embedding, d.project, d.source
    FROM vec v JOIN docs d ON d.id = v.rowid;
`);
const staged = (db.prepare("SELECT COUNT(*) n FROM _vec_migrate").get() as any).n;
console.log(`  staged ${staged.toLocaleString()}`);
if (staged !== vecCount) {
  throw new Error(`staged ${staged} but vec holds ${vecCount} — orphaned vec rows; aborting (backup at ${backup})`);
}

console.log("rebuilding vec with metadata columns...");
db.exec(`DROP TABLE vec;`);
db.exec(`CREATE VIRTUAL TABLE vec USING vec0(embedding float[${EMBED_DIM}], project text, source text);`);

const ins = db.prepare(`INSERT INTO vec(rowid, embedding, project, source) VALUES (?, ?, ?, ?)`);
const read = db.prepare(`SELECT id, embedding, project, source FROM _vec_migrate WHERE id > ? ORDER BY id LIMIT ?`);
const writeBatch = db.transaction((rows: { id: number; embedding: Buffer; project: string; source: string }[]) => {
  for (const r of rows) {
    const f32 = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.byteLength / 4);
    ins.run(BigInt(r.id), f32, r.project, r.source);
  }
});

let cursor = 0, moved = 0;
for (;;) {
  const rows = read.all(cursor, BATCH) as any[];
  if (!rows.length) break;
  writeBatch(rows);
  moved += rows.length;
  cursor = rows[rows.length - 1].id;
  process.stdout.write(`\r  moved ${moved.toLocaleString()}/${staged.toLocaleString()}   `);
}
console.log();

const after = (db.prepare("SELECT COUNT(*) n FROM vec").get() as any).n;
if (after !== staged) {
  throw new Error(`rebuilt vec has ${after} rows, expected ${staged}. Staging table kept; backup at ${backup}`);
}
if (!vecHasMetadata(db)) throw new Error(`metadata columns missing after rebuild; backup at ${backup}`);

const spot = db.prepare(`
  SELECT COUNT(*) n FROM vec v JOIN docs d ON d.id = v.rowid
   WHERE v.project IS NOT d.project OR v.source IS NOT d.source
`).get() as any;
if (spot.n !== 0) throw new Error(`${spot.n} rows have metadata that disagrees with docs; backup at ${backup}`);

db.exec(`DROP TABLE _vec_migrate;`);
if ((db.pragma("user_version", { simple: true }) as number) < 1) db.pragma("user_version = 1");
console.log(`verified ${after.toLocaleString()} vectors, metadata matches docs on every row. schema version now ${db.pragma("user_version", { simple: true })}`);

console.log("vacuuming...");
db.close();
try {
  const vac = new Database(DB_PATH);
  sqliteVec.load(vac);
  vac.exec("VACUUM");
  vac.close();
} catch (e: any) {
  console.log(`  skipped (${e.message}) — reclaim later with: sqlite3 memory.db "VACUUM;"`);
}

console.log(`done. db now ${mb(statSync(DB_PATH).size)}. Backup retained at ${backup}`);
