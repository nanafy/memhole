import { mkdtempSync, mkdirSync, writeFileSync, rmSync, cpSync, existsSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { linesOf } from "../core/lines.mjs";

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

function makeRoot(mode) {
  const root = mkdtempSync(join(tmpdir(), "ms-launch-"));
  mkdirSync(join(root, "scripts"), { recursive: true });
  cpSync(new URL("../scripts/launch-mcp.mjs", import.meta.url), join(root, "scripts", "launch-mcp.mjs"));
  cpSync(new URL("../scripts/runtime.mjs", import.meta.url), join(root, "scripts", "runtime.mjs"));
  mkdirSync(join(root, "core"), { recursive: true });
  const copyWithImports = (name, seen = new Set()) => {
    if (seen.has(name)) return;
    seen.add(name);
    const from = new URL(`../core/${name}`, import.meta.url);
    cpSync(from, join(root, "core", name));
    for (const m of readFileSync(from, "utf8").matchAll(/from ["']\.\/([\w.-]+\.mjs)["']/g)) copyWithImports(m[1], seen);
  };
  copyWithImports("user-config.mjs");
  copyWithImports("runtime.mjs");
  copyWithImports("lines.mjs");
  writeFileSync(join(root, "package.json"), "{}");
  mkdirSync(join(root, "bin"), { recursive: true });
  writeFileSync(join(root, "bin", "memhole.ts"), `
    import { linesOf } from "../core/lines.mjs";
    if (process.env.FAKE_MODE === "die") process.exit(7);
    const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
    for await (const l of linesOf(process.stdin)) {
      const m = JSON.parse(l);
      if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: process.argv.at(-1) === "mcp" ? "real" : "wrong command" } } });
      else if (m.method === "tools/list") send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "fake_tool", description: "x", inputSchema: { type: "object", properties: { q: { type: "string" } }, required: ["q"] } }] } });
      else if (m.method === "tools/call" && m.params.name === "pid") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: String(process.env.MEMHOLE_CLAUDE_PID) }], isError: false } });
      else if (m.method === "tools/call") send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "real:" + m.params.name }], isError: false } });
    }
    process.exit(0);
  `);
  mkdirSync(join(root, "home"));
  return root;
}
const sweeps = (root) => {
  const file = join(root, "home", "memory.db.sweep-request");
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
};
const settle = async (root, ms = 3000) => {
  const end = Date.now() + ms;
  while (Date.now() < end && sweeps(root).length === 0) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 500));
  return sweeps(root);
};
function installFakes(root) {
  const tsx = join(root, "node_modules", "tsx");
  mkdirSync(tsx, { recursive: true });
  writeFileSync(join(tsx, "package.json"), JSON.stringify({ name: "tsx", type: "module", exports: { ".": "./loader.mjs" } }));
  writeFileSync(join(tsx, "hooks.mjs"), `import { readFileSync } from "node:fs";
    export async function load(url, context, next) {
      return url.endsWith(".ts") ? { format: "module", source: readFileSync(new URL(url)), shortCircuit: true } : next(url, context);
    }`);
  writeFileSync(join(tsx, "loader.mjs"), `import { register } from "node:module"; register("./hooks.mjs", import.meta.url);`);
}
const clean = (...dirs) => Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })));

function client(root, env = {}) {
  const home = join(root, "home");
  const where = { MEMHOLE_HOME: home, MEMHOLE_CONFIG: join(home, "config.json"), MEMHOLE_DB: join(home, "memory.db") };
  const ch = spawn(process.execPath, [join(root, "scripts", "launch-mcp.mjs")], { cwd: root, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...where, ...env } });
  const waiters = [];
  const inbox = [];
  (async () => { for await (const l of linesOf(ch.stdout)) { let m; try { m = JSON.parse(l); } catch { continue; } inbox.push(m); for (const w of waiters.splice(0)) w(); } })();
  let stderr = "";
  ch.stderr.on("data", (d) => { stderr += d; });
  const send = (m) => ch.stdin.write(JSON.stringify(m) + "\n");
  const until = (pred, ms = 15000) => new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error("timeout waiting: " + pred.toString().slice(0, 60))), ms);
    const check = () => { const hit = inbox.find(pred); if (hit) { clearTimeout(t); res(hit); return true; } return false; };
    if (!check()) waiters.push(() => check());
  });
  const exited = new Promise((res) => ch.on("exit", (code) => res(code)));
  return { ch, send, until, exited, get stderr() { return stderr; }, inbox };
}
const init = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } };

{
  const root = makeRoot();
  const c = client(root);
  c.send(init);
  const i = await c.until((m) => m.id === 1);
  ok(i.result.serverInfo.version === "installing" && i.result.capabilities.tools.listChanged === true, "stub answers initialize with listChanged");
  c.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const l = await c.until((m) => m.id === 2);
  const { TOOL_NAMES } = await import("../core/names.mjs");
  const real = [...TOOL_NAMES].sort().join();
  const stubbed = l.result.tools.map((t) => t.name).sort().join();
  ok(stubbed === real && l.result.tools[0].inputSchema.required.includes("query"), `stub lists the real server's tools with required fields (stub ${stubbed}; real ${real})`);
  c.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_stats", arguments: {} } });
  const e = await c.until((m) => m.id === 3);
  ok(e.result.isError === true && /npm ci/.test(e.result.content[0].text), "stub tool call says to install the checkout's packages");
  installFakes(root);
  await new Promise((r) => setTimeout(r, 1100));
  c.send({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} });
  c.send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "fake\u2028tool", arguments: { q: "x" } } });
  const changed = await c.until((m) => m.method === "notifications/tools/list_changed");
  ok(!!changed, "list_changed sent after the splice");
  const l2 = await c.until((m) => m.id === 4);
  const r5 = await c.until((m) => m.id === 5);
  ok(l2.result.tools.length === 1 && l2.result.tools[0].name === "fake_tool", "real server answers tools/list after the splice");
  ok(r5.result.content[0].text === "real:fake\u2028tool", "queued call replayed to the real server in order, and its answer passed on whole");
  ok((await settle(root, 1000)).length === 0, "the launcher asks for no sweep of its own");
  c.ch.stdin.end();
  const code = await Promise.race([c.exited, new Promise((r) => setTimeout(() => r("hung"), 8000))]);
  ok(code === 0, `client EOF ends launcher and real server (exit ${code})`);
  await clean(root);
}

{
  const root = makeRoot();
  const c = client(root, { FAKE_MODE: "die" });
  c.send(init);
  await c.until((m) => m.id === 1);
  installFakes(root);
  await new Promise((r) => setTimeout(r, 2500));
  c.send({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "memory_stats", arguments: {} } });
  const r = await c.until((m) => m.id === 9);
  ok(r.result?.isError === true && /not running|exited/.test(r.result.content[0].text), "after the real server exits, calls get an isError with the reason");
  ok(/exited/.test(c.stderr), "the exit reason is on stderr");
  c.ch.stdin.end();
  const code = await Promise.race([c.exited, new Promise((r) => setTimeout(() => r("hung"), 8000))]);
  ok(code === 0, `launcher exits cleanly after a dead server (exit ${code})`);
  await clean(root);
}

{
  const root = makeRoot();
  installFakes(root);
  const c = client(root);
  c.send(init);
  const i = await c.until((m) => m.id === 1);
  ok(i.result.serverInfo.version === "real", "common path hands stdio straight to `memhole mcp`");
  c.ch.stdin.end();
  const code = await Promise.race([c.exited, new Promise((r) => setTimeout(() => r("hung"), 8000))]);
  ok(code === 0 && sweeps(root).length === 0, `client EOF ends it, and the launcher asked for no sweep (exit ${code})`);
  await clean(root);
}

{
  const root = makeRoot();
  installFakes(root);
  writeFileSync(join(root, "home", "config.json"), JSON.stringify({ server: false }));
  const c = client(root, { MEMHOLE_SERVER: "", MEMORY_SERVER: "" });
  c.send(init);
  const i = await c.until((m) => m.id === 1);
  ok(i.result.serverInfo.version === "installing", "with server off the launcher still answers initialize");
  c.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_search", arguments: { query: "x" } } });
  const e = await c.until((m) => m.id === 2);
  ok(e.result.isError === true && /memhole config server on/.test(e.result.content[0].text), "with server off a tool call says how to turn it on");
  await new Promise((r) => setTimeout(r, 2500));
  ok(sweeps(root).length === 0 && !c.inbox.some((m) => m.method === "notifications/tools/list_changed"), "with server off no sweep starts and the real server never attaches");
  c.ch.stdin.end();
  const code = await Promise.race([c.exited, new Promise((r) => setTimeout(() => r("hung"), 8000))]);
  ok(code === 0, "with server off client EOF ends it");
  const c2 = client(root, { MEMHOLE_SERVER: "on" });
  c2.send(init);
  const i2 = await c2.until((m) => m.id === 1);
  ok(i2.result.serverInfo.version === "real", "the environment turns it back on over the file");
  c2.ch.stdin.end(); await c2.exited;
  await clean(root);
}

{
  const root = makeRoot();
  installFakes(root);
  const pidSeen = async (env) => {
    const c = client(root, env);
    c.send(init);
    await c.until((m) => m.id === 1);
    c.send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "pid", arguments: {} } });
    const r = await c.until((m) => m.id === 2);
    c.ch.stdin.end(); await c.exited;
    return r.result.content[0].text;
  };
  ok(await pidSeen({ CLAUDE_CODE_SESSION_ID: "s", CLAUDE_PID: "", MEMHOLE_CODEX_BUNDLE: "", MEMHOLE_CLAUDE_PID: "" }) === String(process.pid), "under Claude Code the server gets the pid of the process that started the launcher");
  ok(await pidSeen({ CLAUDE_CODE_SESSION_ID: "", CLAUDE_PID: "" }) === "", "with no Claude Code session the server gets no pid");
  ok(await pidSeen({ CLAUDE_CODE_SESSION_ID: "s", CLAUDE_PID: "1", MEMHOLE_CODEX_BUNDLE: "" }) === "", "a launcher run from a Claude Code Bash gets no pid, since CLAUDE_PID names another process");
  ok(await pidSeen({ CLAUDE_CODE_SESSION_ID: "s", CLAUDE_PID: "", MEMHOLE_CLAUDE_PID: "77" }) === String(process.pid), "a pid already in the environment is replaced by the launcher's parent");
  await clean(root);
}

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
