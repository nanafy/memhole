import { writeFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { openLive, LIVE_DB } from "./safe-db.ts";
import { SqliteBackend } from "../core/backend.ts";
import { BUCKETS, PER_BUCKET, NEEDLE_SEED, mulberry32, embedQuery, bucketNeedles } from "./needles.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const POOL = 30, K = 8;

async function main() {
  const t0 = Date.now();
  const db = openLive();
  const be = new SqliteBackend(db);
  const { retrievePools } = await import("../core/search.ts");
  const total = (db.prepare("SELECT COUNT(*) n FROM docs").get() as any).n;
  console.log(`ARM A — live index, ${total.toLocaleString()} rows, read-only\n`);

  const rand = mulberry32(NEEDLE_SEED);
  const byBucket: Record<string, { n: number; dense: number; hybrid: number }> = {};

  for (const b of BUCKETS) {
    const acc = { n: 0, dense: 0, hybrid: 0 };
    for (const { docId, span } of bucketNeedles(db, b, rand)) {
      const pools = retrievePools(be, await embedQuery(span), span);
      acc.n++;
      if (pools.dense.includes(docId)) acc.dense++;
      if (pools.dense.includes(docId) || pools.sparse.includes(docId)) acc.hybrid++;
    }
    byBucket[b.name] = acc;
    const pct = (x: number) => acc.n ? ((x / acc.n) * 100).toFixed(0) + "%" : "n/a";
    console.log(`  ${b.name}  n=${String(acc.n).padStart(2)}  dense ${pct(acc.dense).padStart(4)}  hybrid ${pct(acc.hybrid).padStart(4)}`);
  }

  const DIV_QUERIES = [
    "what did we decide about the database schema",
    "how does the memory auto-index SessionEnd hook work",
    "sqlite-vec KNN k limit",
    "reddit MCP web-readers subreddit scope",
  ];
  const { hybridSearch } = await import("../core/search.ts");
  let pathsSum = 0, projSum = 0;
  for (const q of DIV_QUERIES) {
    const hits = await hybridSearch(be, q, K);
    pathsSum += new Set(hits.map((h) => h.path)).size;
    projSum += new Set(hits.map((h) => h.project)).size;
  }
  const divPaths = pathsSum / DIV_QUERIES.length, divProj = projSum / DIV_QUERIES.length;
  console.log(`\n  crowding: ${divPaths.toFixed(1)}/${K} distinct source files, ${divProj.toFixed(1)}/${K} distinct projects (mean)`);

  const qv = new Float32Array(768).fill(0.036);
  const knn = db.prepare("SELECT rowid FROM vec WHERE embedding MATCH ? AND k = ? ORDER BY distance");
  knn.all(qv, POOL);
  const t = Date.now();
  for (let i = 0; i < 10; i++) knn.all(qv, POOL);
  const knnMs = (Date.now() - t) / 10;
  const dbMb = statSync(LIVE_DB).size / 1024 / 1024;
  console.log(`  cost: ${total.toLocaleString()} rows, ${dbMb.toFixed(0)} MB, KNN ${knnMs.toFixed(1)} ms`);

  const arm = {
    arm: "A", capturedAt: new Date().toISOString(), rows: total,
    dbMb: Number(dbMb.toFixed(1)), knnMs: Number(knnMs.toFixed(1)),
    needles: byBucket, diversity: { paths: divPaths, projects: divProj },
  };
  writeFileSync(join(HERE, "arm-a.json"), JSON.stringify(arm, null, 2));
  console.log(`\nwritten -> tests/arm-a.json   (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  db.close();
}

main().catch((e) => { console.error("ARM A FAILED:", e); process.exit(1); });
