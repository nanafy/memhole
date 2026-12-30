import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-hermes-"));
const config = join(root, "config.json");
const hermesHome = join(root, "hermes");
const mainDb = join(hermesHome, "state.db");
const workDb = join(hermesHome, "profiles", "work", "state.db");
writeFileSync(config, JSON.stringify({ index: { agents: ["claude"] } }));
process.env.MEMHOLE_CONFIG = config;
process.env.CLAUDE_PROJECTS_DIR = join(root, "projects");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.HERMES_HOME = hermesHome;
process.env.MEMHOLE_DB = join(root, "index.db");
delete process.env.MEMHOLE_HERMES_PROFILE_ONLY;
delete process.env.MEMHOLE_CACHE_DIR;

function initHermesDb(fp: string): Database.Database {
  mkdirSync(join(fp, ".."), { recursive: true });
  const db = new Database(fp);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      started_at REAL NOT NULL,
      cwd TEXT,
      git_repo_root TEXT,
      transcript_revision INTEGER NOT NULL DEFAULT 0,
      parent_session_id TEXT,
      model_config TEXT,
      end_reason TEXT,
      session_key TEXT
    );
    CREATE TABLE messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      role TEXT NOT NULL,
      content TEXT,
      tool_call_id TEXT,
      tool_calls TEXT,
      tool_name TEXT,
      timestamp REAL NOT NULL,
      _compressed_summary INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1
    );
  `);
  return db;
}

const writer = initHermesDb(mainDb);
const t0 = 1797500000;
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, transcript_revision) VALUES (?, ?, ?, ?, ?, ?)")
  .run("hses_1", "cli", t0, "C:/work/demo/sub", "C:/work/demo", 0);
const addMsg = writer.prepare("INSERT INTO messages (session_id, role, content, tool_call_id, tool_calls, tool_name, timestamp, _compressed_summary, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
addMsg.run("hses_1", "system", "System prompt should be skipped", null, null, null, t0 + 1, 0, 1);
addMsg.run("hses_1", "user", "What port does the harbour webhook listen on?", null, null, null, t0 + 2, 0, 1);
addMsg.run("hses_1", "assistant", null, null, JSON.stringify([
  { id: "call_1", function: { name: "memory_search", arguments: '{\n  "query": "harbour webhook port"\n}' } },
  { id: "call_2", function: { name: "shell", arguments: '{\n  "cmd": "cat ports.txt"\n}' } },
]), null, t0 + 3, 0, 1);
addMsg.run("hses_1", "tool", '[{"text":"harbour webhook port 8443"}]', "call_1", null, null, t0 + 4, 0, 1);
addMsg.run("hses_1", "tool", "webhook=8443", "call_2", null, "shell", t0 + 5, 0, 1);
addMsg.run("hses_1", "assistant", "The harbour webhook listens on port 8443.", null, null, null, t0 + 6, 0, 1);
addMsg.run("hses_1", "assistant", "Compressed recap of earlier turns.", null, null, null, t0 + 7, 1, 1);
addMsg.run("hses_1", "user", "Rewound message that must stay hidden.", null, null, null, t0 + 8, 0, 0);
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, transcript_revision) VALUES (?, ?, ?, ?, ?, ?)")
  .run("hses_priv", "cli", t0 + 50, "C:/work/demo", "C:/work/demo", 0);
addMsg.run("hses_priv", "user", "Keep this between us: my visa interview is on Friday.", null, null, null, t0 + 51, 0, 1);
addMsg.run("hses_priv", "assistant", null, null, JSON.stringify([{ id: "call_p", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]), null, t0 + 52, 0, 1);
addMsg.run("hses_priv", "tool", "Marked private (chat).", "call_p", null, null, t0 + 53, 0, 1);
addMsg.run("hses_priv", "assistant", "Noted, this chat is private.", null, null, null, t0 + 54, 0, 1);
const addChild = writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, parent_session_id, model_config) VALUES (?, 'cli', ?, 'C:/work/demo', 'C:/work/demo', ?, ?)");
writer.prepare("UPDATE sessions SET end_reason = 'compression' WHERE id = 'hses_priv'").run();
addChild.run("hses_priv_2", t0 + 60, "hses_priv", null);
addMsg.run("hses_priv_2", "user", "The visa interview moved to Monday morning.", null, null, null, t0 + 61, 0, 1);
addChild.run("hses_priv_3", t0 + 70, "hses_priv_2", null);
addMsg.run("hses_priv_3", "user", "Bring the visa paperwork in the blue folder.", null, null, null, t0 + 71, 0, 1);
addChild.run("hses_new", t0 + 80, "hses_priv_3", JSON.stringify({ _reset_from: "hses_priv_3" }));
addMsg.run("hses_new", "user", "New chat after /new: rotate the staging certificates.", null, null, null, t0 + 81, 0, 1);
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root) VALUES ('hses_open', 'cli', ?, 'C:/work/demo', 'C:/work/demo')").run(t0 + 90);
addMsg.run("hses_open", "user", "Public question about the build cache.", null, null, null, t0 + 91, 0, 1);
addMsg.run("hses_open", "assistant", null, null, JSON.stringify([{ id: "call_o", function: { name: "memory_private", arguments: '{"action":"start"}' } }]), null, t0 + 92, 0, 1);
addMsg.run("hses_open", "tool", "Marked private (start).", "call_o", null, null, t0 + 92.5, 0, 1);
addMsg.run("hses_open", "user", "Private: my salary offer is on the table.", null, null, null, t0 + 93, 0, 1);
addChild.run("hses_open_2", t0 + 100, "hses_open", JSON.stringify({ _branched_from: "hses_open" }));
addMsg.run("hses_open_2", "user", "Still private: counter at a higher number.", null, null, null, t0 + 101, 0, 1);
addMsg.run("hses_open_2", "assistant", null, null, JSON.stringify([{ id: "call_e", function: { name: "memory_private", arguments: '{"action":"end"}' } }]), null, t0 + 102, 0, 1);
addMsg.run("hses_open_2", "tool", "Private reading mode ended.", "call_e", null, null, t0 + 102.5, 0, 1);
addMsg.run("hses_open_2", "user", "Public again: the build cache lives in .cache/build.", null, null, null, t0 + 103, 0, 1);
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, end_reason) VALUES ('hses_late', 'cli', ?, 'C:/work/demo', 'C:/work/demo', 'compression')").run(t0 + 110);
addMsg.run("hses_late", "user", "Before compression: my bank PIN hint is the harbour.", null, null, null, t0 + 111, 0, 1);
addChild.run("hses_late_2", t0 + 120, "hses_late", null);
addMsg.run("hses_late_2", "user", "After compression: the PIN hint changed.", null, null, null, t0 + 121, 0, 1);
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, model_config, end_reason) VALUES ('hses_rst', 'cli', ?, 'C:/work/demo', 'C:/work/demo', ?, 'compression')")
  .run(t0 + 130, JSON.stringify({ _reset_from: "hses_gone" }));
addMsg.run("hses_rst", "user", "Public: the lint rule list.", null, null, null, t0 + 131, 0, 1);
addMsg.run("hses_rst", "assistant", null, null, JSON.stringify([{ id: "call_r", function: { name: "memory_private", arguments: '{"action":"start"}' } }]), null, t0 + 132, 0, 1);
addMsg.run("hses_rst", "tool", "Marked private (start).", "call_r", null, null, t0 + 132.5, 0, 1);
addMsg.run("hses_rst", "user", "Private: my landlord dispute details.", null, null, null, t0 + 133, 0, 1);
addChild.run("hses_rst_2", t0 + 140, "hses_rst", JSON.stringify({ _reset_from: "hses_gone" }));
addMsg.run("hses_rst_2", "user", "Still private: the dispute hearing date.", null, null, null, t0 + 141, 0, 1);
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root) VALUES ('hses_fp', 'cli', ?, 'C:/work/demo', 'C:/work/demo')").run(t0 + 150);
addMsg.run("hses_fp", "user", "Plan the release notes layout.", null, null, null, t0 + 151, 0, 1);
addChild.run("hses_fb", t0 + 155, "hses_fp", JSON.stringify({ _branched_from: "hses_fp" }));
addMsg.run("hses_fb", "user", "Branch: try the two-column layout.", null, null, null, t0 + 156, 0, 1);
addMsg.run("hses_fp", "assistant", null, null, JSON.stringify([{ id: "call_f", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]), null, t0 + 160, 0, 1);
addMsg.run("hses_fp", "tool", "Marked private (chat).", "call_f", null, null, t0 + 160.5, 0, 1);
writer.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, end_reason) VALUES ('hses_dp', 'cli', ?, 'C:/work/demo', 'C:/work/demo', 'compression')").run(t0 + 170);
addMsg.run("hses_dp", "user", "Main chat: profile the slow query.", null, null, null, t0 + 171, 0, 1);
addChild.run("hses_ds", t0 + 172, "hses_dp", null);
addMsg.run("hses_ds", "user", "Side task: my medical appointment notes.", null, null, null, t0 + 172.5, 0, 1);
addMsg.run("hses_ds", "assistant", null, null, JSON.stringify([{ id: "call_d", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]), null, t0 + 173, 0, 1);
addMsg.run("hses_ds", "tool", "Marked private (chat).", "call_d", null, null, t0 + 173.5, 0, 1);
addMsg.run("hses_dp", "user", "Main chat: the index on created_at fixed it.", null, null, null, t0 + 175, 0, 1);

const workWriter = initHermesDb(workDb);
workWriter.prepare("INSERT INTO sessions (id, source, started_at, cwd, git_repo_root, transcript_revision) VALUES (?, ?, ?, ?, ?, ?)")
  .run("hses_work", "telegram", t0 + 100, "/srv/ops", null, 0);
workWriter.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, ?, ?, ?)")
  .run("hses_work", "user", "Deploy the night shift job from profile work.", t0 + 101);
workWriter.close();

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest, toolEmbedded } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const q = <T = any,>(sql: string): T[] => { const db = new Database(getConfig().dbPath, { readonly: true }); sqliteVec.load(db); try { return db.prepare(sql).all() as T[]; } finally { db.close(); } };
const quiet = { log: () => {} };

ok(getConfig().hermesHome === hermesHome, "HERMES_HOME sets cfg.hermesHome");
ok(!toolEmbedded("memory_search", ["*"]) && !toolEmbedded("memory_zoom", ["*"]) && !toolEmbedded("memhole_search", ["*"]) && toolEmbedded("shell", ["*"]),
  "memhole's own tools, under the bare names Hermes stores and the names the first Hermes provider used, are never embedded");

await runIngest(quiet);
ok(q("SELECT 1 FROM docs WHERE agent='hermes'").length === 0, "index.agents without hermes reads no hermes chat");

writeFileSync(config, JSON.stringify({ index: { agents: "all", tools: ["*"] } }));
const r1 = await runIngest(quiet);
ok(q("SELECT paths FROM folders f JOIN docs d ON d.folder=f.id WHERE d.session_id='hses_1'")[0]?.paths === JSON.stringify(["C:/work/demo/sub", "C:/work/demo"]), "hermes rows keep their working folders");
type Doc = { session_id: string; role: string; text: string; kind: string; project: string; ts: string; tool: string | null; source: string };
const docs = (where = "1") => q<Doc>(`SELECT session_id, role, text, kind, project, ts, tool, source FROM docs WHERE agent='hermes' AND ${where}`);
const turns = docs("source='transcript'"), tools = docs("source='tool'");

ok(turns.length === 23 && tools.length === 12, `main + profile transcripts and tool rows stored (${turns.length} turns, ${tools.length} tools, ${r1.written} written)`);
ok(turns.some((t) => t.session_id === "hses_1" && t.role === "user" && t.project === "C--work-demo" && t.kind === "conversation" && /^2026-/.test(t.ts)),
  "main session user turn uses git_repo_root project key and ISO timestamp");
ok(turns.some((t) => t.session_id === "hses_1" && t.kind === "injected" && t.text.includes("Compressed recap")),
  "_compressed_summary=1 is stored as kind='injected' (excluded from search)");
ok(!turns.some((t) => t.text.includes("Rewound message")) && !turns.some((t) => t.text.includes("System prompt")),
  "active=0 rewound turns and system prompts are skipped");
ok(turns.some((t) => t.session_id === "hses_work" && t.project === "-srv-ops" && t.text.includes("profile work")),
  "profile database under $HERMES_HOME/profiles/<name>/state.db is indexed");
ok(tools.some((t) => t.tool === "shell" && t.text === 'shell\n{"cmd":"cat ports.txt"}\nwebhook=8443'),
  "tool row links tool_call_id to assistant tool_calls arguments");
const embeddedTools = q<{ tool: string }>("SELECT DISTINCT d.tool FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.agent='hermes' AND d.source='tool'");
ok(embeddedTools.length === 2 && embeddedTools.every((t) => t.tool === "shell" || t.tool === "memory_private"),
  `only non-memhole tool output is embedded (${embeddedTools.map((x) => x.tool).join(",")})`);

const { openReadBackend } = await import("../core/tools.ts");
const { currentGate } = await import("../core/visibility.ts");
const be = openReadBackend();
const privIds = q<{ id: number }>("SELECT id FROM docs WHERE agent='hermes' AND session_id='hses_priv' AND source='transcript'").map((r) => r.id);
const pubIds = q<{ id: number }>("SELECT id FROM docs WHERE agent='hermes' AND session_id='hses_1' AND source='transcript'").map((r) => r.id);
ok(privIds.length === 2 && currentGate(be, false, root)!.visible([...privIds, ...pubIds]).size === pubIds.length,
  "a memory_private call stored by Hermes hides its whole chat from an ordinary search, and only that chat");
ok(currentGate(be, true, root)!.visible(privIds).size === 2, "a private session still sees the Hermes chat it marked");
const shown = (session: string) => {
  const rows = q<{ id: number; text: string }>(`SELECT id, text FROM docs WHERE agent='hermes' AND session_id='${session}' AND source='transcript' ORDER BY ts`);
  const seen = currentGate(be, false, root)!.visible(rows.map((r) => r.id));
  return rows.filter((r) => seen.has(r.id)).map((r) => r.text);
};
ok(!shown("hses_priv_2").length && !shown("hses_priv_3").length,
  "a chat marked private stays hidden after compression, two continuations deep");
ok(shown("hses_new").length === 1, "a /new after a private chat starts a public conversation");
ok(!shown("hses_open").length, "start hides the parent from the user message before the call on");
ok(shown("hses_open_2").join("|") === "Public again: the build cache lives in .cache/build.",
  `a /branch of an open span starts private and its own end closes it (${shown("hses_open_2").join("|")})`);
ok(!shown("hses_rst_2").length, "a continuation that copied its parent's /new marker is still the same private conversation");
ok(shown("hses_late").length === 1, "a compressed chat nobody marked stays public");
ok(!shown("hses_fp").length && shown("hses_fb").length === 1, "a whole-chat mark does not reach a /branch made before it");
ok(shown("hses_dp").length === 2 && !shown("hses_ds").length,
  "a child started while its parent still ran is no compression continuation, so its whole-chat mark stays in it");

const r2 = await runIngest(quiet);
ok(r2.unchanged === 16 && r2.written === 0, `unchanged hermes sessions are skipped (${r2.unchanged} unchanged, ${r2.written} written)`);

addMsg.run("hses_1", "user", "Confirmed port 8443 works.", null, null, null, t0 + 9, 0, 1);
writer.prepare("UPDATE sessions SET transcript_revision = 1 WHERE id = ?").run("hses_1");
const r3 = await runIngest(quiet);
ok(r3.written === 1 && docs("session_id='hses_1'").some((t) => t.text === "Confirmed port 8443 works."),
  `updated session is re-read cleanly (${r3.written} written)`);

addMsg.run("hses_late_2", "assistant", null, null, JSON.stringify([{ id: "call_l", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]), null, t0 + 122, 0, 1);
addMsg.run("hses_late_2", "tool", "Marked private (chat).", "call_l", null, null, t0 + 122.5, 0, 1);
await runIngest(quiet);
ok(!shown("hses_late").length && !shown("hses_late_2").length,
  `a whole-chat mark made after compression hides the turns from before it (${shown("hses_late").join("|")})`);
be.close();
writer.prepare("INSERT INTO sessions (id, source, started_at) VALUES ('mobile', 'telegram', ?)").run(t0 + 300);
addMsg.run("mobile", "user", "What is a kumquat?", null, null, null, t0 + 301, 0, 1);
await runIngest(quiet);
const { found } = await import("./fixture/folder-search.mts");
ok(found("kumquat", "mobile"), "a private folder leaves a Hermes messenger chat searchable");

const { hermes, hermesStartState, hermesChat } = await import("../core/readers/hermes.ts");
const fromProfile = hermes.roots({ ...getConfig(), hermesHome: join(hermesHome, "profiles", "work") }, {} as Parameters<typeof hermes.roots>[1]).sort();
ok(fromProfile.join() === [mainDb, workDb].sort().join(),
  `a HERMES_HOME of <root>/profiles/<name>, as hermes -p sets it, reads the root and every profile (${fromProfile.length} databases)`);

const workHome = join(hermesHome, "profiles", "work");
const isoWork = hermes.roots({ ...getConfig(), hermesHome: workHome, hermesProfileOnly: true }, {} as Parameters<typeof hermes.roots>[1]);
const isoMain = hermes.roots({ ...getConfig(), hermesHome, hermesProfileOnly: true }, {} as Parameters<typeof hermes.roots>[1]);
ok(isoWork.join() === workDb && isoMain.join() === mainDb,
  `hermesProfileOnly stays inside hermesHome alone (work=${isoWork.length}, main=${isoMain.length})`);
ok(hermesStartState(workHome, "hses_priv_2", false) === "chat" && hermesStartState(workHome, "hses_priv_2", true) === undefined,
  "hermesStartState with profileOnly ignores sessions outside hermesHome");
ok(hermesChat(workHome, "hses_1", true) === undefined && hermesChat(workHome, "hses_work", true)?.sessions.join() === "hses_work",
  "hermesChat with profileOnly reads only hermesHome's state.db");

const { inputsOf } = await import("../core/reader-fingerprint.mjs");
const hermesInputs = inputsOf(getConfig().repoRoot, "core/readers/hermes.ts");
ok(!hermesInputs.includes("core/settings.ts") && !hermesInputs.includes("core/config.ts"),
  `core/readers/hermes.ts fingerprint excludes settings/config (${hermesInputs.join(", ")})`);

const { readIndexSettings } = await import("../core/config.ts");
const { configStatus } = await import("../core/config-cmd.ts");
const { applySetup } = await import("../core/setup.ts");
const { writeBeam } = await import("../core/repeat-beam.ts");
writeFileSync(config, JSON.stringify({ hermesProfileOnly: true }));
ok(JSON.stringify(readIndexSettings().agents) === '["hermes"]' && configStatus().settings.find((r) => r.key === "index.agents")?.value === "hermes",
  "hermesProfileOnly in config.json defaults index.agents to hermes");
for (const bad of ["claude", 42, { a: 1 }, null]) {
  writeFileSync(config, JSON.stringify({ hermesProfileOnly: true, index: { agents: bad } }));
  const row = configStatus().settings.find((r) => r.key === "index.agents");
  ok(JSON.stringify(readIndexSettings().agents) === '["hermes"]' && row?.value === "hermes" && row?.from === "default",
    `hermesProfileOnly fails closed on malformed index.agents in both readIndexSettings and configStatus (${JSON.stringify(bad)})`);
}
writeFileSync(config, "{ not json");
process.env.MEMHOLE_HERMES_PROFILE_ONLY = "1";
ok(JSON.stringify(readIndexSettings().agents) === '["hermes"]',
  "MEMHOLE_HERMES_PROFILE_ONLY=1 fails closed to [hermes] even on unparseable config.json");
delete process.env.MEMHOLE_HERMES_PROFILE_ONLY;
writeFileSync(config, JSON.stringify({ hermesProfileOnly: true, index: { agents: "all" } }));
ok(readIndexSettings().agents === null, 'hermesProfileOnly still honors explicit index.agents: "all"');
writeFileSync(config, JSON.stringify({ hermesProfileOnly: true }));
applySetup({ agents: ["hermes"] });
const savedAfterSetup = JSON.parse(readFileSync(config, "utf8"));
ok(JSON.stringify(savedAfterSetup.index?.agents) === '["hermes"]',
  `applySetup never promotes ["hermes"] to "all" when hermesProfileOnly is on (${JSON.stringify(savedAfterSetup.index?.agents)})`);
writeFileSync(config, JSON.stringify({ hermesProfileOnly: true }));
applySetup({ tools: "apps" });
ok(JSON.stringify(JSON.parse(readFileSync(config, "utf8")).index?.agents) === '["hermes"]',
  "applySetup without agents preserves [hermes] when hermesProfileOnly is on");
const beamDir = join(root, "fake-claude", "rules");
mkdirSync(beamDir, { recursive: true });
const beamFile = join(beamDir, "repeats.md");
const beamOut = writeBeam([], new Map([["k1", { verdict: "saved", target: config, at: "2026-12-22T00:00:00Z" }]]), beamFile);
ok(beamOut === "" && !existsSync(beamFile), "writeBeam skips global repeats.md when hermesProfileOnly is on");

const cacheRoot = join(root, "shared-cache");
const isoCfg = join(root, "iso-config.json");
writeFileSync(isoCfg, JSON.stringify({ hermesProfileOnly: true }));
const configUrl = pathToFileURL(join(getConfig().repoRoot, "core", "config.ts")).href;
const probeCode = `import { getConfig } from ${JSON.stringify(configUrl)}; const c = getConfig(); console.log(JSON.stringify({ cacheDir: c.cacheDir, onnx: c.onnxCacheDir, gguf: c.embedModelPath, iso: c.hermesProfileOnly }));`;
const probeRun = (extraEnv: Record<string, string>) => JSON.parse(execFileSync(process.execPath, ["--import", "tsx", "-e", probeCode], {
  env: { ...process.env, MEMHOLE_CONFIG: isoCfg, MEMHOLE_HOME: join(root, "iso-home"), MEMHOLE_CACHE_DIR: cacheRoot, MEMHOLE_HERMES_PROFILE_ONLY: "", ONNX_CACHE_DIR: "", EMBED_MODEL_PATH: "", ...extraEnv },
  encoding: "utf8",
}).trim());
const p1 = probeRun({});
ok(p1.iso === true && p1.cacheDir === cacheRoot && p1.onnx === join(cacheRoot, "models", "onnx") && p1.gguf.startsWith(join(cacheRoot, "models")),
  "MEMHOLE_CACHE_DIR routes onnxCacheDir/embedModelPath and config.json sets hermesProfileOnly");
const customOnnx = join(root, "custom-onnx"), customGguf = join(root, "custom.gguf");
const p2 = probeRun({ ONNX_CACHE_DIR: customOnnx, EMBED_MODEL_PATH: customGguf });
ok(p2.onnx === customOnnx && p2.gguf === customGguf, "explicit ONNX_CACHE_DIR and EMBED_MODEL_PATH override MEMHOLE_CACHE_DIR");
const fileCache = join(root, "file-cache");
writeFileSync(isoCfg, JSON.stringify({ hermesProfileOnly: true, cacheDir: fileCache }));
const p3 = probeRun({ MEMHOLE_CACHE_DIR: "" });
ok(p3.cacheDir === fileCache && p3.onnx === join(fileCache, "models", "onnx"), "cacheDir persisted in config.json applies when MEMHOLE_CACHE_DIR is unset");

const { download, installRuntimeArchive } = await import("../core/gpu.ts");
const dlPayload = Buffer.from("concurrent-gpu-download-payload");
const dlSha = createHash("sha256").update(dlPayload).digest("hex");
const dlDest = join(root, "dl", "model.bin");
const badDest = join(root, "dl", "bad.bin");
const prevFetch = globalThis.fetch;
(globalThis as any).fetch = async () => new Response(new ReadableStream({
  async start(c) {
    c.enqueue(dlPayload.subarray(0, 10));
    await new Promise((r) => setTimeout(r, 30));
    c.enqueue(dlPayload.subarray(10));
    c.close();
  },
}), { status: 200, headers: { "content-length": String(dlPayload.length) } });
await Promise.all([download("https://example.invalid/m.bin", dlDest, dlSha, () => {}), download("https://example.invalid/m.bin", dlDest, dlSha, () => {})]);
let badThrew = false;
try { await download("https://example.invalid/bad.bin", badDest, "0".repeat(64), () => {}); } catch { badThrew = true; }
const dlLeftovers = readdirSync(join(root, "dl")).filter((n) => n.endsWith(".part"));
ok(readFileSync(dlDest).equals(dlPayload) && badThrew && !existsSync(badDest) && dlLeftovers.length === 0,
  `concurrent download() succeeds without colliding on .part and cleans up bad downloads (leftovers=${dlLeftovers.length})`);

const arcSrc = join(root, "arc-src");
mkdirSync(arcSrc, { recursive: true });
writeFileSync(join(arcSrc, "fake-llama.bin"), "binary-contents");
const tarExe = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
const tarFile = join(root, "fake-llama.tar.gz");
execFileSync(tarExe, ["-czf", tarFile, "-C", arcSrc, "fake-llama.bin"], { windowsHide: true });
const tarBytes = readFileSync(tarFile);
const tarSha = createHash("sha256").update(tarBytes).digest("hex");
let fetches = 0;
(globalThis as any).fetch = async () => {
  fetches++;
  return new Response(new ReadableStream({
    async start(c) { await new Promise((r) => setTimeout(r, 40)); c.enqueue(tarBytes); c.close(); },
  }), { status: 200, headers: { "content-length": String(tarBytes.length) } });
};
const rtDir = join(root, "rt-cache", "b-test");
const rtLock = join(root, "rt-cache", ".gpu-cache.lock");
const [b1, b2] = await Promise.all([
  installRuntimeArchive(rtDir, "fake-llama.bin", "https://example.invalid/fake-llama.tar.gz", tarSha, () => {}, rtLock),
  installRuntimeArchive(rtDir, "fake-llama.bin", "https://example.invalid/fake-llama.tar.gz", tarSha, () => {}, rtLock),
]);
const concurrentFetches = fetches;
let badUnpackThrew = false;
try { await installRuntimeArchive(join(root, "rt-cache", "b-bad"), "missing.bin", "https://example.invalid/fake-llama.tar.gz", tarSha, () => {}, rtLock); } catch { badUnpackThrew = true; }
(globalThis as any).fetch = prevFetch;
const rtLeftovers = readdirSync(join(root, "rt-cache")).filter((n) => n.startsWith(".stage-") || n.startsWith(".archive-"));
ok(b1 === b2 && concurrentFetches === 1 && readFileSync(b1, "utf8") === "binary-contents" && badUnpackThrew && !existsSync(join(root, "rt-cache", "b-bad")) && rtLeftovers.length === 0,
  `installRuntimeArchive serializes concurrent unpacks (fetches=${concurrentFetches}), publishes atomically, and never poisons cache on failure`);

const chainDb = join(root, "chain", "state.db");
const chain = initHermesDb(chainDb);
const CHAIN = 3000;
chain.transaction(() => {
  const addS = chain.prepare("INSERT INTO sessions (id, source, started_at, parent_session_id, end_reason) VALUES (?, 'telegram', ?, ?, 'compression')");
  const addM = chain.prepare("INSERT INTO messages (session_id, role, content, tool_calls, timestamp) VALUES (?, ?, ?, ?, ?)");
  for (let i = 0; i < CHAIN; i++) {
    addS.run(`c${i}`, t0 + i * 10, i ? `c${i - 1}` : null);
    addM.run(`c${i}`, "user", `turn ${i}`, null, t0 + i * 10 + 1);
  }
  addM.run("c0", "assistant", null, JSON.stringify([{ id: "call_c", function: { name: "memory_private", arguments: '{"action":"chat"}' } }]), t0 + 2);
})();
chain.close();
const began = performance.now();
const chainUnits = hermes.units!(chainDb);
const took = performance.now() - began;
const last = chainUnits.at(-1)!;
ok(chainUnits.length === CHAIN && last.mark.endsWith(":pchat") && took < 3000,
  `a ${CHAIN}-session chain lists in one pass and its last session is private (${Math.round(took)} ms)`);
const lastRows = await hermes.rows(chainDb, { redactSecrets: false, unit: last.id, mark: last.mark });
ok(lastRows.some((r) => r.tool === "memory_private" && r.text.includes('"chat"')), "the row reader takes the inherited state from the mark");

writer.close();
rmSync(root, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} FAILED`); process.exit(1); }
console.log("\nALL GREEN");
