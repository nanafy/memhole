import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, cpSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url), root = resolve(dirname(script), "..");
const argument = name => process.argv[process.argv.indexOf(name) + 1];
const started = Date.now();
const stage = text => console.log(`[${Date.now() - started}ms] ${text}`);

if (process.argv.includes("--child")) {
  stage("runtime import");
  const runtime = await import("@huggingface/transformers");
  runtime.env.allowRemoteModels = false;
  for (const [name, loader] of [["tokenizer", runtime.AutoTokenizer], ["model", runtime.AutoModel]]) {
    const original = loader.from_pretrained;
    loader.from_pretrained = async function(...args) {
      stage(`${name} load begin`);
      const loaded = await original.apply(this, args);
      stage(`${name} load complete`);
      return loaded;
    };
  }
  const { defaultEncoder } = await import("../core/encoder.ts");
  if (argument("--child") === "single") {
    stage("one document begin");
    const vectors = await defaultEncoder.embedDocs(["A lighthouse keeper remembers the door code aubergine-417."]);
    assert.equal(vectors[0].length, 768);
    assert(vectors[0].every(Number.isFinite));
    stage("one document complete");
  } else {
    const { runIngest } = await import("../core/ingest.ts");
    stage("16-turn ingest begin");
    const result = await runIngest({ log: text => process.stdout.write(text) });
    assert.equal(result.written, 16);
    stage("16-turn ingest complete; worker search begin");
    const { openReadBackend, searchTool } = await import("../core/tools.ts");
    const be = openReadBackend();
    const hits = await searchTool(be, { query: "lighthouse keeper door code", k: 3, rerank: false, depth: "normal" });
    assert(Array.isArray(hits) && hits.some(hit => hit.text.includes("aubergine-417")));
    be.close();
    stage("worker search complete; planted fact retrieved");
  }
} else {
  if (!process.argv.includes("--cache")) throw new Error("Pass --cache with the directory containing cached ONNX models");
  const cache = resolve(argument("--cache"));
  const timeoutMs = process.argv.includes("--timeout-ms") ? Number(argument("--timeout-ms")) : 120_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1) throw new Error("timeout-ms must be positive");
  const work = mkdtempSync(join(tmpdir(), "ms-cpu-diagnostic-"));
  const env = { ...process.env, MEMHOLE_HOME: work, MEMHOLE_DB: join(work, "memory.db"),
    MEMHOLE_CONFIG: join(work, "config.json"), CLAUDE_PROJECTS_DIR: join(work, "projects"),
    CODEX_HOME: join(work, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(work, "agy"), PI_CODING_AGENT_SESSION_DIR: join(work, "pi"), OPENCODE_DB: join(work, "opencode.db"), ONNX_CACHE_DIR: join(work, "models"), EMBED_BACKEND: "onnx",
    MEMHOLE_EMBED_MODEL: "embeddinggemma-300m", SHARED_SERVER: "off" };
  writeFileSync(env.MEMHOLE_CONFIG, JSON.stringify({ index: { agents: ["claude"], folders: [], gpu: "off" } }));
  const model = "onnx-community/embeddinggemma-300m-ONNX/5090578d9565bb06545b4552f76e6bc2c93e4a66";
  stage(`copy pinned model cache into ${work}`);
  mkdirSync(dirname(join(env.ONNX_CACHE_DIR, model)), { recursive: true });
  cpSync(join(cache, model), join(env.ONNX_CACHE_DIR, model), { recursive: true });
  const project = join(env.CLAUDE_PROJECTS_DIR, "cpu-proof");
  mkdirSync(project, { recursive: true });
  const lines = Array.from({ length: 16 }, (_, i) => JSON.stringify({ type: i % 2 ? "assistant" : "user",
    uuid: `cpu-${i}`, sessionId: "cpu-proof", timestamp: `2026-10-28T00:00:${String(i).padStart(2, "0")}.000Z`,
    message: { role: i % 2 ? "assistant" : "user", content: i === 10 || i === 11
      ? "The lighthouse keeper's door code is aubergine-417."
      : `Discuss build topic ${i}: configure the PostgreSQL connection pool and retry with jitter.` } }));
  writeFileSync(join(project, "cpu-proof.jsonl"), lines.join("\n") + "\n");
  const results = [];
  for (const test of ["single", "ingest"]) {
    stage(`${test} child begin; deadline ${timeoutMs}ms`);
    const result = await new Promise(resolveResult => {
      let output = "", timedOut = false;
      const child = spawn(process.execPath, ["--import", "tsx", script, "--child", test], { cwd: root, env, windowsHide: true });
      const collect = chunk => { output += chunk; process.stdout.write(chunk); };
      child.stdout.on("data", collect); child.stderr.on("data", collect);
      const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs);
      child.on("error", error => { output += error.message; });
      child.on("close", (code, signal) => { clearTimeout(timer); resolveResult({ test, code, signal, timedOut, output }); });
    });
    results.push(result);
    if (result.code !== 0 || result.timedOut) break;
  }
  const version = name => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")).version;
  const report = { node: process.version, platform: process.platform, arch: process.arch,
    transformers: version("@huggingface/transformers"), onnxruntime: version("onnxruntime-node"), timeoutMs, results };
  writeFileSync(join(work, "report.json"), JSON.stringify(report, null, 2));
  stage(`report: ${join(work, "report.json")}`);
  if (results.length !== 2 || results.some(result => result.code !== 0 || result.timedOut)) process.exitCode = 1;
}
