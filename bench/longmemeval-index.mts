import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { makeBackend } from "../core/backend.ts";
import type { WriteRow } from "../core/backend.ts";
import { chunkText } from "../core/chunk.ts";
import { embedBatch } from "../core/ingest.ts";

const argv = process.argv.slice(2);
const argOf = (name: string, def: string) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : def;
};
const limitRaw = argOf("--limit", "100");
const LIMIT = limitRaw === "all" ? Infinity : Number(limitRaw) || Infinity;
const FILE = argOf("--file", "_bench/longmemeval/longmemeval_s_cleaned.json");
const DB = argOf("--db", "_bench/longmemeval.db");

const BATCH = 200;
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

type Turn = { role: string; content: string; has_answer?: boolean };
type Instance = {
  question_id: string;
  question_type: string;
  question: string;
  answer?: string;
  question_date?: string;
  haystack_dates?: string[];
  haystack_sessions: Turn[][];
};

if (!existsSync(FILE)) {
  console.error(
    `\nDataset not found: ${FILE}\n` +
      `Download it (277MB) from HF xiaowu0162/longmemeval-cleaned:\n` +
      `  curl -L -o ${FILE} https://huggingface.co/datasets/xiaowu0162/longmemeval-cleaned/resolve/main/longmemeval_s_cleaned.json\n`,
  );
  process.exit(1);
}

console.log(`loading ${FILE} ...`);
const all = JSON.parse(readFileSync(FILE, "utf8")) as Instance[];
console.log(`  ${all.length} instances in file`);

function balancedSubset(instances: Instance[], limit: number): Instance[] {
  if (instances.length <= limit) return instances;
  const byType = new Map<string, Instance[]>();
  for (const inst of instances) {
    const t = inst.question_type ?? "unknown";
    (byType.get(t) ?? byType.set(t, []).get(t)!).push(inst);
  }
  const queues = [...byType.values()];
  const picked: Instance[] = [];
  let idx = 0;
  while (picked.length < limit && queues.some((q) => q.length)) {
    const q = queues[idx % queues.length];
    if (q.length) picked.push(q.shift()!);
    idx++;
  }
  return picked;
}

const subset = balancedSubset(all, LIMIT);
console.log(`  indexing ${subset.length} instance(s) (limit ${LIMIT === Infinity ? "all" : LIMIT})`);

if (existsSync(DB)) { unlinkSync(DB); for (const s of ["-wal", "-shm"]) { try { unlinkSync(DB + s); } catch {} } }
const backend = makeBackend(DB);

const evidence = new Map<string, Set<string>>();
const meta = new Map<string, { question: string; question_type: string }>();

let buf: WriteRow[] = [];
let written = 0;
let evidenceTurns = 0;
const tStart = Date.now();

async function flush(force = false) {
  while (buf.length >= BATCH || (force && buf.length)) {
    const batch = buf.splice(0, BATCH);
    const perRowChunks = batch.map((r) => chunkText(r.text));
    const flat: string[] = [];
    for (const cs of perRowChunks) for (const c of cs) flat.push(c);
    const vecs = await embedBatch(flat);
    backend.writeRows(batch, perRowChunks, vecs);
    written += batch.length;
    const rate = written / ((Date.now() - tStart) / 1000);
    process.stdout.write(`\r  embedded ${written.toLocaleString()} turns  ${rate.toFixed(0)}/s   `);
  }
}

for (const inst of subset) {
  const qid = inst.question_id;
  meta.set(qid, { question: inst.question, question_type: inst.question_type ?? "unknown" });
  evidence.set(qid, evidence.get(qid) ?? new Set());
  const dates = inst.haystack_dates ?? [];
  inst.haystack_sessions.forEach((session, si) => {
    session.forEach((turn, ti) => {
      const content = (turn?.content ?? "").trim();
      if (!content) return;
      const hash = sha(`${qid}:${si}:${ti}:${content}`);
      buf.push({
        source: "transcript",
        project: qid,
        session_id: `${qid}:${si}`,
        role: turn.role ?? null,
        ts: dates[si] ?? null,
        path: `longmemeval/${qid}`,
        text: content,
        hash,
        kind: "conversation",
        agent: "claude",
      });
      if (turn.has_answer === true) { evidence.get(qid)!.add(hash); evidenceTurns++; }
    });
  });
  await flush();
}
await flush(true);
process.stdout.write("\n");

if (evidenceTurns === 0) {
  console.error("FATAL: no turn had has_answer:true — dataset shape unexpected (gold would be empty).");
  backend.close();
  process.exit(1);
}

const total = backend.counts().total;
backend.close();

const raw = new Database(DB, { readonly: true });
const hashToId = new Map<string, number>();
for (const r of raw.prepare("SELECT id, hash FROM docs").all() as { id: number; hash: string }[]) {
  hashToId.set(r.hash, r.id);
}
raw.close();

const gold: Record<string, { question: string; question_type: string; gold: number[] }> = {};
let emptyNonAbstention = 0;
let abstention = 0;
for (const [qid, hashes] of evidence) {
  const ids = [...hashes].map((h) => hashToId.get(h)).filter((x): x is number => x != null);
  const m = meta.get(qid)!;
  gold[qid] = { question: m.question, question_type: m.question_type, gold: ids };
  if (m.question_type === "abstention") abstention++;
  else if (ids.length === 0) emptyNonAbstention++;
}

const GOLD_OUT = argOf("--gold", DB.replace(/\.db$/, "") + "-gold.json");
writeFileSync(GOLD_OUT, JSON.stringify(gold, null, 2));

const totalGold = Object.values(gold).reduce((n, g) => n + g.gold.length, 0);
console.log(`\ndone: ${subset.length} instances -> ${total.toLocaleString()} turns indexed in ${DB}`);
console.log(`gold: ${totalGold} evidence doc ids across ${Object.keys(gold).length} questions -> ${GOLD_OUT}`);
console.log(`categories:`, [...new Set(subset.map((i) => i.question_type))].join(", "));
if (abstention) console.log(`abstention questions (no gold, excluded from recall): ${abstention}`);
if (emptyNonAbstention) {
  console.warn(`WARNING: ${emptyNonAbstention} non-abstention question(s) have 0 gold ids — check has_answer mapping.`);
  if (emptyNonAbstention === Object.keys(gold).length - abstention) {
    console.error("FATAL: EVERY non-abstention question has empty gold — hashing/mapping bug.");
    process.exit(1);
  }
}
