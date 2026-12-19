import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TOOL_NAMES } from "../core/names.mjs";
import { HERMES_TOOLS } from "./hermes-tools.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const win = process.platform === "win32";

const pythons = [["python3"], ["python"], ["py", "-3"]];
const python = pythons.find(([exe, ...pre]) => {
  const r = spawnSync(exe, [...pre, "-c", "import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)"], { stdio: "ignore" });
  return r.status === 0;
});
if (!python) {
  console.error("FAIL  no Python 3.10 or newer on PATH (tried python3, python, py -3); Hermes needs one");
  process.exit(1);
}

const tmp = mkdtempSync(join(tmpdir(), "ms-hermes-plugin-"));
const bin = join(tmp, "bin");
const stub = join(tmp, "stub");
const calls = join(tmp, "calls.jsonl");

const fake = `
const args = process.argv.slice(2);
const log = (entry) => fs.appendFileSync(process.env.FAKE_MEMHOLE_CALLS, JSON.stringify(entry) + "\\n");
if (args[0] === "mcp") {
  // memhole's tool server, cut down: the handshake, two pages of tools, and one answer per scripted query.
  log({ spawn: process.pid });
  const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
  const text = (id, t, isError) => send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) } });
  const names = JSON.parse(process.env.FAKE_TOOL_NAMES);
  let pingFor = null, buf = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buf += chunk;
    let end;
    while ((end = buf.indexOf("\\n")) >= 0) {
      const m = JSON.parse(buf.slice(0, end));
      buf = buf.slice(end + 1);
      if (m.id === "ping-1") { log({ pong: m }); text(pingFor, JSON.stringify({ pinged: true })); continue; }
      if (m.method === "initialize") { log({ init: m.params }); send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "memhole", version: process.env.FAKE_MEMHOLE_VERSION || "1.21.0" } } }); continue; }
      if (m.method === "notifications/initialized") continue;
      if (m.method === "tools/list") {
        const second = m.params && m.params.cursor === "p2";
        const page = second ? names.slice(5) : names.slice(0, 5);
        send({ jsonrpc: "2.0", id: m.id, result: { tools: page.map((name) => ({ name, description: "fake " + name,
          inputSchema: { $schema: "http://json-schema.org/draft-07/schema#", type: "object", properties: { query: { type: "string" } }, additionalProperties: false } })),
          ...(second ? {} : { nextCursor: "p2" }) } });
        continue;
      }
      if (m.method === "tools/call") {
        const { name, arguments: a, _meta } = m.params;
        log({ call: name, arguments: a, meta: _meta });
        const q = a && a.query, folder = (a && a.workspacePath) || "";
        if (folder.endsWith("broken")) { text(m.id, "cannot write the config folder", true); continue; }
        if (folder.endsWith("slow")) { setTimeout(() => text(m.id, "{}"), 1500); continue; }
        if (q === "slow") { setTimeout(() => { log({ slowDone: true }); text(m.id, "[]"); }, 2500); continue; }
        if (q === "crash") { process.stderr.write("boom: the index is locked\\n"); process.exit(3); }
        if (q === "ping me") { pingFor = m.id; send({ jsonrpc: "2.0", id: "ping-1", method: "ping" }); continue; }
        if (q === "bad") { text(m.id, "query must be a string", true); continue; }
        if (name === "memory_private") { text(m.id, "Marked private (chat)."); continue; }
        if (q === "list me") { text(m.id, JSON.stringify([{ id: 8, query: q }])); continue; }
        text(m.id, JSON.stringify({ results: [{ id: 7, query: q }] }));
        continue;
      }
      if ("id" in m) send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unknown method" } });
    }
  });
  process.stdin.on("end", () => { log({ exit: process.pid }); process.exit(0); });
} else {
  log({ argv: args });
  if (args[0] === "index") console.log("indexing new chats in the background");
  else if (args[0] === "config") console.log(process.env.FAKE_MEMHOLE_CONFIG);
}
`;
if (win) {
  const dist = join(tmp, "pnpm-global", "node_modules", "memhole", "dist");
  mkdirSync(dist, { recursive: true });
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(dist, "memhole.mjs"), `import fs from "node:fs";\n${fake}`);
  writeFileSync(join(bin, "memhole.cmd"), [
    "@ECHO off", "GOTO start", ":find_dp0", "SET dp0=%~dp0", "EXIT /b", ":start", "SETLOCAL", "CALL :find_dp0",
    "exit /b 9",
    'endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\..\\pnpm-global\\node_modules\\memhole\\dist\\memhole.mjs" %*', "",
  ].join("\r\n"));
} else {
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "memhole"), `#!/usr/bin/env node\nconst fs = require("node:fs");\n${fake}`);
  chmodSync(join(bin, "memhole"), 0o755);
}

mkdirSync(join(stub, "agent"), { recursive: true });
writeFileSync(join(stub, "agent", "__init__.py"), "");
writeFileSync(join(stub, "agent", "memory_provider.py"), `
import threading
from abc import ABC, abstractmethod

def spawn_context_thread(target, *, name, daemon=True, args=(), kwargs=None):
    return threading.Thread(target=target, args=args, kwargs=kwargs, name=name, daemon=daemon)

class MemoryProvider(ABC):
    @property
    @abstractmethod
    def name(self): ...
    @abstractmethod
    def is_available(self): ...
    @abstractmethod
    def initialize(self, session_id, **kwargs): ...
    @abstractmethod
    def get_tool_schemas(self): ...
`);

const [exe, ...pre] = python;
const r = spawnSync(exe, [...pre, join(root, "tests", "hermes_plugin_check.py"), join(root, "integrations", "hermes"), stub, calls, join(tmp, "hermes-root"), JSON.stringify(HERMES_TOOLS)], {
  encoding: "utf8",
  env: { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}`, FAKE_MEMHOLE_CALLS: calls, FAKE_TOOL_NAMES: JSON.stringify(TOOL_NAMES),
    FAKE_MEMHOLE_CONFIG: JSON.stringify({ file: join(tmp, "memhole-config.json"), settings: [{ key: "index.agents", value: "claude,codex" }, { key: "hermesHome", value: join(tmp, "elsewhere") }] }), PYTHONDONTWRITEBYTECODE: "1", PYTHONIOENCODING: "utf-8" },
});
process.stdout.write(r.stdout ?? "");
process.stderr.write(r.stderr ?? "");
rmSync(tmp, { recursive: true, force: true });
if (r.status !== 0) process.exit(1);
