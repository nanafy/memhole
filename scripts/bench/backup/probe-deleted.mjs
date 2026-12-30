import { createRequire } from "node:module";

if (process.argv.length !== 2) {
  console.error("usage: node probe-deleted.mjs");
  process.exit(2);
}
const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const sqliteVec = require("sqlite-vec");

const db = new Database(":memory:");
sqliteVec.load(db);
db.pragma("secure_delete = ON");
const DIM = 8;
db.exec(`CREATE VIRTUAL TABLE vec USING vec0(embedding float[${DIM}], project text, source text, agent text)`);
db.exec("CREATE VIRTUAL TABLE fts USING fts5(text, content = '', contentless_delete = 1, tokenize = 'porter unicode61')");

const ins = db.prepare("INSERT INTO vec(rowid, embedding, project, source, agent) VALUES (?, ?, ?, ?, ?)");
const mark = 7.25;
const long = "a-project-name-longer-than-twelve-bytes-zzzz";
for (const id of [1, 2, 3]) {
  ins.run(BigInt(id), new Float32Array(DIM).fill(id === 2 ? mark : 0.5), id === 2 ? long : "p", "transcript", "claude");
  db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(BigInt(id), id === 2 ? "zebrafish quokka" : "plain words");
}

const needle = Buffer.from(new Float32Array(DIM).fill(mark).buffer);
const tables = () => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").pluck().all();
function holds(what) {
  const out = [];
  for (const t of tables()) {
    const rows = db.prepare(`SELECT * FROM "${t}"`).raw().all();
    for (const r of rows) for (const v of r) {
      const buf = Buffer.isBuffer(v) ? v : typeof v === "string" ? Buffer.from(v) : null;
      if (buf && buf.includes(what)) { out.push(t); break; }
    }
  }
  return [...new Set(out)];
}

const look = () => ({ vector: holds(needle), text: holds(Buffer.from(long)), word: holds(Buffer.from("zebrafish")), docsize: db.prepare("SELECT id FROM fts_docsize ORDER BY id").pluck().all() });
const before = look();
db.prepare("DELETE FROM vec WHERE rowid = 2").run();
db.prepare("DELETE FROM fts WHERE rowid = 2").run();
const after = look();

console.log(JSON.stringify({
  sqlite: db.prepare("SELECT sqlite_version()").pluck().get(),
  vec: db.prepare("SELECT vec_version()").pluck().get(),
  tables: tables(),
  before, after,
}, null, 1));
