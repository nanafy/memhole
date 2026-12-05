import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { EMBED, RERANK, onnxTokenizerPath, onnxWeightPath } from "../core/models.ts";
import { ENTRIES } from "../core/entries.mjs";
import { TOOL_NAMES } from "../core/names.mjs";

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

const env: NodeJS.ProcessEnv = { ...process.env, MEMHOLE_HOME: home, CLAUDE_HOME: claude, CODEX_HOME: join(work, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(work, "agy"), PI_CODING_AGENT_SESSION_DIR: join(work, "pi"), OPENCODE_DB: join(work, "opencode.db"), EMBED_BACKEND: "onnx" };
for (const k of ["MEMHOLE_DB", "MEMORY_DB", "MEMHOLE_CONFIG", "MEMORY_SEARCH_CONFIG", "ONNX_CACHE_DIR", "CLAUDE_PROJECTS_DIR", "CLAUDE_HISTORY_FILE", "MEMHOLE_SYNC_SERVER", "MEMORY_SYNC_SERVER", "SHARED_SERVER", "MEMHOLE_SERVER", "MEMORY_SERVER", "CLAUDE_CODE_SESSION_ID"]) delete env[k];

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

const names = ((await request("tools/list", {}))?.result?.tools ?? []).map((t: { name: string }) => t.name);
ok([...names].sort().join() === [...TOOL_NAMES].sort().join(), `tools/list is exactly the list in core/names.mjs (${names.join(", ")})`);

const stats = await callTool("memory_stats");
ok(stats?.total === 0 && stats?.models === "cached", `memory_stats reads this temp index (${JSON.stringify({ total: stats?.total, models: stats?.models })})`);

const refresh: any = await callTool("memory_refresh", 160_000);
ok(refresh?.status === "done" && refresh?.exit_code === 0, `memory_refresh waits for the packaged sweep to the end (${JSON.stringify({ status: refresh?.status, exit_code: refresh?.exit_code, tail: refresh?.sweep_output_tail?.slice(-300) })})`);

server.stdin.end();
const code = await Promise.race([exited, new Promise<string>((r) => setTimeout(() => r("still running"), 15_000))]);
ok(code === 0, `the server exits when its client closes standard input (${code})`);
if (code === "still running") server.kill();

const db = join(home, "memory.db");
const asked = spawnSync(process.execPath, [entry, "index"], { cwd: work, env, encoding: "utf8", timeout: 30_000 });
ok(asked.status === 0 && /in the background/.test(asked.stdout), `memhole index returns at once (${asked.status}: ${(asked.stdout + asked.stderr).trim().slice(-200)})`);
const lastLine = (f: string) => { try { return readFileSync(f, "utf8").trim().split("\n").at(-1) ?? ""; } catch { return ""; } };
let served = false;
for (let i = 0; i < 240 && !served; i++) {
  await new Promise((r) => setTimeout(r, 500));
  served = !!lastLine(db + ".sweep-request") && lastLine(db + ".sweep-done") === lastLine(db + ".sweep-request") && !existsSync(db + ".sweep-worker");
}
ok(served, `the queue worker runs the packaged sweep for that request and exits (${lastLine(db + ".sweep.log").slice(-200)})`);

for (let i = 0; i < 60 && existsSync(join(home, "memory.db.lock")); i++) await new Promise((r) => setTimeout(r, 500));
for (const dir of [work, pkg]) {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch { console.log(`note: could not remove ${dir}`); }
}

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
