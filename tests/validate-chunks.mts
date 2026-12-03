import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { resolve } from "node:path";
import { vecIsChunked } from "../core/db.ts";
import { retrievePools, hybridSearch } from "../core/search.ts";
import { SqliteBackend } from "../core/backend.ts";
import { embedQuery, BUCKETS, NEEDLE_SEED, mulberry32, bucketNeedles } from "./needles.ts";

const DB = resolve(process.argv[2] ?? "");
if (!DB) { console.error("usage: tsx tests/validate-chunks.mts <db>"); process.exit(1); }

const db = new Database(DB, { readonly: true });
sqliteVec.load(db);
const be = new SqliteBackend(db);

let pass = 0, fail = 0;
const check = (id: string, name: string, ok: boolean, detail: string) => {
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${id.padEnd(3)} ${name}\n         ${detail}`);
  ok ? pass++ : fail++;
};

async function main() {
  console.log(`validating ${DB}\n`);

  if (!vecIsChunked(db)) { console.error("NOT chunk-migrated (no chunks table)."); process.exit(1); }
  const n = (t: string) => (db.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n;
  const docs = n("docs"), chunks = n("chunks"), vec = n("vec"), fts = n("fts");
  check("S1", "index counts consistent", chunks === vec && chunks === fts,
    `docs ${docs.toLocaleString()} | chunks ${chunks.toLocaleString()} | vec ${vec.toLocaleString()} | fts ${fts.toLocaleString()}`);
  const orphanDoc = (db.prepare(
    "SELECT COUNT(*) n FROM docs d WHERE d.kind='conversation' AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id=d.id)",
  ).get() as any).n;
  check("S2", "every CONVERSATION message has >=1 chunk", orphanDoc === 0, `${orphanDoc} conversation messages with no chunk`);
  const archivedWithChunks = (db.prepare(
    "SELECT COUNT(*) n FROM chunks c JOIN docs d ON d.id=c.doc_id WHERE d.kind<>'conversation'",
  ).get() as any).n;
  check("S2b", "no ARCHIVED message has any chunk", archivedWithChunks === 0, `${archivedWithChunks} chunks belong to archived docs`);
  const orphanChunk = (db.prepare("SELECT COUNT(*) n FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM docs d WHERE d.id=c.doc_id)").get() as any).n;
  check("S3", "no chunk orphaned from parent", orphanChunk === 0, `${orphanChunk} chunks with no parent doc`);

  const shortDocs = db.prepare("SELECT id, text FROM docs WHERE LENGTH(text) BETWEEN 300 AND 900 ORDER BY id LIMIT 5").all() as { id: number; text: string }[];
  let selfHit = 0;
  for (const d of shortDocs) if (retrievePools(be, await embedQuery(d.text), d.text).dense.includes(d.id)) selfHit++;
  check("F8", "a doc's own text retrieves that doc", selfHit === shortDocs.length, `${selfHit}/${shortDocs.length} via dense pool`);

  const rand = mulberry32(NEEDLE_SEED);
  const tailNeedles: { docId: number; span: string }[] = [];
  for (const b of BUCKETS) {
    const ns = bucketNeedles(db, b, rand);
    if (b.from >= 4000) tailNeedles.push(...ns);
  }
  let tailHit = 0;
  for (const { docId, span } of tailNeedles) if (retrievePools(be, await embedQuery(span), span).dense.includes(docId)) tailHit++;
  const tailPct = tailNeedles.length ? tailHit / tailNeedles.length : 0;
  check("T1", "deep text (past char 4000) is densely retrievable", tailPct >= 0.9,
    `${tailHit}/${tailNeedles.length} distinctive deep spans found via dense pool (${(tailPct * 100).toFixed(0)}%, need >=90%)`);

  const queries = ["what did we decide about the database schema", "how does the SessionEnd hook index memory", "why the release went out late"];
  let dupSeen = 0, totalHits = 0;
  for (const q of queries) {
    const hits = await hybridSearch(be, q, 8);
    totalHits += hits.length;
    if (new Set(hits.map((h) => h.id)).size !== hits.length) dupSeen++;
  }
  check("C1", "hybrid hits collapse to distinct messages", dupSeen === 0, `${totalHits} hits across ${queries.length} queries, ${dupSeen} with duplicates`);

  console.log(`\n${fail === 0 ? "OK — all checks green" : `FAILED — ${fail} check(s) red`}  (${pass} passed)`);
  db.close();
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error("VALIDATE FAILED:", e); process.exit(1); });
