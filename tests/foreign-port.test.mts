import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-foreign-"));
let hits = 0, mode: "foreign" | "loading" | "embed" | "error" = "foreign";
const foreign = createServer((_req, res) => {
  hits++;
  if (mode === "embed") { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ data: [{ embedding: [1, 0] }] })); return; }
  res.statusCode = { foreign: 404, loading: 503, error: 500 }[mode];
  res.end(mode === "loading" ? "Loading model" : mode === "error" ? "Internal Server Error" : "Not Found");
});
await new Promise<void>((r) => foreign.listen(0, "127.0.0.1", r));
const port = (foreign.address() as AddressInfo).port;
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
delete process.env.EMBED_BACKEND; delete process.env.MEMORY_EMBED_BACKEND;

const { embedderPicker, probeEmbedServer } = await import("../core/ingest.ts");
const { writeUserConfig } = await import("../core/user-config.mjs");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

writeUserConfig({ index: { agents: "all", tools: [], redactSecrets: false, keepToolDays: "forever", gpu: "on", folders: [] } });

mode = "loading";
const warming = await probeEmbedServer();
mode = "foreign";
ok(warming.state === "none", "a 503 is a server still loading its model, so it is not another program");

hits = 0;
let log = "";
const pick = embedderPicker((s) => { log += s; }, fakeEncoder, () => false);
const embedders = [];
for (let i = 0; i < 5; i++) embedders.push(await pick(1000));
ok(hits === 1, `five batches ask the other program once (${hits} requests)`);
ok(new Set(embedders).size === 1 && (await embedders[0](["a passage"])).length === 1, "every batch embeds on the CPU");
const lines = log.split("\n").filter((l) => l.includes("is not an embed server"));
ok(lines.length === 1 && lines[0].includes(`127.0.0.1:${port}`) && lines[0].includes("HTTP 404") && lines[0].includes("Not Found"),
  `one line names the port and what answered: ${lines[0] ?? "(none)"}`);
ok(!log.includes("starting the GPU") && !log.includes("did not answer"), "the sweep does not try to start llama-server on the taken port");

process.env.EMBED_BACKEND = "server";
const forced = await embedderPicker(() => {}, fakeEncoder, () => false)().then(() => "", (e: Error) => e.message);
delete process.env.EMBED_BACKEND;
ok(forced.includes("is not an embed server") && forced.includes("HTTP 404"), `EMBED_BACKEND=server fails with the same reason: ${forced}`);

hits = 0;
const start = await new Promise<{ status: number | null; stderr: string }>((done) => {
  const c = spawn(process.execPath, ["--import", "tsx", "scripts/embed-server.mjs", "start"], { env: { ...process.env, LLAMA_SERVER_BIN: process.execPath } });
  let stderr = "";
  c.stderr.on("data", (d) => { stderr += d; });
  c.on("exit", (status) => done({ status, stderr }));
});
ok(start.status === 1 && start.stderr.includes("is not an embed server") && hits === 1, `embed-server start exits 1 after one request (exit ${start.status}, ${hits} requests)`);

mode = "embed";
log = "";
const own = embedderPicker((s) => { log += s; }, fakeEncoder, () => false);
const first = await own(1000);
mode = "error";
const second = await own(1000);
mode = "embed";
const third = await own(1000);
ok(first === second && second === third && !log.includes("not an embed server") && !log.includes("on CPU"), "one error from a server that answered keeps the sweep on that server");

foreign.close();
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
