import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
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

const { hermes } = await import("../core/readers/hermes.ts");
const fromProfile = hermes.roots({ ...getConfig(), hermesHome: join(hermesHome, "profiles", "work") }, {} as Parameters<typeof hermes.roots>[1]).sort();
ok(fromProfile.join() === [mainDb, workDb].sort().join(),
  `a HERMES_HOME of <root>/profiles/<name>, as hermes -p sets it, reads the root and every profile (${fromProfile.length} databases)`);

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
