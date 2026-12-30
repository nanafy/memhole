import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "memhole-restore-virtual-")), out = join(dir, "built");
const made: Database.Database[] = [];
process.on("exit", () => { for (const db of made) if (db.open) db.close(); rmSync(dir, { recursive: true, force: true }); });
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
Object.assign(process.env, { MEMHOLE_HOME: join(dir, "home"), MEMHOLE_DB: join(dir, "home", "memory.db"), MEMHOLE_CONFIG: join(dir, "home", "config.json"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved") });
for (const d of [join(dir, "home"), out]) mkdirSync(d);

const { beginCopy } = await import("../core/backup-rows.ts");
const { SqliteBackend } = await import("../core/backend.ts");
const { EMBED_DIM, SCHEMA_VERSION, openDb } = await import("../core/db.ts");
const { buildRows, RestoreRefused } = await import("../core/restore-rows.ts");
const { buildVirtual } = await import("../core/restore-virtual.ts");
const { matchTerms, respaceKeywords, spaced, SPACED_UP_TO } = await import("../core/unspaced.ts");
type IndexCopy = import("../core/backup-rows.ts").IndexCopy;

let failed = 0, files = 0, reads = 0, side = "", seen: string[] = [], told: unknown;
const strays: string[] = [], unsafe: Database.Database[] = [], { close, unsafeMode } = Database.prototype;
Database.prototype.unsafeMode = function (this: Database.Database, on?: boolean) { unsafe.push(this); return unsafeMode.call(this, on); };
Database.prototype.close = function (this: Database.Database) { if (this.open && this.name.startsWith(out)) told = this.pragma("query_only", { simple: true }); close.call(this); if (side && this.name.startsWith(out)) appendFileSync(this.name + side, ""); return this; };
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const q = (n: string) => `"${n.replaceAll('"', '""')}"`;
const index = (path: string) => { const db = openDb(path); made.push(db); return db; };

type Kept = { copy: IndexCopy; blobs: Map<string, Uint8Array> };
async function copyOf(db: Database.Database): Promise<Kept> {
  const blobs = new Map<string, Uint8Array>(), c = beginCopy(db.name, () => 0);
  try { return { copy: await c.rows(async (bytes) => { const hash = createHash("sha256").update(bytes).digest("hex"); blobs.set(hash, Uint8Array.from(bytes)); return { hash }; }), blobs }; } finally { c.end(); }
}
async function build(k: Kept, change: (copy: IndexCopy, blobs: Map<string, Uint8Array>) => void = () => {}, hold?: (path: string) => void) {
  const copy = structuredClone(k.copy), blobs = new Map(k.blobs), path = join(out, `${files++}.db`), base = basename(path), own = () => readdirSync(out).filter((n) => n.startsWith(base)).join();
  change(copy, blobs);
  seen = [];
  const read = async (hash: string) => { reads++; seen.push(hash); hold?.(path); if (own() !== base || unsafe.some((db) => db.open)) strays.push(own()); return blobs.get(hash)!; };
  return buildVirtual(copy, await buildRows(copy, k.blobs.keys(), read, path), read);
}
async function stops(k: Kept, said: RegExp, refused: boolean, change?: Parameters<typeof build>[1]) {
  const before = readdirSync(out).join(), e = await build(k, change).then(() => null, (err: Error) => err);
  return e !== null && said.test(e.message) && e instanceof RestoreRefused === refused && readdirSync(out).join() === before;
}
async function small(sql: string, plain = false) {
  const path = join(dir, `${files++}.db`), db = plain ? new Database(path) : index(path);
  made.push(db);
  db.exec(`${sql}; PRAGMA user_version = ${SCHEMA_VERSION}`);
  const k = await copyOf(db);
  db.close();
  return k;
}

const a = index(join(dir, "src.db")), A = new SqliteBackend(a), vecs = new Map<number, Float32Array>();
const LANES = [["transcript", "vec", "fts"], ["tool", "vec_tool", "fts_tool"], ["document", "vec_doc", "fts_doc"]] as const;
const WORDS = ["backup", "index", "restore", "sqlite", "merge", "token", "passage", "vector", "keyword", "harbour", "pump", "seal", "violin"];
let seed = 7;
const vecOf = () => Float32Array.from({ length: EMBED_DIM }, () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1);
function passage(i: number, text: string, keyword: string | null = spaced(text)) {
  const [source, vec, fts] = LANES[i % 50 === 0 ? 1 : i % 77 === 0 ? 2 : 0], v = vecOf();
  const doc = a.prepare("INSERT INTO docs(source, project, session_id, role, path, hash, text, kind, agent) VALUES (?, ?, ?, 'user', ?, ?, ?, 'conversation', 'claude')").run(source, `p${i % 5}`, `s${i % 40}`, `/x/${i}`, `h${i}`, text).lastInsertRowid;
  const id = Number(a.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)").run(doc, text).lastInsertRowid);
  a.prepare(`INSERT INTO ${vec}(rowid, embedding, project, source, agent) VALUES (?, ?, ?, ?, 'claude')`).run(BigInt(id), v, `p${i % 5}`, source);
  if (keyword !== null) a.prepare(`INSERT INTO ${fts}(rowid, text) VALUES (?, ?)`).run(BigInt(id), keyword);
  vecs.set(id, v);
  return id;
}
const special: Record<number, [string, (string | null)?]> = { 50: ["上海图书馆的旧报纸 in a tool's output"], 77: ["上海图书馆的旧报纸 in a document"], 101: ["我们昨天讨论了数据库备份 and the plan"], 102: ["ระบบสำรองข้อมูลของเรา works"], 301: ["a passage with qqxjzk that is deleted"], 401: ["a passage with zznokey and no keyword row", null] };
a.transaction(() => { for (let i = 1; i <= 1200; i++) passage(i, ...(special[i] ?? [`${Array.from({ length: 12 }, (_, n) => WORDS[(i * 7 + n * n) % WORDS.length]).join(" ")} n${i}`])); })();
a.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(a.prepare("INSERT INTO chunks(doc_id, text) SELECT doc_id, 'tailanchor of a second passage' FROM chunks WHERE id = 2").run().lastInsertRowid, spaced("tailanchor of a second passage"));
A.purgeDocs([5, 6, 7, 301, 1030, 1199, 1200], "local");
respaceKeywords(a, () => {});
const lostRow = passage(1201, "a keyword row whose passage is gone"), old = passage(1202, "上海图书馆的旧报纸", "上海图书馆的旧报纸");
a.prepare("DELETE FROM chunks WHERE id = ?").run(lostRow);
const markOf = (db: Database.Database) => db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(SPACED_UP_TO), top = a.prepare("SELECT max(id) FROM chunks").pluck().get() as number;

const ak = await copyOf(a), whole = await build(ak).catch((e: Error) => e);
ok(!(whole instanceof Error), `an index with three lanes of vectors and keywords is built${whole instanceof Error ? `: ${whole.stack}` : ""}`);
if (whole instanceof Error) process.exit(1);
ok(readdirSync(out).join() === basename(whole.path) && readFileSync(whole.path).subarray(18, 20).join() === "2,2" && told === 1, "the gate leaves the built index in WAL mode with no side file beside it, and the last connection on it was told to write nothing");
const b = index(whole.path), B = new SqliteBackend(b);
ok(b.pragma("quick_check", { simple: true }) === "ok" && b.pragma("user_version", { simple: true }) === SCHEMA_VERSION, "openDb takes the built index, and quick_check answers ok");

function cells(db: Database.Database, name: string) {
  const columns = (db.prepare(`PRAGMA main.table_xinfo(${q(name)})`).all() as { name: string }[]).map((c) => c.name);
  const inner = ["rowid", "_rowid_", "oid"].find((n) => !columns.some((c) => c.toLowerCase() === n)) ?? '"id"';
  const keyed = db.prepare("SELECT wr FROM pragma_table_list WHERE schema = 'main' AND name = ?").pluck().get(name);
  const rows = (db.prepare(`SELECT ${keyed ? "''" : `CAST(${inner} AS TEXT)`}, ${columns.map((c) => `typeof(${q(c)}) || ':' || hex(${q(c)})`).join(", ")} FROM main.${q(name)}`).raw().all() as unknown[][]).map((r) => JSON.stringify(r));
  return JSON.stringify(rows.filter((r) => !r.includes(Buffer.from(SPACED_UP_TO).toString("hex").toUpperCase())).sort());
}
const storage = /^fts(_tool|_doc)?_(data|idx|docsize|config)$/, tables = ak.copy.tables.map((t) => t.name).filter((n) => !storage.test(n)), unequal = tables.filter((n) => cells(a, n) !== cells(b, n));
ok(unequal.length === 0 && tables.length > 30 && tables.filter((n) => n.startsWith("vec")).length > 15, `every copied table that is no keyword storage, the vectors' storage too, is equal in type, bytes and inner row number (${unequal.join(", ") || `${tables.length} tables`})`);
const schemaOf = (rows: unknown[]) => JSON.stringify((rows as IndexCopy["schema"]).map((m) => JSON.stringify([m.type, m.name, m.tbl_name, m.sql])).sort());
ok(schemaOf(b.prepare("SELECT type, name, tbl_name, sql FROM sqlite_master").all()) === schemaOf(ak.copy.schema) && whole.virtual.length === 3 && whole.keyword.length === 3 && whole.changed.length === 0, "the built file's schema rows are the list's, the virtual tables' and the keyword storage's too, and the gate changed nothing");

const wrong: string[] = [];
for (const [source, vec] of LANES) {
  const ids = (a.prepare(`SELECT rowid FROM ${vec}_rowids ORDER BY rowid`).pluck().all() as number[]).filter((_, n) => n % 5 === 0).slice(0, 8);
  for (const id of ids) for (const project of ["", "p0"]) {
    const sql = (db: Database.Database) => JSON.stringify(db.prepare(`SELECT rowid, distance FROM ${vec} WHERE embedding MATCH ? AND k = 10${project && " AND project = 'p0'"}`).raw().all(vecs.get(id)));
    const fast = (x: InstanceType<typeof SqliteBackend>) => x.denseKnn(vecs.get(id)!, 10, { source, ...(project && { projectKeys: [project] }) }).join();
    const rows = JSON.parse(sql(b)) as [number, number][];
    if (sql(a) !== sql(b) || rows.length < 2 || fast(A) !== fast(B) || fast(B) !== rows.map((r) => r[0]).join()) wrong.push(`${vec} ${id} ${project}`);
  }
}
ok(wrong.length === 0 && (a.prepare("SELECT count(*) FROM vec_chunks").pluck().get() as number) > 1, `the nearest neighbours of source and built file are equal with distances, with and without a project, through SQL and through denseKnn${wrong.length ? ` (not ${wrong[0]})` : ""}`);

const apart = `${lostRow}, ${old}`, differ: string[] = [];
for (const [, , fts] of LANES) {
  const words = (db: Database.Database) => { db.exec(`CREATE VIRTUAL TABLE temp.w_${fts} USING fts5vocab(main, ${fts}, instance)`); return db.prepare(`SELECT term, doc, col, offset FROM temp.w_${fts} WHERE doc NOT IN (${apart}) ORDER BY 1, 2, 3, 4`).raw().all(); };
  const sizes = (db: Database.Database) => JSON.stringify(db.prepare(`SELECT id, hex(sz) FROM ${fts}_docsize WHERE id NOT IN (${apart}) ORDER BY id`).raw().all());
  const had = words(a);
  if (JSON.stringify(had) !== JSON.stringify(words(b)) || had.length < 100 || sizes(a) !== sizes(b)) differ.push(fts);
}
ok(differ.length === 0, `every word at every place, and each row's number and size, are the source's in every lane${differ.length ? ` (not ${differ.join(", ")})` : ""}`);
const hits = (db: Database.Database, query: string) => (db.prepare("SELECT rowid FROM fts WHERE fts MATCH ? ORDER BY rowid").pluck().all(matchTerms(query).join(" ")) as number[]).join();
ok(hits(b, "数据库") === "101" && hits(b, "สำรอง") === "102" && hits(a, "数据库") === "101", "a Chinese and a Thai word inside a run find their passages in the built file");
const sized = (db: Database.Database, id: number) => db.prepare("SELECT count(*) FROM fts_docsize WHERE id = ?").pluck().get(id);
ok(sized(a, 401) === 0 && sized(b, 401) === 0 && hits(b, "zznokey") === "" && b.prepare("SELECT 1 FROM chunks WHERE id = 401").get() !== undefined, "a passage with no keyword row in the source has none after");
const inData = (db: Database.Database) => db.prepare("SELECT count(*) FROM fts_data WHERE instr(block, CAST('qqxjzk' AS BLOB)) > 0").pluck().get() as number;
ok(inData(a) > 0 && inData(b) === 0 && hits(a, "qqxjzk") === "" && sized(b, 301) === 0, "a word of a row deleted before the backup is in the source's keyword storage and not in the built file's");
const all = ak.copy.tables.filter((t) => /^fts(_tool|_doc)?_docsize$/.test(t.name)).reduce((n, t) => n + t.rows, 0);
ok(sized(a, lostRow) === 1 && sized(b, lostRow) === 0 && whole.lost === 1 && whole.stored === all - 1 && all > 1190, `a keyword row whose passage is gone is left out and counted (${whole.stored} stored, ${whole.lost} left out)`);
ok(hits(a, "图书馆") === "" && hits(b, "图书馆") === String(old) && Number(markOf(a)) < old && markOf(b) === String(top) && top === old && respaceKeywords(b, () => {}) === 0,
  "a passage stored unspaced above the source's mark is stored spaced, the mark is the highest passage, and respaceKeywords then stores nothing");
ok(strays.length === 0 && reads > 30 && unsafe.length === 1, `at each of the ${reads} reads of a blob the folder held the new file, no side file, and no open connection that may write the schema table${strays.length ? ` (${strays[0]})` : ""}`);

const fresh = vecOf(), nearest = () => b.prepare("SELECT rowid FROM vec WHERE embedding MATCH ? AND k = 1").pluck().get(fresh);
b.prepare("INSERT INTO vec(rowid, embedding, project, source, agent) VALUES (?, ?, 'p9', 'transcript', 'claude')").run(5000n, fresh);
const found = [nearest(), B.denseKnn(fresh, 1, {})[0]];
b.prepare("DELETE FROM vec WHERE rowid = ?").run(5000n);
ok(found.join() === "5000,5000" && nearest() !== 5000 && b.pragma("quick_check", { simple: true }) === "ok", "a new vector in the built index is the nearest to itself, and is deleted");

const empty = await small("SELECT 1"), none = await build(empty), alone = readdirSync(out).filter((n) => n.startsWith(basename(none.path))).length === 1, n = index(none.path);
ok(none.stored === 0 && none.lost === 0 && alone && markOf(n) === "0" && !empty.copy.schema.some((m) => m.name === "chunks_spaced") && n.prepare("SELECT 1 FROM sqlite_master WHERE name = 'chunks_spaced'").get() !== undefined,
  "an index that holds no message is built, with the keywords' mark and the trigger that the backup lacked");
n.close();
const analyzed = await small("INSERT INTO file_marks VALUES ('f', 'm'); ANALYZE; PRAGMA application_id = 77"), plain = await build(analyzed), p = index(plain.path);
ok(plain.statistics.length > 0 && analyzed.copy.tables.some((t) => t.name === "sqlite_stat1" && t.rows > 0) && p.prepare("SELECT count(*) FROM sqlite_master WHERE name GLOB 'sqlite_stat*'").pluck().get() === 0 && p.pragma("application_id", { simple: true }) === 77 && plain.changed.length === 0, "an index after ANALYZE is built without its statistics tables and with its application id, and openDb takes it");
p.close();
ok(await stops(await small("CREATE VIRTUAL TABLE fts_other USING fts5(text, content = '', contentless_delete = 1)"), /keyword table named fts_other/, true), "a keyword table of a name that is no lane's is refused");
ok(await stops(await small("INSERT INTO fts(fts, rank) VALUES ('rank', 'bm25(10.0)')"), /keyword table fts has the setting rank/, true), "a keyword table with a setting of its own, the key rank, is refused");
const vec9 = (name: string): Parameters<typeof build>[1] => (c) => { const m = c.schema.find((x) => x.name === name)!; m.sql = m.sql!.replace("vec0", "vec9"); }, runsOf = (k: Kept, name: string) => k.copy.tables.find((x) => x.name === name)!.runs;
ok((await stops(ak, /table vec_doc, of a kind this memhole lacks \(no such module: vec9\)/, true, vec9("vec_doc"))) && seen.length > 0 && !seen.includes(runsOf(ak, "fts_docsize")[0][1]) && (await stops(empty, /table vec, of a kind this memhole lacks/, true, vec9("vec"))) && (await stops(empty, /table vec_tool, of a kind this memhole lacks/, true, vec9("vec_tool"))), "a virtual table of a module this memhole lacks, whichever it is, is refused before any keyword row is read");
ok(await stops(await small("UPDATE meta SET value = 'another-model' WHERE key = 'embed_model'"), /was embedded with "another-model"/, false), "an index of another embedding model is refused by openDb, the gate");
ok(await stops(await small("CREATE TABLE t (a)", true), /no memhole index/, true), "a file that holds no table of messages is refused, and the gate makes no index of it");
ok(await stops(empty, /does not say which passages its keyword table fts_tool held/, true, (c) => { c.tables = c.tables.filter((t) => t.name !== "fts_tool_docsize"); c.schema = c.schema.filter((m) => m.name !== "fts_tool_docsize"); }), "a keyword table with no list of its rows is refused");
const more = (name: string): Parameters<typeof build>[1] => (c) => { const t = c.tables.find((x) => x.name === name)!; t.runs[0][2]++; t.rows++; };
ok((await stops(ak, /fts_docsize cannot be built: its run 0 holds \d+ rows and the list says/, false, more("fts_docsize"))) && (await stops(empty, /fts_config cannot be built: its run \w+ holds 1 rows and the list says 2/, false, more("fts_config"))), "a run of a keyword table's sizes or settings with another count than the list says stops the build");
ok((await stops(ak, /fts_docsize cannot be built: its run 0 is of another table's shape/, false, (_, blobs) => blobs.set(runsOf(ak, "fts_docsize")[0][1], ak.blobs.get(runsOf(ak, "docs")[0][1])!))) && (await stops(empty, /fts_config cannot be built: its run \w+ is of another table's shape/, false, (_, blobs) => blobs.set(runsOf(empty, "fts_config")[0][1], empty.blobs.get(runsOf(empty, "meta")[0][1])!))), "a run of a keyword table's sizes or settings that is of another table's shape stops the build");
ok((await stops(ak, /fts_docsize cannot be built: its run 1 holds the row number \d+, which belongs to the run 0/, false, (c) => { const r = c.tables.find((x) => x.name === "fts_docsize")!.runs; r[1][1] = r[0][1]; })) && (await stops(ak, /fts_docsize names a run twice/, true, (c) => { const t = c.tables.find((x) => x.name === "fts_docsize")!; t.rows += t.runs[0][2] - t.runs[1][2]; t.runs[1] = [...t.runs[0]]; })), "a run of a keyword table's sizes that holds another run's row numbers stops the build, and a run named twice is refused");
const sided: string[] = [];
for (side of ["-journal", "-wal", "-shm"]) if (!(await stops(empty, new RegExp(`left .*${side} behind`), false))) sided.push(side);
side = "";
ok(sided.length === 0, `a side file of any kind left beside the built index stops the build, and it is removed with the file${sided.length ? ` (not ${sided.join(", ")})` : ""}`);
const holders: Database.Database[] = [], kept = await build(empty, vec9("vec"), (path) => { if (!holders.length) holders.push(new Database(path)); }).then(() => null, (e: Error) => e);
holders[0].close();
ok(kept instanceof RestoreRefused && /no such module: vec9/.test(kept.message) && (process.platform !== "win32" || kept.message.includes(`Not removed, as something holds it: ${holders[0].name}`)), "a file that cannot be removed does not hide the error that stopped the build");
const stale = (id: string, text = "alpha words") => `INSERT INTO docs(source, project, path, hash, text) VALUES ('transcript', 'p', '/x', 'h', '${text}'); INSERT INTO chunks VALUES (${id}, 1, '${text}'); INSERT INTO fts(rowid, text) VALUES (${id}, '${text}');
  INSERT INTO sentences(chunk_id, bits) VALUES (${id}, x'00'); INSERT INTO meta VALUES ('sentences_ready', '1'); INSERT INTO file_marks VALUES ('f', 'm'); DROP TRIGGER chunks_sentences`;
const big = "9007199254740993", gated = await build(await small(stale(big))), named = (w: typeof gated) => w.changed.map((c) => `${c.name}: ${c.held} > ${c.now}`).join(", ");
const peek = (path: string, sql: string) => { const db = new Database(path, { readonly: true }); made.push(db); try { return db.prepare(sql).pluck().all().join(); } catch (e) { return String(e); } };
ok(peek(gated.path, "SELECT count(*) FROM sentences") === "0" && named(gated) === "meta sentences_ready: 1 > null, sqlite_sequence: 1 > 0, sentences: 1 > 0, rows that the open wrote: 0 > 2" && peek(gated.path, `SELECT value FROM meta WHERE key = '${SPACED_UP_TO}'`) === big,
  "sentences whose trigger is gone are dropped by the gate and named with their counts, and the keywords' mark is set again");
ok(gated.stored === 1 && gated.lost === 0 && peek(gated.path, "SELECT CAST(id AS TEXT) FROM fts_docsize") === big, "a keyword row with a number above 2^53 is stored under that number");
const fired = await build(await small(`${stale("1")}; CREATE TRIGGER odd AFTER DELETE ON meta WHEN OLD.key = 'sentences_ready' BEGIN UPDATE meta SET value = 'moved' WHERE key = 'first_index';
  INSERT INTO meta VALUES ('added', '1'); UPDATE docs SET project = 'q'; DELETE FROM file_marks; DELETE FROM fts WHERE rowid = 1; END`));
ok(Number(/^meta first_index: pending > moved, meta sentences_ready: 1 > null, meta added: null > 1, sqlite_sequence: 1 > 0, fts_docsize: 1 > 0, sentences: 1 > 0, file_marks: 1 > 0, rows that the open wrote: 0 > (\d+)$/.exec(named(fired))?.[1]) > 5 && peek(fired.path, "SELECT project FROM docs") === "q", `a value changed, a key added, another table's rows and a row changed one for one in the gate are all named (${named(fired)})`);
const deaf = await build(await small(`${stale("1")}; CREATE TRIGGER deaf BEFORE INSERT ON meta WHEN NEW.key = '${SPACED_UP_TO}' BEGIN SELECT RAISE(IGNORE); END`));
ok(named(deaf).includes(`meta ${SPACED_UP_TO}: 1 > null`), "a mark that the index does not take is read back and named, before the gate and after");
const bare = await build(await small(`${stale("1", "上海图书馆")}; INSERT INTO meta VALUES ('${SPACED_UP_TO}', '1'); DROP TABLE fts; DROP TABLE fts_tool; DROP TABLE fts_doc`)), bared = index(bare.path);
ok(named(bare).includes(`meta ${SPACED_UP_TO}: 1 > null`) && respaceKeywords(bared, () => {}) === 1, "a mark that the gate cleared stays cleared where the backup held no keyword table, so the next sweep stores the rows");
bared.close();
const mended = await build(await small("DROP INDEX chunks_doc"));
ok(peek(mended.path, "SELECT count(*) FROM chunks INDEXED BY chunks_doc WHERE doc_id = 1") === "0" && mended.changed.length === 0, "an index that the backup lacked is there in the built file, for a reader that never writes");
ok(await stops(await small("DROP INDEX docs_hash; CREATE TABLE docs_hash (a)"), /docs_hash/, false), "an index that openDb refuses is refused by the gate, which lets go of the file");
const pair = `${stale("1").split("\n")[0]} INSERT INTO chunks VALUES (2, 1, 'beta words'); INSERT INTO fts(rowid, text) VALUES (2, 'beta words'); CREATE TRIGGER marked AFTER INSERT ON meta WHEN NEW.key = '${SPACED_UP_TO}'`;
const eaten = await build(await small(`${pair} BEGIN DELETE FROM fts WHERE rowid = 2; END`));
ok(/^fts_docsize: 2 > 1, rows that the first write of the mark wrote: 1 > \d+$/.test(named(eaten)) && eaten.stored === 2, `a keyword row that a trigger deletes at the first write of the mark is named with that write's rows (${named(eaten)})`);
const zero = await build(await small(`${pair} BEGIN UPDATE meta SET value = '0' WHERE key = '${SPACED_UP_TO}'; END`));
ok(named(zero) === `meta ${SPACED_UP_TO}: 2 > 0, rows that the first write of the mark wrote: 1 > 2, rows that the second write of the mark wrote: 1 > 2` && peek(zero.path, `SELECT value FROM meta WHERE key = '${SPACED_UP_TO}'`) === "0", `a mark that a trigger changes is named with the value the build meant and the value the file holds (${named(zero)})`);
const late = (set: string) => small(`${stale("1")}; CREATE TRIGGER marked AFTER INSERT ON meta WHEN NEW.key = '${SPACED_UP_TO}' AND (SELECT count(*) FROM sentences) = 0 BEGIN UPDATE meta SET ${set}; END`), moved = await build(await late("value = 'moved' WHERE key = 'first_index'"));
ok(named(moved).startsWith("meta first_index: pending > moved, ") && named(moved).endsWith("rows that the open wrote: 0 > 2, rows that the second write of the mark wrote: 1 > 2"), `what a trigger changes at the write of the mark after the gate is named with that write's rows (${named(moved)})`);
ok(await stops(await late("value = 'another' WHERE key = 'embed_model'"), /was embedded with "another"/, false), "an index that a trigger at the last write turns into one the engine refuses is refused and removed");
const only = await build(await small("DROP TRIGGER chunks_sentences"));
ok(named(only) === "rows that the open wrote: 0 > 1" && peek(only.path, `SELECT value FROM meta WHERE key = '${SPACED_UP_TO}'`) === "0", `rows that the open wrote are named where no count and no value differs after (${named(only)})`);
const renamed = (name: string) => stops(empty, new RegExp(`virtual table ${name} cannot be read: no such table`), false, (c) => { const m = c.schema.find((x) => x.name === name)!; m.sql = m.sql!.replace(name, "ftsx"); });
const marked = await build(await small(`INSERT INTO meta VALUES ('${SPACED_UP_TO}', '0')`));
ok(peek(marked.path, "SELECT count(*) FROM sqlite_master WHERE name = 'chunks_spaced'") === "1" && marked.changed.length === 0, "an index that has the mark at its value and no trigger for it gets the trigger");
ok((await renamed("fts")) && (await renamed("fts_tool")) && (await renamed("fts_doc")) && (await stops(empty, /schema row of t cannot be run: no such table/, false, (c) => { c.schema.push({ type: "trigger", name: "t", tbl_name: "fts_docsize", sql: "CREATE TRIGGER t AFTER INSERT ON fts_docsize BEGIN SELECT 1; END" }); })),
  "a keyword table of any lane whose schema row makes a table of another name, and a trigger on a keyword table's storage, stop the build");

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
