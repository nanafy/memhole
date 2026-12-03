import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { hybridSearch } from "../core/search.ts";
import { SqliteBackend } from "../core/backend.ts";
import { openLive } from "../tests/safe-db.ts";

const QUERIES = [
  "what did we decide about the reranker",
  "why was the shared server reverted",
  "how long does a sweep take",
  "SQLITE_BUSY when two sweeps start together",
  "file_marks reader fingerprint",
];

const K = 8;
const OUT = "bench/rank-baseline.json";
const FLOOR = 0.75;

const db = openLive();
const be = new SqliteBackend(db);

const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function snapshot() {
  const ids: Record<string, number[]> = {};
  const times: number[] = [];
  for (const q of QUERIES) {
    const t0 = Date.now();
    const hits = (await hybridSearch(be, q, K)) as any[];
    times.push(Date.now() - t0);
    ids[q] = hits.map((h) => h.id);
  }
  const total = (db.prepare("SELECT COUNT(*) n FROM docs").get() as { n: number }).n;
  return { ids, p50: med(times), times, total };
}

const check = process.argv.includes("--check");
const snap = await snapshot();

if (!check) {
  writeFileSync(OUT, JSON.stringify({
    capturedAt: new Date().toISOString(), total: snap.total, k: K,
    p50: snap.p50, times: snap.times, ids: snap.ids,
  }, null, 2));
  console.log(`captured ${QUERIES.length} queries over ${snap.total.toLocaleString()} docs`);
  console.log(`p50 ${snap.p50}ms  (per-query ${snap.times.join(", ")}ms)`);
  for (const q of QUERIES) console.log(`  ${snap.ids[q].join(",")}  ${q}`);
} else {
  if (!existsSync(OUT)) { console.error(`no ${OUT} — capture first`); process.exit(1); }
  const base = JSON.parse(readFileSync(OUT, "utf8"));
  let worst = 1;
  for (const q of QUERIES) {
    const expected: number[] = base.ids[q] ?? [];
    const got = snap.ids[q];
    const kept = expected.length ? expected.filter((id) => got.includes(id)).length / expected.length : 1;
    worst = Math.min(worst, kept);
    console.log(`${kept >= FLOOR ? "ok  " : "FAIL"}  ${(kept * 100).toFixed(0)}%  ${q}`);
  }
  console.log(`corpus ${base.total.toLocaleString()} -> ${snap.total.toLocaleString()}`);
  console.log(`p50 ${base.p50}ms -> ${snap.p50}ms  (ABSOLUTE — F5 is a ratio and cannot see this)`);
  process.exit(worst >= FLOOR ? 0 : 1);
}
