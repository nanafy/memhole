import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("../core/compact-hits.mjs", import.meta.url));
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

rmSync(dir, { recursive: true, force: true });
if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("compact-hits: all passed");
