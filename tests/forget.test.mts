import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-forget-"));
const projects = join(root, "projects");
const config = join(root, "config.json");
writeFileSync(config, "{}");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = config;
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.CODEX_HOME = join(root, "codex");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.MEMHOLE_DB = join(root, "index.db");
process.env.CLAUDE_PROJECT_DIR = join(root, "elsewhere");
process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
delete process.env.MEMHOLE_CLAUDE_PID;
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { openReadBackend, searchTool } = await import("../core/tools.ts");
const { forgetThisChat, pendingCodes, previewThisChat, settlePending } = await import("../core/forget.ts");
const { resolvePending } = await import("../core/forget-sweep.ts");
const { forgottenSessions } = await import("../core/forget-list.mjs");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const D = "dddddddd-4444-4444-8444-444444444444";
const E = "eeeeeeee-5555-4555-8555-555555555555";
const proj = join(projects, "C--work");
mkdirSync(join(proj, A, "subagents"), { recursive: true });
let n = 0;
const ev = (sid: string, type: string, content: unknown) => JSON.stringify({ type, uuid: `u${++n}`, sessionId: sid, timestamp: `2026-08-01T10:${String(n).padStart(2, "0")}:00.000Z`, message: { role: type, content } }) + "\n";
const use = (sid: string, id: string, name: string, input: object) => ev(sid, "assistant", [{ type: "tool_use", id, name, input }]);
const FORGET = "mcp__plugin_memhole_memhole__memory_forget";
const file = (sid: string) => join(proj, `${sid}.jsonl`);

writeFileSync(file(A), ev(A, "user", "walrus secret of the forgotten chat") + ev(A, "assistant", "walrus answer in the forgotten chat"));
writeFileSync(join(proj, A, "subagents", "agent-x.jsonl"), ev(A, "user", "walrus subagent prompt in the forgotten chat"));
writeFileSync(file(B), ev(B, "user", "walrus note in a kept chat"));
await runIngest({ log: () => {} });

const be = openReadBackend();
const hits = async (mode = {}) => {
  const r = await searchTool(be, { query: "walrus", k: 20, rerank: false, depth: "normal" }, mode, fakeEncoder);
  return Array.isArray(r) ? r.map((h) => h.text).join("\n") : JSON.stringify(r);
};
ok((await hits()).includes("forgotten chat"), "before the mark the chat is found");

ok(/Nothing was forgotten: this server was not started by a Claude Code window/.test(forgetThisChat(projects, undefined)) && readFileSync(config, "utf8") === "{}",
  "a server no Claude Code window started forgets nothing");
ok(/Nothing was forgotten: the Claude Code window 4242 keeps no readable record/.test(forgetThisChat(projects, "4242")) && readFileSync(config, "utf8") === "{}",
  "a window with no sessions record forgets nothing");

const sessions = join(root, "sessions");
mkdirSync(sessions, { recursive: true });
const run = (pid: number, sid: string) => writeFileSync(join(sessions, `${pid}.json`), JSON.stringify({ pid, sessionId: sid }));
run(101, A); run(102, B);
writeFileSync(join(sessions, "103.json"), JSON.stringify({ pid: 999, sessionId: B }));
ok(/names no chat/.test(forgetThisChat(projects, "103")) && readFileSync(config, "utf8") === "{}", "a record whose pid is not its own name names no chat");
const warning = await previewThisChat(be, projects, root, false, "101");
ok(/Nothing was forgotten yet\. Forgetting this whole chat .*0 message\(s\).*cannot be undone/s.test(warning) && readFileSync(config, "utf8") === "{}",
  "a preview counts what would go, says it cannot be undone, and leaves the chat off the list, so it is not sealed");
const listed = () => JSON.parse(readFileSync(config, "utf8"));
ok(/This chat is forgotten.*sealed/s.test(forgetThisChat(projects, "101")), "the call answers at once, and says the chat is sealed");
ok(forgottenSessions(listed()).join() === A && listed().forget[0].transcript === file(A), "the window's chat goes on the forget list with its transcript; the other window's chat does not");
run(101, B); forgetThisChat(projects, "101"); run(101, A); forgetThisChat(projects, "101");
ok(forgottenSessions(listed()).join() === [A, B].join(), "the chat on screen when the tool runs is the one forgotten, and a chat stays on the list once");
const C = "cccccccc-3333-4333-8333-333333333333";
run(104, C); forgetThisChat(projects, "104");
ok(!listed().forget.find((e: any) => e.session === C).transcript, "a chat with no transcript on disk yet is listed without one");
writeFileSync(file(C), ev(C, "user", "first line")); forgetThisChat(projects, "104");
ok(listed().forget.find((e: any) => e.session === C).transcript === file(C) && forgottenSessions(listed()).filter((s: string) => s === C).length === 1,
  "a later call adds the transcript to the one entry");
rmSync(file(C));
writeFileSync(config, JSON.stringify({ forget: [{ session: A, transcript: file(A) }] }));

const pub = await hits(), priv = await hits({ private: true });
ok(!pub.includes("forgotten chat") && pub.includes("kept chat"), "search hides the forgotten chat and keeps the other");
ok(!priv.includes("forgotten chat"), "private mode hides it too");

appendFileSync(file(A), ev(A, "user", "walrus line written after the mark"));
appendFileSync(file(B), ev(B, "user", "walrus line in the kept chat after the mark"));
await runIngest({ log: () => {} });
const db = new Database(getConfig().dbPath, { readonly: true });
const has = (t: string) => !!db.prepare("SELECT 1 FROM docs WHERE text LIKE ?").get(`%${t}%`);
ok(!has("written after the mark") && has("kept chat after the mark"), "a line the forgotten chat writes later is never stored; the other chat's is");
db.close();

utimesSync(file(A), new Date(), new Date(Date.now() + 60_000));
const beam = execFileSync(process.execPath, [join(import.meta.dirname, "..", "core", "checkpoint-start.mjs")], {
  input: JSON.stringify({ source: "startup", transcript_path: join(proj, "NEW.jsonl"), cwd: join(root, "elsewhere") }), env: process.env,
}).toString();
ok(!beam.includes("forgotten chat") && beam.includes("kept chat"), "the summary at session start skips the newest chat when it is forgotten");

const { syncs } = await import("../core/sync-rows.ts");
const scope = { notes: true, tools: true, forgotten: new Set([A]) };
ok(!syncs({ source: "transcript", agent: "claude", session_id: A }, scope) && syncs({ source: "transcript", agent: "claude", session_id: B }, scope),
  "a forgotten chat's rows never go to the sync server; another chat's do");

const { forgetCuts, inCut, sealedSessions } = await import("../core/forget-list.mjs");
const F = "ffffffff-6666-4666-8666-666666666666", G = "99999999-7777-4777-8777-777777777777";
const at = (ms: number) => new Date(Date.now() - ms).toISOString();
const line = (sid: string, type: string, text: string, ts: string) => JSON.stringify({ type, uuid: `u${++n}`, sessionId: sid, timestamp: ts, message: { role: type, content: text } }) + "\n";
writeFileSync(file(F), line(F, "user", "walrus early part of the cut chat", at(60 * 60_000)) + line(F, "user", "walrus late part of the cut chat", at(5 * 60_000)));
await runIngest({ log: () => {} });
const keep = listed().forget;
run(105, F); run(106, G);
const now = Date.now();
ok(/last 15 minutes.*sealed/s.test(forgetThisChat(projects, "105", 15, now)), "a cut answers with its minutes, and says the chat is sealed");
const entry = () => listed().forget.find((e: any) => e.session === F);
ok(entry().from === new Date(now - 15 * 60_000).toISOString() && !forgottenSessions(listed()).includes(F) && forgetCuts(listed()).get(F) === entry().from,
  "the entry starts 15 minutes back, and the chat is not forgotten whole");
const cutHits = await hits(), cutPriv = await hits({ private: true });
ok(cutHits.includes("early part") && !cutHits.includes("late part") && !cutPriv.includes("late part"), "search keeps the part before the cut and hides the rest, in every mode");
appendFileSync(file(F), line(F, "user", "walrus said after the cut", at(0)));
await runIngest({ log: () => {} });
const db4 = new Database(getConfig().dbPath, { readonly: true });
ok(!db4.prepare("SELECT 1 FROM docs WHERE text LIKE '%said after the cut%'").get(), "a line written after the cut is never stored");
db4.close();
utimesSync(file(F), new Date(), new Date(Date.now() + 120_000));
const cutBeam = execFileSync(process.execPath, [join(import.meta.dirname, "..", "core", "checkpoint-start.mjs")], {
  input: JSON.stringify({ source: "clear", transcript_path: join(proj, "NEW.jsonl"), cwd: join(root, "elsewhere") }), env: process.env,
}).toString();
ok(cutBeam.includes("early part") && !cutBeam.includes("late part") && !cutBeam.includes("after the cut"), "the summary after /clear stops at the cut");
const cutScope = { notes: true, tools: true, cuts: forgetCuts(listed()) };
ok(!syncs({ source: "transcript", agent: "claude", session_id: F, ts: at(1000) }, cutScope) && syncs({ source: "transcript", agent: "claude", session_id: F, ts: at(3600_000) }, cutScope),
  "rows after the cut never go to the sync server; rows before it do");
forgetThisChat(projects, "106", 10, now); forgetThisChat(projects, "106", 30, now); forgetThisChat(projects, "106", 20, now);
ok(listed().forget.filter((e: any) => e.session === G).length === 1 && forgetCuts(listed()).get(G) === new Date(now - 30 * 60_000).toISOString(), "a wider cut moves the start back, a narrower one does not");
forgetThisChat(projects, "106", undefined, now); forgetThisChat(projects, "106", 5, now);
ok(forgottenSessions(listed()).includes(G) && !forgetCuts(listed()).has(G), "a whole-chat call turns a cut into the whole chat, and a later cut does not undo it");
ok(forgetCuts({ forget: [{ session: F, from: "yesterday" }] }).get(F) === "" && inCut(forgetCuts({ forget: [{ session: F, from: "yesterday" }] }), F, at(0))
  && !forgottenSessions({ forget: [{ session: F, from: "yesterday" }] }).length, "a hand-edited start that is not a time hides the whole chat and forgets none of it whole");
const noMs = new Map([[F, "2026-08-01T10:00:00Z"]]);
ok(inCut(noMs, F, "2026-08-01T10:00:00.123Z") && !inCut(noMs, F, "2026-08-01T09:59:59.999Z"), "a hand-typed start with no milliseconds is compared as a time");
ok(sealedSessions(listed()).includes(F) && sealedSessions(listed()).includes(G) && sealedSessions(listed()).includes(A), "every chat on the list is sealed, cut or whole");

const H = "88888888-8888-4888-8888-888888888888";
const listedNow = listed().forget;
run(107, H);
writeFileSync(config, JSON.stringify({ forget: [{ session: H, from: "yesterday" }] }));
forgetThisChat(projects, "107", 5, now);
ok(listed().forget[0].from === "yesterday", "a cut never narrows a hand-edited start that hides the whole chat");
const oldCode = `memhole-forget-${"4".repeat(8)}-${"4".repeat(4)}-4${"4".repeat(3)}-8${"4".repeat(3)}-${"4".repeat(12)}`;
writeFileSync(config, JSON.stringify({ forget: [{ session: H, from: at(60_000) }, { call: oldCode, at: new Date().toISOString() }] }));
settlePending(oldCode, { session: H, file: file(H) });
ok(listed().forget.length === 1 && listed().forget[0].from === undefined && forgottenSessions(listed()).join() === H, "an older version's whole-chat code turns a cut of the same chat into the whole chat");
writeFileSync(config, JSON.stringify({ forget: listedNow }));

const seal = (event: string, sid: string) => execFileSync(process.execPath, [join(import.meta.dirname, "..", "core", "seal.mjs")], {
  input: JSON.stringify({ hook_event_name: event, session_id: sid }), env: process.env,
}).toString();
const stop = JSON.parse(seal("PostToolUse", F) || "{}"), refuse = JSON.parse(seal("UserPromptSubmit", F) || "{}");
ok(stop.continue === false && /sealed/.test(stop.stopReason), "after the call the turn ends before the AI reads the answer");
ok(refuse.decision === "block" && refuse.hookSpecificOutput?.suppressOriginalPrompt === true, "a later prompt in the sealed chat is refused, and the refusal leaves the prompt out");
ok(seal("UserPromptSubmit", B) === "" && seal("PostToolUse", B) === "", "a chat not on the list is let through");
const post = JSON.parse(readFileSync(join(import.meta.dirname, "..", "hooks", "hooks.json"), "utf8")).hooks.PostToolUse
  .find((g: { hooks: { command: string }[] }) => g.hooks.some((h) => h.command.includes(" seal")));
const fires = (tool: string) => new RegExp(post.matcher).test(tool);
ok(fires("mcp__plugin_memhole_memhole__memory_forget") && fires("Agent") && fires("Task") && !fires("Bash") && !fires("AgentOutput"),
  "the seal runs after the forget tool and after a helper returns, and after no other tool");
writeFileSync(config, "{ not json");
ok(seal("UserPromptSubmit", F) === "", "a config that does not parse lets the prompt through");
writeFileSync(config, JSON.stringify({ forget: keep }));

const day = 2 * 24 * 3600_000;
const answer = (sid: string, id: string, text: string) => ev(sid, "user", [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }]);
const pend = (...codes: string[]) => writeFileSync(config, JSON.stringify({ forget: [...listed().forget, ...codes.map((call) => ({ call, at: new Date().toISOString() }))] }));
const code = (c: string) => `memhole-forget-${c.repeat(8)}-${c.repeat(4)}-4${c.repeat(3)}-8${c.repeat(3)}-${c.repeat(12)}`;
const sweepCode = code("1"), forkCode = code("2"), lostCode = code("3");
pend(sweepCode, forkCode, lostCode);
writeFileSync(file(D), use(D, "call-d", FORGET, {}) + answer(D, "call-d", `forgotten (${sweepCode})`));
writeFileSync(file(E), use(E, "call-e", FORGET, {}) + answer(E, "call-e", forkCode));
appendFileSync(file(D), use(D, "call-e", FORGET, {}) + answer(D, "call-e", forkCode));
appendFileSync(file(B), use(B, "call-b", "Bash", { command: `echo ${lostCode}` }) + answer(B, "call-b", lostCode));
let settleLog = "";
resolvePending(projects, Date.now(), (t) => { settleLog += t; });
ok(forgottenSessions(listed()).join() === [A, D].join(), "the sweep forgets the one closed chat that holds a code");
ok(/2 chats hold/.test(settleLog) && pendingCodes(listed()).map((p) => p.code).sort().join() === [forkCode, lostCode].sort().join(),
  "a code two chats hold forgets neither and says so, and a code only quoted waits");
resolvePending(projects, Date.now() + day);
ok(!pendingCodes(listed()).length && forgottenSessions(listed()).join() === [A, D].join(), "a day later both unsettled codes are dropped, and no chat is forgotten for them");

let threw = false; try { settlePending(lostCode, { session: "abc", file: file(A) }); } catch { threw = true; }
ok(threw, "a value that is not a full session id is refused");
ok(forgottenSessions({ forget: [{ session: "" }, { session: "a" }, "x", null] }).length === 0, "a hand-typed short entry names no chat");
writeFileSync(config, "{ not json");
threw = false; try { forgetThisChat(projects, "102"); } catch { threw = true; }
ok(threw && readFileSync(config, "utf8") === "{ not json", "a config that does not parse is refused, not rewritten");
appendFileSync(file(B), ev(B, "user", "walrus line written while the config is broken"));
let sweepLog = "";
await runIngest({ log: (t: string) => { sweepLog += t; } });
const db2 = new Database(getConfig().dbPath, { readonly: true });
const heldOut = !db2.prepare("SELECT 1 FROM docs WHERE text LIKE '%while the config is broken%'").get();
db2.close();
writeFileSync(config, JSON.stringify({ forget: [{ session: A }] }));
await runIngest({ log: () => {} });
const db3 = new Database(getConfig().dbPath, { readonly: true });
const readLater = !!db3.prepare("SELECT 1 FROM docs WHERE text LIKE '%while the config is broken%'").get();
db3.close();
ok(heldOut && /held back/.test(sweepLog) && readLater, "a sweep reads no chat file while it cannot read the forget list, and reads it once the file parses");
be.close();

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} forget check(s) failed`); process.exit(1); }
console.log("\nall forget checks passed");
