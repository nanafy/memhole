import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { linesOf } from "../core/lines.mjs";
import { resolveSetting } from "../core/user-config.mjs";
import {claimRuntime, installActive, verifiedRuntime, runtimePaths} from '../core/runtime.mjs';
import {installRuntime,probeRuntime} from './runtime.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const bundle = process.env.MEMHOLE_CODEX_BUNDLE ?? (existsSync(join(here, "runtime.json")) ? here : undefined);
let app=null;
const findRuntime=async()=>{const found=verifiedRuntime(bundle);app=found && await probeRuntime(found) ? found : null};
const ready=()=>bundle ? !!app : existsSync(join(root, "node_modules", "tsx", "package.json"));
const installationActive=()=>bundle ? installActive(runtimePaths(bundle).cache) : false;
const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05", "2024-10-07"];
const INIT_ID = "mem-launcher-init";
const SPLICE_DEADLINE_MS = 30_000;
const MAX_INSTALL_ATTEMPTS = 3;

const spawnServer = (stdio) => {
  if(bundle && !app)throw Error('memhole runtime is not verified');
  const args=app ? [join(app,'dist/memhole.mjs'),'mcp'] : ['--import','tsx',join(root,'bin','memhole.ts'),'mcp'];
  const fromClaude=process.env.CLAUDE_CODE_SESSION_ID && !process.env.MEMHOLE_CODEX_BUNDLE && (!process.env.CLAUDE_PID || process.env.CLAUDE_PID===String(process.ppid));
  const env=fromClaude ? {...process.env,MEMHOLE_CLAUDE_PID:String(process.ppid)} : {...process.env,MEMHOLE_CLAUDE_PID:''};
  return spawn(process.execPath,args,{cwd:app??root,stdio,windowsHide:true,env});
};
const send = (msg) => process.stdout.write(JSON.stringify(msg) + "\n");
const eachLine = async (stream, use) => { for await (const line of linesOf(stream)) use(line); };
const log = (s) => process.stderr.write(`[memhole] ${s}\n`);

const serverOff = (() => {
  try { return ["0", "false", "no", "off"].includes(String(resolveSetting("server", "MEMHOLE_SERVER", "on").value).toLowerCase()); } catch { return false; }
})();
if(bundle && !serverOff){claimRuntime(bundle);await findRuntime()}

if (serverOff) {
  runStub(true);
} else if (ready() && !installationActive()) {
  const child = spawnServer("inherit");
  child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  child.on("error", (e) => { log(`server failed to start: ${e.message}`); process.exit(1); });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
} else {
  app=null;
  runStub();
}

const tool = (name, description, required, props) => ({ name, description, inputSchema: { type: "object", properties: props, required, additionalProperties: true } });
const TOOLS = [
  tool("memory_search", "Search the user's Claude Code, Codex, Antigravity, Hermes, pi and opencode history by meaning and keyword.", ["query"], { query: { type: "string" } }),
  tool("memory_rerank", "Rank hits gathered from several searches against one question, in one precise pass.", ["query", "ids"], { query: { type: "string" }, ids: { type: "array", items: { type: "integer" } } }),
  tool("memory_timeline", "List turns by date, one line each: several questions at once, or what the user typed in one chat.", [], { queries: { type: "array", items: { type: "string" } }, chat: { type: "integer" } }),
  tool("memory_zoom", "Expand one search hit, or several, into full text plus the turns around it.", [], { id: { type: "integer" }, ids: { type: "array", items: { type: "integer" } } }),
  tool("memory_about", "Resolve one identifier (file, file:line, ticket, PR) against code, git and every turn that discussed it.", ["identifier", "project"], { identifier: { type: "string" }, project: { type: "string" } }),
  tool("memory_repeats", "List what the user keeps asking, or open the shared repeats inbox.", [], { ids: { type: "array", items: { type: "integer" } }, after: { type: "string" }, all: { type: "boolean" }, inbox: { type: "boolean" }, draft_id: { type: "integer" } }),
  tool("memory_repeats_mark", "Stage a draft or record the user's verdict on a group of repeats.", ["verdict"], { id: { type: "integer" }, verdict: { type: "string", enum: ["saved", "dismissed", "seen", "clear", "draft"] }, target: { type: "string" }, inbox: { type: "boolean" }, draft: { type: "object" } }),
  tool("memory_private", "Mark this conversation, or a stretch of it, private.", ["action"], { action: { type: "string", enum: ["start", "end", "chat"] } }),
  tool("memory_forget", "Forget this conversation, or one topic in it, for good.", [], {}),
  tool("memory_stats", "What is indexed and what part of it is searchable.", [], {}),
  tool("memory_refresh", "Index the current conversation now.", [], {}),
  tool("memory_setup", "Show or change which agents, tool output and secret handling mem indexes.", [], {}),
  tool("memory_config", "Show every mem setting with where its value came from, and save one.", [], {}),
];

function runStub(off = false) {
  let note = off
    ? "memhole is off (the server setting). Run `memhole config server on` and restart the session."
    : bundle ? "memhole is installing its runtime (about a minute). Retry this tool shortly."
    : `memhole's packages are not installed in ${root}. Run \`npm ci\` there and restart the session.`;
  let mode = "stub";
  let initParams = null;
  let child = null;
  let childReady = false;
  const queued = [];
  let attempts = 0;
  let installing = false;

  const fromClient = (line) => {
    if (mode === "spliced") {
      if (childReady) child.stdin.write(line + "\n"); else queued.push(line);
      return;
    }
    let msg; try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === "initialize") {
      initParams = msg.params;
      const asked = msg.params?.protocolVersion;
      send({ jsonrpc: "2.0", id: msg.id, result: {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: "memhole", version: "installing" },
      } });
    } else if (msg.method === "tools/list") {
      send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
    } else if (msg.method === "tools/call") {
      send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: note }], isError: true } });
    } else if (msg.method === "ping") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.id !== undefined) {
      send({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `not available while installing: ${msg.method}` } });
    }
  };
  const clientGone = () => {
    if (child) { try { child.stdin.end(); } catch {} child.on("close", () => process.exit(0)); setTimeout(() => process.exit(0), 5000).unref(); }
    else process.exit(0);
  };
  eachLine(process.stdin, fromClient).then(clientGone, clientGone);

  const poll = setInterval(async () => {
    if (off || mode !== "stub" || installing) return;
    if (ready() && !installationActive()) { clearInterval(poll); splice(); return; }
    if (!bundle || installationActive() || attempts >= MAX_INSTALL_ATTEMPTS) return;
    attempts++;
    installing = true;
    try {
      app=await installRuntime(bundle) ? verifiedRuntime(bundle) : null;
    } catch (e) {
      note = `memhole could not install its runtime (attempt ${attempts} of ${MAX_INSTALL_ATTEMPTS}): ${e?.message ?? e}`;
      log(note);
    } finally {
      installing = false;
    }
  }, 1000);

  function revert(reason) {
    if (mode !== "spliced") return;
    mode = "stub";
    childReady = false;
    child = null;
    note = `memhole server is not running: ${reason}. Restart the session; see the server's stderr.`;
    log(note);
    for (const q of queued.splice(0)) {
      let m; try { m = JSON.parse(q); } catch { continue; }
      if (m.id !== undefined) send({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: note } });
    }
  }

  function splice() {
    mode = "spliced";
    child = spawnServer(["pipe", "pipe", "inherit"]);
    const deadline = setTimeout(() => { if (!childReady) { const c = child; revert(`did not answer initialize within ${SPLICE_DEADLINE_MS / 1000} s`); c.kill(); } }, SPLICE_DEADLINE_MS);
    eachLine(child.stdout, (line) => {
      if (childReady) { process.stdout.write(line + "\n"); return; }
      let msg; try { msg = JSON.parse(line); } catch { return; }
      if (msg.id !== INIT_ID) return;
      clearTimeout(deadline);
      childReady = true;
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
      for (const q of queued.splice(0)) child.stdin.write(q + "\n");
      send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
      log("runtime ready; real server attached");
    }).catch(() => {});
    child.on("close", (code, signal) => { clearTimeout(deadline); revert(`exited (${signal ?? `code ${code}`})`); });
    child.on("error", (e) => { clearTimeout(deadline); revert(`failed to start: ${e.message}`); });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: INIT_ID, method: "initialize", params: initParams ?? {
      protocolVersion: PROTOCOLS[0], capabilities: {}, clientInfo: { name: "mem-launcher", version: "0" },
    } }) + "\n");
  }
}
