import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync, mkdirSync, existsSync, readFileSync, utimesSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { rm } from "node:fs/promises";
import { build } from "esbuild";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..");
const WORK = mkdtempSync(join(tmpdir(), "fresh-index-test-"));
const MARKS = mkdtempSync(join(tmpdir(), "fresh-index-marks-"));
const HOME = join(WORK, "home");
process.env.FRESH_INDEX_MARKS = MARKS;
process.env.MEMHOLE_HOME = HOME;
process.env.MEMHOLE_CONFIG = join(HOME, "config.json");
process.env.MEMHOLE_DB = join(HOME, "memory.db");
const MARK_FILE = join(MARKS, "fresh-index", "sweeps.json");
const REQUESTS = join(HOME, "memory.db.sweep-request");
const STARTED = join(WORK, "worker-started.txt");

let failed = 0;
let seq = 0;

function plantRoot(dir) {
  mkdirSync(join(dir, "core"), { recursive: true });
  mkdirSync(join(dir, "scripts"), { recursive: true });
  for (const f of ["fresh-index.mjs", "sweep-queue.mjs", "entries.mjs", "user-config.mjs", "rename.mjs", "file-lock.mjs"]) {
    copyFileSync(join(REPO, "core", f), join(dir, "core", f));
  }
  writeFileSync(join(dir, "scripts", "sweep-queue.mjs"), `import { appendFileSync } from "node:fs"; appendFileSync(${JSON.stringify(STARTED)}, process.cwd() + "\\n");\n`);
  mkdirSync(join(dir, "node_modules", "tsx"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "tsx", "package.json"), JSON.stringify({ name: "tsx", type: "module", exports: "./index.mjs" }));
  writeFileSync(join(dir, "node_modules", "tsx", "index.mjs"), "");
}
const ROOT = join(WORK, "plugin");
plantRoot(ROOT);
const hookOf = (root) => join(root, "core", "fresh-index.mjs");
const HOOK = hookOf(ROOT);

function transcript(bytes) {
  const p = join(WORK, `t${seq++}.jsonl`);
  writeFileSync(p, "x".repeat(bytes) + "\n");
  return p;
}

function mark(at, sizes) {
  mkdirSync(dirname(MARK_FILE), { recursive: true });
  writeFileSync(MARK_FILE, JSON.stringify({ at, sizes }));
}
const AGES_AGO = () => Date.now() - 20 * 60 * 1000;
const requests = () => (existsSync(REQUESTS) ? readFileSync(REQUESTS, "utf8").split("\n").filter(Boolean).length : 0);

function run(payload, { root = ROOT } = {}) {
  const before = requests();
  const r = spawnSync(process.execPath, [hookOf(root)], { input: JSON.stringify(payload), encoding: "utf8" });
  return { code: r.status, stdout: r.stdout || "", asked: requests() - before };
}

function expect(label, got, want) {
  const ok = got === want;
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${label}  (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`);
}

console.log("\n== it asks for a sweep when the conversation has moved on ==");
const t1 = transcript(500);
mark(AGES_AGO(), { s1: 10 });
const r1 = run({ session_id: "s1", transcript_path: t1 });
expect("one sweep was asked for", r1.asked, 1);
expect("it printed nothing", r1.stdout, "");
expect("it exited clean", r1.code, 0);
{
  const deadline = Date.now() + 15_000;
  const started = () => { try { return readFileSync(STARTED, "utf8").includes("plugin"); } catch { return false; } };
  while (Date.now() < deadline && !started()) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},50)"]);
  expect("the queue's worker started in the plugin root", existsSync(STARTED) && readFileSync(STARTED, "utf8").includes("plugin"), true);
}

console.log("\n== it stays quiet the rest of the time ==");
mark(Date.now(), { s2: 10 });
expect("swept a moment ago", run({ session_id: "s2", transcript_path: transcript(900) }).asked, 0);
mark(AGES_AGO(), { s3: 999_999 });
expect("nothing new was said", run({ session_id: "s3", transcript_path: transcript(400) }).asked, 0);
expect("no transcript on disk", run({ session_id: "s4", transcript_path: join(WORK, "gone.jsonl") }).asked, 0);
expect("no transcript path at all", run({ session_id: "s5" }).asked, 0);

console.log("\n== one index, one clock ==");
const t6 = transcript(700);
mark(AGES_AGO(), { s6: 10 });
expect("first prompt asks", run({ session_id: "s6", transcript_path: t6 }).asked, 1);
expect("the same session does not ask again", run({ session_id: "s6", transcript_path: t6 }).asked, 0);
expect("and neither does another window", run({ session_id: "other-window", transcript_path: transcript(1200) }).asked, 0);
mark(AGES_AGO(), { s6: 10, "other-window": 10 });
expect("once the clock runs out, the next window through asks",
  run({ session_id: "other-window", transcript_path: transcript(1300) }).asked, 1);

console.log("\n== from the plugin's own copy, the worker starts through entry.mjs ==");
{
  const plugin = join(WORK, "bundle"), seen = join(WORK, "entry-started.txt");
  await build({ entryPoints: [join(REPO, "core", "fresh-index.mjs")], outfile: join(plugin, "programs", "fresh-index.mjs"), bundle: true, platform: "node", format: "esm", logLevel: "silent" });
  mkdirSync(join(plugin, "scripts"));
  writeFileSync(join(plugin, "scripts", "entry.mjs"), `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(seen)}, JSON.stringify([process.argv.slice(2), process.cwd()]));\n`);
  mark(AGES_AGO(), { own: 10 });
  const r = spawnSync(process.execPath, [join(plugin, "programs", "fresh-index.mjs")], { input: JSON.stringify({ session_id: "own", transcript_path: transcript(800) }), encoding: "utf8" });
  expect("it exited clean", r.status, 0);
  const until = Date.now() + 15_000;
  const started = () => { try { return JSON.parse(readFileSync(seen, "utf8")); } catch { return null; } };
  while (Date.now() < until && !started()) spawnSync(process.execPath, ["-e", "setTimeout(()=>{},50)"]);
  expect("entry.mjs was asked for the queue's worker", started()?.[0].join(" "), "sweep-queue");
  expect("the worker does not sit in the plugin folder", !!started() && !started()[1].includes("bundle"), true);
}

console.log("\n== fail-silent behaviour ==");
const r7 = spawnSync(process.execPath, [HOOK], { input: "not json at all", encoding: "utf8" });
expect("malformed stdin exits clean", r7.status, 0);
expect("malformed stdin prints nothing", r7.stdout || "", "");

console.log("\n== a broken clock never stops it ==");
{
  mkdirSync(dirname(MARK_FILE), { recursive: true });
  writeFileSync(MARK_FILE, '{"at":17000000');
  const old = new Date(Date.now() - 60_000);
  utimesSync(MARK_FILE, old, old);
  expect("a half-written clock is reset", run({ session_id: "torn", transcript_path: transcript(1600) }).asked, 1);
  writeFileSync(MARK_FILE, "null");
  expect("a clock file holding null is reset", run({ session_id: "shape", transcript_path: transcript(1700) }).asked, 1);
}

await rm(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
await rm(MARKS, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

console.log(failed ? `\n${failed} FAILED\n` : "\nall passed\n");
process.exit(failed ? 1 : 0);
