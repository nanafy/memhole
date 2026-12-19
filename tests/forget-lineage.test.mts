import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};
let failed = 0;
const ok = (c: unknown, m: string) => { console.log(`${c ? "ok  " : "FAIL"}  ${m}`); if (!c) failed++; };
const root = mkdtempSync(join(tmpdir(), "ms-forget-lineage-"));
const hermes = join(root, "hermes"), codex = join(root, "codex");
for (const [k, v] of Object.entries({ MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db"), HERMES_HOME: hermes,
  CLAUDE_HOME: join(root, "claude"), CLAUDE_PROJECTS_DIR: join(root, "claude", "projects"), CLAUDE_CONFIG_DIR: join(root, "claude"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"),
  CODEX_HOME: codex, PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db") })) process.env[k] = v;
for (const k of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "PLUGIN_DATA"]) delete process.env[k];

const R = "019b3a1c-0000-7d40-9c1e-0a1b2c3d4e5f", T2 = "019b3a1c-2222-7d40-9c1e-0a1b2c3d4e5f", O = "019b3a1c-9999-7d40-9c1e-0a1b2c3d4e5f", F = "019b3a1c-ffff-7d40-9c1e-0a1b2c3d4e5f";
const day = join(codex, "sessions", "2026", "12", "19");
mkdirSync(day, { recursive: true });
const rollout = (id: string, head: object, text: string) => writeFileSync(join(day, `rollout-2026-12-19T10-00-00-${id}.jsonl`), [
  { timestamp: "2026-12-19T10:00:00.000Z", type: "session_meta", payload: { id, cwd: root, ...head } },
  { timestamp: "2026-12-19T10:00:01.000Z", type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text }] } },
].map((l) => JSON.stringify(l)).join("\n") + "\n");
rollout(T2, { session_id: R }, "walrus subagent turn");
rollout(O, { session_id: O }, "walrus other chat turn");
rollout(F, { session_id: F, forked_from_id: R }, "walrus fork turn");

const P = "20261219_100000_aaaaaa", C2 = "20261219_110000_bbbbbb", D = "20261219_111000_cccccc", B = "20261219_112000_dddddd", Z = "20261219_120000_eeeeee";
mkdirSync(hermes, { recursive: true });
const state = new Database(join(hermes, "state.db"));
state.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, started_at REAL, parent_session_id TEXT, end_reason TEXT, ended_at REAL, model_config TEXT, session_key TEXT);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_call_id TEXT, tool_calls TEXT, tool_name TEXT, timestamp REAL, active INTEGER DEFAULT 1);`);
state.prepare(`INSERT INTO sessions VALUES (?, 'cli', 100, NULL, 'compression', 150, NULL, 'k1'), (?, 'cli', 200, ?, NULL, NULL, NULL, 'k1'),
  (?, 'tool', 220, ?, NULL, NULL, '{"_delegate_from":"${C2}"}', 'k3'), (?, 'cli', 230, ?, NULL, NULL, '{"_branched_from":"${C2}"}', 'k4'), (?, 'cli', 300, NULL, NULL, NULL, NULL, 'k5')`).run(P, C2, P, D, C2, B, C2, Z);
state.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'user', 'p turn', 110), (?, 'user', 'c2 turn', 210), (?, 'user', 'd turn', 221), (?, 'user', 'b turn', 231), (?, 'user', 'z turn', 310)").run(P, C2, D, B, Z);
state.close();

const OA = "ses_forgotten00000000000001", OS = "ses_subagent000000000000002", OZ = "ses_otherchat00000000000003";
const oc = new Database(join(root, "opencode.db"));
oc.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, time_created INTEGER, directory TEXT);
  CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
  CREATE TABLE part (id TEXT PRIMARY KEY, session_id TEXT, message_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);`);
for (const [i, [id, parent]] of ([[OA, null], [OS, OA], [OZ, null]] as const).entries()) {
  const at = 1766138400000 + i * 1000;
  oc.prepare("INSERT INTO session VALUES (?, ?, ?, ?)").run(id, parent, at, root);
  oc.prepare("INSERT INTO message VALUES (?, ?, ?, ?)").run(`msg_${i}`, id, at, JSON.stringify({ role: "user" }));
  oc.prepare("INSERT INTO part VALUES (?, ?, ?, ?, ?, ?)").run(`prt_${i}`, id, `msg_${i}`, at, at, JSON.stringify({ type: "text", text: `walrus opencode turn ${i}` }));
}
oc.close();

writeFileSync(join(root, "config.json"), JSON.stringify({ index: { agents: ["codex", "hermes", "opencode"], tools: [], gpu: "off" }, forget: [
  { session: R, agent: "codex", scope: "index", at: "2026-12-19T09:00:00.000Z" }, { session: P, agent: "hermes", scope: "index", at: "2026-12-19T09:00:00.000Z" },
  { session: OA, agent: "opencode", scope: "index", at: "2026-12-19T09:00:00.000Z" }] }));
const { runIngest } = await import("../core/ingest.ts");
await runIngest({ log: () => {} });
const { makeBackend } = await import("../core/backend.ts");
const be = makeBackend();
const count = (s: string) => be.sessionRows(s).length;
const listed = () => JSON.parse(readFileSync(join(root, "config.json"), "utf8")).forget.map((e: any) => `${e.session}:${e.agent}:${e.scope}`);

ok(count(T2) === 0 && listed().includes(`${T2}:codex:index`) && be.forgottenTable().includes(T2), "a subagent a forgotten Codex chat started since is not stored, and is forgotten with the chat's promise");
ok(count(C2) === 0 && count(D) === 0 && listed().includes(`${C2}:hermes:index`) && listed().includes(`${D}:hermes:index`), "a Hermes chat's continuation and its delegated task are not stored, and are forgotten");
ok(count(OS) === 0 && listed().includes(`${OS}:opencode:index`), "an opencode subagent of a forgotten chat is not stored, and is forgotten");
ok(count(O) === 1 && count(F) === 1 && count(B) === 1 && count(Z) === 1 && count(OZ) === 1, "another chat, a person's fork and a /branch are stored");
ok(!listed().some((e: string) => [O, F, B, Z, OZ].some((s) => e.startsWith(s))), "and none of them is forgotten");

const R2 = "019b3a1c-3333-7d40-9c1e-0a1b2c3d4e5f", T3 = "019b3a1c-4444-7d40-9c1e-0a1b2c3d4e5f";
rollout(R2, { session_id: R2 }, "walrus root two turn");
rollout(T3, { session_id: R2 }, "walrus subagent three turn");
const embed = (globalThis as any).fetch;
const { markForgotten } = await import("../core/forget.ts");
let landed = false;
(globalThis as any).fetch = async (url: string, init: { body: string }) => {
  if (!landed) { landed = true; markForgotten({ session: R2, agent: "codex", scope: "index" }); }
  return embed(url, init);
};
await runIngest({ log: () => {} });
(globalThis as any).fetch = embed;
ok(landed && count(T3) === 1 && !listed().some((e: string) => e.startsWith(T3)), "a sweep the forget landed in stored the subagent before it knew");
await runIngest({ log: () => {} });
ok(listed().includes(`${T3}:codex:index`) && be.forgottenTable().includes(T3), "the next sweep reads its file again and forgets it");
be.close();

if (failed) { console.log(`\n${failed} FAILED`); process.exit(1); }
console.log("\nALL GREEN");
