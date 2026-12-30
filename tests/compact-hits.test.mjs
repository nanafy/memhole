import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("../core/compact-hits.mjs", import.meta.url));
const MEMHOLE = fileURLToPath(new URL("../bin/memhole.ts", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "compact-hits-"));
const env = { ...process.env, MEMHOLE_HOME: dir, MEMHOLE_DB: join(dir, "none.db"), MEMHOLE_CONFIG: join(dir, "config.json") };
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) failed++; };

const hit = (id) => ({ id, role: "assistant", ts: "2026-08-14T13:08:43Z", text: `turn ${id} text` });
const call = (tid, query) => ({ type: "assistant", message: { content: [
  { type: "tool_use", id: tid, name: "mcp__plugin_mem_memory-search__memory_search", input: { query } }] } });
const result = (tid, body) => ({ type: "user", message: { content: [
  { type: "tool_result", tool_use_id: tid, content: [{ type: "text", text: JSON.stringify(body) }] }] } });
const boundary = { type: "system", subtype: "compact_boundary" };

function run(rows, source = "compact") {
  const f = join(dir, `t${Math.random()}.jsonl`);
  writeFileSync(f, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const out = execFileSync("node", [HOOK], { env, input: JSON.stringify({ source, transcript_path: f }) }).toString();
  return out ? JSON.parse(out).hookSpecificOutput.additionalContext : "";
}

const rows = [
  call("a", "old search"), result("a", [hit(1)]),
  boundary,
  call("b", "deep search"), result("b", { depth: "deep", keep_going: "...", results: [hit(87134), hit(87149)] }),
  call("c", "normal search"), result("c", [hit(5)]),
  call("d", "bad project"), result("d", { error: "no project matches" }),
];
const ctx = run(rows);
check("lists a deep search's hits", ctx.includes("id 87134") && ctx.includes("id 87149"));
check("lists a normal search's hits", ctx.includes("id 5 "));
check("newest search first", ctx.indexOf("id 5 ") < ctx.indexOf("id 87134"));
check("skips searches before the last boundary", !ctx.includes("id 1 "));
check("skips an error result", !ctx.includes("bad project"));
const lines = "2 turns that match any of the queries, oldest first. Each line: id, time (UTC), who, text.\n[C--work]\n41 2026-08-14 13:08 user: the opened turn\n42 2026-08-15 13:08 claude: never opened\n43 2026-08-15 13:09 subagent critic-1: opened too";
const listed = run([
  { type: "assistant", message: { content: [{ type: "tool_use", id: "t", name: "mcp__plugin_memhole_memhole__memory_timeline", input: { queries: ["first angle", "second angle"] } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: lines }] }] } },
  { type: "assistant", message: { content: [{ type: "tool_use", id: "z", name: "mcp__plugin_memhole_memhole__memory_zoom", input: { ids: [41, 43] } }] } },
]);
check("lists the turns of a timeline that the agent opened, and no other", listed.includes("id 41 (user, 2026-08-14)") && listed.includes("id 43 (subagent critic-1, 2026-08-15)") && !listed.includes("id 42"));
const byChat = [{ source: "transcript", project: "p", chat: 1, exchanges: [
  { place: 2, ts: "2026-08-14T13:08Z", match: 22, turns: [[21, "user", "a long question that is not the match"], [22, "assistant", "short match", "2026-08-16T09:00Z"]] },
  { place: 1, ts: "2026-08-15T13:08Z", turns: [[31, "user", "short"], [32, "assistant", "the longest text here"]] }] }];
const chats = run([boundary, call("e", "by chat"), result("e", { depth: "deep", keep_going: "...", results: byChat })]);
check("lists one message of each exchange, best first, with its own date", chats.indexOf("id 32 (assistant, 2026-08-15)") > 0 && chats.indexOf("id 22 (assistant, 2026-08-16)") > chats.indexOf("id 32 ") && !/id (?:21|31) /.test(chats));
check("and so for a normal search", run([boundary, call("n", "by chat"), result("n", byChat)]).includes("id 32 "));
check("says nothing on startup", run(rows, "startup") === "");
check("says nothing with no searches", run([boundary, call("x", "q")]) === "");
check("survives a torn line", (() => {
  const f = join(dir, "torn.jsonl");
  writeFileSync(f, JSON.stringify(call("b", "q")) + "\n" + JSON.stringify(result("b", [hit(9)])) + "\n{\"type\":");
  const out = execFileSync("node", [HOOK], { env, input: JSON.stringify({ source: "compact", transcript_path: f }) }).toString();
  return out.includes("id 9 ");
})());
check("a missing transcript exits 0 with no output", execFileSync("node", [HOOK],
  { env, input: JSON.stringify({ source: "compact", transcript_path: join(dir, "none.jsonl") }) }).toString() === "");

const agyHome = join(dir, "agy"), chat = "33333333-4444-4555-8666-777777777777";
const step = (type, extra = {}) => ({ step_index: 0, type, created_at: "2026-12-05T13:28:58Z", ...extra });
const search = (query) => ({ name: "call_mcp_tool", args: { ServerName: "memhole_memhole", ToolName: "memory_search", Arguments: { query } } });
const output = (body) => step("GENERIC", { content: "Created At: 2026-12-05T01:28:49-05:00\nCompleted At: 2026-12-05T01:28:52-05:00\n" + JSON.stringify(body) });
const checkpoint = step("CHECKPOINT", { source: "SYSTEM", content: "# Resuming from a compaction" });
function agyRun(steps) {
  const logs = join(agyHome, "brain", chat, ".system_generated", "logs");
  mkdirSync(logs, { recursive: true });
  writeFileSync(join(logs, "transcript_full.jsonl"), steps.map((r) => JSON.stringify(r)).join("\n") + "\n");
  return execFileSync(process.execPath, ["--import", "tsx", MEMHOLE, "compacted"], { env: { ...env, MEMHOLE_ANTIGRAVITY_HOME: agyHome }, input: JSON.stringify({ conversationId: chat }) }).toString();
}
const agySteps = [
  step("PLANNER_RESPONSE", { tool_calls: [search("before the first")] }), output([hit(11)]),
  checkpoint,
  step("PLANNER_RESPONSE", { tool_calls: [{ name: "read_file", args: { Path: "x" } }, search("agy deep")] }),
  output("file text"), output({ depth: "deep", results: [hit(21), hit(22)] }),
  step("PLANNER_RESPONSE", { tool_calls: [search("agy normal")] }), output([hit(31)]),
  checkpoint,
  step("PLANNER_RESPONSE", { tool_calls: [search("after the last")] }), output([hit(41)]),
];
const agyOut = agyRun(agySteps);
check("agy: the first line names the command", agyOut.startsWith("memhole compacted\n"));
check("agy: lists the searches between the last two compactions", agyOut.includes("id 21 ") && agyOut.includes("id 22 ") && agyOut.includes("id 31 "));
check("agy: a tool output pairs with its own call", !agyOut.includes("file text"));
check("agy: skips searches before the earlier compaction and after the last", !agyOut.includes("id 11 ") && !agyOut.includes("id 41 "));
check("agy: newest search first", agyOut.indexOf("id 31 ") < agyOut.indexOf("id 21 "));
check("agy: a chat with no compaction prints nothing", agyRun(agySteps.filter((r) => r.type !== "CHECKPOINT")) === "");

rmSync(dir, { recursive: true, force: true });
if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("compact-hits: all passed");
