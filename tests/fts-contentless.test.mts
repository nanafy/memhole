import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openDb } from "../core/db.ts";
import { migrateFtsContentless } from "../core/migrations/fts-contentless.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const dir = mkdtempSync(join(tmpdir(), "ms-fts-"));
const path = join(dir, "old.db");
const texts = ["the vector index and recall", "reranker tradeoff at width 32", "vector scan over mmap pages", "recall of the vector lane", "a note about nothing"];

const old = new Database(path);
old.exec("CREATE VIRTUAL TABLE fts USING fts5(text, tokenize = 'porter unicode61')");
old.exec("CREATE VIRTUAL TABLE fts_tool USING fts5(text, tokenize = 'porter unicode61')");
texts.forEach((t, i) => old.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(BigInt(i + 10), t));
old.prepare("INSERT INTO fts_tool(rowid, text) VALUES (?, ?)").run(99n, "Bash output vector");
const top = (db: Database.Database, t: string, q: string) =>
  JSON.stringify(db.prepare(`SELECT rowid, bm25(${t}) s FROM ${t} WHERE ${t} MATCH ? ORDER BY bm25(${t})`).all(q));
const before = ["vector", "recall", "vector OR reranker"].map((q) => top(old, "fts", q)).join() + top(old, "fts_tool", "vector");
old.close();

const log: string[] = [];
const done = migrateFtsContentless(path, (s) => log.push(s));
const db = new Database(path);
const sql = (name: string) => (db.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(name) as { sql: string }).sql;
ok(done.join() === "fts,fts_tool" && /content = ''/.test(sql("fts")) && /content = ''/.test(sql("fts_tool")), "both lanes are rebuilt contentless");
ok(["vector", "recall", "vector OR reranker"].map((q) => top(db, "fts", q)).join() + top(db, "fts_tool", "vector") === before, "same rowids and bm25 scores after the rebuild");
ok((db.prepare("SELECT text FROM fts WHERE rowid = 10").get() as { text: unknown }).text === null, "the text is no longer stored");

db.prepare("DELETE FROM fts WHERE rowid = ?").run(10n);
db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(20n, "a new vector passage");
const hits = db.prepare("SELECT rowid FROM fts WHERE fts MATCH 'vector' ORDER BY rowid").pluck().all().join();
ok(hits === "12,13,20", `delete by rowid and insert both work on the rebuilt table (${hits})`);
db.close();
ok(migrateFtsContentless(path, () => {}).length === 0, "a second run changes nothing");

const fresh = openDb(join(dir, "new.db"));
fresh.close();
ok(migrateFtsContentless(join(dir, "new.db"), () => {}).length === 0, "a new index is built contentless");

rmSync(dir, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
