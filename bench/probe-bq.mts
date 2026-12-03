import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";

const db = new Database(":memory:");
sqliteVec.load(db);

const ver = db.prepare("SELECT vec_version() AS v").get() as { v: string };
console.log("sqlite-vec version:", ver.v);

db.exec(`CREATE VIRTUAL TABLE t USING vec0(full float[8], bin bit[8]);`);
console.log("bit[] column: OK");

const vecJson = JSON.stringify([0.9, -0.2, 0.5, -0.8, 0.1, 0.3, -0.6, 0.7]);
const ins = db.prepare(
  `INSERT INTO t(rowid, full, bin) VALUES (?, ?, vec_quantize_binary(?))`
);
ins.run(1n, new Float32Array([0.9, -0.2, 0.5, -0.8, 0.1, 0.3, -0.6, 0.7]), vecJson);
console.log("vec_quantize_binary insert: OK");

const rows = db
  .prepare(
    `SELECT rowid, distance FROM t WHERE bin MATCH vec_quantize_binary(?) ORDER BY distance LIMIT 5`
  )
  .all(vecJson);
console.log("binary MATCH query: OK ->", rows);

const rescore = db
  .prepare(`SELECT rowid, vec_distance_L2(full, ?) AS d FROM t ORDER BY d LIMIT 5`)
  .all(new Float32Array([0.9, -0.2, 0.5, -0.8, 0.1, 0.3, -0.6, 0.7]));
console.log("vec_distance_L2 rescore: OK ->", rescore);

db.close();
console.log("\nALL SUPPORTED — harness plan is valid.");
