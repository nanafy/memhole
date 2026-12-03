import { execFileSync } from "node:child_process";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const GATE = fileURLToPath(new URL("../core/checkpoint-gate.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "ckpt-test-"));
let pidN = 0;
const newPid = () => `test-pid-${Date.now()}-${++pidN}`;

function transcript(pid, depth, searches, command = "/checkpoint") {
  const rows = [
    { type: "user", promptId: pid, message: { role: "user",
      content: `<command-message>checkpoint</command-message>\n<command-name>${command}</command-name>\n<command-args>${depth}</command-args>` } },
  ];
  rows.push({ type: "assistant", message: { role: "assistant", content: [
    { type: "tool_use", id: "n1", name: "Read", input: {} },
    { type: "tool_use", id: "n2", name: "Bash", input: {} }] } });
  for (let i = 0; i < searches; i++) rows.push({ type: "assistant", message: { role: "assistant",
    content: [{ type: "tool_use", id: "s" + i, name: "mcp__memory-search__memory_search", input: {} }] } });
  const f = join(dir, pid + ".jsonl");
  writeFileSync(f, rows.map((r) => JSON.stringify(r)).join("\n"));
  return f;
}

function runGate(hook) {
  let out = "";
  try { out = execFileSync("node", [GATE], { input: JSON.stringify(hook), encoding: "utf8" }); }
  catch (e) { out = e.stdout || ""; }
  let blocked = false, reason = "";
  try { const j = JSON.parse(out || "{}"); blocked = j.decision === "block"; reason = j.reason || ""; }
  catch {  }
  return { blocked, reason };
}

const gate = (depth, searches, extra = {}) => {
  const pid = extra.pid || newPid();
  const tp = transcript(pid, depth, searches);
  return runGate({ hook_event_name: "Stop", transcript_path: tp, prompt_id: pid, ...extra });
};

let pass = 0, fail = 0;
const check = (name, cond) => { (cond ? (pass++, console.log(`  [PASS] ${name}`)) : (fail++, console.log(`  [FAIL] ${name}`))); };

console.log("\n=== per-depth floors (skim 2 / balanced 5 / heavy 8) ===");
for (const [depth, floor] of [["skim", 2], ["balanced", 5], ["heavy", 8]]) {
  check(`${depth}: ${floor - 1} searches (under floor) -> BLOCK`, gate(depth, floor - 1).blocked === true);
  check(`${depth}: ${floor} searches (meets floor)  -> allow`, gate(depth, floor).blocked === false);
}

console.log("\n=== the plugin's skill names, new and before 1.7.0 ===");
for (const command of ["/memhole:checkpoint", "/mem:checkpoint"]) {
  const pid = newPid();
  const tp = transcript(pid, "skim", 1, command);
  check(`${command} under the floor -> BLOCK`, runGate({ hook_event_name: "Stop", transcript_path: tp, prompt_id: pid }).blocked === true);
}

console.log("\n=== no-op + fail-open paths ===");
{
  const pid = newPid();
  const f = join(dir, pid + ".jsonl");
  writeFileSync(f, JSON.stringify({ type: "user", promptId: pid, message: { role: "user", content: "just a normal question" } }));
  check("non-checkpoint turn -> allow (no-op)", runGate({ transcript_path: f, prompt_id: pid }).blocked === false);
}
check("malformed stdin -> allow (fail-open)", (() => {
  let out = ""; try { out = execFileSync("node", [GATE], { input: "not json{", encoding: "utf8" }); } catch (e) { out = e.stdout || ""; }
  return !out.includes('"block"');
})());
check("missing transcript_path -> allow", runGate({ prompt_id: "x" }).blocked === false);
check("stop_hook_active:true -> allow (loop guard)", gate("heavy", 0, { stop_hook_active: true }).blocked === false);
check("noise tool calls (Read/Bash) are NOT counted", gate("skim", 0).blocked === true);

console.log("\n=== TAPER: same checkpoint, repeated push-backs ease then release (balanced, 1 search) ===");
{
  const pid = newPid();
  const tp = transcript(pid, "balanced", 1);
  const seq = [];
  for (let i = 0; i < 4; i++) {
    const r = runGate({ transcript_path: tp, prompt_id: pid });
    const want = (r.reason.match(/needs ~(\d+)/) || [])[1];
    seq.push(r.blocked ? `block(need ${want})` : "ALLOW");
  }
  console.log("   sequence:", seq.join("  ->  "));
  check("taper: 1st push-back blocks asking full floor", /block\(need 5\)/.test(seq[0]));
  check("taper: 2nd push-back eases the bar by one", /block\(need 4\)/.test(seq[1]));
  check("taper: releases after MAX_NUDGES (no infinite loop)", seq[2] === "ALLOW" && seq[3] === "ALLOW");
}

rmSync(dir, { recursive: true, force: true });
console.log(`\n${fail === 0 ? "ALL GREEN" : "FAILED"} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
