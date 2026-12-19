import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, lstatSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "package.json"));
const IS_WIN = process.platform === "win32";
const INSPECTOR = "@modelcontextprotocol/inspector@2.6.0";
const INSPECTOR_NODE = [22, 19, 0];

const argAt = process.argv.indexOf("--expect");
const EXPECT = argAt === -1 ? "aubergine-417" : process.argv[argAt + 1];
const QUERY = ["lighthouse", "keeper", "door", "code"];

const work = mkdtempSync(join(tmpdir(), "ms-proof-"));
const home = join(work, "home");
const projects = join(work, "projects");
const prefix = join(work, "prefix");
mkdirSync(home, { recursive: true });

const env = { ...process.env, MEMHOLE_HOME: home, CLAUDE_PROJECTS_DIR: projects, CODEX_HOME: join(work, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(work, "agy"), HERMES_HOME: join(work, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(work, "pi"), OPENCODE_DB: join(work, "opencode.db"), EMBED_BACKEND: "onnx", ONNXRUNTIME_NODE_INSTALL: "skip" };
delete env.MEMHOLE_DB; delete env.MEMORY_DB;
delete env.MEMHOLE_CONFIG; delete env.MEMORY_SEARCH_CONFIG;
delete env.ONNX_CACHE_DIR;

const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${name}${detail ? `  ${detail}` : ""}`);
};
const step = (s) => console.log(`\n=== ${s} ===`);

const quote = (a) => (/[\s"&|<>^]/.test(a) ? `"${a}"` : a);
function run(cmd, args, opts = {}) {
  const base = { env, cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts };
  if (IS_WIN && !cmd.endsWith(".exe")) {
    return spawnSync("cmd.exe", ["/d", "/s", "/c", `"${[cmd, ...args].map(quote).join(" ")}"`], { ...base, windowsVerbatimArguments: true });
  }
  return spawnSync(cmd, args, base);
}
const tail = (r) => `${r.stdout ?? ""}${r.stderr ?? ""}${r.error ? String(r.error) : ""}`.trim().split("\n").slice(-12).join("\n");

step(`machine: ${process.platform}/${process.arch}, node ${process.versions.node}`);
console.log(`work dir: ${work}`);

step("pack the package and install it globally into a temp prefix");
const build = run(process.execPath, [join(root, "scripts", "build.mjs")]);
check("build dist/", build.status === 0, build.status === 0 ? "" : tail(build));
const pack = run("npm", ["pack", "--json", "--pack-destination", work]);
let tarball = null;
try {
  const meta = JSON.parse(pack.stdout.slice(pack.stdout.search(/^\[/m)))[0];
  tarball = join(work, meta.filename);
  check("tarball carries dist/memhole.mjs", meta.files.some((f) => f.path === "dist/memhole.mjs"), meta.filename);
} catch {
  check("npm pack", false, tail(pack));
}
const install = tarball ? run("npm", ["install", "-g", "--prefix", prefix, tarball], { stdio: "inherit" }) : { status: 1 };
check("npm install -g --prefix", install.status === 0);
const commandAt = (name) => (IS_WIN ? join(prefix, `${name}.cmd`) : join(prefix, "bin", name));
const bin = commandAt("memhole");
check("npm wrote the memhole command", existsSync(bin), bin);
const old = run(commandAt("memsearch"), ["--version"]);
check("memsearch runs memhole and names it", old.status === 0 && old.stdout.trim() === require("./package.json").version && old.stderr.includes("now `memhole`"), tail(old));
const pkgDir = IS_WIN ? join(prefix, "node_modules", require("./package.json").name) : join(prefix, "lib", "node_modules", require("./package.json").name);
const entry = join(pkgDir, "dist", "memhole.mjs");
if (!IS_WIN && existsSync(bin)) check("the command is a symlink, as npm installs it on Unix", lstatSync(bin).isSymbolicLink());
if (process.platform === "linux" && process.arch === "x64") {
  const ortFiles = (pkgRoot) => {
    const transformers = createRequire(join(pkgRoot, "node_modules", "@huggingface", "transformers", "package.json"));
    const dir = join(dirname(transformers.resolve("onnxruntime-node/package.json")), "bin", "napi-v6", "linux", "x64");
    return { cpu: existsSync(join(dir, "onnxruntime_binding.node")), cuda: existsSync(join(dir, "libonnxruntime_providers_cuda.so")) };
  };
  try {
    const installed = ortFiles(join(prefix, "lib", "node_modules", require("./package.json").name));
    const checkout = ortFiles(root);
    check("installed without the NuGet CUDA download", installed.cpu && !installed.cuda, `installed cuda=${installed.cuda}, checkout cuda=${checkout.cuda}`);
  } catch (e) {
    check("installed without the NuGet CUDA download", false, e.message);
  }
}

step("native bindings load");
try {
  const Database = require("better-sqlite3");
  const vec = require("sqlite-vec");
  const db = new Database(":memory:");
  vec.load(db);
  const v = db.prepare("select sqlite_version() s, vec_version() v").get();
  db.close();
  const ort = require("onnxruntime-node");
  check("better-sqlite3 + sqlite-vec + onnxruntime-node", true, `sqlite ${v.s}, vec ${v.v}, ort ${ort.env?.versions?.common ?? "loaded"}`);
} catch (e) {
  check("better-sqlite3 + sqlite-vec + onnxruntime-node", false, e.message);
}

step("synthetic transcripts with one planted fact");
const proj = join(projects, "proof-project");
mkdirSync(proj, { recursive: true });
const topics = [
  ["how do I rotate the nginx logs every night", "Use logrotate with a daily rule and a postrotate reload of nginx."],
  ["the build fails on the arm runner with a missing header", "Install the libc development headers before npm ci on that image."],
  ["what is a good default for the postgres pool size", "Start at twice the core count and measure the wait time under load."],
  ["should the retry use exponential backoff", "Yes, with jitter, capped at thirty seconds, and give up after five attempts."],
  ["the chart colours clash in dark mode", "Pick the palette from tokens so both themes resolve the same names."],
  ["Remember this for later: the lighthouse keeper's door code is aubergine-417.", "Noted. The lighthouse keeper's door code is aubergine-417."],
  ["how long should the session cookie live", "Fourteen days, rolling, and rotate the id on every privilege change."],
  ["why is the search slow on the first query", "The embedding model loads on first use; later queries reuse it."],
];
let lines = "";
topics.forEach(([q, a], i) => {
  const ts = (m) => `2026-09-01T10:${String(i * 2 + m).padStart(2, "0")}:00.000Z`;
  lines += JSON.stringify({ type: "user", uuid: `u${i}`, sessionId: "proof-session", timestamp: ts(0), message: { role: "user", content: q } }) + "\n";
  lines += JSON.stringify({ type: "assistant", uuid: `a${i}`, sessionId: "proof-session", timestamp: ts(1), message: { role: "assistant", content: [{ type: "text", text: a }] } }) + "\n";
});
writeFileSync(join(proj, "proof-session.jsonl"), lines);
check("corpus written", true, `${topics.length * 2} turns`);

const searchHits = () => {
  const r = run(bin, [...QUERY, "--k", "3", "--json"]);
  try { return { r, hits: JSON.parse(r.stdout) }; } catch { return { r, hits: null }; }
};

step("control: the fact is not findable before indexing (the first query downloads the embedder)");
const before = searchHits();
const pending = before.r.status === 1 && before.hits?.error === "the first index has not finished";
check("search before ingest says the first index has not finished, without the fact", pending && !JSON.stringify(before.hits).includes(EXPECT), before.hits ? JSON.stringify(before.hits).slice(0, 200) : tail(before.r));

step("real ingest on the CPU path, by the installed package's own sweep");
const t0 = Date.now();
const ingest = run(process.execPath, [join(pkgDir, "dist", "sweep.mjs")], { stdio: "inherit", timeout: 30 * 60 * 1000 });
check("ingest exited 0", ingest.status === 0, `${((Date.now() - t0) / 1000).toFixed(0)} s`);

step("the index it built");
try {
  const Database = require("better-sqlite3");
  const db = new Database(join(home, "memory.db"), { readonly: true });
  require("sqlite-vec").load(db);
  const n = (t) => db.prepare(`select count(*) n from ${t}`).get().n;
  const c = { docs: n("docs"), chunks: n("chunks"), vec: n("vec"), fts: n("fts") };
  db.close();
  check("chunks, vectors and fts rows are equal and non-zero", c.chunks > 0 && c.chunks === c.vec && c.vec === c.fts, JSON.stringify(c));
} catch (e) {
  check("open the built index", false, e.message);
}

step("layer 1: search through the installed command");
const after = searchHits();
check("search exits 0", after.r.status === 0, after.r.status === 0 ? "" : tail(after.r));
check(`hit 1 holds "${EXPECT}"`, Array.isArray(after.hits) && after.hits[0]?.text?.includes(EXPECT), after.hits?.[0] ? `id ${after.hits[0].id}` : "no hits");
const bad = run(bin, ["--bogus-flag"]);
check("a bad flag exits 2", bad.status === 2, `got ${bad.status}`);

step("layer 2: the MCP server through the reference Inspector client");
const [maj, min, pat] = process.versions.node.split(".").map(Number);
const [rMaj, rMin, rPat] = INSPECTOR_NODE;
const nodeOk = maj > rMaj || (maj === rMaj && (min > rMin || (min === rMin && pat >= rPat)));
check(`node >= ${INSPECTOR_NODE.join(".")} for ${INSPECTOR}`, nodeOk, process.versions.node);
if (nodeOk) {
  const inspDir = join(work, "inspector");
  const inst = run("npm", ["install", "--prefix", inspDir, INSPECTOR], { stdio: "inherit" });
  check("install the Inspector", inst.status === 0);
  const inspector = join(inspDir, "node_modules", "@modelcontextprotocol", "inspector", "clients", "launcher", "build", "index.js");
  const vars = ["MEMHOLE_HOME", "CLAUDE_PROJECTS_DIR", "CODEX_HOME", "PI_CODING_AGENT_SESSION_DIR", "MEMHOLE_ANTIGRAVITY_HOME", "HERMES_HOME", "OPENCODE_DB", "EMBED_BACKEND"].flatMap((k) => ["-e", `${k}=${env[k]}`]);
  for (const [label, server] of [["plugin launcher", [process.execPath, join(root, "scripts", "launch-mcp.mjs")]], ["memhole mcp", [process.execPath, entry, "mcp"]]]) {
    const inspect = (...args) => {
      const r = run(process.execPath, [inspector, "--cli", ...server, ...vars, ...args, "--format", "json"], { timeout: 5 * 60 * 1000 });
      try { return { r, out: JSON.parse(r.stdout) }; } catch { return { r, out: null }; }
    };
    const list = inspect("--method", "tools/list");
    const names = list.out?.result?.tools?.map((t) => t.name) ?? [];
    check(`${label}: tools/list exits 0 and names memory_search`, list.r.status === 0 && names.includes("memory_search"), names.length ? names.join(",") : tail(list.r));
    const call = inspect("--method", "tools/call", "--tool-name", "memory_search", "--tool-args-json", JSON.stringify({ query: QUERY.join(" "), k: 3 }));
    let mcpHits = null;
    try {
      const payload = JSON.parse(call.out.result.content[0].text);
      mcpHits = Array.isArray(payload) ? payload : payload?.results ?? null;
    } catch {}
    check(`${label}: tools/call exits 0`, call.r.status === 0, call.r.status === 0 ? "" : tail(call.r));
    check(`${label}: MCP hit 1 holds "${EXPECT}"`, Array.isArray(mcpHits) && mcpHits[0]?.text?.includes(EXPECT), mcpHits?.[0] ? `id ${mcpHits[0].id}` : "no hits");
  }
}

step("layer 3: two machines sync through a sync server on this machine");
const srvData = join(work, "sync-server");
const homeB = join(work, "home-b");
mkdirSync(join(work, "projects-b"), { recursive: true });
const envB = { ...env, MEMHOLE_HOME: homeB, CLAUDE_PROJECTS_DIR: join(work, "projects-b"), ONNX_CACHE_DIR: join(home, "models", "onnx") };
const server = spawn(process.execPath, [entry, "sync", "serve", "--data", srvData, "--port", "0"], { env, cwd: root, stdio: ["ignore", "pipe", "pipe"] });
const url = await new Promise((done) => {
  let said = "";
  const late = setTimeout(() => done(null), 60_000);
  server.stdout.on("data", (d) => {
    said += d;
    const m = said.match(/listening on (http:\/\/\S+)/);
    if (m) { clearTimeout(late); done(m[1]); }
  });
  server.on("exit", () => { clearTimeout(late); done(null); });
});
check("sync serve listens on this machine", !!url, url ?? "no address");
if (url) {
  const as = (machineEnv) => (args, input) => spawnSync(process.execPath, [entry, ...args], { env: machineEnv, cwd: root, encoding: "utf8", input, timeout: 15 * 60 * 1000 });
  const asA = as(env), asB = as(envB);
  const lastJson = (r) => { try { return JSON.parse(r.stdout.trim().split("\n").at(-1)); } catch { return null; } };
  const added = asA(["sync", "add-user", "proof", "--data", srvData, "--json"]);
  const token = lastJson(added)?.accountToken;
  check("sync add-user prints an account token", !!token, token ? "" : tail(added));
  let inA = asA(["sync", "login", url, "--name", "A", "--json"], `${token}\n`);
  for (let i = 0; i < 90 && inA.status !== 0 && /a sweep is using/.test(inA.stderr); i++) {
    await new Promise((r) => setTimeout(r, 2000));
    inA = asA(["sync", "login", url, "--name", "A", "--json"], `${token}\n`);
  }
  const inB = asB(["sync", "login", url, "--name", "B", "--json"], `${token}\n`);
  check("both machines log in with the account token piped in", inA.status === 0 && inB.status === 0, inA.status === 0 && inB.status === 0 ? "" : `${tail(inA)}\n${tail(inB)}`);
  const sentA = asA(["sync", "--json"]);
  check("machine A sends its index", sentA.status === 0 && lastJson(sentA)?.pushed > 0, sentA.status === 0 ? JSON.stringify(lastJson(sentA)) : tail(sentA));
  const gotB = asB(["sync", "--json"]);
  const pulled = lastJson(gotB);
  check("machine B pulls A's turns and embeds them", gotB.status === 0 && pulled?.pulled > 0 && pulled?.embedded > 0, gotB.status === 0 ? JSON.stringify(pulled) : tail(gotB));
  const onB = asB([...QUERY, "--k", "3", "--json"]);
  let hitsB = null;
  try { hitsB = JSON.parse(onB.stdout); } catch {}
  check(`machine B's hit 1 holds "${EXPECT}" and names machine A`, Array.isArray(hitsB) && hitsB[0]?.text?.includes(EXPECT) && hitsB[0]?.machine === "A",
    hitsB?.[0] ? `id ${hitsB[0].id}, from ${hitsB[0].machine ?? "this machine"}` : tail(onB));
}
server.kill();

step("machine A's index holds the proof corpus and nothing else");
try {
  const Database = require("better-sqlite3");
  const db = new Database(join(home, "memory.db"), { readonly: true });
  const projectsSeen = db.prepare("select distinct project from docs").pluck().all();
  const docs = db.prepare("select count(*) from docs").pluck().get();
  db.close();
  check("no sweep read anything outside the proof's temp folder", docs === topics.length * 2 && projectsSeen.join() === "proof-project", `${docs} docs from ${projectsSeen.join(", ")}`);
} catch (e) {
  check("open machine A's index", false, e.message);
}

const failed = checks.filter((c) => !c.ok);
step(`${checks.length - failed.length}/${checks.length} checks passed on ${process.platform}/${process.arch}`);
if (failed.length) {
  for (const f of failed) console.log(`  FAIL ${f.name}`);
  console.log(`work dir kept for inspection: ${work}`);
  process.exit(1);
}
try { rmSync(work, { recursive: true, force: true }); } catch {}
