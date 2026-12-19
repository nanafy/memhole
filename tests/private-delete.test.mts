import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const root = mkdtempSync(join(tmpdir(), "ms-private-delete-"));
const claudeHome = join(root, "claude"), projects = join(claudeHome, "projects"), config = join(root, "config.json"), temp = join(root, "tmp");
for (const [k, v] of Object.entries({
  MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, CLAUDE_PROJECTS_DIR: projects, CLAUDE_CONFIG_DIR: claudeHome, CLAUDE_HOME: claudeHome,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"),
  MEMHOLE_DB: join(root, "index.db"), CLAUDE_PROJECT_DIR: join(root, "elsewhere"), TEMP: temp, TMP: temp, TMPDIR: temp,
})) process.env[k] = v;
writeFileSync(config, "{}");
const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { makeBackend } = await import("../core/backend.ts");
const { currentGate } = await import("../core/visibility.ts");
const { planRemoval, applyRemoval } = await import("../core/remove.ts");
const { cutWaiting } = await import("../core/forget-cut.ts");
const { forgetWaiting } = await import("../core/forget-sweep.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const proj = join(projects, "C--work");
mkdirSync(proj, { recursive: true });
mkdirSync(temp, { recursive: true });
mkdirSync(join(claudeHome, "sessions"), { recursive: true });
const id = (c: string) => `${c.repeat(8)}-1111-4111-8111-111111111111`;
let n = 0;
const ev = (sid: string, role: string, content: unknown, m: number, uuid = `${sid.slice(0, 9)}0000-4000-8000-${String(++n).padStart(12, "0")}`) =>
  JSON.stringify({ type: role, uuid, sessionId: sid, timestamp: `2026-08-01T10:${String(m).padStart(2, "0")}:00.000Z`, message: { role, content } }) + "\n";
const mark = (sid: string, action: string, m: number) => {
  const call = `toolu_m${++n}`;
  return ev(sid, "assistant", [{ type: "tool_use", id: call, name: "mcp__plugin_memhole_memhole__memory_private", input: { action } }], m) +
    ev(sid, "user", [{ type: "tool_result", tool_use_id: call, content: "marked" }], m);
};
const files: string[] = [];
const chat = (sid: string, ...lines: string[]) => { const f = join(proj, `${sid}.jsonl`); writeFileSync(f, lines.join("")); files.push(f); };

const [R, N, C, S, E, G, F] = [..."abcde12"].map(id);
const T = "2026-08-01T10:10:00.000Z";
chat(R, ev(R, "user", "walrus before the stretch", 1), ev(R, "user", "walrus opens the stretch", 2), mark(R, "start", 3), ev(R, "assistant", "walrus inside the stretch", 4));
chat(N, ev(N, "user", "walrus first message is the private one", 1), ev(N, "assistant", "walrus answer before the call", 2), mark(N, "start", 3));
chat(C, ev(C, "user", "walrus kept part of a private chat", 1), ev(C, "user", "walrus cut part", 11), mark(C, "chat", 12));
chat(S, ev(S, "user", "walrus public line of S", 1), ev(S, "user", "walrus private line just before the cut", 9), mark(S, "start", 11), ev(S, "assistant", "walrus cut answer", 12));
chat(E, ev(E, "user", "walrus public line of E", 1), ev(E, "user", "walrus private line after the cut", 11), mark(E, "start", 12), ev(E, "assistant", "walrus cut answer of E", 13));
const shared = ev(G, "user", "walrus line a fork shares", 1);
chat(G, shared, ev(G, "user", "walrus own line of G", 2), mark(G, "chat", 3));
chat(F, shared.replaceAll(`"sessionId":"${G}"`, `"sessionId":"${F}"`), ev(F, "user", "walrus own line of the fork", 4));
const old = new Date(Date.now() - 3_600_000);
for (const f of files) utimesSync(f, old, old);
await runIngest({ log: () => {} });

const rowId = (like: string): number => { const d = new Database(getConfig().dbPath, { readonly: true }); try { return (d.prepare("SELECT id FROM docs WHERE text LIKE ?").get(`%${like}%`) as { id: number } | undefined)?.id ?? 0; } finally { d.close(); } };
const be = makeBackend(getConfig().dbPath);
const shown = (like: string) => {
  const i = rowId(like);
  if (!i) throw new Error(`no row holds "${like}"`);
  const b = makeBackend(getConfig().dbPath);
  try { return currentGate(b)!.visible([i]).has(i); } finally { b.close(); }
};
ok(!shown("inside the stretch") && !shown("answer before the call") && !shown("kept part of a private") && !shown("just before the cut") && !shown("line a fork shares")
  && shown("before the stretch") && shown("public line of S") && shown("public line of E"), "before any delete, each private turn is hidden and each other one shows");

const opts = { projectsDir: projects, redactSecrets: false };
const marks = (() => { const d = new Database(getConfig().dbPath, { readonly: true }); try { return d.prepare("SELECT id FROM docs WHERE session_id = ? AND tool LIKE '%memory_private'").pluck().all(R) as number[]; } finally { d.close(); } })();
const plan = await planRemoval(be, [...marks, rowId("opens the stretch"), rowId("first message is the private one")], opts);
ok(marks.length === 1 && plan.refused.length === 1 && /private mark/.test(plan.refused[0].reason) && plan.remove.length === 2, "rm keeps the private mark, says why, and takes the rest");
await applyRemoval(be, plan);
ok(!shown("inside the stretch"), "with its first message removed, the rest of a private stretch stays private");
ok(!shown("answer before the call"), "a stretch whose first message opened the chat stays private once that message is gone");

writeFileSync(config, JSON.stringify({ forget: [{ session: C, from: T }, { session: S, from: T }, { session: E, from: T }, { session: G }] }));
const logs: string[] = [];
const log = (s: string) => logs.push(s);
const gone = await forgetWaiting(be, projects, false, Date.now(), log);
const cut = await cutWaiting(be, projects, false, Date.now(), log);
ok(gone.sessions.join() === G && cut.sessions.length === 3, `the sweep removes the whole chat and cuts the other three (${logs.join("").trim()})`);
ok(!shown("kept part of a private"), "a chat marked private after the cut time keeps its older part private");
ok(!shown("just before the cut") && shown("public line of S"), "a stretch that opens just before the cut time stays private, and the part before it stays public");
ok(shown("public line of E"), "a private stretch that was cut whole hides nothing before it");
ok(!shown("line a fork shares"), "a private turn a fork also holds stays private once its own chat is forgotten");
ok(!rowId("cut part") && !rowId("own line of G"), "the forgotten turns left the index");
be.close();

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} private-delete check(s) failed`); process.exit(1); }
console.log("\nall private-delete checks passed");
