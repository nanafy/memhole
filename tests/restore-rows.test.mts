import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "memhole-restore-rows-")), out = join(dir, "built");
const made: Database.Database[] = [], home = process.cwd();
process.on("exit", () => { process.chdir(home); for (const db of made) if (db.open) db.close(); rmSync(dir, { recursive: true, force: true }); });
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
Object.assign(process.env, { MEMHOLE_HOME: join(dir, "home"), MEMHOLE_DB: join(dir, "home", "memory.db"), MEMHOLE_CONFIG: join(dir, "home", "config.json"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved") });
for (const d of [join(dir, "home"), out]) mkdirSync(d);

const { beginCopy } = await import("../core/backup-rows.ts");
const { SCHEMA_VERSION, openDb } = await import("../core/db.ts");
const { buildRows, RestoreRefused } = await import("../core/restore-rows.ts");
type IndexCopy = import("../core/backup-rows.ts").IndexCopy;

let failed = 0, files = 0, reads = 0;
const strays: string[] = [];
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const q = (n: string) => `"${n.replaceAll('"', '""')}"`;
const open = (path: string, readonly = false) => { const db = new Database(path, { readonly }); made.push(db); return db; };
const fresh = () => { const db = open(join(dir, `${files++}.db`)); sqliteVec.load(db); return db; };

type Kept = { copy: IndexCopy; blobs: Map<string, Uint8Array> };
type Change = (copy: IndexCopy, held: Set<string>, blobs: Map<string, Uint8Array>) => void;
async function copyOf(db: Database.Database): Promise<Kept> {
  const blobs = new Map<string, Uint8Array>(), c = beginCopy(db.name, () => 0);
  try { return { copy: await c.rows(async (bytes) => { const hash = sha(bytes); blobs.set(hash, Uint8Array.from(bytes)); return { hash }; }), blobs }; } finally { c.end(); }
}
const build = (k: Kept, change: Change = () => {}, path = join(out, `${files++}.db`)) => {
  const copy = structuredClone(k.copy), held = new Set(k.blobs.keys()), blobs = new Map(k.blobs);
  change(copy, held, blobs);
  const base = basename(path), own = () => readdirSync(out).filter((n) => n.startsWith(base)).join();
  return buildRows(copy, held, async (hash) => { reads++; if (own() !== base) strays.push(own()); const b = blobs.get(hash); if (!b) throw new Error(`no blob ${hash}`); return b; }, path);
};
async function stops(k: Kept, change: Change, said: RegExp, refusal: "list" | "late" | false = "list") {
  const before = readdirSync(out).join(), read = reads, e = await build(k, change).then(() => null, (err: Error) => err);
  return e !== null && said.test(e.message) && e instanceof RestoreRefused === (refusal !== false) && (refusal !== "list" || reads === read) && (refusal !== "late" || reads > read) && readdirSync(out).join() === before;
}
function cells(db: Database.Database, name: string) {
  const columns = (db.prepare(`PRAGMA main.table_xinfo(${q(name)})`).all() as { name: string }[]).map((c) => c.name);
  const inner = ["rowid", "_rowid_", "oid"].find((n) => !columns.some((c) => c.toLowerCase() === n)) ?? '"id"';
  const keyed = db.prepare("SELECT wr FROM pragma_table_list WHERE schema = 'main' AND name = ?").pluck().get(name);
  return (db.prepare(`SELECT ${keyed ? "''" : `CAST(${inner} AS TEXT)`}, ${columns.map((c) => `typeof(${q(c)}) || ':' || hex(${q(c)})`).join(", ")} FROM main.${q(name)}`).raw().all() as unknown[][]).map((r) => JSON.stringify(r)).sort();
}
const tablesOf = (db: Database.Database) => db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%' AND name NOT GLOB 'fts_*' AND name NOT GLOB 'f2_*' AND name NOT GLOB 'sqlite_stat*' ORDER BY name").pluck().all() as string[];
const unequal = (a: Database.Database, b: Database.Database) => tablesOf(a).filter((n) => { const want = cells(a, n); return !tablesOf(b).includes(n) || JSON.stringify(want) !== JSON.stringify(cells(b, n)); });
const schemaOf = (rows: unknown[]) => (rows as { type: string; name: string; tbl_name: string; sql: string | null }[]).map((m) => JSON.stringify([m.type, m.name, m.tbl_name, m.sql])).sort();
const notBuilt = (m: { name: string }) => /^(vec|fts|f2|fts_(data|idx|docsize|config)|f2_(data|idx|content|docsize|config)|sqlite_stat\d)$/.test(m.name);

const all = fresh(), huge = Buffer.alloc(300 * 1024, "h");
all.exec(`
  CREATE TABLE odd (a, b TEXT, c INTEGER, d REAL, e BLOB, n NUMERIC);
  CREATE TABLE "named ""rowid" ("a col", "rowid", "_rowid_");
  CREATE TABLE taken (id INTEGER PRIMARY KEY, rowid, oid, _rowid_);
  CREATE TABLE two (a TEXT, b INTEGER, v, PRIMARY KEY (a, b)) WITHOUT ROWID;
  CREATE TABLE counted (id INTEGER PRIMARY KEY AUTOINCREMENT, v);
  CREATE TABLE later (id INTEGER PRIMARY KEY AUTOINCREMENT, v);
  CREATE TABLE made (a, b AS (a * 2) STORED);
  CREATE VIRTUAL TABLE vec USING vec0(embedding float[4], project text);
  CREATE VIRTUAL TABLE fts USING fts5(text, content = '', contentless_delete = 1);
  CREATE VIRTUAL TABLE f2 USING fts5(text);
  CREATE TABLE child (id INTEGER PRIMARY KEY, parent REFERENCES child (id), up REFERENCES later (id), n CHECK (n > 0));
  CREATE TABLE forgotten (session TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE docs (id INTEGER PRIMARY KEY, session_id TEXT, text TEXT);
  CREATE INDEX docs_session ON docs (session_id);
  CREATE VIEW seen AS SELECT id FROM docs;
  CREATE TABLE "trigger audit" (v); CREATE TRIGGER audit AFTER INSERT ON "trigger audit" BEGIN SELECT 1; END;
  INSERT INTO docs VALUES (1, 's3', 'of a chat that was forgotten later'), (2, 's4', 'kept');
  INSERT INTO forgotten VALUES ('s3');
  CREATE TRIGGER docs_forgotten BEFORE INSERT ON docs WHEN EXISTS (SELECT 1 FROM forgotten WHERE session = NEW.session_id) BEGIN SELECT RAISE(ABORT, 'this chat is forgotten'); END;
  INSERT INTO odd (rowid, a, b, c, d, e, n) VALUES (${2n ** 40n}, CAST(3 AS REAL), CAST(x'66fffe0067' AS TEXT), 9007199254740993, 1e999, x'', '12abc'), (-5, -0.0, '', -9223372036854775808, 1.5, NULL, 2.5), (1, '', NULL, 9223372036854775807, NULL, x'00ff', 1e300);
  INSERT INTO "named ""rowid" (oid, "a col", "rowid", "_rowid_") VALUES (11, 'v', 'declared', 5);
  INSERT INTO taken VALUES (456, 1, 2, 3);
  INSERT INTO two VALUES ('k', 1, 'one'), ('k', 2, CAST(2 AS REAL));
  INSERT INTO counted (v) VALUES ('a'), ('b'), ('c'); DELETE FROM counted WHERE id = 3;
  INSERT INTO later (v) VALUES ('a'), ('b'); DELETE FROM sqlite_sequence WHERE name = 'later';
  INSERT INTO made (a) VALUES (21); INSERT INTO made (rowid, a) VALUES (999, 1), (1000, 2), (1001, 3);
  INSERT INTO fts (rowid, text) VALUES (1, 'kept words'), (2, 'more words'); INSERT INTO f2 (rowid, text) VALUES (1, 'stored words');
  INSERT INTO child VALUES (2, NULL, 1, 1), (1, 2, 2, 1); PRAGMA ignore_check_constraints = ON; INSERT INTO child VALUES (3, 1, 1, -1);
  PRAGMA application_id = 77; PRAGMA user_version = ${SCHEMA_VERSION};
`);
all.prepare("INSERT INTO odd (rowid, a, b) VALUES (9, ?, ?)").run(huge, huge.toString());
all.prepare("INSERT INTO two VALUES ('large', 1, ?)").run(huge.toString().replaceAll("h", "k"));
for (const [id, v] of [[1n, [1, 2, 3, 4]], [2n, [5, 6, 7, 8]], [3n, [9, 9, 9, 9]]] as [bigint, number[]][]) all.prepare("INSERT INTO vec (rowid, embedding, project) VALUES (?, ?, ?)").run(id, Buffer.from(new Float32Array(v).buffer), "p");
all.prepare("DELETE FROM vec WHERE rowid = 2").run();
const ak = await copyOf(all), first = await build(ak).catch((e: Error) => e);
ok(!(first instanceof Error), `an index with odd values, a row of a forgotten chat, a vector table and a keyword table is built${first instanceof Error ? `: ${first.message}` : ""}`);
if (first instanceof Error) process.exit(1);
const built = open(first.path, true), names = tablesOf(all), one = (sql: string) => built.prepare(sql).raw().get() as unknown[];
ok(unequal(all, built).length === 0 && JSON.stringify(tablesOf(built)) === JSON.stringify(names) && names.includes("vec_vector_chunks00") && names.includes("sqlite_sequence") && names.length > 12 && first.tables === names.length,
  `every ordinary table is equal in type, bytes and inner row number (${unequal(all, built).join(", ") || `${names.length} tables`})`);
ok(JSON.stringify(one(`SELECT typeof(a), hex(b), CAST(c AS TEXT), typeof(d), typeof(e), length(e), typeof(n) FROM odd WHERE rowid = ${2n ** 40n}`)) === '["real","66FFFE0067","9007199254740993","real","blob",0,"text"]' && Object.is(one("SELECT a FROM odd WHERE rowid = -5")[0], -0) && JSON.stringify(one("SELECT typeof(b), length(b), typeof(e) FROM odd WHERE rowid = -5")) === '["text",0,"null"]',
  "text keeps bytes that are no UTF-8 and a NUL, 3.0 stays a real in a column with no type, and -0.0, infinity, 2^53 + 1, an empty text and an empty blob stay what they are");
ok(JSON.stringify(one("SELECT typeof(a), length(a), typeof(b), length(b) FROM odd WHERE rowid = 9")) === `["blob",${huge.length},"text",${huge.length}]` && JSON.stringify(one('SELECT oid, "rowid", "_rowid_" FROM "named ""rowid"')) === '[11,"declared",5]' && JSON.stringify(one("SELECT id, rowid FROM taken")) === "[456,1]" && JSON.stringify(one("SELECT a, b FROM made")) === "[21,42]" && cells(built, "two").length === 3,
  "a 300 KB value, a declared column named rowid beside the inner number, a key that is the row number, a generated column and a table without row numbers are as they were");
ok(JSON.stringify(schemaOf(built.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master").all())) === JSON.stringify(schemaOf(ak.copy.schema.filter((m) => !notBuilt(m)))) && ak.copy.schema.filter(notBuilt).length === 12 && ["docs_session", "seen", "docs_forgotten"].every((n) => ak.copy.schema.some((m) => m.name === n)),
  "the built file's schema rows are the list's, its index, view and trigger too, but for the virtual tables and the keyword table's storage");
ok(JSON.stringify(first.virtual) === JSON.stringify(ak.copy.schema.filter((m) => m.name === "vec")) && first.virtual.length === 1 && JSON.stringify(first.keyword) === JSON.stringify(ak.copy.schema.filter((m) => m.name === "fts" || m.name === "f2")) && first.keyword.length === 2 && first.statistics.length === 0 && first.rows === names.reduce((n, t) => n + cells(all, t).length, 0),
  "the build hands back the schema rows of the vector table and the keyword tables that are still to make, and the rows it counted");
ok(JSON.stringify(one("SELECT parent, up, n FROM child WHERE id = 3")) === "[1,1,-1]" && ak.copy.schema.some((m) => m.type === "trigger" && m.name === "audit"), "a row that refers to a later row or breaks a CHECK goes in as it was, and a trigger may have a name that a table's name ends with");
ok(built.pragma("quick_check", { simple: true }) === "ok" && built.pragma("user_version", { simple: true }) === SCHEMA_VERSION && built.pragma("application_id", { simple: true }) === 77 && built.pragma("encoding", { simple: true }) === "UTF-8" && readdirSync(out).length === 1, "quick_check answers ok, the file has the list's two numbers, and no side file is beside it");
built.close();
const again = open(first.path);
const refusedRow = (() => { try { again.prepare("INSERT INTO docs VALUES (NULL, 's3', 'new')").run(); return ""; } catch (e) { return (e as Error).message; } })();
ok(again.prepare("SELECT count(*) FROM docs WHERE session_id = 's3'").pluck().get() === 1 && refusedRow === "this chat is forgotten" && again.prepare("INSERT INTO docs VALUES (NULL, 's5', 'new')").run().changes === 1, "the row of a forgotten chat is restored, and the trigger then refuses a new one");
ok(JSON.stringify(again.prepare("SELECT rowid, name, seq FROM sqlite_sequence WHERE name IN ('counted', 'later')").raw().all()) === '[[1,"counted",3]]' && again.prepare("SELECT max(id) FROM counted").pluck().get() === 2 && again.prepare("INSERT INTO counted (v) VALUES ('d')").run().lastInsertRowid === 4, "the counter of a table that counts is the backup's, above the highest row left, and a table whose counter the source lacked gets none");
again.close();

const largeOf = (k: Kept) => [...k.blobs].find(([, b]) => b.length === huge.length && b[0] === 0x6b)![0], t = (c: IndexCopy, name: string) => c.tables.find((x) => x.name === name)!;
ok((await stops(ak, (c) => { c.userVersion++; }, /newer memhole/)) && (await stops(ak, (c) => { c.userVersion--; }, /older version/)) && (await stops(ak, (c) => { c.encoding = "UTF-16le"; }, /UTF-8 only/)), "a list of a higher or a lower index version, or of another encoding, is refused");
ok((await stops(ak, (c, held) => { held.delete(t(c, "docs").runs[0][1]); }, /does not name a file/)) && (await stops(ak, (_, held) => { held.delete(largeOf(ak)); }, /does not name a file/, "late")), "a run whose blob the list does not name is refused before any blob is read, and a large value's once its run is read");
ok((await stops(ak, (c) => { c.tables.push({ ...t(c, "odd"), name: "ODD" }); }, /same name/)) && (await stops(ak, (c) => { c.schema = c.schema.filter((m) => m.name !== "two"); }, /two has no schema row/)) && (await stops(ak, (c) => { c.tables = c.tables.filter((x) => x.name !== "two"); }, /two has a schema row and no rows/)) && (await stops(ak, (c) => { c.schema.push({ ...c.schema.find((m) => m.name === "seen")!, name: "DOCS" }); }, /names DOCS twice/)) && (await stops(ak, (c) => { t(c, "docs").rows++; }, /runs of docs do not add up/)) && (await stops(ak, (c) => { t(c, "two").columns = ["a", "A", "v"]; }, /two names a column twice/)),
  "two tables or two schema rows whose names are the same to SQLite, a table with no schema row or with a schema row and no rows, runs that do not add up and a column named twice are refused");
ok((await stops(ak, (c) => { c.schema.push({ type: "table", name: "sqlite_other", tbl_name: "sqlite_other", sql: "CREATE TABLE sqlite_other (a)" }); c.tables.push({ name: "sqlite_other", columns: ["a"], rowids: true, rows: 0, runs: [] }); }, /sqlite_other/)), "a list with a table sqlite_other stops the build");
ok((await stops(ak, (c) => { t(c, "docs").runs[0][2]--; t(c, "docs").rows--; }, /docs cannot be built: its run 0 stored 2 rows and the list says 1/, false)) && (await stops(ak, (_c, _h, blobs) => { blobs.set(largeOf(ak), huge.subarray(1)); }, /bytes and the run says/, false)), "a run with another count of rows than the list says, or a large value of another length, stops the build");
ok((await stops(ak, (c) => { c.schema.find((m) => m.name === "two")!.sql += "; CREATE TABLE evil (x)"; }, /schema row of two cannot be run/, false)) && (await stops(ak, (c) => { t(c, "odd").columns = ["e", "b", "c", "d", "a", "n"]; }, /odd cannot be built: its columns are not/, false)), "a schema row with a second statement, or a table whose columns are not the list's in their order, stops the build");
ok((await stops(ak, (c) => { const r = t(c, "odd").runs; r.find((x) => x[0] === "-1")![1] = r.find((x) => x[0].length > 2)![1]; }, /odd cannot be built: its run -1 holds the row number 1099511627776, which belongs to the run 1099511627/, false)) && (await stops(ak, (c) => { const r = t(c, "odd").runs; r[2] = [...r[0]]; }, /odd names a run twice/)) && (await stops(ak, (c) => { const x = t(c, "two"); x.runs.push([...x.runs[0]]); x.rows += x.runs[0][2]; }, /two names a run twice/)), "a run that holds a row number of another run's range stops the build, and a list that names a run twice is refused, of a table with row numbers or without");
ok((await stops(ak, (c) => { const x = t(c, "two"); x.runs.push([x.runs[0][0], t(c, "docs").runs[0][1], 1]); x.rows++; }, /two names a run twice/)) && (await stops(ak, (c) => { t(c, "odd").runs.find((x) => x[0] === "-1")![0] = "34"; }, /odd cannot be built: its run 34 holds the row number -5, which belongs to the run -1/, false)), "a run's number that comes twice with another blob is refused, and a run of negative row numbers under another number stops the build");
const refusedPath = join(dir, "refused.db");
openDb(refusedPath).exec("DROP INDEX docs_hash; CREATE TABLE docs_hash (a)").close();
const refusal = (() => { try { made.push(openDb(refusedPath)); return ""; } catch (e) { return String(e); } })(), gone = (() => { try { rmSync(refusedPath); return true; } catch { return false; } })();
ok(/docs_hash/.test(refusal) && gone, "openDb lets go of a file that it refuses while it adds what the file lacks");
const early = (name: string, sql: string): Change => (c, _held, blobs) => { c.schema.find((m) => m.name === name)!.sql = sql; blobs.delete(t(c, "sqlite_sequence").runs[0][1]); };
ok((await stops(ak, early("docs_session", "CREATE INDEX docs_session ON docs (nowhere)"), /sqlite_sequence cannot be built: no blob/, false)) && (await stops(ak, early("seen", "CREATE VIEW seen AS SELECT FROM"), /sqlite_sequence cannot be built: no blob/, false)), "indexes and views are made after every row is in");
const taken = join(out, "taken.db");
writeFileSync(taken, "mine");
const listed = () => readdirSync(out).join(), was = listed(), fails = (path: string, change: Change = () => {}) => build(ak, change, path).then(() => false, () => readFileSync(taken, "utf8") === "mine" && listed() === was);
process.chdir(out);
ok((await fails(taken)) && (await fails(`${taken} `)) && (await fails(" taken.db ")) && (await build(ak, () => {}, join(out, "new.db ")).then(() => "", (e: Error) => e.message)).includes("ends with a space") && listed() === was, "a file that is there is not built over or emptied, and nothing is built under a name that ends with a space");
const spaced = await build(ak, () => {}, " taken.db").then((b) => b.path, (e: Error) => e.message);
process.chdir(home);
ok(spaced === join(out, " taken.db") && readFileSync(taken, "utf8") === "mine" && listed() === ` taken.db,${was}`, "a name that begins with a space is built under that name, and not into the file of the name without it");
const linked: boolean[] = [];
for (const [n, side] of ["", "-journal", "-wal", "-shm"].entries()) {
  const base = join(out, `link${n}.db`), nowhere = join(out, `nowhere${n}`);
  try { symlinkSync(nowhere, base + side, "file"); } catch { console.log(`skip  no right to make a symlink, so a junction stands at ${base + side}`); symlinkSync(nowhere, base + side, "junction"); }
  const now = listed(), said = await build(ak, () => {}, base).then(() => "", (e: Error) => e.message);
  linked.push(said.includes(`link${n}.db${side} is there already`) && lstatSync(base + side).isSymbolicLink() && listed() === now && !now.includes("nowhere"));
}
ok(linked.join() === "true,true,true,true", "a link that leads nowhere at the name or at a side name stops the build, stays, and nothing is made where it points");
const twice = fresh();
twice.exec(`CREATE TABLE i (id INTEGER PRIMARY KEY ON CONFLICT IGNORE, v) WITHOUT ROWID; CREATE TABLE r (k PRIMARY KEY ON CONFLICT REPLACE, v) WITHOUT ROWID; INSERT INTO i VALUES (1, 'a'); INSERT INTO r VALUES ('k', 'a'); PRAGMA user_version = ${SCHEMA_VERSION}`);
const tk = await copyOf(twice), doubled = (name: string): Change => (c) => { const x = t(c, name); x.runs.push(["extra", x.runs[0][1], 1]); x.rows++; };
ok((await stops(tk, doubled("i"), /i cannot be built: its run extra stored 0 rows and the list says 1/, false)) && (await stops(tk, doubled("r"), /r cannot be built: it holds 1 rows and the list says 2/, false)), "a row that the table ignores or puts in the place of another stops the build");

const stat = fresh();
stat.exec(`CREATE TABLE gone (id INTEGER PRIMARY KEY AUTOINCREMENT); INSERT INTO gone DEFAULT VALUES; DROP TABLE gone; CREATE TABLE memhole_restore_counts (a); CREATE TABLE s (a, b); CREATE INDEX s_a ON s (a); INSERT INTO s VALUES (1, 2), (1, 3), (2, 4); ANALYZE; PRAGMA user_version = ${SCHEMA_VERSION}`);
const sk = await copyOf(stat), second = await build(sk), sb = open(second.path, true);
const stats = stat.prepare("SELECT name FROM sqlite_master WHERE name GLOB 'sqlite_stat*'").pluck().all() as string[];
ok(stats.length > 1 && stats.every((n) => sk.copy.tables.some((x) => x.name === n)) && second.statistics.join() === stats.join() && JSON.stringify(tablesOf(sb)) === '["memhole_restore_counts","s","sqlite_sequence"]' && sb.prepare("SELECT count(*) FROM sqlite_master WHERE name GLOB 'sqlite_stat*' OR name GLOB 'memhole*_'").pluck().get() === 0 && unequal(stat, sb).length === 0 && sb.pragma("quick_check", { simple: true }) === "ok",
  "a source after ANALYZE is built without its statistics tables, the build names each it left out, and its helper table takes no name of the backup's");

const pragma = Database.prototype.pragma, untaken: string[] = [];
try {
  for (const name of ["journal_mode", "synchronous", "encoding", "foreign_keys", "ignore_check_constraints"]) {
    Database.prototype.pragma = function (this: Database.Database, source: string, options?: Database.PragmaOptions) { return source === name ? "other" : pragma.call(this, source, options); };
    const read = reads;
    if (!(await stops(ak, () => {}, new RegExp(`did not take ${name} = `), false)) || reads !== read) untaken.push(name);
  }
} finally { Database.prototype.pragma = pragma; }
ok(untaken.length === 0, `a setting that reads back as another value stops the build with no blob read and no file left${untaken.length ? ` (not ${untaken.join(", ")})` : ""}`);
ok(strays.length === 0 && reads > 100, `at each of the ${reads} reads of a blob the folder held the new file and no side file${strays.length ? ` (${strays[0]})` : ""}`);

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
