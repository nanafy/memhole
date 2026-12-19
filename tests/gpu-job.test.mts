import { chmodSync, copyFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-gpujob-"));
const projects = join(root, "projects", "proj-g");
mkdirSync(projects, { recursive: true });
const port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => done(p)); }); });
writeFileSync(join(root, "model.gguf"), "not a model");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_DB = join(root, "index.db");
process.env.CLAUDE_PROJECTS_DIR = join(root, "projects");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.EMBED_URL = `http://127.0.0.1:${port}/v1/embeddings`;
process.env.LLAMA_SERVER_BIN = join(root, "no-llama-server");
process.env.EMBED_MODEL_PATH = join(root, "model.gguf");
delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
delete process.env.EMBED_BACKEND;

const { runIngest, gpuWanted, passagesPast, embedderPicker, releaseIndex, acquireIngestLock } = await import("../core/ingest.ts");
const { makeBackend } = await import("../core/backend.ts");
const { openDb } = await import("../core/db.ts");
const { writeUserConfig } = await import("../core/user-config.mjs");
const { recoverCodexReplies } = await import("../core/migrations/codex-rows.ts");
const { ownedServerFile, recordOwnedServer } = await import("../core/embed-stop.mjs");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

ok(gpuWanted({ gpu: "on", gpuAbove: 3000 }, false, 0) && !gpuWanted({ gpu: "off", gpuAbove: 0 }, true, 99), "on always wants the GPU and off never does");
ok(gpuWanted({ gpu: "auto", gpuAbove: 3000 }, true, 0), "auto wants the GPU for a first index of any size");
ok(!gpuWanted({ gpu: "auto", gpuAbove: 3000 }, false, 3000) && gpuWanted({ gpu: "auto", gpuAbove: 3000 }, false, 3001), "auto wants it only above gpuAbove passages");
let read = 0;
const pages = function* () { for (let i = 0; i < 10; i++) { read++; yield ["one passage", "another passage"]; } };
ok(passagesPast(3, pages()) === 4 && read === 2, "a job is counted only until it is past the limit");

let calls = 0;
const encoder = { ...fakeEncoder, embedDocs: (t: string[]) => { calls++; return fakeEncoder.embedDocs(t); } };
const settings = (s: object) => writeUserConfig({ index: { agents: "all", tools: [], redactSecrets: false, keepToolDays: "forever", gpu: "auto", folders: [], ...s } });
const sweep = async () => { let out = ""; await runIngest({ log: (s) => { out += s; }, encoder }); return out; };
const GPU = "passages to embed (index.gpuAbove); starting the GPU", CPU = "embedding in-process on CPU";
const line = (o: object) => JSON.stringify(o) + "\n";
const session = (sid: string, n: number) => writeFileSync(join(projects, `${sid}.jsonl`), Array.from({ length: n }, (_, i) =>
  line({ type: "user", uuid: `${sid}-${i}`, sessionId: sid, timestamp: `2026-10-29T10:${String(i % 60).padStart(2, "0")}:00.000Z`, message: { role: "user", content: `${sid} question ${i}: should the index keep its passages per turn or per session?` } })).join(""));

const fresh = makeBackend(process.env.MEMHOLE_DB!);
fresh.markFirstIndexDone();
fresh.close();

const picker = (first: boolean) => embedderPicker(() => {}, encoder, () => first);
settings({ gpu: "off" });
const offMatters = picker(false).sizeMatters();
settings({ gpu: "auto" });
ok(!offMatters && !picker(true).sizeMatters() && picker(false).sizeMatters(),
  "the walk reads ahead only when a job's size can change the choice: auto, past the first index");

settings({ gpuAbove: 1000 });
session("small", 10);
let log = await sweep();
ok(log.includes(CPU) && !log.includes(GPU), "a walk of 10 passages under a limit of 1000 stays on the CPU");

settings({ gpuAbove: 250 });
for (const sid of ["walk-a", "walk-b", "walk-c"]) session(sid, 100);
log = await sweep();
ok(log.includes(GPU) && log.indexOf(GPU) < log.indexOf(CPU) && log.includes("did not answer"),
  "a walk of 300 passages over a limit of 250 tries the GPU before the CPU embeds any of them");

const db = openDb(process.env.MEMHOLE_DB!);
const held = db.prepare("SELECT COUNT(*) n, SUM((SELECT COUNT(*) FROM chunks c WHERE c.doc_id = d.id)) k FROM docs d WHERE session_id IN ('walk-a','walk-b','walk-c')").get() as { n: number; k: number };
ok(held.n === 300 && held.k === 300, `the rows held while reading ahead are all written with their passages (${held.n} rows, ${held.k} passages)`);
const doc = db.prepare("INSERT INTO docs(source,project,session_id,role,ts,path,hash,text,kind,agent,tool) VALUES (?,'proj-g','s',?,'2026-10-29T11:00:00.000Z','p',?,?,?,?,?)");
for (let i = 0; i < 12; i++) doc.run("tool", "assistant", `tool-${i}`, `mcp__app__read returned row ${i} of the export`, "tool", "claude", "mcp__app__read");
settings({ gpuAbove: 10, tools: ["mcp__*"] });
log = await sweep();
ok(log.includes(GPU) && log.includes("embedded 12 stored tool rows"), "12 stored tool rows over a limit of 10 try the GPU");

for (let i = 0; i < 12; i++) {
  const id = doc.run("transcript", "user", `pulled-${i}`, `pulled question ${i} about the vault log cursor`, "conversation", "claude", null).lastInsertRowid;
  db.prepare("INSERT INTO sync_backlog(id) VALUES (?)").run(id);
}
settings({ gpuAbove: 10 });
log = await sweep();
ok(log.includes(GPU) && log.includes("embedded 12 pulled rows"), "12 pulled rows over a limit of 10 try the GPU");

session("sum", 200);
for (let i = 0; i < 200; i++) {
  const id = doc.run("transcript", "user", `sum-pulled-${i}`, `pulled question ${i} about the sum of steps`, "conversation", "claude", null).lastInsertRowid;
  db.prepare("INSERT INTO sync_backlog(id) VALUES (?)").run(id);
}
for (let i = 0; i < 5; i++) {
  doc.run("tool", "assistant", `sum-tool-${i}`, `mcp__app__read returned summed row ${i}`, "tool", "claude", "mcp__app__read");
  doc.run("transcript", "assistant", `sum-codex-${i}`, `Codex reply ${i}: a small repair stays where it is.`, "injected", "codex", null);
}
settings({ gpuAbove: 250, tools: ["mcp__*"] });
log = await sweep();
ok(!log.includes(GPU) && log.includes("indexed 200 new msgs") && log.includes("embedded 5 stored tool rows") && log.includes("embedded 200 pulled rows") && log.includes("5 reply(s) made searchable"),
  "steps under the limit stay on the CPU even when together they are over it");

for (let i = 0; i < 450; i++) doc.run("transcript", "assistant", `codex-${i}`, `Codex reply ${i}: the repair keeps every id, hash and text.`, "injected", "codex", null);
db.close();
settings({ gpuAbove: 400 });
calls = 0;
log = await sweep();
ok(log.includes(GPU) && log.includes("400 of 450 replies made searchable") && log.includes("450 reply(s) made searchable"),
  "a repair of 450 replies over a limit of 400 tries the GPU and shows its progress");
ok(calls === 3, `the repair embeds 200 replies a call (${calls} calls for 450)`);

const repairDb = openDb(process.env.MEMHOLE_DB!);
const add = repairDb.prepare("INSERT INTO docs(source,project,session_id,role,ts,path,hash,text,kind,agent,tool) VALUES ('transcript','proj-g','s','assistant','2026-10-29T12:00:00.000Z','p',?,?,'injected','codex',NULL)");
for (let i = 0; i < 250; i++) add.run(`late-${i}`, `Late Codex reply ${i}: the batch either lands whole or not at all.`);
let tries = 0;
const failing = await recoverCodexReplies(repairDb, async (t) => { if (++tries === 2) throw new Error("embed failed"); return fakeEncoder.embedDocs(t); }).catch(() => -1);
const late = () => repairDb.prepare("SELECT SUM(kind = 'conversation') done, (SELECT COUNT(*) FROM chunks c JOIN docs x ON x.id = c.doc_id WHERE x.hash LIKE 'late-%') k FROM docs WHERE hash LIKE 'late-%'").get() as { done: number; k: number };
const mid = late();
const rest = await recoverCodexReplies(repairDb, async (t) => fakeEncoder.embedDocs(t));
const end = late();
repairDb.close();
ok(failing === -1 && mid.done === 200 && mid.k === 200 && rest === 50 && end.done === 250 && end.k === 250,
  `a failed batch leaves the earlier one whole and a rerun repairs the rest (${mid.done}/${mid.k}, then ${rest}, ${end.done}/${end.k})`);

const bin = join(root, process.platform === "win32" ? "llama-server.exe" : "llama-server");
copyFileSync(process.execPath, bin);
chmodSync(bin, 0o755);
const stand = spawn(bin, ["-e", "setTimeout(() => {}, 60000)", "model.gguf"], { stdio: "ignore" });
await new Promise((r) => stand.once("spawn", r));
const exited = new Promise((r) => stand.once("exit", () => r(true)));
recordOwnedServer(process.env.MEMHOLE_DB!, stand.pid);
await sweep();
const stopped = await Promise.race([exited, new Promise((r) => setTimeout(() => r(false), 5000))]);
if (!stopped) stand.kill();
ok(stopped === true && !existsSync(ownedServerFile(process.env.MEMHOLE_DB!)), "a sweep stops the GPU server started for its index when it ends");

const lockFile = process.env.MEMHOLE_DB! + ".lock";
const second = spawn(bin, ["-e", "setTimeout(() => {}, 60000)", "model.gguf"], { stdio: "ignore" });
await new Promise((r) => second.once("spawn", r));
const secondExited = new Promise((r) => second.once("exit", () => r(true)));
recordOwnedServer(process.env.MEMHOLE_DB!, second.pid);
writeFileSync(lockFile, `pid ${process.pid}`);
releaseIndex(process.env.MEMHOLE_DB!);
const othersKept = existsSync(lockFile) && existsSync(ownedServerFile(process.env.MEMHOLE_DB!));
rmSync(lockFile);
acquireIngestLock(process.env.MEMHOLE_DB!, () => {});
releaseIndex(process.env.MEMHOLE_DB!);
const freed = await Promise.race([secondExited, new Promise((r) => setTimeout(() => r(false), 5000))]);
if (!freed) second.kill();
ok(othersKept && freed === true && !existsSync(lockFile), "on a signal only the lock's holder stops the index's GPU server and frees the lock");

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
