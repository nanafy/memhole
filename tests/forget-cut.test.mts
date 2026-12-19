import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const root = mkdtempSync(join(tmpdir(), "ms-forget-cut-"));
const claudeHome = join(root, "claude");
const projects = join(claudeHome, "projects");
const config = join(root, "config.json");
const temp = join(root, "tmp");
for (const [k, v] of Object.entries({
  MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, CLAUDE_PROJECTS_DIR: projects, CLAUDE_CONFIG_DIR: claudeHome,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"),
  MEMHOLE_DB: join(root, "index.db"), CLAUDE_PROJECT_DIR: join(root, "elsewhere"), TEMP: temp, TMP: temp, TMPDIR: temp,
})) process.env[k] = v;
writeFileSync(config, "{}");
const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { makeBackend } = await import("../core/backend.ts");
const { cutWaiting } = await import("../core/forget-cut.ts");

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const F = "ffffffff-6666-4666-8666-666666666666";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const L = "33333333-3333-4333-8333-333333333333";
const T = "2026-08-01T10:10:00.000Z";
const proj = join(projects, "C--work");
mkdirSync(join(proj, A, "subagents"), { recursive: true });
mkdirSync(join(proj, A, "tool-results"), { recursive: true });
mkdirSync(join(claudeHome, "sessions"), { recursive: true });

const ts = (m: number) => `2026-08-01T10:${String(m).padStart(2, "0")}:00.000Z`;
const msg = (sid: string, uuid: string, role: string, content: unknown, m: number) => JSON.stringify({ type: role, uuid, sessionId: sid, timestamp: ts(m), message: { role, content } });
const QUEUED = "walrus zqxqueued prompt typed just before the cut";
const head = [
  JSON.stringify({ ...JSON.parse(msg(A, "a1", "user", "walrus go", 1)), slug: "lonely-plan-words" }),
  msg(A, "a2", "assistant", [{ type: "text", text: "walrus kept reply before the cut" }, { type: "tool_use", id: "toolu_keep", name: "Read", input: { p: "x" } }], 2),
  msg(A, "a3", "user", [{ type: "tool_result", tool_use_id: "toolu_keep", content: "walrus kept tool output" }], 3),
  msg(A, "a3b", "assistant", [{ type: "tool_use", id: "toolu_span", name: "Read", input: { p: "spanning" } }], 8),
  JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: ts(9), sessionId: A, content: QUEUED }),
];
const tail = [
  msg(A, "a4b", "user", [{ type: "tool_result", tool_use_id: "toolu_span", content: "walrus zqxcut spanning output" }], 10),
  msg(A, "a4", "user", QUEUED, 10),
  msg(A, "a5", "assistant", [{ type: "text", text: "walrus zqxcut secret reply after the cut" }, { type: "tool_use", id: "toolu_cut", name: "Read", input: { p: "y" } }], 11),
  msg(A, "a6", "user", [{ type: "tool_result", tool_use_id: "toolu_cut", content: "walrus zqxcut tool output" }], 12),
  msg(A, "a7", "user", "walrus go", 13),
  msg(A, "a8", "user", "walrus zqxshared turn a fork also holds", 14),
];
const mainFile = join(proj, `${A}.jsonl`);
const headText = head.join("\n") + "\n";
writeFileSync(mainFile, headText + tail.join("\n") + "\n");
const subHead = msg(A, "s1", "user", "walrus subagent prompt before the cut", 5) + "\n";
const subFile = join(proj, A, "subagents", "agent-1.jsonl");
writeFileSync(subFile, subHead + msg(A, "s2", "assistant", "walrus zqxcut subagent reply after the cut", 11) + "\n");
const lateSub = join(proj, A, "subagents", "agent-2.jsonl");
writeFileSync(lateSub, msg(A, "s3", "user", "walrus zqxcut subagent started after the cut", 12) + "\n");
writeFileSync(join(proj, A, "tool-results", "toolu_cut.txt"), "zqxcut saved output");
writeFileSync(join(proj, A, "tool-results", "toolu_keep.txt"), "kept saved output");
const forkFile = join(proj, `${F}.jsonl`);
writeFileSync(forkFile, msg(F, "a8", "user", "walrus zqxshared turn a fork also holds", 14) + "\n" + msg(F, "f1", "user", "walrus fork's own line", 15) + "\n");
writeFileSync(join(proj, `${B}.jsonl`), msg(B, "b1", "user", "walrus other chat", 4) + "\n");
const runningFile = join(proj, `${L}.jsonl`);
writeFileSync(runningFile, msg(L, "l1", "user", "walrus line before", 1) + "\n" + msg(L, "l2", "user", "walrus zqxrunning line after", 11) + "\n");
const hist = (sid: string, display: string, m: number, paste?: string) =>
  JSON.stringify({ display, pastedContents: paste ? { "1": { id: 1, type: "text", contentHash: paste } } : {}, timestamp: Date.parse(ts(m)), project: "C:\\work", sessionId: sid });
const history = join(claudeHome, "history.jsonl");
writeFileSync(history, [hist(A, "walrus go", 1), hist(B, "other prompt", 4), hist(A, "zqxcut prompt after", 11, "3333333333333333"), ""].join("\n"));
mkdirSync(join(claudeHome, "paste-cache"), { recursive: true });
writeFileSync(join(claudeHome, "paste-cache", "3333333333333333.txt"), "zqxcut pasted");
mkdirSync(join(temp, "claude", "c0ffee", A), { recursive: true });
writeFileSync(join(temp, "claude", "c0ffee", A, "scratch.md"), "zqxcut scratch");
mkdirSync(join(claudeHome, "debug"), { recursive: true });
writeFileSync(join(claudeHome, "debug", `${A}.txt`), "zqxcut debug");
const backups = join(claudeHome, "file-history", A);
mkdirSync(backups, { recursive: true });
writeFileSync(join(backups, "before@v1"), "kept backup");
utimesSync(join(backups, "before@v1"), new Date(ts(2)), new Date(ts(2)));
writeFileSync(join(backups, "after@v2"), "zqxcut backup");
mkdirSync(join(claudeHome, "plans"), { recursive: true });
writeFileSync(join(claudeHome, "plans", "lonely-plan-words.md"), "zqxcut plan written after the cut time");

await runIngest({ log: () => {} });
const db = () => new Database(getConfig().dbPath, { readonly: true });
const rows = (like: string) => { const d = db(); try { return d.prepare("SELECT session_id s FROM docs WHERE text LIKE ?").all(`%${like}%`) as { s: string }[]; } finally { d.close(); } };
ok(rows("zqxcut").length >= 3 && rows("kept reply before").length === 1, "before the cut, the index holds both parts of the chat");

const w = new Database(getConfig().dbPath);
w.prepare("UPDATE docs SET key = NULL, ts = NULL WHERE key = 'a1'").run();
const goHash = (w.prepare("SELECT hash FROM docs WHERE text = 'walrus go' AND ts IS NULL").get() as { hash: string }).hash;
w.close();
writeFileSync(config, JSON.stringify({ forget: [{ session: A, from: T }, { session: L, from: T }] }));
writeFileSync(join(claudeHome, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: L }));
const old = new Date(Date.now() - 600_000);
for (const f of [mainFile, subFile, lateSub, forkFile, runningFile]) utimesSync(f, old, old);
const be = makeBackend(getConfig().dbPath);

utimesSync(mainFile, new Date(), new Date());
ok((await cutWaiting(be, projects, false)).sessions.length === 0 && readFileSync(mainFile, "utf8").includes("zqxcut"), "a chat written a moment ago is left for a later sweep");
utimesSync(mainFile, old, old);

const logs: string[] = [];
const run = await cutWaiting(be, projects, false, Date.now(), (s) => logs.push(s));
ok(run.sessions.join() === A, `the closed, quiet chat is cut, and the running one is not (${run.sessions.join()}) ${logs.join("").trim()}`);
const after = readFileSync(mainFile, "utf8");
const keptPart = after.split("\n").slice(0, 4).join("\n") + "\n";
ok(keptPart === head.slice(0, 4).join("\n") + "\n" && after.split("\n").filter(Boolean).length === 5, "the chat file keeps every byte of its lines before the cut, and no line after it");
ok(after.includes('"input":{"p":"spanning"}'), "a call made before the cut keeps its input, though its result was cut");
ok(existsSync(join(backups, "before@v1")) && !existsSync(join(backups, "after@v2")), "a file-history backup from before the cut stays, and one from after goes");
ok(!existsSync(join(claudeHome, "plans", "lonely-plan-words.md")), "a plan file written after the cut time is deleted");
ok(!after.includes("zqxqueued") && after.includes("queue-operation"), "a queued copy of a cut prompt above the cut is scrubbed, and its line stays");
ok(readFileSync(subFile, "utf8") === subHead && !existsSync(lateSub), "a helper's file keeps its part before the cut, and one started after the cut is deleted");
ok(!existsSync(join(proj, A, "tool-results", "toolu_cut.txt")) && existsSync(join(proj, A, "tool-results", "toolu_keep.txt")), "a cut call's saved output is deleted, and a kept call's stays");
ok(rows("zqxcut").length === 0 && rows("zqxqueued").length === 0, "the cut turns leave the index");
ok(rows("kept reply before").length === 1 && rows("subagent prompt before").length === 1 && rows("walrus go").length === 1, "the turns before the cut stay, one stored with no time among them");
const tombed = (() => { const d = db(); try { return !!d.prepare("SELECT 1 FROM sync_tomb WHERE hash = ?").get(goHash); } finally { d.close(); } })();
ok(!tombed, "a turn before the cut stored with no time is not fingerprinted as removed");
ok(rows("zqxshared").map((r) => r.s).join() === F, "a cut turn a fork also holds stays, filed under the fork");
const h = readFileSync(history, "utf8");
ok(h.includes('"display":"walrus go"') && h.includes("other prompt") && !h.includes("zqxcut"), "prompt history loses the chat's lines from the cut time on, and keeps the rest");
ok(!existsSync(join(claudeHome, "paste-cache", "3333333333333333.txt")), "a pasted text only a cut prompt named is deleted");
ok(!existsSync(join(temp, "claude", "c0ffee", A)) && !existsSync(join(claudeHome, "debug", `${A}.txt`)), "the chat's temp folder and debug log are deleted");
const left = JSON.parse(readFileSync(config, "utf8")).forget;
ok(left.length === 1 && left[0].session === L, "the cut chat's entry is dropped, so it can be resumed; the running chat's stays");
ok(readFileSync(runningFile, "utf8").includes("zqxrunning"), "a cut chat that still runs keeps its file");

const Z = "77777777-7777-4777-8777-777777777777";
writeFileSync(join(proj, `${Z}.jsonl`), msg(Z, "a5", "assistant", [{ type: "text", text: "walrus zqxcut secret reply after the cut" }, { type: "tool_use", id: "toolu_cut", name: "Read", input: { p: "y" } }], 20) + "\n");
be.close();
await runIngest({ log: () => {} });
ok(rows("zqxcut").length === 0 && rows("kept reply before").length === 1, "a copy of a cut turn that turns up later is not stored again, and the kept part is read again intact");
ok(rows("zqxshared").map((r) => r.s).join() === F, "the turn the fork holds is still stored under the fork after the next sweep");
const be2 = makeBackend(getConfig().dbPath);
ok((await cutWaiting(be2, projects, false)).sessions.length === 0, "a second run finds nothing to do");
be2.close();

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} forget-cut check(s) failed`); process.exit(1); }
console.log("\nall forget-cut checks passed");
