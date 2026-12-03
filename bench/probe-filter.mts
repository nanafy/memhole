import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { LIVE_DB } from "../tests/safe-db.ts";

const mem = new Database(":memory:");
sqliteVec.load(mem);
console.log("sqlite-vec version:", (mem.prepare("SELECT vec_version() AS v").get() as any).v);

let metadataOk = false;
try {
  mem.exec(`CREATE VIRTUAL TABLE m USING vec0(embedding float[4], project text);`);
  const ins = mem.prepare(`INSERT INTO m(rowid, embedding, project) VALUES (?, ?, ?)`);
  ins.run(1n, new Float32Array([1, 0, 0, 0]), "alpha");
  ins.run(2n, new Float32Array([0.9, 0.1, 0, 0]), "beta");
  ins.run(3n, new Float32Array([0.8, 0.2, 0, 0]), "alpha");
  const rows = mem
    .prepare(`SELECT rowid FROM m WHERE embedding MATCH ? AND k = ? AND project = ? ORDER BY distance`)
    .all(new Float32Array([1, 0, 0, 0]), 2, "alpha") as { rowid: number }[];
  metadataOk = rows.length === 2 && rows.every((r) => r.rowid === 1 || r.rowid === 3);
  console.log("Q1 metadata column + WHERE in KNN:", metadataOk ? "SUPPORTED" : `UNEXPECTED -> ${JSON.stringify(rows)}`);
} catch (e: any) {
  console.log("Q1 metadata column + WHERE in KNN: NOT SUPPORTED —", e.message);
}

let partitionOk = false;
try {
  mem.exec(`CREATE VIRTUAL TABLE p USING vec0(project text partition key, embedding float[4]);`);
  const ins = mem.prepare(`INSERT INTO p(rowid, project, embedding) VALUES (?, ?, ?)`);
  ins.run(1n, "alpha", new Float32Array([1, 0, 0, 0]));
  ins.run(2n, "beta", new Float32Array([0.9, 0.1, 0, 0]));
  const rows = mem
    .prepare(`SELECT rowid FROM p WHERE embedding MATCH ? AND k = ? AND project = ? ORDER BY distance`)
    .all(new Float32Array([1, 0, 0, 0]), 5, "alpha") as { rowid: number }[];
  partitionOk = rows.length === 1 && rows[0].rowid === 1;
  console.log("Q2 partition key:", partitionOk ? "SUPPORTED" : `UNEXPECTED -> ${JSON.stringify(rows)}`);
} catch (e: any) {
  console.log("Q2 partition key: NOT SUPPORTED —", e.message);
}

let inOk = false, orOk = false;
try {
  const rows = mem
    .prepare(`SELECT rowid FROM m WHERE embedding MATCH ? AND k = ? AND project IN (?, ?) ORDER BY distance`)
    .all(new Float32Array([1, 0, 0, 0]), 3, "alpha", "beta") as { rowid: number }[];
  inOk = rows.length === 3;
  console.log("Q5a project IN (?, ?):", inOk ? "SUPPORTED" : `UNEXPECTED -> ${JSON.stringify(rows)}`);
} catch (e: any) {
  console.log("Q5a project IN (?, ?): NOT SUPPORTED —", e.message);
}
try {
  const rows = mem
    .prepare(`SELECT rowid FROM m WHERE embedding MATCH ? AND k = ? AND (project = ? OR project = ?) ORDER BY distance`)
    .all(new Float32Array([1, 0, 0, 0]), 3, "alpha", "beta") as { rowid: number }[];
  orOk = rows.length === 3;
  console.log("Q5b (project = ? OR project = ?):", orOk ? "SUPPORTED" : `UNEXPECTED -> ${JSON.stringify(rows)}`);
} catch (e: any) {
  console.log("Q5b (project = ? OR project = ?): NOT SUPPORTED —", e.message);
}
mem.close();

const live = new Database(LIVE_DB, { readonly: true });
sqliteVec.load(live);
const total = (live.prepare("SELECT COUNT(*) n FROM docs").get() as any).n;
const q = new Float32Array(768).fill(0.036);
const knn = live.prepare(`SELECT rowid FROM vec WHERE embedding MATCH ? AND k = ? ORDER BY distance`);
knn.all(q, 30);

console.log(`\nQ3 KNN latency vs k over ${total.toLocaleString()} vectors (5 runs each):`);
let kCap: number | null = null;
for (const k of [30, 200, 1000, 4096, 4097, 20000]) {
  try {
    const t = Date.now();
    for (let i = 0; i < 5; i++) knn.all(q, k);
    console.log(`  k=${String(k).padStart(6)}  ${((Date.now() - t) / 5).toFixed(1)} ms`);
  } catch (e: any) {
    if (kCap === null) kCap = k;
    console.log(`  k=${String(k).padStart(6)}  REJECTED — ${e.message}`);
  }
}

const POOL = 30;
const projects = live
  .prepare("SELECT project, COUNT(*) n FROM docs GROUP BY project ORDER BY n")
  .all() as { project: string; n: number }[];
const needed = (n: number) => Math.ceil((total / n) * POOL);
const unservable = projects.filter((p) => needed(p.n) > (kCap ?? Infinity));
console.log(`\nQ4 over-fetch feasibility (POOL=${POOL}, k cap=${kCap ?? "none"}):`);
console.log(`  distinct projects: ${projects.length}`);
console.log(`  smallest project: "${projects[0].project}" (${projects[0].n} rows) needs k≈${needed(projects[0].n).toLocaleString()}`);
console.log(`  projects over-fetch CANNOT serve: ${unservable.length}/${projects.length}`);
live.close();

console.log(
  `\nDESIGN INPUT: metadata=${metadataOk} partition=${partitionOk} in=${inOk} or=${orOk}. ` +
  `If Q3 is flat, over-fetch+filter is correct with NO schema migration. ` +
  `Multi-key dense filter uses IN/OR if either is SUPPORTED, else per-key KNN union.`,
);
