import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { embedQuery, retrievePools, hybridSearch } from "../core/search.ts";
import { SqliteBackend } from "../core/backend.ts";

const argv = process.argv.slice(2);
const argOf = (name: string, def: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const DB = argOf("--db", "_bench/longmemeval.db");
const STEM = DB.replace(/\.db$/, "");
const GOLD = argOf("--gold", STEM + "-gold.json");
const KS = [5, 10];
const OUT = argOf("--out", STEM + "-recall.json");

if (!existsSync(DB) || !existsSync(GOLD)) {
  console.error(`missing ${DB} or ${GOLD} — run: npm run bench:lme:index -- --limit all --db ${DB}`);
  process.exit(1);
}

type GoldRow = { question: string; question_type: string; gold: number[] };
const goldMap = JSON.parse(readFileSync(GOLD, "utf8")) as Record<string, GoldRow>;

const db = new Database(DB, { readonly: true });
sqliteVec.load(db);
const be = new SqliteBackend(db);

const sampled = Object.entries(goldMap).filter(([, g]) => g.gold.length > 0).slice(0, 10);
const owner = db.prepare("SELECT project FROM docs WHERE id = ?");
const paired = sampled.filter(
  ([qid, g]) => (owner.get(g.gold[0]) as { project?: string } | undefined)?.project === qid,
);
if (sampled.length > 0 && paired.length < sampled.length) {
  console.error(`FATAL: ${GOLD} was not written for ${DB}.`);
  console.error(`Only ${paired.length} of ${sampled.length} sampled gold ids belong to their own question here.`);
  console.error(`Score each index against the gold written beside it, or pass --gold explicitly.`);
  process.exit(1);
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const overlap = (gold: number[], got: Set<number>) => gold.filter((g) => got.has(g)).length;

type PerQ = {
  qid: string;
  question_type: string;
  nGold: number;
  pool: number;
  recall: Record<number, number>;
  hit: Record<number, number>;
  chat5: number;
};

const results: PerQ[] = [];
const chatOf = db.prepare("SELECT session_id FROM docs WHERE id = ?").pluck();
let abstention = 0;
const qids = Object.keys(goldMap);
let i = 0;
for (const qid of qids) {
  const g = goldMap[qid];
  if (g.gold.length === 0) { if (g.question_type === "abstention") abstention++; continue; }
  const gold = g.gold;
  const filt = { projectKeys: [qid] };
  const qvec = await embedQuery(g.question);

  const pools = retrievePools(be, qvec, g.question, filt);
  const poolSet = new Set<number>([...pools.dense, ...pools.sparse]);

  const recall: Record<number, number> = {};
  const hit: Record<number, number> = {};
  for (const K of KS) {
    const hits = (await hybridSearch(be, g.question, K, filt)) as { id: number }[];
    const got = new Set(hits.map((h) => h.id));
    const inTop = overlap(gold, got);
    recall[K] = inTop / gold.length;
    hit[K] = inTop > 0 ? 1 : 0;
  }
  const ranked = (await hybridSearch(be, g.question, 32, filt)) as { id: number }[];
  const chats = [...new Set(ranked.map((h) => chatOf.get(h.id)))].slice(0, 5);
  results.push({
    qid,
    chat5: gold.some((id) => chats.includes(chatOf.get(id))) ? 1 : 0,
    question_type: g.question_type,
    nGold: gold.length,
    pool: overlap(gold, poolSet) / gold.length,
    recall,
    hit,
  });

  if (++i % 20 === 0) process.stdout.write(`\r  scored ${i}/${qids.length} ...   `);
}
process.stdout.write("\r" + " ".repeat(40) + "\r");

const sample = results.find((r) => r.nGold > 0)!;
const sampleGoldId = goldMap[sample.qid].gold[0];
const goldText = (db.prepare("SELECT text FROM docs WHERE id = ?").get(sampleGoldId) as { text: string }).text;
const oracleHits = (await hybridSearch(be, goldText.slice(0, 400), 5, { projectKeys: [sample.qid] })) as { id: number }[];
const oracleRank = oracleHits.findIndex((h) => h.id === sampleGoldId) + 1;
const oraclePass = oracleRank === 1;

db.close();

const agg = (rows: PerQ[]) => ({
  n: rows.length,
  pool: mean(rows.map((r) => r.pool)),
  recall: Object.fromEntries(KS.map((K) => [K, mean(rows.map((r) => r.recall[K]))])),
  hit: Object.fromEntries(KS.map((K) => [K, mean(rows.map((r) => r.hit[K]))])),
});

const overall = agg(results);
const byType: Record<string, ReturnType<typeof agg>> = {};
for (const t of [...new Set(results.map((r) => r.question_type))].sort()) {
  byType[t] = agg(results.filter((r) => r.question_type === t));
}

const monoOk = overall.pool >= overall.recall[10] - 1e-9 && overall.recall[10] >= overall.recall[5] - 1e-9;

const pct = (x: number) => (x * 100).toFixed(1).padStart(5);
console.log(`\nLongMemEval retrieval recall — ${results.length} scored questions (${DB})`);
console.log(`RETRIEVAL-ONLY (recall@k of gold evidence turns), cleaned _s subset. NOT answer-F1.\n`);
const hdr = `  ${"category".padEnd(28)} ${"n".padStart(4)}  ${"r@5".padStart(6)} ${"r@10".padStart(6)} ${"pool".padStart(6)}  ${"hit@5".padStart(6)} ${"hit@10".padStart(6)}`;
console.log(hdr);
console.log("  " + "-".repeat(hdr.length - 2));
const line = (name: string, a: ReturnType<typeof agg>) =>
  `  ${name.padEnd(28)} ${String(a.n).padStart(4)}  ${pct(a.recall[5])} ${pct(a.recall[10])} ${pct(a.pool)}  ${pct(a.hit[5])} ${pct(a.hit[10])}`;
for (const t of Object.keys(byType)) console.log(line(t, byType[t]));
console.log("  " + "-".repeat(hdr.length - 2));
console.log(line("OVERALL", overall));
const inTopFive = results.filter((r) => r.chat5).length;
console.log(`\n  a right chat among the first five chats: ${inTopFive}/${results.length} (${pct(inTopFive / results.length).trim()}%)`);
if (abstention) console.log(`\n  (abstention: ${abstention} question(s) excluded — no evidence to retrieve)`);
console.log(`\n  oracle self-retrieval: gold turn found at rank ${oracleRank} ${oraclePass ? "(ok)" : "(FAIL)"}`);
console.log(`  monotonicity pool>=r@10>=r@5: ${monoOk ? "ok" : "FAIL"}`);

writeFileSync(
  OUT,
  JSON.stringify({ capturedAt: new Date().toISOString(), db: DB, ks: KS, overall, byType, abstention, oracleRank, oraclePass, monoOk, perQuestion: results }, null, 2),
);
console.log(`\nwrote ${OUT}`);

if (!oraclePass || !monoOk) { console.error("\nSANITY GATE FAILED — numbers are not trustworthy."); process.exit(1); }
