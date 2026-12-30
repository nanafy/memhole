import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const root = mkdtempSync(join(tmpdir(), "ms-hold-"));
process.on("exit", () => { try { rmSync(root, { recursive: true, force: true }); } catch {  } });
const text = (file: string) => { try { return readFileSync(file, "utf8"); } catch { return ""; } };
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG", "MEMHOLE_CLAUDE_PID", "MEMHOLE_INDEX_CHAT", "PLUGIN_DATA", "SHARED_SERVER", "MEMHOLE_SERVER", "MEMORY_SERVER"]) delete process.env[name];
const claude = join(root, "claude"), projects = join(claude, "projects"), proj = join(projects, "C--work"), notes = join(root, "notes");
const config = join(root, "config.json"), index = join(root, "memory.db"), moved = join(root, "moved");
Object.assign(process.env, { MEMHOLE_HOME: root, MEMHOLE_DB: index, MEMHOLE_CONFIG: config, HOME: moved, USERPROFILE: moved, CLAUDE_HOME: claude, CLAUDE_CONFIG_DIR: claude,
  CLAUDE_PROJECTS_DIR: projects, CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"),
  PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db") });
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest, IngestBusyError, acquireIngestLock } = await import("../core/ingest.ts");
const { HELD_DELETE, HELD_SCRUB, HELD_SWEEP, HELD_SYNC, RestoreHold, clearHold, endHold, holdAt, markHold, onHold, readHold, setHold } = await import("../core/restore-hold.ts");
const { ENTRY_ROOT, entryArgs } = await import("../core/entries.mjs");
const { HELD, awaitSweep, requestSweep, runSweeps, sweepPaths, sweepPending, sweepStatus } = await import("../core/sweep-queue.mjs");
const { liveDropDir, recordLiveDrops } = await import("../core/live-drop.mjs");
const { readMemoryStatus } = await import("../core/mem-status-live.mjs");
const { refresh } = await import("../core/refresh.ts");
const { forgetForCaller } = await import("../core/forget-agent.ts");
const { searchTool } = await import("../core/tools.ts");
const { setupTool } = await import("../core/setup.ts");
const { joinInto } = await import("../core/restore-rules.ts");
const { openBackend } = await import("../core/tool-run.ts");
const { EMBED, RERANK, onnxTokenizerPath, onnxWeightPath } = await import("../core/models.ts");

const fast = { pollMs: 10, timeoutMs: 5000 }, none = () => {};
const answers = async (p: ReturnType<typeof sweepPaths>, ...asks: string[]) => (await Promise.all(asks.map((ask) => awaitSweep(ask, p, { timeoutMs: 0 })))).map((r) => r.status).join();
{
  const p = sweepPaths(join(root, "q1.db")), asks = [requestSweep(p, none, "A"), requestSweep(p, none, "B")], seen: unknown[] = [];
  markHold(p.db, true);
  let sweeps = 0, started = 0;
  await runSweeps(p, async () => {
    if (++sweeps === 1) { endHold(p.db, () => started++); return HELD; }
    seen.push(existsSync(p.done), sweepStatus(p)?.state, await answers(p, ...asks));
    return 0;
  }, fast);
  ok(JSON.stringify(seen) === '[false,"indexing","running,running"]' && sweeps === 2 && started === 0 && await answers(p, ...asks) === "done,done" && !sweepPending(p),
    `a held sweep that returns after the hold ended leaves no tick and no answer, and the worker that ran it runs the real sweep, which answers both chats (${JSON.stringify(seen)}, ${sweeps} sweeps)`);
}
{
  const p = sweepPaths(join(root, "q2.db")), ask = requestSweep(p, none), began = Date.now();
  const waiter = awaitSweep(ask, p, { timeoutMs: 6000, pollMs: 1500 });
  markHold(p.db, true);
  let sweeps = 0, marked: boolean | null = null;
  await runSweeps(p, async () => (sweeps++, HELD), fast);
  const stopped = [sweeps, existsSync(p.done), existsSync(p.failed), existsSync(p.worker), sweepPending(p), sweepStatus(p)?.state, await answers(p, ask)].join();
  ok(stopped === "1,false,false,false,true,held,held", `a held sweep ends its worker with the request still waiting, neither done nor failed, and no second sweep starts under the mark (${stopped})`);
  endHold(p.db, () => { marked = existsSync(p.held); void runSweeps(p, async () => 0, fast); });
  const got = (await waiter).status, took = Date.now() - began;
  ok(got === "done" && took < 4000 && marked === false, `the end of a hold takes the mark away and then asks for the sweep, so one who waited since before the hold is answered by it (${got} after ${took} ms, mark there at the ask: ${marked})`);
}

const A = "aaaaaaaa-1111-4111-8111-111111111111", B = "bbbbbbbb-2222-4222-8222-222222222222";
let n = 0;
const ev = (sid: string, type: string, content: unknown) => JSON.stringify({ type, uuid: `u${++n}`, sessionId: sid, timestamp: `2026-08-01T10:${String(n).padStart(2, "0")}:00.000Z`, message: { role: type, content } }) + "\n";
for (const d of [join(proj, "memory"), notes, moved, join(claude, "sessions")]) mkdirSync(d, { recursive: true });
writeFileSync(join(proj, `${A}.jsonl`), ev(A, "user", "walrus secret of chat A") + ev(A, "assistant", [{ type: "text", text: "an answer" }, { type: "tool_use", id: "t", name: "Read", input: {} }]) +
  ev(A, "user", [{ type: "tool_result", tool_use_id: "t", content: "file body" }]) + ev(A, "user", "a part about otters") + ev(A, "user", "a part about eels") + ev(A, "user", "a part about newts"));
writeFileSync(join(proj, `${B}.jsonl`), ev(B, "user", "first heron turn") + ev(B, "user", "second heron turn") + ev(B, "user", "third heron turn") + ev(B, "user", "fourth heron turn"));
writeFileSync(join(proj, "memory", "note.md"), "---\nname: note\n---\n\nA note Claude kept about herons.\n");
writeFileSync(join(notes, "own.md"), "A note of the person's own about tides.\n");
const settings = (keepToolDays?: number) => writeFileSync(config, JSON.stringify({ index: { folders: [notes], gpu: "off", ...(keepToolDays ? { keepToolDays } : {}) } }));
settings();
const quiet = { log: () => {} };
await runIngest(quiet);

const open = (write = false) => { const db = new Database(index, { readonly: !write }); sqliteVec.load(db); return db; };
const sql = <T,>(run: (db: InstanceType<typeof Database>) => T, write = false): T => { const db = open(write); try { return run(db); } finally { db.close(); } };
const count = (where: string) => sql((db) => db.prepare(`SELECT COUNT(*) FROM docs WHERE ${where}`).pluck().get() as number);
const state = () => sql((db) => JSON.stringify([
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").pluck().all() as string[]).map((t) => [t, db.prepare(`SELECT COUNT(*) FROM "${t}"`).pluck().get()]),
  ...["meta ORDER BY key", "sync_out", "sync_scrub"].map((t) => db.prepare(`SELECT * FROM ${t}`).all()),
]));

const fileA = join(proj, `${A}.jsonl`);
rmSync(join(proj, `${B}.jsonl`)); rmSync(join(proj, "memory"), { recursive: true }); rmSync(join(notes, "own.md"));
settings(1);
const mark = { folder: "desktop-1a2b3c4d", list: 3, host: "DESKTOP", hash: "ab".repeat(32), rules: { hidden: ["h1"], forget: [{ session: "s" }] } };
sql((db) => {
  db.prepare("INSERT INTO meta(key, value) VALUES ('sync_machine', 'm1')").run();
  db.prepare("INSERT INTO sync_scrub(key, file) VALUES ('k', '/old/machine/chat.jsonl')").run();
  ok(readHold(db) === null && !clearHold(db), "an index nobody restored has no hold, and clearing none says so");
}, true);
writeFileSync(index + ".lock", `pid ${spawnSync(process.execPath, ["-e", ""]).pid}`);
const early = state();
const late = await runIngest({ log: (s) => { if (s.includes("cleared a lock file")) sql((db) => setHold(db, { ...mark, list: 2 }), true); } }).catch((e) => e);
ok(late instanceof RestoreHold && sql((db) => { clearHold(db); const same = state() === early; setHold(db, { ...mark, list: 2 }); setHold(db, mark); return same; }, true), "a hold set while the sweep takes the index lock stops it: the mark is read under the lock");
ok(JSON.stringify(holdAt(index)) === JSON.stringify(mark) && count("1") > 0 && sql((db) => db.prepare("SELECT COUNT(*) FROM meta WHERE key = 'restore_hold'").pluck().get()) === 1,
  "the mark is one row that names the backup and holds its rules, and a second mark replaces the first, as on a backup taken under a hold");
const older = (value: string) => sql((db) => { db.prepare("UPDATE meta SET value = ? WHERE key = 'restore_hold'").run(value); const hold = readHold(db); setHold(db, mark); return JSON.stringify(hold); }, true);
ok(older('{"folder":"f","list":1,"host":"h"}') === '{"folder":"f","list":1,"host":"h","hash":""}' && older('{"folder":"f","list":1,"host":"h","hash":"x","rules":[1]}') === '{"folder":"f","list":1,"host":"h","hash":"x"}' && older("not json") === '{"folder":"","list":0,"host":"","hash":""}',
  "a mark from before the list's hash and the rules reads with no hash and no rules, as does one whose rules are no object, and one that does not parse names nothing");
ok(count("source = 'memory'") === 2 && count("kind = 'tool'") === 1, "the index holds two notes and a tool row that this machine's sweep would delete");

const before = state();
const thrown = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e as Error; } };
const full = await thrown(() => runIngest(quiet)), some = await thrown(() => runIngest({ ...quiet, chats: [A] }));
ok(full instanceof RestoreHold && some instanceof RestoreHold && state() === before, "a full sweep and a sweep of one chat throw RestoreHold and change no row");
const lock = acquireIngestLock(index, () => {});
ok(await thrown(() => runIngest(quiet)) instanceof IngestBusyError, "the mark is read under the index lock: while another job holds it, a sweep is busy and reads nothing");
lock();
ok(await thrown(() => runIngest(quiet)) instanceof RestoreHold, "a held sweep freed the index lock");
ok(!onHold(join(root, "none.db")) && !onHold(root) && !existsSync(join(root, "none.db")), "no index, or one that cannot be read, counts as not held and none is made");
const run = (args: string[], env = process.env) => new Promise<{ code: number | null; out: string }>((resolve) => {
  const child = spawn(process.execPath, args, { cwd: ENTRY_ROOT, env, windowsHide: true });
  let out = "";
  child.stdout.on("data", (d) => { out += d; }); child.stderr.on("data", (d) => { out += d; });
  child.on("exit", (code) => resolve({ code, out }));
});
const sweep = (env = process.env) => run(entryArgs("ingest"), env);
const runs = await Promise.all([sweep(), sweep()]);
ok(runs.some((r) => r.code === HELD) && runs.every((r) => (r.code === HELD && r.out.trim() === HELD_SWEEP) || (r.code === 75 && !r.out.includes("restored"))) && state() === before,
  `two sweeps at once each exit 79 with only the hold's line, or 75 while the other holds the lock (${runs.map((r) => `${r.code}: ${r.out.trim().slice(0, 80)}`).join(" | ")})`);
const stub = join(root, "stub.db");
const made = new Database(stub);
made.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)"); setHold(made, mark);
made.prepare("UPDATE meta SET value = 'not json'").run(); made.close();
const lone = await sweep({ ...process.env, MEMHOLE_DB: stub });
const after = new Database(stub, { readonly: true });
ok(lone.code === HELD && lone.out.trim() === HELD_SWEEP && after.prepare("SELECT group_concat(name) FROM sqlite_master WHERE type = 'table'").pluck().get() === "meta" && after.pragma("journal_mode", { simple: true }) === "delete" && !existsSync(stub + ".bak"),
  `a mark that does not parse holds too, and the sweep stops before anything opens the file for writing (${lone.code}: ${lone.out.trim().slice(0, 120)})`);
after.close();

const paths = sweepPaths(index);
const asked = () => text(paths.request);
const footer = () => readMemoryStatus(paths)?.text, HOLD = "mem: on hold after a restore";
rmSync(paths.held);
const answer = JSON.parse(await refresh(() => 0, { db: index, timeoutMs: 1000 }));
ok(answer.status === "held" && answer.note === HELD_SWEEP && answer.new_rows === 0 && asked() === "" && footer() === HOLD && !existsSync(paths.done), `memory_refresh answers held with the hold's line, asks for no sweep and leaves the footer on hold (${answer.status}, ${footer()})`);
const dist = join(ENTRY_ROOT, "dist", "memhole.mjs");
const memhole = (...args: string[]) => spawnSync(process.execPath, [dist, ...args], { cwd: root, env: process.env, encoding: "utf8" });
rmSync(paths.held);
const typed = memhole("index");
ok(typed.status === 0 && typed.stdout.trim() === HELD_SWEEP && asked() === "" && footer() === HOLD, `the built memhole index prints the hold's line, not "indexing new chats", asks for no sweep and leaves the footer on hold (${typed.status}: ${(typed.stdout + typed.stderr).trim().slice(0, 120)})`);

const added = memhole("folders", "add", moved), saved = setupTool({ gpu: "off" }) as { note?: string };
ok(added.stdout.includes(`Added ${moved}. ${HELD_SWEEP}`) && !added.stdout.includes("memory_refresh") && saved.note === `saved. ${HELD_SWEEP}`, `memhole folders add and memory_setup say the hold where they offered a sweep (${saved.note})`);
writeFileSync(config, JSON.stringify({ ...JSON.parse(text(config)), syncServer: "http://127.0.0.1:9", sync: { machine: "m1", vault: "v1", index } }));
writeFileSync(join(root, "sync.token"), "t");
const bound = text(config);
const syncs = [["sync"], ["sync", "--repull"], ["sync", "login", "http://127.0.0.1:9", "--token", "x"], ["sync", "logout"]].map((args) => memhole(...args));
rmSync(paths.held);
const asJson = memhole("sync", "--json");
ok(syncs.every((r) => r.status === 0 && r.stdout.trim() === HELD_SYNC) && asJson.status === 0 && footer() === HOLD && JSON.parse(asJson.stdout || "{}").restore_hold === HELD_SYNC && text(config) === bound && text(join(root, "sync.token")) === "t" && state() === before,
  `memhole sync, --repull, --json, login and logout end 0 with the hold's line and change no setting, token or row (${syncs.map((r) => `${r.status}: ${(r.stdout + r.stderr).trim().slice(0, 60)}`).join(" | ")})`);
settings(1);

for (const [id, dtype, rev] of [[EMBED.onnxId, EMBED.onnxDtype, EMBED.revision], [RERANK.onnxId, "q8", RERANK.revision]] as const) {
  for (const f of [onnxWeightPath(join(root, "models", "onnx"), id, dtype, rev), onnxTokenizerPath(join(root, "models", "onnx"), id, rev)]) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, ""); }
}
writeFileSync(join(claude, "sessions", "101.json"), JSON.stringify({ pid: 101, sessionId: A }));
const be = openBackend();
const found = async (query = "walrus", said = "walrus secret") => JSON.stringify(await searchTool(be, { query, k: 20, rerank: false, depth: "normal" }, {}, fakeEncoder)).includes(said);
const hides = sql((db) => db.prepare("SELECT hash FROM docs WHERE text LIKE '%fourth heron%'").pluck().get() as string), shows = [await found(), await found("heron", "fourth heron turn")];
joinInto({ hidden: [hides] });
ok(shows.every(Boolean) && !(await found("heron", "fourth heron turn")) && await found("heron", "third heron turn"), "a turn that the backup's rules hide leaves the search of the restored index, and its chat's other turns stay");
const server = spawn(process.execPath, [dist, "mcp"], { cwd: root, env: { ...process.env, MEMHOLE_CLAUDE_PID: "101" }, stdio: ["pipe", "pipe", "ignore"] });
const waiting = new Map<number, (msg: any) => void>();
createInterface({ input: server.stdout }).on("line", (line) => { try { const msg = JSON.parse(line); waiting.get(msg.id)?.(msg); } catch {  } });
server.on("exit", () => { for (const give of waiting.values()) give(null); });
const request = (method: string, params: object, id = waiting.size + 1) => new Promise<any>((resolve) => {
  waiting.set(id, resolve); setTimeout(() => resolve(null), 120_000).unref();
  server.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
});
await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "restore-hold-test", version: "0" } });
server.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
const last = () => asked().trim().split("\n").at(-1), busy = footer();
for (let i = 0; i < 1800 && !(last() && (text(paths.log).includes(HELD_SWEEP) || existsSync(paths.done) || existsSync(paths.failed)) && !existsSync(paths.worker)); i++) await delay(100);
ok(busy === HOLD && footer() === HOLD && asked().trim().split("\n").length === 1 && !existsSync(paths.done) && sweepPending(paths) && text(paths.log).trim() === HELD_SWEEP && !existsSync(paths.failed) && !existsSync(paths.full) && state() === before,
  `the server's start asked the queue once, and its sweep printed the hold's line, left the request waiting, changed nothing and left no tick, during it or after (${text(paths.log).trim().slice(0, 120) || "no log"})`);
rmSync(paths.held);
recordLiveDrops(liveDropDir(), new Map([[B, { runs: [], calls: [], texts: ["gone"] }]]), new Set([B]));
const wait = (...chat: string[]) => run([join(ENTRY_ROOT, "scripts", "request-sweep.mjs"), "--wait", "--timeout", "120", ...chat]);
const first = wait("--chat", A);
for (let i = 0; i < 200 && !existsSync(paths.worker); i++) await delay(10);
const waited = [await wait("--chat", B), await first];
ok(waited.every((r) => r.code === 0) && waited[0].out === '{"drop":true,"held":true}' && waited[1].out === '{"held":true}' && footer() === HOLD && state() === before, `two overlapping waits for a sweep are both told that the index is on hold, which the mod shows in place of its tick, and the one with text to drop is told that too (${waited.map((r) => `${r.code}: ${r.out}`).join(" | ")})`);
const idle = async () => { for (let i = 0; i < 600 && (existsSync(paths.worker) || (!existsSync(paths.held) && text(paths.done) !== last())); i++) await delay(100); };
await idle();

const idOf = (word: string) => sql((db) => db.prepare("SELECT id FROM docs WHERE text LIKE ?").pluck().get(`%${word}%`) as number | undefined);
const left = (sid: string) => count(`session_id = '${sid}'`);
writeFileSync(join(claude, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: A }));
const waits = memhole("rm", String(idOf("eels")), "--yes"), waitsJson = JSON.parse(memhole("rm", String(idOf("newts")), "--yes", "--json").stdout || "{}");
ok(waits.status === 0 && /Removed 1 turn/.test(waits.stdout) && waits.stdout.includes("its text there stays while the index is on hold") && waits.stdout.includes("1 session file(s) keep the text: ") && waits.stdout.trim().endsWith(HELD_SCRUB) && !waits.stdout.includes("closes") &&
  waitsJson.restore_hold === HELD_SCRUB && waitsJson.waiting?.length === 1 && idOf("eels") === undefined && idOf("newts") === undefined && text(fileA).includes("eels") && text(fileA).includes("newts"),
  `memhole rm of a turn of an open chat removes the row, and says that the text stays in its file under the hold (${waits.status}: ${waits.stderr.trim().slice(0, 120)})`);
const shut = memhole("rm", String(idOf("first heron")), "--yes"), shutJson = JSON.parse(memhole("rm", String(idOf("second heron")), "--yes", "--json").stdout || "{}");
ok(shut.status === 0 && !shut.stdout.includes("on hold") && !("restore_hold" in shutJson) && shutJson.removed?.length === 1 && left(B) === 2, "memhole rm of a turn that waits on no file is done whole, and names no hold");
sql((db) => db.prepare("UPDATE docs SET agent = 'codex' WHERE id = ?").run(idOf("fourth heron")), true);
const alone = memhole("rm", String(idOf("fourth heron")), "--yes", "--codex-index-only");
ok(alone.status === 0 && alone.stdout.includes("is sent to peers once the hold after a restore has ended") && !alone.stdout.includes("when sync is configured") && sql((db) => db.prepare("SELECT COUNT(*) FROM sync_out WHERE op = 'del' AND sent = 0").pluck().get() as number) > 0 && left(B) === 1,
  `memhole rm of a turn it removes from the index alone says that peers get the delete after the hold, and the outbox holds it unsent (${alone.status}: ${(alone.stdout + alone.stderr).trim().slice(-160)})`);
const call = async (args: object) => String((await request("tools/call", { name: "memory_forget", arguments: args }))?.result?.content?.[0]?.text);
const list = await call({ about: ["otters"] }), part = list.match(/^- (\S+)/m)?.[1] ?? "";
const would = await call({ parts: [part], preview: true }), there = idOf("otters"), cut = await call({ parts: [part] });
ok(!list.includes("on hold") && would.startsWith("Nothing was forgotten yet.") && would.includes(` ${HELD_SCRUB} It cannot`) && there !== undefined && cut.startsWith("Deleted 1 part(s)") && cut.includes(`after this turn. ${HELD_SCRUB}`) && !cut.includes("closes") && idOf("otters") === undefined && text(fileA).includes("otters"),
  `a forget of one part deletes its rows at once, and its preview and its reply say that the text stays in the chat's file (${cut.slice(0, 80)})`);
const dropped = await wait("--chat", A);
await idle();
ok(dropped.code === 0 && dropped.out === '{"drop":true,"held":true}', `after a forget of one part the wait tells the mod to drop it from the chat's live memory, and that the index is on hold (${dropped.code}: ${dropped.out})`);
const whole = await call({ preview: true }), gone = await call({});
ok(whole.startsWith("Nothing was forgotten yet. Forgetting this whole chat also deletes every copy memhole can find, once the hold after a restore has ended: ") && whole.includes(`. ${HELD_DELETE} It cannot be undone.`) && gone.startsWith("This chat is forgotten") && gone.includes(` ${HELD_DELETE} This chat is sealed`) && !gone.includes("a sweep deletes"), `memory_forget of a Claude Code chat, and its preview, say that files and copies stay until the hold ends (${gone.slice(0, 80)})`);
ok(!(await found()) && await thrown(() => runIngest(quiet)) instanceof RestoreHold && !(await found()) && left(A) > 0 && existsSync(fileA), "the forgotten chat is out of search before and after a held sweep, and its rows and its file stay");
let sweeps = 0;
const other = (chat: string, args: object = {}, agent: "pi" | "agy" = "pi") => forgetForCaller({ agent, chat, root: chat }, args, { sweep: () => { sweeps++; } });
const shown = await found("heron", "third heron turn"), seen = await other(B, { preview: true }), parts = await other(B, { about: ["heron"] }), refused = await other("no id"), pi = await other(B);
ok(shown && pi.includes(` Its ${left(B)} row(s) stay in the index, hidden from search. ${HELD_DELETE} `) && !pi.includes("sweep that starts now") && sweeps === 1 && left(B) === 1 && !(await found("heron", "third heron turn")),
  `memory_forget of another agent's chat asks for its sweep, which is held, and says that its rows stay, hidden, which the index and the search confirm (${pi.slice(0, 200)})`);
ok(seen.startsWith(`Nothing was forgotten yet. Forgetting this whole chat hides its 1 row(s) from search. ${HELD_DELETE} Then a sweep takes them out of memhole's index and also deletes every copy`) && !parts.includes("on hold") && refused.startsWith("Nothing was forgotten:") && !refused.includes("on hold"),
  `its preview says that the rows are hidden and go after the hold, and a list of parts or a refusal, which promise no sweep, say nothing of it (${seen.slice(0, 200)})`);
const PI2 = "dddddddd-4444-4444-8444-444444444444", agy = [await other(PI2, { preview: true }, "agy"), await other(PI2, {}, "agy")];
ok(agy.every((said) => said.includes(`${HELD_DELETE} `) && said.includes(" agy's own copy of the chat stays for as long.") && !said.includes("five minutes")) && agy[1].startsWith("This chat is forgotten") && sweeps === 2, `a forget of an Antigravity chat and its preview say that agy's own copy stays too (${agy[1].slice(0, 300)})`);

const asks = last() ?? "", answered = await answers(paths, asks), outbox = sql((db) => db.prepare("SELECT COUNT(*) FROM sync_out").pluck().get() as number);
sql((db) => clearHold(db), true);
const PI = "cccccccc-3333-4333-8333-333333333333";
ok(!(await other(PI)).includes("on hold") && (await other(PI, { preview: true }, "agy")).includes("five minutes") && sweeps === 3 && !(await call({})).includes("on hold") && !memhole("sync", "logout").stdout.includes("on hold"), "with the mark gone no forget and no sync names a hold");
const folderFile = `${index}.backup-folder`, plainForget = await call({});
writeFileSync(folderFile, JSON.stringify("X:/drive"));
const named = await call({}), previewed = await call({ preview: true });
rmSync(folderFile);
ok(plainForget.startsWith("This chat is forgotten") && !plainForget.includes("backups of this index") && named.startsWith("This chat is forgotten") && named.includes("\nThe backups of this index can keep the removed text for 7 days") && !previewed.includes("backups of this index"), `memory_forget in Claude Code says what the backups keep, and a preview does not (${named.slice(-220)})`);
sql((db) => setHold(db, mark), true);
server.kill();
await new Promise((resolve) => server.once("exit", resolve));
const cleared = sql((db) => clearHold(db), true), ended = (await awaitSweep(endHold(index), paths, { timeoutMs: 180_000 })).status, tick = footer();
ok(cleared && answered === "held" && ended === "done" && await answers(paths, asks) === "done" && !!tick?.startsWith("mem \u2713") && holdAt(index) === null && count("source = 'memory'") === 0 && count("kind = 'tool'") === 0 && sql((db) => db.prepare("SELECT COUNT(*) FROM sync_out").pluck().get() as number) > outbox,
  `the end of the hold starts the sweep that the requests waited for: it brings the tick, deletes both notes and the aged tool row and queues their deletes (${answered} -> ${ended}, ${tick})`);
sql((db) => setHold(db, mark), true);
const again = JSON.parse(await refresh(() => 0, { db: index, timeoutMs: 1000 }));
ok(again.status === "held" && footer() === HOLD, `a hold that starts after a sweep takes the old tick out of the footer (${tick} -> ${footer()})`);
sql((db) => clearHold(db), true);
const real = requestSweep(paths);
for (let i = 0; i < 1800 && text(paths.done) !== real; i++) await delay(100);
await idle();
ok(!existsSync(paths.held) && !!footer()?.startsWith("mem \u2713") && (markHold(index, true), footer() === HOLD) && (markHold(index, false), !!footer()?.startsWith("mem \u2713")), `a hold that was cleared with no word ends at the next sweep, which brings the tick, and the mark hides a tick without undoing it (${footer()})`);
be.close();
await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
