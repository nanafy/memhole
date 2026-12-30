import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const root = mkdtempSync(join(tmpdir(), "ms-closed-"));
const claudeHome = join(root, "claude"), projects = join(claudeHome, "projects"), config = join(root, "config.json"), temp = join(root, "tmp");
for (const [k, v] of Object.entries({
  MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, CLAUDE_PROJECTS_DIR: projects, CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_HOME: claudeHome,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"),
  MEMHOLE_DB: join(root, "index.db"), CLAUDE_PROJECT_DIR: join(root, "elsewhere"), TEMP: temp, TMP: temp, TMPDIR: temp,
})) process.env[k] = v;
writeFileSync(config, "{}");
const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { makeBackend } = await import("../core/backend.ts");
const { planRemoval, applyRemoval, scrubDue, scrubWaiting, settleClosed } = await import("../core/remove.ts");
const { cutWaiting } = await import("../core/forget-cut.ts");
const { forgetWaiting } = await import("../core/forget-sweep.ts");
const { closedChats, closedDir, quietFor, recordClosed } = await import("../core/closed-chats.mjs");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const proj = join(projects, "C--work"), sessions = join(claudeHome, "sessions");
for (const d of [proj, temp, sessions]) mkdirSync(d, { recursive: true });
const [R, C, W, K] = [..."abcd"].map((c) => `${c.repeat(8)}-1111-4111-8111-111111111111`);
const file = (sid: string) => join(proj, `${sid}.jsonl`);
let n = 0;
const line = (sid: string, text: string, m: number) => JSON.stringify({ type: "user", uuid: `${sid.slice(0, 9)}0000-4000-8000-${String(++n).padStart(12, "0")}`, sessionId: sid, timestamp: `2026-08-01T10:${String(m).padStart(2, "0")}:00.000Z`, message: { role: "user", content: text } }) + "\n";
for (const sid of [R, C, W, K]) writeFileSync(file(sid), line(sid, `walrus kept line of ${sid}`, 1) + line(sid, `walrus zqxsecret line of ${sid}`, 11));
await runIngest({ log: () => {} });

const secretId = (sid: string) => { const d = new Database(getConfig().dbPath, { readonly: true }); try { return (d.prepare("SELECT id FROM docs WHERE text LIKE ? AND session_id = ?").get("%zqxsecret%", sid) as { id: number }).id; } finally { d.close(); } };
const holds = (sid: string) => existsSync(file(sid)) && readFileSync(file(sid), "utf8").includes("zqxsecret");
const written = (sid: string, s: number) => utimesSync(file(sid), new Date(Date.now() - s * 1000), new Date(Date.now() - s * 1000));

const be = makeBackend(getConfig().dbPath);
const plan = await planRemoval(be, [secretId(R), secretId(K)], { projectsDir: projects, redactSecrets: false });
await applyRemoval(be, plan);
writeFileSync(config, JSON.stringify({ forget: [{ session: C, from: "2026-08-01T10:10:00.000Z" }, { session: W }] }));
const sweep = async () => { await settleClosed(be, projects); await forgetWaiting(be, projects, false); await cutWaiting(be, projects, false); await scrubWaiting(be, projects); };

for (const sid of [R, C, W, K]) written(sid, 3);
await sweep();
ok([R, C, W, K].every(holds), "a chat nobody saw close keeps its file until it has been quiet for a while");

ok(!scrubDue(be, projects), "deleted lines in chats nobody saw close make no sweep a full one");
const window = spawn(process.execPath, ["-e", "setTimeout(() => {}, 1500)"], { stdio: "ignore" });
writeFileSync(join(sessions, `${window.pid}.json`), JSON.stringify({ pid: window.pid, sessionId: R }));
for (const sid of [R, C, W]) { written(sid, 3); recordClosed(sid); }
written(K, 3);
const ended = new Promise<void>((done) => window.on("exit", () => done()));
await sweep();
await ended;
ok(!holds(R) && readFileSync(file(R), "utf8").includes("walrus kept line"), "an rm's text leaves the file in the sweep the closing chat asks for, once its process has ended");
ok(!holds(C) && readFileSync(file(C), "utf8").includes("walrus kept line"), "so does the part a forget from a time on cuts");
ok(!existsSync(file(W)), "and so does a whole forgotten chat");
ok(holds(K), "a chat that was not seen closing still waits");

ok(!scrubDue(be, projects), "with the closed chat's lines gone, no later sweep has to be a full one");
const at = closedChats().get(R)!;
recordClosed(K);
ok(scrubDue(be, projects), "deleted lines in a chat that closed make the next sweep a full one, however late it starts");
utimesSync(file(K), new Date(Date.now() + 120_000), new Date(Date.now() + 120_000));
ok(!scrubDue(be, projects), "but not once that chat was opened again and written to");
rmSync(join(closedDir(), K));

const queue = join(root, "queue.db");
writeFileSync(queue + ".sweep-worker", String(process.pid));
const exits = (sid: string, open: string[]) => {
  for (const f of [1, 2]) rmSync(join(sessions, `${f}.json`), { force: true });
  open.forEach((s, i) => writeFileSync(join(sessions, `${i + 1}.json`), JSON.stringify({ sessionId: s, pid: process.pid })));
  spawnSync(process.execPath, ["--import", "tsx", "scripts/sweep-detached.mjs"], { env: { ...process.env, MEMHOLE_DB: queue }, input: JSON.stringify({ session_id: sid, transcript_path: file(sid) }) });
  return Buffer.from(readFileSync(queue + ".sweep-request", "utf8").trim().split("\n").at(-1)!.split(":")[2] ?? "", "base64url").toString();
};
ok(exits(R, [R, K]) === file(R), "a chat that closes while another is open names itself");
ok(exits(R, [R]) === "", "the last chat to close asks for a full sweep");
recordClosed(K);
ok(exits(R, [R, K]) === "", "and so do chats that close together, while each still sees the other run");
rmSync(join(closedDir(), K));
ok(exits(W, [W, K]) === "", "and so does a chat with text to forget");
ok(quietFor(closedChats(), R, at + 120_000, 60_000) === 60_000, "a chat written again long after it closed was opened again, and waits as any other");
recordClosed("../../escape");
ok([...closedChats().keys()].sort().join() === [C, R, W].sort().join(), "only a full session id is recorded");
for (const sid of [R, C, W]) utimesSync(join(closedDir(), sid), new Date(0), new Date(0));
ok(closedChats().size === 0 && !existsSync(join(closedDir(), R)), "an old record is deleted");
be.close();

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} closed-chats check(s) failed`); process.exit(1); }
console.log("\nall closed-chats checks passed");
