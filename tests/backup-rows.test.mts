import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beginCopy, LARGE, openSource, readRun, type IndexCopy, type Row } from "../core/backup-rows.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const dir = mkdtempSync(join(tmpdir(), "memhole-rows-"));
let files = 0;
const made: Database.Database[] = [];
const fresh = () => { const db = new Database(join(dir, `${files++}.db`)); made.push(db); db.pragma("journal_mode = WAL"); sqliteVec.load(db); return db; };
process.on("exit", () => { for (const db of made) if (db.open) db.close(); rmSync(dir, { recursive: true, force: true }); });
const thrown = async (run: () => unknown) => { try { await run(); return null; } catch (e) { return e as Error; } };

type Kept = { copy: IndexCopy; blobs: Map<string, Uint8Array>; first: unknown };
async function copyOf(db: Database.Database, onPut: (n: number) => void = () => {}, room?: number, open = openSource): Promise<Kept> {
  const blobs = new Map<string, Uint8Array>(), c = beginCopy(db.name, (ask) => ask("SELECT count(*) FROM sqlite_master")[0][0], room, open);
  let n = 0;
  try { return { copy: await c.rows(async (bytes) => { onPut(n++); const hash = sha(bytes); blobs.set(hash, Uint8Array.from(bytes)); return { hash }; }), blobs, first: c.first }; } finally { c.end(); }
}
const seen: Database.Database[] = [];
const watching = (path: string) => { const db = openSource(path); seen.push(db); return db; };
const table = (k: Kept, name: string) => k.copy.tables.find((t) => t.name === name)!;
const rowsOf = (k: Kept, name: string) => table(k, name).runs.flatMap(([id, hash]) => [...readRun(k.blobs.get(hash)!)].map((row) => ({ id, row })));
const runOf = (k: Kept, name: string, rowid: bigint) => rowsOf(k, name).find((r) => r.row.rowid === rowid)?.id;
const q = (n: string) => `"${n.replaceAll('"', '""')}"`;
const said = (k: Kept, row: Row) => JSON.stringify([row.rowid === null ? null : String(row.rowid), ...row.values.map((v) => {
  if (v === null) return "null";
  if (typeof v === "bigint") return `integer ${v}`;
  if (typeof v === "number") return `real ${Object.is(v, -0) ? "-0" : v}`;
  if ("large" in v) { const b = k.blobs.get(v.large); return `${v.text ? "text" : "blob"} ${b && b.length === v.length ? Buffer.from(b).toString("hex") : "missing"}`; }
  return "text" in v ? `text ${Buffer.from(v.text).toString("hex")}` : `blob ${Buffer.from(v.blob).toString("hex")}`;
})]);
function asked(db: Database.Database, t: { name: string; columns: string[]; rowids: boolean }, inner: string) {
  const cols = t.columns.map((c) => `typeof(${q(c)}) || ' ' || CASE typeof(${q(c)}) WHEN 'null' THEN '' WHEN 'integer' THEN CAST(${q(c)} AS TEXT) WHEN 'real' THEN '' ELSE lower(hex(${q(c)})) END, ${q(c)}`);
  const rows: unknown[][] = [];
  for (let from = 0; from < cols.length; from += 400) {
    const part = db.prepare(`SELECT ${t.rowids ? `CAST(${inner} AS TEXT)` : "NULL"}, ${cols.slice(from, from + 400).join(", ")} FROM main.${q(t.name)}${cols.length > 400 ? ` ORDER BY ${inner}` : ""}`).raw().all() as unknown[][];
    part.forEach((r, i) => { const out = (rows[i] ??= [r[0]]); for (let j = 1; j < r.length; j += 2) out.push(r[j] === "null " ? "null" : r[j] === "real " ? `real ${Object.is(r[j + 1], -0) ? "-0" : r[j + 1]}` : r[j]); });
  }
  return rows.map((r) => JSON.stringify(r)).sort();
}
const unequal = (k: Kept, db: Database.Database) => k.copy.tables.filter((t) => {
  const inner = ["rowid", "_rowid_", "oid"].find((n) => !t.columns.some((c) => c.toLowerCase() === n)) ?? '"id"';
  const want = asked(db, t, inner), got = rowsOf(k, t.name).map((r) => said(k, r.row)).sort();
  const counted = t.runs.every(([, hash, n]) => [...readRun(k.blobs.get(hash)!)].length === n);
  return !counted || t.rows !== want.length || JSON.stringify(got) !== JSON.stringify(want);
}).map((t) => t.name);

const tiny = fresh();
tiny.exec("CREATE TABLE t (a, b, c, d, e); INSERT INTO t (rowid, a, b, c, d, e) VALUES (7, NULL, 1, 1.5, 'a', x'ff')");
const tk = await copyOf(tiny);
const want = Buffer.concat([Buffer.from([1, 1, 0, 0, 0, 5]), Buffer.from("0000000000000007", "hex"), Buffer.from([0]), Buffer.from("010000000000000001", "hex"), Buffer.from("023ff8000000000000", "hex"), Buffer.from("030000000161", "hex"), Buffer.from("0400000001ff", "hex")]);
ok(Buffer.from(tk.blobs.get(table(tk, "t").runs[0][1])!).equals(want) && JSON.stringify(table(tk, "t").runs) === JSON.stringify([["0", sha(want), 1]]), "a run is its format, its column count, and each row as its number and its values with their types");
ok((await thrown(() => [...readRun(Buffer.from([9, 1, 0, 0, 0, 1]))])) !== null && (await thrown(() => [...readRun(want.subarray(0, want.length - 1))])) !== null && (await thrown(() => [...readRun(Buffer.concat([want.subarray(0, 14), Buffer.from([8])]))])) !== null, "a run of another format, one cut off inside a value, and one with an unknown type are refused");
ok(LARGE === 256 * 1024 && (await thrown(() => [...readRun(Buffer.from("010200000001000000000000000000", "hex"))])) !== null && (await thrown(() => [...readRun(Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 1, 6]), Buffer.alloc(36)]))])) !== null && (await thrown(() => [...readRun(Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 1, 6]), Buffer.alloc(32), Buffer.from("00040000", "hex")]))])) !== null && [...readRun(Buffer.concat([Buffer.from([1, 0, 0, 0, 0, 1, 6]), Buffer.alloc(32), Buffer.from("00040001", "hex")]))].length === 1,
  "a run that says something else than whether its rows have numbers, or names a value of 256 KB or less as a large one, is refused");

const big = fresh();
big.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); CREATE TABLE k (a TEXT, b INTEGER, v TEXT, PRIMARY KEY (a, b)) WITHOUT ROWID");
const put = big.prepare("INSERT INTO t VALUES (?, ?)"), putK = big.prepare("INSERT INTO k VALUES (?, ?, ?)");
big.transaction(() => { for (const i of [-1001, -1000, -1, ...Array.from({ length: 5000 }, (_, n) => n)]) put.run(i, `row ${i}`); for (let i = 0; i < 3000; i++) putK.run(i < 60 ? "same" : `key ${i}`, i, `value ${i}`); })();
const b1 = await copyOf(big);
ok(runOf(b1, "t", 999n) === "0" && runOf(b1, "t", 1000n) === "1" && runOf(b1, "t", 0n) === "0" && runOf(b1, "t", -1n) === "-1" && runOf(b1, "t", -1000n) === "-1" && runOf(b1, "t", -1001n) === "-2" && table(b1, "t").runs.map((r) => r[0]).join() === "-2,-1,0,1,2,3,4" && table(b1, "t").rows === 5003,
  "rows 999 and 1,000 sit in different runs, and so do -1 and 0, and -1,001 and -1,000");
big.exec("DELETE FROM t WHERE id = 5; UPDATE t SET v = 'changed' WHERE id = 2500; UPDATE k SET v = 'changed' WHERE b = 2000");
const b2 = await copyOf(big), newIn = (name: string) => table(b2, name).runs.filter((r) => !b1.blobs.has(r[1])).map((r) => r[0]);
ok(newIn("t").join() === "0,2" && table(b2, "t").runs.length === 7 && unequal(b2, big).length === 0, "a deleted row and a changed row make two new runs, and every other run is the blob it was");
ok(newIn("k").length === 1 && table(b2, "k").runs.length === table(b1, "k").runs.length, "one changed row in a table without row numbers makes one new run");
big.exec("UPDATE t SET v = 'row 2500' WHERE id = 2500");
ok(table(await copyOf(big), "t").runs[4][1] === table(b1, "t").runs[4][1], "a row changed back gives the first blob's name again");
const kRuns = table(b1, "k").runs, kRows = rowsOf(b1, "k"), sameRuns = new Set(kRows.filter((r) => Buffer.from((r.row.values[0] as { text: Uint8Array }).text).toString() === "same").map((r) => r.id));
ok(kRuns.length > 200 && kRuns.every((r) => /^[0-9a-f]{2}$/.test(r[0])) && kRuns.map((r) => r[0]).join() === kRuns.map((r) => r[0]).sort().join() && sameRuns.size > 20 && table(b1, "k").rows === 3000 && kRows.every((r) => r.row.rowid === null),
  "a table without row numbers is cut into at most 256 runs by its whole key, so rows that share the key's first part spread over them");
const keyBytes = (r: Row) => { const a = Buffer.from((r.values[0] as { text: Uint8Array }).text), n = Buffer.alloc(14 + a.length); n[0] = 3; n.writeUInt32BE(a.length, 1); a.copy(n, 5); n[5 + a.length] = 1; n.writeBigInt64BE(r.values[1] as bigint, 6 + a.length); return n; };
ok(kRows.every((r) => r.id === createHash("sha256").update(keyBytes(r.row)).digest("hex").slice(0, 2)), "a row's run is the first byte of the hash of its whole key");
ok(kRuns.every(([id]) => { const keys = kRows.filter((r) => r.id === id).map((r) => keyBytes(r.row)); return keys.every((k, i) => i === 0 || Buffer.compare(keys[i - 1], k) < 0); }), "the rows of such a run are in the order of their keys' bytes");
const narrow = await copyOf(big, () => {}, 2000), wide = await copyOf(big);
ok(JSON.stringify(narrow.copy.tables) === JSON.stringify(wide.copy.tables) && narrow.blobs.size === wide.blobs.size && unequal(wide, big).length === 0, "a table read a few runs at a time gives the same runs");
const few = fresh();
few.exec("CREATE TABLE e (a TEXT, b INTEGER, PRIMARY KEY (b, a)) WITHOUT ROWID; INSERT INTO e VALUES ('k1', 1), ('k2', 2), ('k3', 3)");
const fk = await copyOf(few), rowBytes = fk.blobs.get(table(fk, "e").runs[0][1])!.length - 6, held = 2 * rowBytes;
const scansWith = async (room: number, db = few) => { const scans: string[] = []; await copyOf(db, () => {}, room, (path) => new Proxy(openSource(path), { get: (t, k) => { const v = Reflect.get(t, k, t); return typeof v !== "function" ? v : (...a: unknown[]) => { if (k === "prepare" && /FROM main\."e"/.test(String(a[0]))) scans.push(String(a[0])); return v.apply(t, a); }; } })); return scans.length; };
ok(table(fk, "e").runs.length === 3 && rowBytes === 16 && (await scansWith(2 * held)) === 3 && (await scansWith(3 * held)) === 2 && (await scansWith(3 * held - 1)) === 3 && (await scansWith(held)) === 4, "a table without row numbers is read once to measure it, and then once for as many runs as fit in the room together, each row counted with the key it is sorted by");
const eKey = (b: bigint, a: string) => { const n = Buffer.alloc(14 + a.length); n[0] = 1; n.writeBigInt64BE(b, 1); n[9] = 3; n.writeUInt32BE(a.length, 10); n.write(a, 14); return createHash("sha256").update(n).digest("hex").slice(0, 2); };
ok(rowsOf(fk, "e").every((r) => r.id === eKey(r.row.values[1] as bigint, Buffer.from((r.row.values[0] as { text: Uint8Array }).text).toString())), "the parts of a key are hashed in the order the key declares them");
big.exec("CREATE TABLE c (k TEXT COLLATE NOCASE, PRIMARY KEY (k COLLATE BINARY)) WITHOUT ROWID");
const putC = big.prepare("INSERT INTO c VALUES (?)");
big.transaction(() => { for (let i = 0; i < 512; i++) putC.run(i.toString(2).padStart(9, "0").replaceAll("0", "a").replaceAll("1", "A")); })();
const plainC = table(await copyOf(big), "c").runs;
big.exec("CREATE INDEX c_down ON c (k DESC)");
ok(JSON.stringify(table(await copyOf(big), "c").runs) === JSON.stringify(plainC) && plainC.length > 200, "an index or a collation that changes the order SQLite reads a table in changes no run");

const all = fresh();
all.exec(`
  CREATE TABLE never_heard_of (a, b);
  CREATE TABLE vec_fake (x);
  CREATE VIRTUAL TABLE vec USING vec0(embedding float[4], project text, source text);
  CREATE VIRTUAL TABLE fts USING fts5(text, content = '', contentless_delete = 1);
  CREATE TABLE two (a TEXT, b INTEGER, v, PRIMARY KEY (a, b)) WITHOUT ROWID;
  CREATE TABLE counted (id INTEGER PRIMARY KEY AUTOINCREMENT, v);
  CREATE TABLE x_data (v); CREATE TABLE x_idx (v); CREATE TABLE x (v); CREATE TABLE vec_data (v);
  CREATE TABLE made (a, b AS (a * 2) STORED);
  CREATE VIRTUAL TABLE f2 USING /* spelled another way */ "fts5"(text, content = '', contentless_delete = 1);
  CREATE VIRTUAL TABLE "Ä" USING fts5(text); CREATE TABLE "ä_data" (v); CREATE TABLE "ä_idx" (v);
  CREATE TABLE taken (id INTEGER PRIMARY KEY, rowid, oid, _rowid_);
  CREATE TABLE wide (${Array.from({ length: 1000 }, (_, i) => `c${i}`).join(", ")});
  CREATE INDEX heard_a ON never_heard_of (a);
  INSERT INTO taken VALUES (456, 1, 2, 3); INSERT INTO wide (c0, c999) VALUES ('first', x'99');
  INSERT INTO "ä_data" VALUES ('kept'); INSERT INTO "ä_idx" VALUES ('kept');
  CREATE TABLE "odd ""name" ("a col", "rowid");
  CREATE TRIGGER trig AFTER INSERT ON vec_fake BEGIN SELECT 1; END;
  INSERT INTO never_heard_of (rowid, a, b) VALUES (${2n ** 40n}, 9007199254740993, -9223372036854775808), (-5, 9223372036854775807, 0), (1, CAST(x'ff61' AS TEXT), 'a' || char(0) || 'b'), (2, '', NULL), (3, 1e999, -0.0), (4, x'00ff', 0.1);
  INSERT INTO vec_fake VALUES ('plain'); INSERT INTO x_data VALUES ('kept'); INSERT INTO x_idx VALUES ('kept');
  INSERT INTO two VALUES ('k', 1, 'one'), ('k', 2, 'two');
  INSERT INTO main.counted (v) VALUES ('a'), ('b'), ('c'); DELETE FROM main.counted WHERE id = 3;
  INSERT INTO made (a) VALUES (21);
  INSERT INTO "odd ""name" (_rowid_, "a col", "rowid") VALUES (11, 'v', 'declared');
`);
const huge = Buffer.alloc(300 * 1024, "h");
all.prepare("INSERT INTO never_heard_of (rowid, a, b) VALUES (9, ?, ?)").run(huge, huge.toString());
all.prepare("INSERT INTO never_heard_of (rowid, a) VALUES (10, ?)").run(Buffer.alloc(LARGE, "e"));
all.prepare("INSERT INTO two VALUES ('large', 1, ?)").run(huge.toString("latin1").replaceAll("h", "k"));
all.prepare("INSERT INTO two VALUES ('large', 2, ?)").run(Buffer.alloc(300 * 1024, "q"));
const vector = new Float32Array([0.1234, 0.5678, 0.9012, 0.3456]), addVec = all.prepare("INSERT INTO vec (rowid, embedding, project, source) VALUES (?, ?, ?, ?)"), addWord = all.prepare("INSERT INTO fts (rowid, text) VALUES (?, ?)");
addVec.run(1n, Buffer.from(new Float32Array([1, 2, 3, 4]).buffer), "a project with a long name to keep", "short");
addVec.run(2n, Buffer.from(vector.buffer), "zebramarker in a long project name", "zebshort");
addWord.run(1n, "kept words");
addWord.run(2n, "zebraword");
all.exec("INSERT INTO f2 (rowid, text) VALUES (1, 'zebraquoted'); DELETE FROM f2 WHERE rowid = 1; PRAGMA application_id = 77");
all.prepare("DELETE FROM vec WHERE rowid = 2").run();
all.prepare("DELETE FROM fts WHERE rowid = 2").run();
const ak = await copyOf(all), names = ak.copy.tables.map((t) => t.name);
const every = (all.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT IN ('vec', 'fts', 'f2', 'Ä') AND name NOT GLOB '*_data' AND name NOT GLOB '*_idx' ORDER BY name").pluck().all() as string[]).concat(["vec_data", "x_data", "x_idx", "ä_data", "ä_idx"]).sort();
ok(JSON.stringify([...names].sort()) === JSON.stringify(every) && every.includes("two") && every.includes("fts_docsize") && every.length > 25, `the copy has every ordinary table, and no other (${names.length} of ${every.length})`);
ok(unequal(ak, all).length === 0 && ak.copy.tables.reduce((n, t) => n + t.rows, 0) > 20, `every table is in the runs with the same types, bytes and row numbers (${unequal(ak, all).join(", ") || names.length + " tables"})`);
const heard = rowsOf(ak, "never_heard_of").map((r) => r.row), at = (n: bigint) => heard.find((r) => r.rowid === n)!.values;
ok(at(2n ** 40n)[0] === 9007199254740993n && at(2n ** 40n)[1] === -(2n ** 63n) && at(-5n)[0] === 2n ** 63n - 1n && Buffer.from((at(1n)[0] as { text: Uint8Array }).text).toString("hex") === "ff61" && Buffer.from((at(1n)[1] as { text: Uint8Array }).text).toString("hex") === "610062", "whole numbers keep all 64 bits, and text keeps bytes that are no UTF-8 and a NUL");
ok("text" in (at(2n)[0] as object) && (at(2n)[0] as { text: Uint8Array }).text.length === 0 && at(2n)[1] === null && at(3n)[0] === Infinity && Object.is(at(3n)[1], -0) && "blob" in (at(4n)[0] as object), "an empty text is no NULL, and infinity, -0.0 and a blob stay what they are");
const nine = at(9n) as { large: string; length: number; text: boolean }[];
ok(nine[0].text === false && nine[1].text === true && nine[0].length === huge.length && Buffer.from(ak.blobs.get(nine[0].large)!).equals(huge) && "blob" in (at(10n)[0] as object), "a value over 256 KB is a blob of its own with its type, and one of exactly 256 KB stays in its run");
ok(!names.includes("fts_data") && !names.includes("fts_idx") && !names.includes("f2_data") && !names.includes("f2_idx") && !names.includes("Ä_data") && names.includes("ä_data") && names.includes("ä_idx") && names.includes("fts_docsize") && names.includes("x_data") && names.includes("x_idx") && names.includes("vec_data") && !names.includes("vec") && !names.includes("fts") && names.includes("vec_fake") && names.includes("sqlite_sequence"),
  "a keyword table's word storage is left out however its CREATE is spelled, its list of row numbers stays, and tables that end the same way beside a table of another kind or of a name in other letters stay");
const marks = [Buffer.from("zebramarker"), Buffer.from("zebshort"), Buffer.from("zebraword"), Buffer.from("zebraquoted"), Buffer.from(vector.buffer).subarray(0, 8)], kept = [Buffer.from("a project with a long name"), Buffer.from("short"), Buffer.from(new Float32Array([1, 2, 3, 4]).buffer)];
const holds = (m: Buffer) => [...ak.blobs.values()].some((b) => Buffer.from(b).includes(m));
ok(!marks.some(holds) && kept.every(holds), "a row deleted from the vector table and the keyword table leaves no trace in any run, and the row beside it is there");
const stored = rowsOf(ak, "vec_vector_chunks00")[0].row, oddRow = rowsOf(ak, 'odd "name')[0].row;
const largeKeyed = rowsOf(ak, "two").map((r) => r.row.values[2]).filter((v) => v !== null && typeof v === "object" && "large" in v);
ok(JSON.stringify(ak.copy.schema) === JSON.stringify(all.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master").all()) && ak.copy.schema.some((m) => m.type === "index" && m.name === "heard_a"), "the schema in the copy is the file's, row for row, its indexes too");
ok(largeKeyed.length === 2 && largeKeyed.some((v) => (v as { text: boolean }).text) && largeKeyed.some((v) => !(v as { text: boolean }).text) && rowsOf(ak, "taken")[0].row.rowid === 456n && Buffer.from((rowsOf(ak, "wide")[0].row.values[999] as { blob: Uint8Array }).blob).toString("hex") === "99" && ak.copy.applicationId === 77,
  "a large text and a large blob of a table without row numbers are blobs of their own, a key that is the row number is used when the three names are taken, and 1,000 columns are read");
ok(String(stored.rowid) === String(all.prepare("SELECT _rowid_ FROM vec_vector_chunks00").pluck().get()) && oddRow.rowid === 11n && Buffer.from((oddRow.values[1] as { text: Uint8Array }).text).toString() === "declared", "a table that declares a column named rowid keeps SQLite's inner row number beside it");
ok(Number(rowsOf(ak, "sqlite_sequence").find((r) => Buffer.from((r.row.values[0] as { text: Uint8Array }).text).toString() === "counted")!.row.values[1]) === 3 && table(ak, "counted").rows === 2 && ak.copy.schema.some((m) => m.type === "trigger" && m.name === "trig") && ak.copy.schema.some((m) => m.name === "fts" && /fts5/.test(m.sql!)),
  "the counter of a table that counts stays above its highest row, and the schema has every row, triggers and virtual tables too");
ok(JSON.stringify(table(ak, "made").columns) === '["a"]' && ak.copy.encoding === "UTF-8" && ak.copy.pageSize === 4096 && ak.copy.userVersion === 0, "a generated column is left out, and the file's own settings are in the copy");
all.pragma("user_version = 5");
all.exec("CREATE TABLE no_number (rowid, _rowid_, oid)");
const blocked = await thrown(() => copyOf(all));
ok((await thrown(() => [...readRun(Uint8Array.of(1, 0, 0, 0, 0, 0, 1))]))?.message.includes("without columns") === true, "a run that says it has no columns is refused, and not read for ever");
const failing = await thrown(() => beginCopy(all.name, () => { throw new Error("first failed"); }, undefined, watching));
ok(blocked?.message.includes("no_number") === true && failing?.message === "first failed" && seen.length === 1 && !seen[0].open, "a table whose row numbers cannot be read stops the copy by name, and a copy that fails as it begins closes its connection");
all.exec("DROP TABLE no_number; CREATE TABLE no_alias (id TEXT PRIMARY KEY, rowid, _rowid_, oid)");
ok((await thrown(() => copyOf(all)))?.message.includes("no_alias") === true, "a key that SQLite keeps an index of its own for is not taken for the row number");
all.exec("DROP TABLE no_alias");
const lying = beginCopy(all.name, () => 0);
ok((await thrown(() => lying.rows(async () => ({ hash: "0".repeat(64) }))))?.message.includes("was kept as") === true, "a blob kept under another hash than its own stops the copy");
lying.end();
ok((await copyOf(all)).copy.userVersion === 5, "the schema version is read from the file");
const named = await copyOf(all, () => {}, undefined, (path) => { const db = openSource(path); db.pragma("full_column_names = ON"); db.pragma("short_column_names = OFF"); return db; });
ok(named.copy.tables.length === ak.copy.tables.length && named.copy.schema.length === ak.copy.schema.length, "a connection that names its columns another way copies every table");
const other = new Database(join(dir, "other.db"));
made.push(other);
other.exec("PRAGMA page_size = 8192; PRAGMA encoding = 'UTF-16le'; CREATE TABLE t (v); INSERT INTO t VALUES ('ab')");
const ok16 = await copyOf(other);
ok(ok16.copy.pageSize === 8192 && ok16.copy.encoding === "UTF-16le" && Buffer.from((rowsOf(ok16, "t")[0].row.values[0] as { text: Uint8Array }).text).toString("hex") === "61006200", "the page size and the text encoding are the file's own, and text is kept in the file's bytes");
other.close();
const two = fresh();
two.exec("CREATE TABLE a (v); CREATE TABLE b (v); INSERT INTO a VALUES (1); INSERT INTO b VALUES (1)");
const stopped = beginCopy(two.name, () => 0, undefined, watching), reached: number[] = [];
ok((await thrown(() => stopped.rows(async (bytes) => { reached.push(bytes.length); stopped.end(); return { hash: sha(bytes) }; })))?.message.includes("was ended") === true && reached.length === 1 && !seen.at(-1)!.open, "a copy that is ended between two tables stops, hands over no other table, and closes its connection");
stopped.end();
const never = beginCopy(two.name, () => 0, undefined, watching);
never.end();
ok((await thrown(() => never.rows(async () => { reached.push(0); return { hash: "" }; })))?.message.includes("was ended") === true && reached.length === 1 && !seen.at(-1)!.open, "a copy that was ended before its rows were asked for hands over nothing");
const lateEnd = beginCopy(two.name, () => 0), lateSeen: number[] = [];
const tooLate = await thrown(() => lateEnd.rows(async (bytes) => { lateSeen.push(bytes.length); queueMicrotask(() => queueMicrotask(() => lateEnd.end())); return { hash: sha(bytes) }; }));
ok(tooLate?.message.includes("was ended") === true && lateSeen.length === 1, "a copy that is ended just after a blob was kept hands over no next one");
const midway = beginCopy(big.name, () => 0, undefined, watching);
let handed = 0;
const cutShort = await thrown(() => midway.rows(async (bytes) => { if (handed++ === 1) midway.end(); return { hash: sha(bytes) }; }));
ok(cutShort?.message.includes("was ended") === true && handed === 2 && !seen.at(-1)!.open, "a copy that is ended in the middle of a table stops there, and closes its connection once the table is let go");

const shade = fresh();
shade.exec("CREATE TABLE t (v); INSERT INTO t VALUES (111); CREATE TABLE u (id INTEGER PRIMARY KEY, rowid, _rowid_, oid); INSERT INTO u VALUES (5, 1, 2, 3)");
const shaded = await copyOf(shade, () => {}, undefined, (path) => { const db = openSource(path); db.exec("CREATE TEMP TABLE t (w, v); INSERT INTO temp.t VALUES (0, 222); CREATE TEMP TABLE u (id TEXT PRIMARY KEY, rowid, _rowid_, oid)"); return db; });
ok(JSON.stringify(table(shaded, "t").columns) === '["v"]' && rowsOf(shaded, "t")[0].row.values[0] === 111n && rowsOf(shaded, "u")[0].row.rowid === 5n && shaded.copy.schema.length === 2, "a table of the same name that the connection holds for itself is not the one that is copied");
const plainOpen = openSource(shade.name);
ok(plainOpen.readonly === true && (await thrown(() => openSource(join(dir, "none.db")))) !== null, "the copy opens the file so that it cannot write to it, and makes no file that is not there");
plainOpen.close();
const turned = await copyOf(big, () => {}, undefined, (path) => { const db = openSource(path); db.pragma("reverse_unordered_selects = ON"); return db; });
ok(JSON.stringify(turned.copy.tables) === JSON.stringify((await copyOf(big)).copy.tables), "a connection that reads tables backwards where no order is asked for gives the same runs");
const fat = fresh();
fat.exec(`CREATE TABLE e (k INTEGER PRIMARY KEY, v BLOB) WITHOUT ROWID; INSERT INTO e VALUES (1, zeroblob(${LARGE + 1})), (2, zeroblob(${LARGE + 1})), (3, zeroblob(${LARGE + 1}))`);
ok((await scansWith(165, fat)) === 2 && (await scansWith(164, fat)) === 3, "a large value counts toward the room as the 37 bytes its run holds of it");
const longKeys = fresh();
longKeys.exec("CREATE TABLE e (n BLOB PRIMARY KEY) WITHOUT ROWID");
for (let i = 1; i <= 3; i++) longKeys.prepare("INSERT INTO e VALUES (?)").run(Buffer.alloc(LARGE + 1, i));
ok(table(await copyOf(longKeys), "e").runs.length === 3 && (await scansWith(2 * LARGE, longKeys)) === 4, "a large key counts whole, as it is held to sort its run by");
const pair = (a: bigint, b: bigint) => { const run = Buffer.alloc(24); run.set([1, 1, 0, 0, 0, 1]); run.writeBigInt64BE(a, 6); run.writeBigInt64BE(b, 15); return run; };
const reads = async (a: bigint, b: bigint) => (await thrown(() => [...readRun(pair(a, b))])) === null;
ok((await reads(0n, 1n)) && (await reads(-1000n, -1n)) && (await reads(999n, 999n)) === false && (await reads(1n, 0n)) === false && (await reads(0n, 1000n)) === false && (await reads(-1n, 0n)) === false && [...readRun(pair(0n, 999n))].map((r) => r.rowid).join() === "0,999",
  "a run whose row numbers do not rise, or are of two ranges, is refused");
const one = Buffer.from([1, 0, 0, 0, 0, 1]), sized = (n: number) => { const b = Buffer.alloc(5 + n); b[0] = 4; b.writeUInt32BE(n, 1); return Buffer.concat([one, b]); };
ok((await thrown(() => [...readRun(Buffer.from("010000000001027ff8000000000000", "hex"))])) !== null && [...readRun(Buffer.from("010000000001027ff0000000000000", "hex"))][0].values[0] === Infinity && (await thrown(() => [...readRun(sized(LARGE + 1))])) !== null && [...readRun(sized(LARGE))].length === 1,
  "a run with a real that SQLite does not keep, or with a value over 256 KB in itself, is refused");
const lone = fresh();
lone.exec("CREATE TABLE a (v); INSERT INTO a VALUES (1)");
const inLast = beginCopy(lone.name, () => 0);
ok((await thrown(() => inLast.rows(async (bytes) => { inLast.end(); return { hash: sha(bytes) }; })))?.message.includes("was ended") === true, "a copy that is ended while its last blob is kept fails, and is not taken for a whole one");
const queue = fresh(), later: string[] = [];
queue.exec("CREATE TABLE a (v); INSERT INTO a VALUES (1); CREATE TABLE e (k PRIMARY KEY) WITHOUT ROWID; INSERT INTO e VALUES (1)");
const quit = beginCopy(queue.name, () => 0, undefined, (path) => new Proxy(openSource(path), { get: (t, k) => { const v = Reflect.get(t, k, t); return typeof v !== "function" ? v : (...a: unknown[]) => { if (k === "prepare" && /"e"/.test(String(a[0]))) later.push(String(a[0])); return v.apply(t, a); }; } }));
ok((await thrown(() => quit.rows(async (bytes) => { quit.end(); return { hash: sha(bytes) }; })))?.message.includes("was ended") === true && later.length === 0, "a copy that is ended asks nothing more of the next table");
const afterLast = beginCopy(lone.name, () => 0);
const bare = fresh();
bare.exec("CREATE TABLE a (v)");
const noRows = beginCopy(bare.name, () => 0), pending = noRows.rows(async (bytes) => ({ hash: sha(bytes) }));
noRows.end();
ok((await thrown(() => afterLast.rows(async (bytes) => { queueMicrotask(() => queueMicrotask(() => afterLast.end())); return { hash: sha(bytes) }; })))?.message.includes("was ended") === true && (await thrown(() => pending))?.message.includes("was ended") === true,
  "a copy that is ended after its last blob, or while it reads a table with no rows, fails too");
const live = fresh();
live.exec("CREATE TABLE docs (id INTEGER PRIMARY KEY, v); CREATE TABLE folders (id INTEGER PRIMARY KEY, v); CREATE TABLE tomb (hash TEXT PRIMARY KEY) WITHOUT ROWID; INSERT INTO docs VALUES (1, 'before'); INSERT INTO folders VALUES (1, 'before'); INSERT INTO tomb VALUES ('before')");
const second = new Database(live.name, { readonly: true });
made.push(second);
const write = (v: string) => live.exec(`BEGIN; UPDATE docs SET v = '${v}'; INSERT INTO docs VALUES (NULL, '${v}'); UPDATE folders SET v = '${v}'; INSERT INTO tomb VALUES ('${v}'); COMMIT`);
write("before the copy");
const c = beginCopy(live.name, (ask) => { const n = ask("SELECT count(*) FROM docs")[0][0]; second.exec("BEGIN"); second.prepare("SELECT count(*) FROM docs").get(); write("right after the first read"); return n; });
write("once the copy has begun");
let puts = 0;
const blobs = new Map<string, Uint8Array>(), copy = await c.rows(async (bytes) => { if (puts++ === 0) write("after the first table"); const hash = sha(bytes); blobs.set(hash, Uint8Array.from(bytes)); return { hash }; });
c.end();
const frozen: Kept = { copy, blobs, first: c.first };
ok(c.first === 2n && puts >= 3 && unequal(frozen, second).length === 0 && rowsOf(frozen, "tomb").length === 2 && rowsOf(frozen, "docs").length === 2 && unequal(frozen, live).length === 3, "the copy is what a second reader sees who began with it: a write before it began is in it, and a write right after its first read, one before its rows are read and one after its first table are in none of its tables");
second.exec("COMMIT");
ok(unequal(await copyOf(live), live).length === 0, "the next copy has every write");

second.close();
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
