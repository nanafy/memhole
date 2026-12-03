import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { openDb, type Database_ } from "../db.ts";
import { SqliteBackend, type WriteRow } from "../backend.ts";
import { embedBatch, passagesFor, embedUrl } from "../ingest.ts";
import { getConfig } from "../config.ts";

const HISTORY = getConfig().historyFile;
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const projectKey = (p: string) => (p ?? "").replace(/[^a-zA-Z0-9]/g, "-");

const apply = process.argv.includes("--apply");
const db: Database_ = openDb(getConfig().dbPath);
const backend = new SqliteBackend(db);

const covered = new Set(
  (db.prepare("SELECT DISTINCT substr(ts,1,10) d FROM docs WHERE ts IS NOT NULL").all() as { d: string }[]).map((r) => r.d),
);
const SPAN_START = (db.prepare("SELECT MIN(substr(ts,1,10)) d FROM docs WHERE ts IS NOT NULL").get() as { d: string }).d;

const rows: WriteRow[] = [];
const days = new Set<string>();
for (const line of readFileSync(HISTORY, "utf8").split("\n")) {
  if (!line) continue;
  let e: any; try { e = JSON.parse(line); } catch { continue; }
  const text = (e.display ?? "").trim();
  if (!text || !e.timestamp) continue;
  const ts = new Date(e.timestamp).toISOString();
  const day = ts.slice(0, 10);
  if (covered.has(day)) continue;
  if (day < SPAN_START) continue;
  days.add(day);
  rows.push({
    source: "history",
    project: projectKey(e.project),
    session_id: e.sessionId ?? "",
    role: "user",
    ts,
    path: HISTORY,
    text,
    hash: sha("h:" + (e.sessionId ?? "") + e.timestamp + text),
    kind: "conversation",
    agent: "claude",
  });
}

const todo = rows.filter((r) => !backend.hasHash(r.hash));

console.log(`uncovered days           : ${days.size}  (${[...days].sort()[0]} .. ${[...days].sort().pop()})`);
console.log(`prompts on those days    : ${rows.length.toLocaleString()}`);
console.log(`already backfilled       : ${(rows.length - todo.length).toLocaleString()}`);
console.log(`to insert                : ${todo.length.toLocaleString()}  (${(todo.reduce((a, r) => a + r.text.length, 0) / 1e6).toFixed(2)} MB, avg ${Math.round(todo.reduce((a, r) => a + r.text.length, 0) / Math.max(1, todo.length))} chars)`);
const proj = new Map<string, number>();
for (const r of todo) proj.set(r.project, (proj.get(r.project) ?? 0) + 1);
console.log(`projects touched         : ${proj.size}`);
for (const [p, n] of [...proj].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`   ${String(n).padStart(5)}  ${p}`);

if (!apply) { console.log("\nDRY RUN — nothing written. re-run with --apply"); process.exit(0); }
if (!todo.length) { console.log("\nnothing to do"); process.exit(0); }

try { await embedBatch(["ping"]); } catch (e: any) {
  console.error(`\nGPU embed server not reachable at ${embedUrl()}\nStart it first:\n  npx tsx scripts/embed-server.mjs start\n\n(${e.message})`);
  process.exit(1);
}

const BATCH = 200;
let done = 0;
for (let i = 0; i < todo.length; i += BATCH) {
  const batch = todo.slice(i, i + BATCH);
  const perRow = batch.map((r) => passagesFor(r, []));
  const flat: string[] = [];
  for (const cs of perRow) for (const c of cs) flat.push(c);
  backend.writeRows(batch, perRow, await embedBatch(flat));
  done += batch.length;
  process.stdout.write(`\r  inserted ${done.toLocaleString()}/${todo.length.toLocaleString()}   `);
}
const after = backend.counts();
console.log(`\n\ndone. source='history' rows: ${(after.bySource.find((s) => s.source === "history")?.n ?? 0).toLocaleString()}`);
console.log(`chunks ${after.chunks.toLocaleString()} | vec ${(db.prepare("SELECT COUNT(*) n FROM vec").get() as any).n.toLocaleString()} | fts ${(db.prepare("SELECT COUNT(*) n FROM fts").get() as any).n.toLocaleString()}`);
