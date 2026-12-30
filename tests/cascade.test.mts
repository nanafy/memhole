import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { spawn } from "node:child_process";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const root = mkdtempSync(join(tmpdir(), "ms-cascade-"));
const claudeHome = join(root, "claude");
const projects = join(claudeHome, "projects");
const config = join(root, "config.json");
const temp = join(root, "tmp");
for (const [k, v] of Object.entries({
  MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, CLAUDE_PROJECTS_DIR: projects, CLAUDE_CONFIG_DIR: claudeHome,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"),
  MEMHOLE_DB: join(root, "index.db"), CLAUDE_PROJECT_DIR: join(root, "elsewhere"), TEMP: temp, TMP: temp, TMPDIR: temp,
})) process.env[k] = v;
const INDEX = { tools: ["Read"] };
writeFileSync(config, JSON.stringify({ index: INDEX }));
const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { makeBackend } = await import("../core/backend.ts");
const { cutWaiting } = await import("../core/forget-cut.ts");
const { forgetWaiting } = await import("../core/forget-sweep.ts");
const { scrubWaiting } = await import("../core/remove.ts");
const { previewForget, cascadeSummary } = await import("../core/cascade.ts");
const { recordTrail } = await import("../core/trail.ts");
const { renderTimeline } = await import("../core/timeline.ts");
const { renderSearch } = await import("../core/cli.ts");

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const E = "eeeeeeee-5555-4555-8555-555555555555";
const C = "cccccccc-3333-4333-8333-333333333333";
const F = "ffffffff-6666-4666-8666-666666666666";
const T = "2026-08-01T10:10:00.000Z";
const SECRET = "my secret plan is to paint the old blue barn bright orange before the autumn fair opens next week";
const KEPT = "the harbour lighthouse keeps a quiet lamp burning for every small boat that sails past at night";
const FORKED = "this exact sentence lives in the fork as well because the fork copied the whole line from its parent";
const proj = join(projects, "C--work");
mkdirSync(proj, { recursive: true });
mkdirSync(join(claudeHome, "sessions"), { recursive: true });
mkdirSync(temp, { recursive: true });
const ts = (m: number, s = 0) => `2026-08-01T10:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.000Z`;
const msg = (sid: string, uuid: string, role: string, content: unknown, m: number, s = 0) => JSON.stringify({ type: role, uuid, sessionId: sid, timestamp: ts(m, s), message: { role, content } });
const file = (sid: string) => join(proj, `${sid}.jsonl`);
const write = (sid: string, lines: string[]) => writeFileSync(file(sid), lines.join("\n") + "\n");

const O = "00000000-7777-4777-8777-777777777777";
const G = "99999999-8888-4888-8888-888888888888";
const P = "dddddddd-4444-4444-8444-444444444444";
const K = "abababab-9999-4999-8999-999999999999";
const ORIG = "the quarterly report says revenue grew in every region except the far north this spring";
const SKILL = "always run the full test suite before you open a pull request and never skip the hooks";
const STOCK = "say no and we stop here and the change waits on this branch for you";
const H = "12121212-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const Q = "34343434-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const N = "56565656-cccc-4ccc-8ccc-cccccccccccc";
const NOTE = "the deploy key for the staging box lives in the second drawer of the grey cabinet";
const README = "this library parses every calendar format we know of and returns one plain list of events";
const PARENT = "the parent chat wrote this long line first and the fork only copied it when it branched off";
write(A, [
  msg(A, "a1", "user", KEPT, 1), msg(A, "a2", "assistant", "noted", 2),
  msg(A, "a5", "user", SECRET, 12), msg(A, "a6", "assistant", "ok", 13),
  msg(A, "a7", "user", FORKED, 14),
  msg(A, "a8", "assistant", `The report you pasted says: ${ORIG}.`, 15),
  JSON.stringify({ type: "user", uuid: "a9", sessionId: A, timestamp: ts(16), isMeta: true, message: { role: "user", content: SKILL } }),
  msg(A, "a10", "assistant", `The skill says: ${SKILL}.`, 17),
  msg(A, "a11", "assistant", `Done. ${STOCK}.`, 18),
  msg(A, "a12", "assistant", [{ type: "tool_use", id: "toolu_write", name: "Write", input: { file_path: "note.md", content: NOTE } }], 19),
  msg(A, "a13", "user", [{ type: "tool_result", tool_use_id: "toolu_write", content: "File created successfully" }], 19, 1),
  msg(A, "a14", "assistant", `Saved the note: ${NOTE}.`, 19, 2),
  msg(A, "a15", "user", `From the readme: ${README}.`, 19, 3),
]);
write(O, [msg(O, "o1", "user", ORIG, 0), msg(O, "o2", "assistant", `Ready. ${STOCK}.`, 0, 30)]);
write(G, [msg(G, "g1", "assistant", `Rule: ${SKILL}.`, 40), msg(G, "g2", "assistant", `Built. ${STOCK}.`, 41)]);
write(Q, [
  msg(Q, "q1", "assistant", [{ type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "README.md" } }], 0, 40),
  msg(Q, "q2", "user", [{ type: "tool_result", tool_use_id: "toolu_read", content: README }], 0, 41),
]);
writeFileSync(file(N), JSON.stringify({ type: "user", uuid: "n1", sessionId: N, message: { role: "user", content: `undated: ${SECRET}` } }) + "\n");
write(H, [msg(H, "h1", "assistant", `You noted: ${NOTE}.`, 42), msg(H, "h2", "assistant", `The readme says ${README}.`, 43)]);
write(P, [msg(P, "p1", "user", PARENT, 50), msg(P, "p2", "assistant", "the parent goes on", 52)]);
write(K, [msg(K, "p1", "user", PARENT, 50), msg(K, "k1", "user", "the fork says something of its own here", 51)]);
write(B, [msg(B, "b1", "user", "what was the plan", 20), msg(B, "b2", "assistant", `You said: ${SECRET}. Nice.`, 21)]);
write(E, [msg(E, "e1", "assistant", "paint the old blue barn", 22), msg(E, "e2", "assistant", `Earlier: ${KEPT}.`, 23)]);
write(F, [msg(F, "a7", "user", FORKED, 14), msg(F, "f1", "user", "the fork goes on", 15)]);
const memDir = join(proj, "memory");
mkdirSync(memDir, { recursive: true });
writeFileSync(join(memDir, "plan.md"), `---\nname: plan\n---\n${SECRET}\n`);
writeFileSync(join(memDir, "other.md"), "---\nname: other\n---\nnothing forgotten here\n");
await runIngest({ log: () => {} });

const be = makeBackend(getConfig().dbPath);
const rowOf = (text: string, sid: string) => (be.sessionRows(sid) as { id: number; hash: string }[]).find((r) => be.removalRows([r.id])[0].text === text)!;
const a5 = rowOf(SECRET, A);
write(C, [
  msg(C, "c1", "user", "look it up", 30),
  msg(C, "c2", "assistant", [{ type: "tool_use", id: "toolu_zoom", name: "mcp__plugin_memhole_memhole__memory_zoom", input: { id: a5.id } }], 30, 1),
  msg(C, "c3", "user", [{ type: "tool_result", tool_use_id: "toolu_zoom", content: JSON.stringify({ turns: [{ id: a5.id, text: SECRET }] }) }], 30, 2),
  msg(C, "c4", "assistant", "found it", 31),
  msg(C, "c5", "assistant", [{ type: "tool_use", id: "toolu_bash", name: "Bash", input: { command: "ps" } }], 30, 3),
  msg(C, "c6", "user", [{ type: "tool_result", tool_use_id: "toolu_bash", content: `pid ${a5.id} running` }], 30, 4),
  msg(C, "c7", "assistant", [{ type: "tool_use", id: "toolu_shell", name: "Bash", input: { command: `memhole zoom ${a5.id}` } }], 30, 5),
  msg(C, "c8", "user", [{ type: "tool_result", tool_use_id: "toolu_shell", content: `## >> id ${a5.id} · user · ${ts(12)}\n\nshell copy of the plan` }], 30, 6),
  msg(C, "c9", "assistant", [{ type: "tool_use", id: "toolu_line", name: "mcp__plugin_memhole_memhole__memory_timeline", input: { queries: ["plan"] } }], 30, 7),
  msg(C, "c10", "user", [{ type: "tool_result", tool_use_id: "toolu_line", content: renderTimeline({ lines: [{ id: a5.id, ts: ts(12), who: "user", where: "C--work", text: "timeline copy of the plan" }] }) }], 30, 8),
  msg(C, "c11", "assistant", [{ type: "tool_use", id: "toolu_search", name: "mcp__plugin_memhole_memhole__memory_search", input: { query: "plan" } }], 30, 9),
  msg(C, "c12", "user", [{ type: "tool_result", tool_use_id: "toolu_search", content: JSON.stringify([{ source: "transcript", project: "C--work", chat: 1, exchanges: [{ place: 1, ts: ts(12), turns: [[a5.id, "user", "search copy of the plan"]] }] }]) }], 30, 9),
  msg(C, "c13", "assistant", [{ type: "tool_use", id: "toolu_json", name: "Bash", input: { command: "memhole plan --json" } }], 30, 10),
  msg(C, "c14", "user", [{ type: "tool_result", tool_use_id: "toolu_json", content: JSON.stringify([{ exchanges: [{ place: 1, ts: ts(12), turns: [[a5.id, "user", "printed copy of the plan"]] }] }], null, 2) }], 30, 10),
  msg(C, "c15", "assistant", [{ type: "tool_use", id: "toolu_whole", name: "Bash", input: { command: "memhole --whole plan" } }], 30, 11),
  msg(C, "c16", "user", [{ type: "tool_result", tool_use_id: "toolu_whole", content: renderSearch("plan", { whole: true, results: [{ id: a5.id, source: "transcript", project: "C--work", agent: "claude", path: "a.jsonl", ts: ts(12), role: "user", text: "whole copy of the plan", chat: 1 }], omitted: [] }) }], 30, 11),
]);
recordTrail(C, "memory_search", [{ exchanges: [{ place: 1, ts: ts(12), turns: [[a5.id, "user", SECRET]] }] }], () => new Map([[a5.id, a5.hash]]), root, new Date(ts(30, 1)));
await runIngest({ log: () => {} });
const old = new Date(Date.now() - 600_000);
for (const sid of [A, B, E, C, F, O, G, P, K, H, Q, N]) utimesSync(file(sid), old, old);
be.setSyncMeta("sync_machine", "this-machine");
writeFileSync(config, JSON.stringify({ index: INDEX, forget: [{ session: A, from: T }] }));
writeFileSync(join(memDir, "MEMORY.md"), "- [Plan](plan.md) a few words\n- [Other](other.md) more\n");

const preview = await previewForget(be, projects, root, A, false);
ok(preview.rows.length === 9 && preview.notes.length === 1 && preview.calls.length === 6 && preview.chats === 4,
  `the warning for the whole chat counts the copies of each part, the note, and C's six search answers with their rows (${cascadeSummary(preview)})`);
const { liveDropDir, readLiveDrop, recordLiveDrops, pruneLiveDrops, liveDropDue } = await import("../core/live-drop.mjs");
const { execFileSync } = await import("node:child_process");
ok(preview.drops.get(B)?.runs.some((r) => SECRET.includes(r)) === true && preview.drops.get(C)?.calls.length === 6 && !preview.drops.has(A),
  "the cascade names the runs that made B's reply a copy and C's six search answers, and nothing for the forgotten chat");
const drops = liveDropDir(root);
ok(recordLiveDrops(drops, preview.drops, new Set([B])).join() === B && liveDropDue(drops, B) && !liveDropDue(drops, C),
  "a record is kept only for a chat running now");
ok(readdirSync(drops).every((n) => !readFileSync(join(drops, n), "utf8").includes("autumn")), "the record holds hashes, no text");
const { sweepPaths } = await import("../core/sweep-queue.mjs");
writeFileSync(sweepPaths().worker, String(process.pid));
const asks = (chat: string) => execFileSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "request-sweep.mjs"), "--chat", chat], { env: process.env, encoding: "utf8" });
ok(asks(B) === '{"drop":true}' && asks(C) === "", "a chat that only asks for a sweep hears of the copy that it holds already");
rmSync(sweepPaths().worker);
const match = (chat: string, texts: string[]) => JSON.parse(execFileSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "live-drop.mjs"), chat, "match"],
  { input: JSON.stringify({ texts }), env: process.env, encoding: "utf8" }));
const m = match(B, ["what was the plan", `sure: ${SECRET.toUpperCase()}!`, SECRET.split(" ").slice(0, 11).join(" ")]);
ok(m.texts.join() === "1", `the drop program finds the copy whatever its case, and leaves a short echo (${JSON.stringify(m)})`);
ok(match(C, [SECRET]).texts.length === 0, "a chat with no record matches nothing");
pruneLiveDrops(drops, new Set([B]));
ok(liveDropDue(drops, B), "a running chat keeps its record");
const live = (verb: string, input: unknown) => execFileSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "live-drop.mjs"), B, verb], { input: JSON.stringify(input), env: process.env, encoding: "utf8" });
const applied = JSON.parse(live("match", { texts: [] })).events;
recordLiveDrops(drops, new Map([[B, { runs: [], calls: ["toolu_later"] }]]), new Set([B]));
live("done", { events: applied });
ok(readLiveDrop(drops, B)?.calls.join() === "toolu_later" && readLiveDrop(drops, B)?.runs.length === 0, "done takes off only what the match read, and a sweep's later addition stays");
const storeUrl = pathToFileURL(join(import.meta.dirname, "..", "core", "live-drop.mjs")).href;
const addOne = (i: number) => new Promise<void>((done) => {
  const code = `const m = await import(${JSON.stringify(storeUrl)}); m.recordLiveDrops(${JSON.stringify(drops)}, new Map([[${JSON.stringify(B)}, { runs: [], calls: ["toolu_race${i}"] }]]), new Set([${JSON.stringify(B)}]));`;
  spawn(process.execPath, ["--input-type=module", "-e", code]).on("close", () => done());
});
const cleanUp = (events: string[]) => new Promise<void>((done) => {
  const p = spawn(process.execPath, [join(import.meta.dirname, "..", "scripts", "live-drop.mjs"), B, "done"], { env: process.env });
  p.on("close", () => done());
  p.stdin.end(JSON.stringify({ events }));
});
await Promise.all([0, 1, 2, 3, 4, 5].map(addOne).concat(cleanUp(readLiveDrop(drops, B)?.events ?? [])));
const raced = readLiveDrop(drops, B)?.calls.sort().join();
ok(raced === [0, 1, 2, 3, 4, 5].map((i) => `toolu_race${i}`).join(), `six forgets written during a cleanup all stay (${raced})`);
writeFileSync(join(drops, `${B}.json`), "not json");
ok(readLiveDrop(drops, B)?.events.includes(`${B}.json`) === true, "a record from 1.9.13, or one that does not parse, is read as one more file");
writeFileSync(join(root, "keep.json"), "{}");
live("done", { events: ["../keep.json", `${C}.json`] });
ok(existsSync(join(root, "keep.json")), "done takes only this chat's own file names");
live("done", readLiveDrop(drops, B));
ok(!liveDropDue(drops, B) && readLiveDrop(drops, B) === null, "done deletes every file it read");
recordLiveDrops(drops, preview.drops, new Set([B]));
writeFileSync(join(drops, `${B}.00000000-0000-4000-8000-000000000001.tmp`), "{");
pruneLiveDrops(drops, new Set([B]));
ok(existsSync(join(drops, `${B}.00000000-0000-4000-8000-000000000001.tmp`)), "a running chat keeps a file still being written");
pruneLiveDrops(drops, new Set());
ok(readdirSync(drops).length === 0, "a chat that stopped running loses every file, a half-written one too");
ok(!liveDropDue(drops, B), "a chat that stopped running loses its record at the next sweep");

const listedBefore = readFileSync(config, "utf8");
const NO_PID = 0x7ffffff0;
writeFileSync(join(claudeHome, "sessions", `${NO_PID}.json`), JSON.stringify({ pid: NO_PID, sessionId: A }));
const srv = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "..", "core", "memory-mcp.ts")],
  { env: { ...process.env, MEMHOLE_CLAUDE_PID: String(NO_PID), SHARED_SERVER: "off" }, stdio: ["pipe", "pipe", "ignore"] });
const send = (m: unknown) => srv.stdin.write(JSON.stringify(m) + "\n");
let buf = "";
const answer = new Promise<string>((resolve) => {
  srv.on("exit", () => resolve(""));
  srv.stdout.on("data", (d) => {
    buf += d;
    for (let i; (i = buf.indexOf("\n")) >= 0;) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
      if (m.id === 1) {
        send({ jsonrpc: "2.0", method: "notifications/initialized" });
        send({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_forget", arguments: { preview: true } } });
      }
      if (m.id === 2) resolve(m.result?.content?.[0]?.text ?? "");
    }
  });
});
send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "cascade-test", version: "0" } } });
const timer = setTimeout(() => srv.kill(), 120_000);
const said = await answer;
clearTimeout(timer); srv.kill();
ok(said.includes("Forgetting this whole chat also deletes every copy memhole can find: 9 message(s) and 6 search answer(s) in 4 other chat(s) and 1 note(s). It cannot be undone") && readFileSync(config, "utf8") === listedBefore,
  `the tool server answers a preview with the count and changes no list (${said.slice(0, 120)})`);
const whole = await previewForget(be, projects, root, A, false);
ok(whole.rows.length === 9, `the warning for the whole chat also counts the copy of its early part in E (${cascadeSummary(whole)})`);

const logs: string[] = [];
const run = await cutWaiting(be, projects, false, Date.now(), (s) => logs.push(s));
ok(run.sessions.join() === A, `the chat is cut ${logs.join("").trim()}`);
const texts = (sid: string) => (be.sessionRows(sid) as { id: number }[]).map((r) => be.removalRows([r.id])[0].text);
ok(!texts(B).some((t) => t.includes("autumn fair")) && texts(B).includes("what was the plan"), "the reply in B that copied the cut text leaves the index, and B's other turn stays");
ok(!readFileSync(file(B), "utf8").includes("autumn fair"), "B's file no longer holds the copy");
ok(texts(N).some((t) => t.startsWith("undated:")), "a copy with no time stays, and does not keep B's copy");
ok(texts(E).length === 2, "a short echo and a copy of the kept part stay");
ok(texts(F).includes(FORKED) && readFileSync(file(F), "utf8").includes(FORKED), "a turn a fork also holds stays with the fork");
ok(!existsSync(join(memDir, "plan.md")) && existsSync(join(memDir, "other.md")), "the note that held the copy is deleted, and the other note stays");
ok(readFileSync(join(memDir, "MEMORY.md"), "utf8") === "- [Other](other.md) more\n", "and its line in MEMORY.md goes with it");
ok(readFileSync(file(A), "utf8").includes("lighthouse"), "the kept part of the forgotten chat stays");
ok(texts(O).includes(ORIG) && readFileSync(file(O), "utf8").includes(ORIG), "an older chat the cut part quoted is the original, and stays");
ok(texts(G).some((t) => t.includes("never skip the hooks")), "a later chat that repeats a skill the cut part loaded stays");
ok(texts(G).some((t) => t.startsWith("Built.")) && texts(O).some((t) => t.startsWith("Ready.")), "a sign-off an older chat already wrote is stock text, and a later chat that repeats it stays");

await scrubWaiting(be, projects, Date.now());
const cText = readFileSync(file(C), "utf8");
ok(!cText.includes("autumn fair") && cText.includes("found it"), "the search answer in C is blanked, and the rest of C stays");
ok(!cText.includes("shell copy of the plan"), "an answer the shell command printed is blanked too");
ok(!cText.includes("timeline copy of the plan"), "a timeline that listed the turn is blanked too");
ok(!cText.includes("search copy of the plan") && !cText.includes("printed copy of the plan") && !cText.includes("whole copy of the plan"), "and so is a search that answered by exchange, also as the shell command prints it");
ok(!texts(H).some((t) => t.includes("second drawer")), "a later copy of a note the cut part wrote is removed");
ok(texts(H).some((t) => t.includes("calendar format")), "a later quote of a file another chat read long ago is stock, and stays");
ok(cText.includes(`pid ${a5.id} running`), "another answer in C that holds the row's number with no id label stays");
ok(!(be.sessionRows(C) as { key: string | null }[]).some((r) => r.key === "toolu_zoom") && (be.sessionRows(C) as { key: string | null }[]).some((r) => r.key === "toolu_bash"),
  "the search answer's own row leaves the index, and the other answer's row stays");

const d = new Database(getConfig().dbPath, { readonly: true });
const sent = new Set(d.prepare("SELECT hash FROM sync_out WHERE op = 'del'").pluck().all() as string[]);
const bHash = (d.prepare("SELECT hash FROM sync_tomb WHERE key = 'b2'").get() as { hash: string } | undefined)?.hash;
d.close();
ok(sent.has(a5.hash) && !!bHash && sent.has(bHash), "with sync on, the cut turn and the copy are sent as deletes");

const again = await cutWaiting(be, projects, false, Date.now());
ok(again.sessions.length === 0, "a second run finds nothing to do");

writeFileSync(config, JSON.stringify({ index: INDEX, forget: [{ session: A }, { session: K }] }));
for (const sid of [A, B, E, C, F, O, G, P, K, H, Q]) if (existsSync(file(sid))) utimesSync(file(sid), old, old);
const wholeRun = await forgetWaiting(be, projects, false, Date.now());
ok(texts(P).includes(PARENT) && readFileSync(file(P), "utf8").includes(PARENT), "forgetting a fork leaves the parent's own turn the fork copied");
ok(wholeRun.sessions.includes(A) && !texts(E).some((t) => t.includes("lighthouse")) && texts(E).includes("paint the old blue barn"),
  "the whole-chat delete removes E's copy of the kept part, and E's short echo stays");
ok(!readFileSync(file(E), "utf8").includes("lighthouse"), "E's file no longer holds the copy");

be.close();
rmSync(root, { recursive: true, force: true });
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall cascade checks passed");
