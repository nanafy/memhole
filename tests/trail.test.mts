import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");

const root = mkdtempSync(join(tmpdir(), "ms-trail-"));
const claudeHome = join(root, "claude");
const projects = join(claudeHome, "projects");
const config = join(root, "config.json");
const env: Record<string, string> = {
  MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, CLAUDE_PROJECTS_DIR: projects, CLAUDE_CONFIG_DIR: claudeHome,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"),
  MEMHOLE_DB: join(root, "index.db"), CLAUDE_PROJECT_DIR: join(root, "elsewhere"), ONNX_CACHE_DIR: join(root, "onnx"),
};
Object.assign(process.env, env);
writeFileSync(config, "{}");
const { runIngest } = await import("../core/ingest.ts");
const { makeBackend } = await import("../core/backend.ts");
const { handedIds, recordTrail, readTrail, callingChat, commandChat, TRAIL_CHAT, TRAIL_FILE } = await import("../core/trail.ts");

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const C = "cccccccc-3333-4333-8333-333333333333";
const proj = join(projects, "C--work");
mkdirSync(proj, { recursive: true });
const ts = (m: number) => `2026-08-01T10:${String(m).padStart(2, "0")}:00.000Z`;
const msg = (uuid: string, role: string, text: string, m: number) => JSON.stringify({ type: role, uuid, sessionId: A, timestamp: ts(m), message: { role, content: text } });
writeFileSync(join(proj, `${A}.jsonl`), [msg("a1", "user", "walrus secret words", 1), msg("a2", "assistant", "walrus reply", 2)].join("\n") + "\n");
await runIngest({ log: () => {} });
const be = makeBackend();
const rows = (be.sessionRows(A) as { id: number; hash: string }[]).sort((x, y) => x.id - y.id);
be.close();
const ids = rows.map((r) => r.id);
const hashes = rows.map((r) => r.hash);
ok(ids.length === 2, "the fixture chat is indexed");
const trailFile = join(root, TRAIL_FILE);
const lines = () => readTrail(root);
const clear = () => writeFileSync(trailFile, "");
const fake = (xs: number[]) => new Map(xs.map((i) => [i, `h${i}`]));

ok(handedIds("memory_search", [{ id: 1 }, { id: 2 }]).join() === "1,2", "a search list hands its hits");
ok(handedIds("memory_search", { depth: "deep", keep_going: "", results: [{ id: 3 }] }).join() === "3", "a deep search hands its results");
ok(handedIds("memory_search", { depth: "deep", keep_going: "", results: [{ id: 3 }], since_top: { results: [{ id: 3, in_results: true }, { id: 8 }] } }).join() === "3,8",
  "a deep search also hands the later hits it adds, and an id already in results once");
const byChat = (id: number) => ({ exchanges: [{ place: 1, ts: null, turns: [[id, "user", "a"], [id + 1, "assistant", "b"]] }] });
ok(handedIds("memory_search", [byChat(1), byChat(5)]).join() === "1,2,5,6" && handedIds("memory_search", { results: [byChat(1)], since_top: { results: [{ id: 2, in_results: true }, byChat(8)] } }).join() === "1,2,8,9", "a search by chat hands every message it shows");
ok(handedIds("memory_rerank", { results: [{ id: 4 }], not_found: 0 }).join() === "4", "a rerank hands its results");
ok(handedIds("memory_zoom", { more_before: 0, more_after: 0, hint: "", turns: [{ id: 5 }, { id: 6 }] }).join() === "5,6", "a zoom hands every turn in its window");
ok(handedIds("memory_zoom", { opened: [{ id: 5, turns: [{ id: 5 }] }, { id: 6, turns: [{ id: 6 }, { id: 7 }] }], not_found: [9], left_out: [8] }).join() === "5,6,7", "a zoom of several ids hands every turn it opened");
ok(handedIds("memory_timeline", { lines: [{ id: 1 }, { id: 2 }] }).join() === "1,2", "a timeline hands every turn it lists");
ok(handedIds("memory_about", { identifier: "x", index: { rows: [{ id: 7 }], total: 1, projects: [] } }).join() === "7", "about hands the index rows it quotes");
ok(handedIds("memory_repeats", { list: [{ id: 8 }] }).join() === "8" && handedIds("memory_repeats", { full: [{ id: 9, members: [{ id: 10 }, { id: 11 }] }] }).join() === "10,11",
  "repeats hands a list's lead messages and a full group's members");
ok(handedIds("memory_repeats", { candidates: [{ id: 12, text_id: 13 }], waiting: [{ id: 14 }] }).join() === "13,14",
  "the inbox hands the ask whose text it shows and a waiting group's lead");
ok(handedIds("memory_zoom", { error: "no doc" }).length === 0 && handedIds("memory_stats", { total: 1 }).length === 0, "an error and a tool that shows no rows hand nothing");

recordTrail(B, "memory_zoom", { turns: [{ id: 5, text: "walrus secret words" }, { id: 5 }] }, fake, root, new Date(ts(30)));
const [first] = lines();
ok(lines().length === 1 && first.chat === B && first.tool === "memory_zoom" && first.ts === ts(30) && first.hashes.join() === "h5", "a reply writes the chat, the tool, the time and each row's hash once");
ok(!readFileSync(trailFile, "utf8").includes("walrus"), "the trail holds no text");
recordTrail(undefined, "memory_zoom", { turns: [{ id: 5 }] }, fake, root);
recordTrail(B, "memory_zoom", { error: "no doc" }, fake, root);
recordTrail(B, "memory_zoom", { turns: [{ id: 5 }] }, () => new Map(), root);
ok(lines().length === 1, "no chat, a reply with no rows, or rows gone from the index write nothing");
appendFileSync(trailFile, '\n{"chat":"torn');
recordTrail(B, "memory_search", [{ id: 6 }], fake, root);
ok(lines().length === 2 && lines()[1].hashes.join() === "h6", "a line a crash cut short loses only itself");
clear();

mkdirSync(join(claudeHome, "sessions"), { recursive: true });
writeFileSync(join(claudeHome, "sessions", "4242.json"), JSON.stringify({ pid: 4242, sessionId: B }));
ok(callingChat("4242", projects) === B, "a window's pid names its chat");
ok(callingChat("4343", projects) === undefined && callingChat(undefined, projects) === undefined, "an unknown pid or none names no chat");
ok(commandChat({ CLAUDE_PID: "4242" }) === B && commandChat({ CLAUDE_PID: "4242", [TRAIL_CHAT]: C }) === C && commandChat({ CLAUDE_PID: "4242", [TRAIL_CHAT]: "" }) === undefined,
  "the mod's chat beats the shell's window, and an empty one names none");

const { runTool } = await import("../core/tool-run.ts");
await runTool("memory_zoom", { id: ids[0] }, {}, B);
ok(lines().length === 1 && lines()[0].chat === B && lines()[0].hashes.join() === hashes.join(), "a zoom through the runner records both turns it showed, by hash");
await runTool("memory_zoom", { id: ids[0] }, {});
ok(lines().length === 1, "a call that names no chat records nothing");
clear();

const base: Record<string, string | undefined> = { ...process.env, ...env, MEMHOLE_CLAUDE_PID: "" };
delete base[TRAIL_CHAT];
const bundle = join(repoRoot, "dist", "memhole.mjs");
if (!existsSync(bundle)) console.log("skip  dist/ test: no dist/memhole.mjs; run `npm run build` first");
else {
  const zoom = (extra: Record<string, string>) => spawnSync(process.execPath, [bundle, "zoom", String(ids[1]), "--json"], { encoding: "utf8", env: { ...base, ...extra } });
  const r = zoom({ CLAUDE_PID: "4242" });
  ok(r.status === 0 && lines().length === 1 && lines()[0].chat === B && lines()[0].tool === "memory_zoom", "a zoom the AI types in its shell records its chat");
  ok(zoom({ CLAUDE_PID: "" }).status === 0 && lines().length === 1, "a zoom in a person's own terminal records nothing");
  ok(zoom({ CLAUDE_PID: "4242", [TRAIL_CHAT]: "" }).status === 0 && lines().length === 1, "a run the mod makes for the person's eyes records nothing");
  ok(zoom({ CLAUDE_PID: "4242", [TRAIL_CHAT]: C }).status === 0 && lines().length === 2 && lines()[1].chat === C, "an @mem handle records the chat the mod names");
  clear();
}

async function mcpZoom(shared: "on" | "off"): Promise<string> {
  const srv = spawn(process.execPath, ["--import", "tsx", join(repoRoot, "core", "memory-mcp.ts")],
    { cwd: repoRoot, env: { ...base, MEMHOLE_CLAUDE_PID: "4242", SHARED_SERVER: shared }, stdio: ["pipe", "pipe", "ignore"] });
  const send = (m: unknown) => srv.stdin.write(JSON.stringify(m) + "\n");
  let buf = "";
  const reply = new Promise<string>((resolve) => {
    srv.on("exit", () => resolve(""));
    srv.stdout.on("data", (d) => {
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0;) {
        const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (m.id === 1) {
          send({ jsonrpc: "2.0", method: "notifications/initialized" });
          send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_zoom", arguments: { id: ids[0] } } });
        }
        if (m.id === 2) resolve(m.result?.content?.[0]?.text ?? "");
      }
    });
  });
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "trail-test", version: "0" } } });
  const timer = setTimeout(() => srv.kill(), 120_000);
  try { return await reply; } finally { clearTimeout(timer); srv.kill(); }
}
for (const shared of ["off", "on"] as const) {
  const text = await mcpZoom(shared);
  ok(text.includes("walrus") && lines().length === 1 && lines()[0].chat === B && lines()[0].hashes.join() === hashes.join(),
    `a zoom through the tool server with the shared server ${shared} records the window's chat`);
  clear();
}
const log = join(root, "server.log");
const pid = /pid (\d+)/.exec(existsSync(log) ? readFileSync(log, "utf8") : "")?.[1];
if (pid) try { process.kill(Number(pid)); } catch {  }

process.on("exit", () => { try { rmSync(root, { recursive: true, force: true }); } catch {  } });
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall trail checks passed");
