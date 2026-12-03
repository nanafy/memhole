import { openLive } from "../tests/safe-db.ts";

const db = openLive();

const row = db.prepare("SELECT rowid, embedding FROM vec LIMIT 1").get() as {
  rowid: number;
  embedding: unknown;
};
console.log("rowid:", row.rowid);
console.log("embedding JS type:", Object.prototype.toString.call(row.embedding));
const buf = row.embedding as Buffer;
console.log("byteLength:", buf.byteLength, "=> floats:", buf.byteLength / 4);
const f32 = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
console.log("dim:", f32.length, "first 3:", [...f32.slice(0, 3)].map((x) => x.toFixed(3)));

const mem = new Database(":memory:");
sqliteVec.load(mem);
mem.exec(`CREATE VIRTUAL TABLE t USING vec0(full float[768], bin bit[768]);`);
mem
  .prepare(`INSERT INTO t(rowid, full, bin) VALUES (?, ?, vec_quantize_binary(?))`)
  .run(BigInt(row.rowid), f32, f32);
const back = mem
  .prepare(
    `SELECT rowid, distance FROM t WHERE bin MATCH vec_quantize_binary(?) ORDER BY distance LIMIT 1`
  )
  .all(f32);
console.log("round-trip binary KNN:", back);
const rescore = mem
  .prepare(`SELECT rowid, vec_distance_L2(full, ?) AS d FROM t ORDER BY d LIMIT 1`)
  .all(f32);
console.log("round-trip L2 rescore:", rescore);

db.close();
mem.close();
console.log("\nREAD + ROUND-TRIP OK");
