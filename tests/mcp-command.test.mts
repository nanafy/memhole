import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import Database from "better-sqlite3";
import { EMBED, RERANK, onnxTokenizerPath, onnxWeightPath } from "../core/models.ts";
import { ENTRIES } from "../core/entries.mjs";
import { TOOL_NAMES } from "../core/names.mjs";
import { HERMES_TOOLS } from "./hermes-tools.mjs";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(join(root, "dist", "memhole.mjs"))) { console.log("FAIL  dist/memhole.mjs is missing; run npm run build"); process.exit(1); }

const listed = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8", shell: true });
const files: string[] = JSON.parse(listed.stdout.slice(listed.stdout.indexOf("[")))[0].files.map((f: { path: string }) => f.path);
mkdirSync(join(root, "node_modules", ".cache"), { recursive: true });
const pkg = mkdtempSync(join(root, "node_modules", ".cache", "mcp-command-"));
for (const f of files) cpSync(join(root, f), join(pkg, f));
const missing = Object.keys(ENTRIES).filter((name) => !files.includes(`dist/${name}.mjs`));
ok(!missing.length && !files.some((f) => f.startsWith("core/") || f.startsWith("scripts/")), `the package ships every background program and no source (${missing.length ? `missing ${missing.join(", ")}` : `${files.length} files`})`);
const entry = join(pkg, "dist", "memhole.mjs");

const work = mkdtempSync(join(tmpdir(), "ms-mcp-"));
const home = join(work, "home");
const claude = join(work, "claude");
mkdirSync(join(claude, "projects"), { recursive: true });
const cache = join(home, "models", "onnx");
for (const [id, dtype, rev] of [[EMBED.onnxId, EMBED.onnxDtype, EMBED.revision], [RERANK.onnxId, "q8", RERANK.revision]] as const) {
  for (const f of [onnxWeightPath(cache, id, dtype, rev), onnxTokenizerPath(cache, id, rev)]) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, ""); }
}

const env: NodeJS.ProcessEnv = { ...process.env, MEMHOLE_HOME: home, CLAUDE_HOME: claude, CODEX_HOME: join(work, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(work, "agy"), HERMES_HOME: join(work, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(work, "pi"), OPENCODE_DB: join(work, "opencode.db"), EMBED_BACKEND: "onnx" };
for (const k of ["MEMHOLE_CWD_NOT_WORKSPACE", "MEMHOLE_DB", "MEMORY_DB", "MEMHOLE_CONFIG", "MEMORY_SEARCH_CONFIG", "ONNX_CACHE_DIR", "CLAUDE_PROJECTS_DIR", "CLAUDE_HISTORY_FILE", "MEMHOLE_SYNC_SERVER", "MEMORY_SYNC_SERVER", "SHARED_SERVER", "MEMHOLE_SERVER", "MEMORY_SERVER", "CLAUDE_CODE_SESSION_ID"]) delete env[k];

const gpu = spawnSync(process.execPath, [join(pkg, "dist", "embed-server.mjs"), "status"], { cwd: work, env, encoding: "utf8" });
ok(gpu.status === 0 && /^(up|down)$/.test(gpu.stdout.trim()), `the packaged GPU server program runs with no source beside it (${gpu.status}: ${(gpu.stdout + gpu.stderr).trim().slice(-200)})`);

const server = spawn(process.execPath, [entry, "mcp"], { cwd: work, env, stdio: ["pipe", "pipe", "pipe"] });
let stderr = "";
server.stderr.on("data", (d) => { stderr += d; });
const waiting = new Map<number, (msg: any) => void>();
const exited = new Promise<number | null>((resolve) => server.on("exit", (code) => {
  for (const answer of waiting.values()) answer(null);
  waiting.clear();
  resolve(code);
}));
createInterface({ input: server.stdout }).on("line", (line) => {
  let msg: any; try { msg = JSON.parse(line); } catch { return; }
  if (msg.id !== undefined && waiting.has(msg.id)) { waiting.get(msg.id)!(msg); waiting.delete(msg.id); }
});
let nextId = 1;
const request = (method: string, params: object, ms = 60_000) => new Promise<any>((resolve) => {
  if (server.exitCode !== null) return resolve(null);
  const id = nextId++;
  const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, ms);
  waiting.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
const callTool = async (name: string, ms?: number) => {
  const r = await request("tools/call", { name, arguments: {} }, ms);
  try { return JSON.parse(r.result.content[0].text); } catch { return null; }
};

const init = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "mcp-command-test", version: "0" } });
ok(init?.result?.serverInfo?.name === "memhole", `the server answers the handshake (${init?.result?.serverInfo?.name ?? stderr.trim().slice(-300)})`);
const pkgVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
ok(init?.result?.serverInfo?.version === pkgVersion, `the server reports the installed version (${init?.result?.serverInfo?.version})`);
server.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

const listedTools: Array<{ name: string; description?: string }> = (await request("tools/list", {}))?.result?.tools ?? [];
const names = listedTools.map((t) => t.name);
ok([...names].sort().join() === [...TOOL_NAMES].sort().join(), `tools/list is exactly the list in core/names.mjs (${names.join(", ")})`);
const hermesFile = join(root, "integrations", "hermes", "tools.json");
const hermesTools = JSON.stringify(listedTools.filter((t) => (HERMES_TOOLS as readonly string[]).includes(t.name)).map((t: any) => {
  const { $schema: _, ...parameters } = t.inputSchema ?? {};
  return { name: t.name, description: t.description ?? "", parameters };
}), null, 1) + "\n";
if (process.argv.includes("--write-hermes-tools")) writeFileSync(hermesFile, hermesTools);
ok(existsSync(hermesFile) && readFileSync(hermesFile, "utf8") === hermesTools,
  "integrations/hermes/tools.json is the Hermes tools as this server gives them (npx tsx tests/mcp-command.test.mts --write-hermes-tools)");
const searchDesc = listedTools.find((t) => t.name === "memory_search")?.description ?? "";
const searchHead = searchDesc.slice(0, 2048);
ok(searchDesc.length > 0 && searchDesc.length <= 4096, `memory_search description fits Claude Code's 4096-char upfront cap (${searchDesc.length} chars)`);
ok(
  searchHead.includes("memory_timeline") && searchHead.includes("memory_about") && searchHead.includes("source='tool'") && searchHead.includes("source='document'") && searchHead.includes("open the skill file"),
  "first 2048 chars of memory_search carry the tool router, separate tool/document lanes, and boilerplate rule",
);

const stats = await callTool("memory_stats");
const checked = await request("tools/call", { name: "memory_rerank", arguments: {
  query: "How many days did I run in July?", ids: [31], check: { draft: "One", days: [{ day: 1, id: 31 }] },
} });
const audit = JSON.parse(checked.result.content[0].text);
ok(audit.not_found === 1 && audit.calendar?.rejected[0]?.why === "missing source",
  "the packaged server rejects a day whose source is absent from the isolated index");
ok(stats?.total === 0 && stats?.models === "cached", `memory_stats reads this temp index (${JSON.stringify({ total: stats?.total, models: stats?.models })})`);

const asHermes = async (name: string, args: object, requestId: string) => {
  const r = await request("tools/call", { name, arguments: args, _meta: { requestId } });
  return String(r?.result?.content?.[0]?.text ?? r?.error?.message ?? "");
};
const record = (key: string) => {
  try { return JSON.parse(readFileSync(join(home, "claude-private", createHash("sha256").update(key).digest("hex") + ".json"), "utf8")).private; }
  catch { return undefined; }
};
await asHermes("memory_private", { action: "chat" }, "mem-hermes:hs_a");
ok(record("hermes:hs_a") === true, "memory_private in a Hermes chat keeps private mode for that Hermes session");
const hermesDb = new Database((mkdirSync(join(work, "hermes"), { recursive: true }), join(work, "hermes", "state.db")));
hermesDb.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, started_at REAL, parent_session_id TEXT, end_reason TEXT, model_config TEXT, session_key TEXT);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, timestamp REAL, active INTEGER DEFAULT 1);`);
hermesDb.prepare("INSERT INTO sessions VALUES ('hs_p', 'cli', 100, NULL, 'compression', NULL, NULL), ('hs_c', 'cli', 200, 'hs_p', NULL, NULL, NULL), ('hs_n', 'cli', 300, 'hs_c', NULL, '{\"_reset_from\":\"hs_c\"}', NULL)").run();
hermesDb.prepare("INSERT INTO messages (session_id, role, content, tool_calls, timestamp) VALUES ('hs_p', 'assistant', NULL, ?, 110)")
  .run(JSON.stringify([{ id: "c1", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]));
hermesDb.close();
await asHermes("memory_stats", {}, "mem-hermes:hs_c");
ok(record("hermes:hs_c") === true, "a Hermes session that compression started from a private chat starts private, read from Hermes's state.db");
await asHermes("memory_stats", {}, "mem-hermes:hs_n");
ok(record("hermes:hs_n") === undefined, "a /new after it starts public");
const later = new Database(join(work, "hermes", "state.db"));
const privateCall = JSON.stringify([{ id: "c2", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]);
await asHermes("memory_stats", {}, "mem-hermes:hs_late");
later.prepare("INSERT INTO sessions VALUES ('hs_q', 'cli', 400, NULL, NULL, NULL, NULL), ('hs_f', 'cli', 450, 'hs_q', NULL, '{\"_branched_from\":\"hs_q\"}', NULL), ('hs_late', 'cli', 500, 'hs_c', NULL, NULL, NULL)").run();
await asHermes("memory_stats", {}, "mem-hermes:hs_f");
later.prepare("INSERT INTO messages (session_id, role, content, tool_calls, timestamp) VALUES ('hs_q', 'assistant', NULL, ?, 440)").run(privateCall);
later.close();
await asHermes("memory_stats", {}, "mem-hermes:hs_f");
await asHermes("memory_stats", {}, "mem-hermes:hs_late");
ok(record("hermes:hs_f") === undefined && record("hermes:hs_late") === true,
  "a Hermes session is looked up once state.db holds it, and again while it does not");
const nameless = await asHermes("memory_private", { action: "chat" }, "mem-hermes:");
ok(/named no session/.test(nameless), `a Hermes call with no session id marks nothing and never falls back to another agent's chat (${nameless})`);
const forgot = await asHermes("memory_forget", {}, "mem-hermes:hs_a");
ok(/state\.db does not hold this session/.test(forgot), `memory_forget in a Hermes session state.db does not hold forgets nothing (${forgot.slice(0, 80)})`);
const codexForget = await request("tools/call", { name: "memory_forget", arguments: { preview: true }, _meta: { threadId: "019b3a1c-2b6f-7d40-9c1e-0a1b2c3d4e5f" } });
ok(/Nothing was forgotten yet/.test(String(codexForget?.result?.content?.[0]?.text)), "memory_forget in Codex previews the thread its _meta names");

const thread = "019b3a1c-2b6f-7d40-9c1e-0a1b2c3d4e5f";
const marked = await request("tools/call", { name: "memory_private", arguments: { action: "chat" }, _meta: { threadId: thread, requestId: "trace-9" } });
const contextDir = join(home, "codex-context");
const events = existsSync(contextDir) ? readdirSync(contextDir).filter((f) => f.endsWith(".events.jsonl")).map((f) => readFileSync(join(contextDir, f), "utf8")).join("") : "";
ok(!/Bind the current Codex workspace/.test(JSON.stringify(marked)) && events.includes(`"session":"${thread}"`), `a Codex call names its thread through _meta alone, with no workspace bound (${JSON.stringify(marked).slice(0, 160)})`);

const refresh: any = await callTool("memory_refresh", 160_000);
ok(refresh?.status === "done" && refresh?.exit_code === 0, `memory_refresh waits for the packaged sweep to the end (${JSON.stringify({ status: refresh?.status, exit_code: refresh?.exit_code, tail: refresh?.sweep_output_tail?.slice(-300) })})`);

server.stdin.end();
const code = await Promise.race([exited, new Promise<string>((r) => setTimeout(() => r("still running"), 15_000))]);
ok(code === 0, `the server exits when its client closes standard input (${code})`);
if (code === "still running") server.kill();

const db = join(home, "memory.db");
const asked = spawnSync(process.execPath, [entry, "index"], { cwd: work, env: { ...env, MEMHOLE_INDEX_CHAT: "/a chat.jsonl" }, encoding: "utf8", timeout: 30_000 });
ok(asked.status === 0 && /in the background/.test(asked.stdout), `memhole index returns at once (${asked.status}: ${(asked.stdout + asked.stderr).trim().slice(-200)})`);
const lastLine = (f: string) => { try { return readFileSync(f, "utf8").trim().split("\n").at(-1) ?? ""; } catch { return ""; } };
let served = false;
for (let i = 0; i < 240 && !served; i++) {
  await new Promise((r) => setTimeout(r, 500));
  served = !!lastLine(db + ".sweep-request") && lastLine(db + ".sweep-done") === lastLine(db + ".sweep-request") && !existsSync(db + ".sweep-worker");
}
ok(Buffer.from(lastLine(db + ".sweep-request").split(":")[2] ?? "", "base64url").toString() === "/a chat.jsonl", "the request names the chat an add-on gave");
ok(served, `the queue worker runs the packaged sweep for that request and exits (${lastLine(db + ".sweep.log").slice(-200)})`);

for (let i = 0; i < 60 && existsSync(join(home, "memory.db.lock")); i++) await new Promise((r) => setTimeout(r, 500));
for (const dir of [work, pkg]) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.log(`note: could not remove ${dir}`); }
}

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
