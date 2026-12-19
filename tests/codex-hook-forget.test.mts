import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let failed = 0;
const ok = (c: unknown, m: string) => { console.log(`${c ? "ok  " : "FAIL"}  ${m}`); if (!c) failed++; };
const root = mkdtempSync(join(tmpdir(), "ms-codex-hook-forget-"));
const GONE = "019b3a1c-aaaa-7d40-9c1e-0a1b2c3d4e5f", KEPT = "019b3a1c-bbbb-7d40-9c1e-0a1b2c3d4e5f";
const env: NodeJS.ProcessEnv = { ...process.env, MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "memory.db"),
  CODEX_HOME: join(root, "codex"), CLAUDE_PROJECTS_DIR: join(root, "claude"), CLAUDE_HOME: join(root, "claude"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"),
  HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db") };
for (const k of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "PLUGIN_DATA"]) delete env[k];
for (const [k, v] of Object.entries(env)) if (k.startsWith("MEMHOLE_") || /_HOME$|_DIR$|_DB$/.test(k)) process.env[k] = v;
writeFileSync(join(root, "config.json"), JSON.stringify({ index: { tools: ["mcp__github__*"], gpu: "off" }, forget: [{ session: GONE, agent: "codex", scope: "index", at: "2026-12-19T00:00:00.000Z" }] }));
mkdirSync(join(root, "codex-context"), { recursive: true });

const keptFile = join(root, "kept.jsonl");
writeFileSync(keptFile, JSON.stringify({ type: "session_meta", payload: { id: KEPT, session_id: KEPT } }));
const call = (session: string, transcript = keptFile) => spawnSync(process.execPath, ["--import", "tsx", "scripts/codex-hook-index.mts"], { env, windowsHide: true, encoding: "utf8",
  input: JSON.stringify({ hook_event_name: "PostToolUse", session_id: session, cwd: root, transcript_path: transcript,
    tool_use_id: "call-1", tool_name: "mcp__github__get_pr", tool_input: { number: 7 }, tool_response: "the pull request text" }) });
const { codexContextFiles, recordCodexPrivate, readCodexContext } = await import("../core/codex-context.mjs");
for (const s of [GONE, KEPT]) { const r = call(s); if (r.status !== 0) console.log(r.stderr); }
ok(!existsSync(codexContextFiles(GONE)[1]), "a tool call in a forgotten Codex chat is not journaled");
ok(existsSync(codexContextFiles(KEPT)[1]), "a tool call in another chat is");

process.env.MEMORY_CODEX_HOOK_TEST = "1";
const { handleHook } = await import("../scripts/codex-hook.mjs");
for (const s of [GONE, KEPT]) handleHook({ hook_event_name: "PostToolUse", session_id: s, transcript_path: keptFile, cwd: root, turn_id: "t1", tool_name: "mcp__github__get_pr", tool_input: {}, tool_response: "x" });
ok(!existsSync(codexContextFiles(GONE)[0]) && !existsSync(codexContextFiles(GONE)[1]), "the Codex hook keeps no journal or context for a forgotten thread");
ok(existsSync(codexContextFiles(KEPT)[0]), "and keeps them for another");
const stop = handleHook({ hook_event_name: "Stop", session_id: GONE, cwd: root, turn_id: "t2" });
ok(stop !== undefined && !existsSync(codexContextFiles(GONE)[1]), "the rest of the hook still runs for a forgotten thread, without a journal");

const child = "019b3a1c-cccc-7d40-9c1e-0a1b2c3d4e5f";
const transcript = join(root, "rollout-" + child + ".jsonl");
writeFileSync(transcript, JSON.stringify({ type: "session_meta", payload: { id: child, session_id: GONE, cwd: root, instructions: "x".repeat(70000) } }) + "\n");
const event = { hook_event_name: "PostToolUse", cwd: root, session_id: child, transcript_path: transcript };
const untouched = (s: string) => codexContextFiles(s).every((p: string) => !existsSync(p));
ok(call(child, transcript).status === 0 && untouched(child), "the tool worker checks a new subagent's root before the sweep");
handleHook(event);
ok(untouched(child), "the main hook checks a new subagent's root too");
handleHook({ ...event, transcript_path: join(root, "missing.jsonl") });
ok(untouched(child), "a missing rollout cannot establish a safe root");
recordCodexPrivate(child, "start", root, undefined, GONE);
ok(untouched(child), "an explicit private call checks the caller's root even without a context file");
recordCodexPrivate(GONE, "chat", root);
ok(untouched(GONE), "an explicit private call cannot restart the journal");
const config = join(root, "config.json"), saved = readFileSync(config);
writeFileSync(config, "{");
const unknown = "019b3a1c-dddd-7d40-9c1e-0a1b2c3d4e5f";
const other = join(root, "other.jsonl");
writeFileSync(other, JSON.stringify({ type: "session_meta", payload: { id: unknown, session_id: unknown } }));
handleHook({ ...event, session_id: unknown, transcript_path: other });
ok(untouched(unknown), "an unreadable forget list stops hook writes");
recordCodexPrivate(unknown, "start", root);
ok(untouched(unknown), "an unreadable forget list stops private writes");
writeFileSync(config, saved);
recordCodexPrivate(unknown, "start", root, undefined, unknown);
ok(readCodexContext(unknown)?.private && existsSync(codexContextFiles(unknown)[1]), "another primary thread can still enter private mode without a rollout");

writeFileSync(codexContextFiles(GONE)[1], "{}\n");
writeFileSync(codexContextFiles(GONE)[0], JSON.stringify({ session: GONE, cwd: root, private: true }));
const { makeBackend } = await import("../core/backend.ts");
const { forgetOthers } = await import("../core/forget-sweep.ts");
const be = makeBackend();
await forgetOthers(be, () => {});
be.close();
ok(readCodexContext(GONE)?.private && !existsSync(codexContextFiles(GONE)[1]), "the sweep keeps the private flag and deletes the journal");
ok(existsSync(codexContextFiles(KEPT)[1]), "and leaves another thread's");

if (failed) { console.log(`\n${failed} FAILED`); process.exit(1); }
console.log("\nALL GREEN");
