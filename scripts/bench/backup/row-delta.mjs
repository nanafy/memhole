import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { inputs } from "./input.mjs";

const require = createRequire(import.meta.url);
const Database = require("better-sqlite3");
const sqliteVec = require("sqlite-vec");

const USAGE = "usage: node row-delta.mjs sizes <index file>\n       node row-delta.mjs rows <older snapshot> <newer snapshot>";
const mode = process.argv[2];
if (process.argv.length !== ({ sizes: 4, rows: 5 })[mode]) {
  console.error(USAGE);
  process.exit(2);
}
const [a, b] = inputs(process.argv.slice(3), USAGE);
const open = (p) => { const db = new Database(p, { readonly: true, fileMustExist: true }); sqliteVec.load(db); return db; };

if (mode === "sizes") {
  const db = open(a);
  const rows = db.prepare("SELECT name, SUM(pgsize) AS bytes, COUNT(*) AS pages FROM dbstat GROUP BY name ORDER BY bytes DESC").all();
  const total = rows.reduce((s, r) => s + r.bytes, 0);
  const types = Object.fromEntries(db.prepare("SELECT name, type FROM sqlite_master").all().map((r) => [r.name, r.type]));
  console.log(JSON.stringify({ file: a, totalMB: +(total / 1048576).toFixed(0), tables: rows.slice(0, 45).map((r) => ({ name: r.name, type: types[r.name] ?? "?", MB: +(r.bytes / 1048576).toFixed(1), pct: +(100 * r.bytes / total).toFixed(1) })) }, null, 1));
  const count = (sql) => { try { return db.prepare(sql).pluck().get(); } catch (e) { return String(e.message); } };
  const mb = (sql) => { const n = count(sql); return typeof n === "number" ? +(n / 1048576).toFixed(0) : n; };
  const bySource = () => { try { return db.prepare("SELECT source, kind, COUNT(*) n, SUM(LENGTH(CAST(text AS BLOB)))/1048576 mb FROM docs GROUP BY 1,2 ORDER BY mb DESC LIMIT 12").all(); } catch (e) { return String(e.message); } };
  console.log(JSON.stringify({ docs: count("SELECT COUNT(*) FROM docs"), chunks: count("SELECT COUNT(*) FROM chunks"), vec: count("SELECT COUNT(*) FROM vec_rowids"), docsTextMB: mb("SELECT SUM(LENGTH(CAST(text AS BLOB))) FROM docs"), chunksTextMB: mb("SELECT SUM(LENGTH(CAST(text AS BLOB))) FROM chunks"), bySource: bySource() }, null, 1));
  process.exit(0);
}

const RUN = 1000;
const floorDiv = (x, n) => (x >= 0n ? x / BigInt(n) : (x - BigInt(n) + 1n) / BigInt(n));
function runs(db, table, cols, idCol = "id") {
  const out = new Map();
  const read = [idCol, ...cols].map((c) => `typeof(${c}), CASE typeof(${c}) WHEN 'text' THEN CAST(${c} AS BLOB) ELSE ${c} END`);
  const page = (where) => db.prepare(`SELECT ${idCol} AS _id, ${read.join(", ")} FROM ${table} ${where} ORDER BY ${idCol} LIMIT 20000`).raw().safeIntegers(true);
  const first = page(""), next = page(`WHERE ${idCol} > ?`);
  let last = null, cur = null, h = null, bytes = 0;
  const close = () => { if (h) out.set(cur, { hash: h.digest("hex"), bytes }); };
  for (;;) {
    const rows = last === null ? first.all() : next.all(last);
    if (!rows.length) break;
    for (const r of rows) {
      const run = floorDiv(r[0], RUN);
      if (run !== cur) { close(); cur = run; h = createHash("sha256"); bytes = 0; }
      for (let i = 1; i < r.length; i += 2) {
        const v = r[i + 1];
        const buf = Buffer.isBuffer(v) ? v : Buffer.alloc(v === null ? 0 : 8);
        if (typeof v === "bigint") buf.writeBigInt64BE(v); else if (typeof v === "number") buf.writeDoubleBE(v);
        h.update(`${r[i]}${buf.length}:`); h.update(buf); bytes += buf.length;
      }
    }
    last = rows.at(-1)[0];
  }
  close();
  return out;
}

function compare(name, ra, rb) {
  const res = {};
  for (const per of [1, 10, 100]) {
    const group = (m) => { const g = new Map(); for (const [run, v] of m) { const k = floorDiv(run, per); const e = g.get(k) ?? { hash: "", bytes: 0 }; e.hash += v.hash; e.bytes += v.bytes; g.set(k, e); } return g; };
    const ga = group(ra), gb = group(rb);
    let same = 0, changed = 0, fresh = 0, gone = 0, sameB = 0, changedB = 0, freshB = 0;
    for (const [k, v] of gb) {
      const o = ga.get(k);
      if (!o) { fresh++; freshB += v.bytes; } else if (o.hash === v.hash) { same++; sameB += v.bytes; } else { changed++; changedB += v.bytes; }
    }
    for (const k of ga.keys()) if (!gb.has(k)) gone++;
    const total = sameB + changedB + freshB;
    res[`${per * RUN} ids`] = { same, changed, fresh, gone, sameMB: +(sameB / 1048576).toFixed(1), changedMB: +(changedB / 1048576).toFixed(1), freshMB: +(freshB / 1048576).toFixed(1), writeAgainPct: +(100 * (changedB + freshB) / total).toFixed(2) };
  }
  console.log(JSON.stringify({ table: name, ...res }, null, 1));
}

const da = open(a), db_ = open(b);
const colsOf = (db, t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name).filter((c) => c !== "id");
const common = (t) => colsOf(da, t).filter((c) => colsOf(db_, t).includes(c));
console.log(JSON.stringify({ a, b, docsColsOnlyInB: colsOf(db_, "docs").filter((c) => !colsOf(da, "docs").includes(c)) }));
compare("docs (shared columns)", runs(da, "docs", common("docs")), runs(db_, "docs", common("docs")));
compare("chunks", runs(da, "chunks", common("chunks")), runs(db_, "chunks", common("chunks")));
compare("vec (vectors read through vec0)", runs(da, "vec", ["embedding"], "rowid"), runs(db_, "vec", ["embedding"], "rowid"));
