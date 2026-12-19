import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const root = mkdtempSync(join(tmpdir(), "ms-forget-agent-"));
const hermes = join(root, "hermes");
for (const [k, v] of Object.entries({ MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db"), HERMES_HOME: hermes,
  CLAUDE_HOME: join(root, "claude"), CLAUDE_PROJECTS_DIR: join(root, "claude", "projects"), CLAUDE_CONFIG_DIR: join(root, "claude"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"),
  CODEX_HOME: join(root, "codex"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db") })) process.env[k] = v;
for (const k of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "PLUGIN_DATA"]) delete process.env[k];
writeFileSync(join(root, "config.json"), "{}");

const P = "20261218_100000_aaaaaa", C = "20261218_110000_bbbbbb", X = "20261218_120000_cccccc", Y = "20261218_130000_dddddd";
const D = "20261218_111000_eeeeee", B = "20261218_112000_ffffff";
mkdirSync(hermes, { recursive: true });
const state = new Database(join(hermes, "state.db"));
state.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, started_at REAL, parent_session_id TEXT, end_reason TEXT, ended_at REAL, model_config TEXT, session_key TEXT);
  CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_call_id TEXT, tool_calls TEXT, tool_name TEXT, timestamp REAL, active INTEGER DEFAULT 1);`);
state.prepare(`INSERT INTO sessions VALUES (?, 'cli', 100, NULL, 'compression', 150, NULL, 'k1'), (?, 'cli', 200, ?, NULL, NULL, NULL, 'k1'),
  (?, 'cli', 300, NULL, 'new_session', 350, NULL, 'k2'), (?, 'cli', 400, ?, NULL, NULL, '{"_reset_from":"${X}"}', 'k2'),
  (?, 'tool', 220, ?, NULL, NULL, '{"_delegate_from":"${C}"}', 'k3'), (?, 'cli', 230, ?, NULL, NULL, '{"_branched_from":"${C}"}', 'k4')`).run(P, C, P, X, Y, X, D, C, B, C);
state.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'user', 'p', 110), (?, 'user', 'c', 210), (?, 'user', 'x', 310), (?, 'user', 'y', 410), (?, 'user', 'd', 221), (?, 'user', 'b', 231)").run(P, C, X, Y, D, B);
state.close();

const { hermesChat } = await import("../core/readers/hermes.ts");
ok(JSON.stringify(hermesChat(hermes, C)) === JSON.stringify({ sessions: [P, C, D], open: true }), "a Hermes chat is every session compression joined and every task it delegated, and it is open");
ok(JSON.stringify(hermesChat(hermes, P)) === JSON.stringify({ sessions: [P, C, D], open: true }), "an id from before the compression names the same chat");
ok(JSON.stringify(hermesChat(hermes, D)) === JSON.stringify({ sessions: [P, C, D], open: true }), "a delegated task names the chat it works for");
ok(JSON.stringify(hermesChat(hermes, B)) === JSON.stringify({ sessions: [B], open: true }), "a /branch is a chat of its own");
ok(JSON.stringify(hermesChat(hermes, X)) === JSON.stringify({ sessions: [X], open: false }), "a chat left with /new is its own and has ended");
ok(hermesChat(hermes, "20261218_999999_eeeeee") === undefined, "a session state.db does not hold is unknown");

const { makeBackend } = await import("../core/backend.ts");
const be = makeBackend();
const R = "019b3a1c-0000-7d40-9c1e-0a1b2c3d4e5f", T = "019b3a1c-2b6f-7d40-9c1e-0a1b2c3d4e5f", O = "019b3a1c-9999-7d40-9c1e-0a1b2c3d4e5f";
const S = "019b3a1c-5555-7d40-9c1e-0a1b2c3d4e5f", F = "019b3a1c-ffff-7d40-9c1e-0a1b2c3d4e5f";
const rollouts = join(root, "codex", "sessions", "2026", "12", "18");
mkdirSync(rollouts, { recursive: true });
for (const [id, session, fork] of [[R, R, null], [T, R, R], [S, R, R], [F, F, R], [O, O, null]] as const)
  writeFileSync(join(rollouts, `rollout-2026-12-18T10-00-00-${id}.jsonl`), JSON.stringify({ timestamp: "2026-12-18T10:00:00.000Z", type: "session_meta", payload: { id, session_id: session, forked_from_id: fork } }) + "\n");
let n = 0;
const row = (session: string, agent: string) => ({ source: "transcript", project: "p", session_id: session, role: "user", ts: `2026-12-18T10:${String(++n).padStart(2, "0")}:00.000Z`, path: "x", text: `turn ${n} of ${session}`, hash: `h${n}`, kind: "conversation", agent, tool: null, key: null });
const rows = [row(P, "hermes"), row(C, "hermes"), row(X, "hermes"), row(Y, "hermes"), row(D, "hermes"), row(B, "hermes"), row(R, "codex"), row(T, "codex"), row(O, "codex"), row(S, "codex"), row(F, "codex")];
be.writeRows(rows, rows.map((r) => [r.text]), rows.map((r) => Array.from(fakeEmbed(r.text))));
const count = (s: string) => be.sessionRows(s).length;

const { forgetForCaller: forgetCaller } = await import("../core/forget-agent.ts");
const { forgetOthers } = await import("../core/forget-sweep.ts");
let asked = 0;
const forgetForCaller = (c: Parameters<typeof forgetCaller>[0], a: Parameters<typeof forgetCaller>[1], tool?: string) => forgetCaller(c, a, { sweep: () => { asked++; }, ...(tool ? { tool } : {}) });
const sweep = () => forgetOthers(be, () => {});
const listed = () => JSON.parse(readFileSync(join(root, "config.json"), "utf8")).forget.map((e: any) => [e.session, e.agent, e.scope]);
const threadParts = await forgetForCaller({ agent: "codex", chat: T, root: R }, { about: [R, T, S] });
ok(/3 part/.test(threadParts) && !threadParts.includes(O), "a subagent can list the root and its other threads by topic");
const preview = await forgetForCaller({ agent: "hermes", chat: C, root: C }, { preview: true });
ok(/Nothing was forgotten yet.*its 3 row\(s\)/.test(preview) && count(P) === 1 && count(C) === 1 && readFileSync(join(root, "config.json"), "utf8") === "{}", "the preview counts the chat's rows and changes nothing");
const lagging = await forgetForCaller({ agent: "hermes", chat: X, root: X }, {});
ok(/has ended/.test(lagging) && count(X) === 1 && readFileSync(join(root, "config.json"), "utf8") === "{}", "a call that still names the chat Hermes left forgets nothing");
const done = await forgetForCaller({ agent: "hermes", chat: D, root: D }, {});
ok(/This chat is forgotten.*3 row\(s\).*state\.db/.test(done) && asked === 1 && JSON.stringify(listed()) === JSON.stringify([[P, "hermes", "index"], [C, "hermes", "index"], [D, "hermes", "index"]]),
  "a delegated task's forget lists the whole Hermes chat with the index-only promise, asks for a sweep, and says Hermes keeps its copy");
await sweep();
ok(count(P) === 0 && count(C) === 0 && count(D) === 0, "the sweep takes the whole Hermes chat out of the index");
ok(count(X) === 1 && count(Y) === 1 && count(B) === 1, "the chats before and after a /new, and a /branch, stay");
const old = join(root, "hermes-old");
mkdirSync(old, { recursive: true });
const oldDb = new Database(join(old, "state.db"));
oldDb.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT); CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, timestamp REAL);");
oldDb.prepare("INSERT INTO sessions VALUES (?, 'cli')").run(P);
oldDb.close();
ok(JSON.stringify(hermesChat(old, P)) === JSON.stringify({ sessions: [P], open: true }), "a state.db with no parent column names the session alone");

await forgetForCaller({ agent: "codex", chat: T, root: T }, {});
await sweep();
ok(count(R) === 0 && count(T) === 0 && count(S) === 0, "a Codex subagent's forget takes the chat its header names, itself and every other subagent of it");
ok(count(O) === 1 && count(F) === 1, "another chat, and a user's fork of this one, stay");
const Q = "019b3a1c-1212-7d40-9c1e-0a1b2c3d4e5f", W = "019b3a1c-3434-7d40-9c1e-0a1b2c3d4e5f";
writeFileSync(join(rollouts, `rollout-2026-12-18T12-00-00-${Q}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id: Q, session_id: Q } }) + "\n");
writeFileSync(join(rollouts, `rollout-2026-12-18T12-01-00-${W}.jsonl`), JSON.stringify({ type: "session_meta", payload: { id: W } }) + "\n");
const bad = join(rollouts, "rollout-2026-12-18T12-02-00-019b3a1c-5656-7d40-9c1e-0a1b2c3d4e5f.jsonl.zst");
writeFileSync(bad, "not zstd");
const { chatOf } = await import("../core/forget-agent.ts");
const refused = await chatOf({ agent: "codex", chat: W, root: Q });
ok("error" in refused && /could not read/.test(refused.error), "a Codex rollout that cannot be read stops the forget, since it could be a thread of the chat");
rmSync(bad);
const named = await chatOf({ agent: "codex", chat: W, root: Q });
ok("sessions" in named && JSON.stringify(named.sessions) === JSON.stringify([Q, W]), "a thread whose header names no chat takes the root the call named");
ok("error" in await chatOf({ agent: "agy", chat: "20261218_205925_864c04", root: "20261218_205925_864c04" }), "an agy chat id must be a UUID");

const A = "0b0c0d0e-1111-4222-8333-944455556666";
const agyPlain = await forgetForCaller({ agent: "agy", chat: A, root: A }, {});
ok(/not sealed/.test(agyPlain) && /deletes agy's own copy/.test(agyPlain) && !existsSync("sealed") && listed().some((e: string[]) => e[0] === A && e[2] === "agent"),
  "an agy forget promises agy's own files, and with no plugin claims no seal and writes none");
process.env.PLUGIN_DATA = join(root, "agy-data");
const A2 = "0b0c0d0e-2222-4222-8333-944455556666";
const agySealed = await forgetForCaller({ agent: "agy", chat: A2, root: A2 }, {});
ok(/This chat is sealed/.test(agySealed) && existsSync(join(root, "agy-data", "sealed", A2)), "with the plugin's data folder, the agy chat is sealed");
delete process.env.PLUGIN_DATA;

const OA = "ses_aaaaaaaaaaaa0000000000000A", OB = "ses_bbbbbbbbbbbb0000000000000B", OF = "ses_ffffffffffff0000000000000F";
const PI = "01a28bed-633e-75b8-9b62-99cc138aa84d";
const oc = new Database(join(root, "opencode.db"));
oc.exec(`CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, time_created INTEGER, directory TEXT);
  CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT, time_created INTEGER, data TEXT);
  CREATE TABLE part (id TEXT PRIMARY KEY, session_id TEXT, message_id TEXT, time_created INTEGER, time_updated INTEGER, data TEXT);`);
oc.prepare("INSERT INTO session (id, parent_id) VALUES (?, NULL), (?, ?), (?, NULL)").run(OA, OB, OA, OF);
const sibling = "ses_sibling0000000000000001", orphan = "ses_orphan00000000000000002";
oc.prepare("INSERT INTO session (id, parent_id) VALUES (?, ?), (?, 'missing')").run(sibling, OA, orphan);
oc.close();
const { opencodeChat } = await import("../core/readers/opencode.ts");
ok(JSON.stringify(opencodeChat(join(root, "opencode.db"), OB)) === JSON.stringify([OA, OB, sibling]), "an opencode subagent's chat runs up to the chat it works for");
ok(JSON.stringify(opencodeChat(join(root, "opencode.db"), OF)) === JSON.stringify([OF]) && opencodeChat(join(root, "opencode.db"), "ses_unknown000000000000") === undefined,
  "a fork is a chat of its own, and a session opencode does not hold is unknown");
ok(!opencodeChat(join(root, "opencode.db"), orphan), "a broken parent link cannot identify the chat");
const added = [row(sibling, "opencode"), row(OA, "opencode"), row(OB, "opencode"), row(OF, "opencode"), row(PI, "pi")];
be.writeRows(added, added.map((r) => [r.text]), added.map((r) => Array.from(fakeEmbed(r.text))));
const ocPreview = await forgetForCaller({ agent: "opencode", chat: OB, root: OB }, { preview: true }, "memhole_forget");
ok(/its 3 row\(s\).*call memhole_forget again/.test(ocPreview) && count(OA) === 1, `the add-on's preview counts the chat and names the add-on's tool (${ocPreview.slice(0, 90)})`);
ok(/does not hold this session/.test(await forgetForCaller({ agent: "opencode", chat: "ses_unknown000000000000", root: "ses_unknown000000000000" }, {})),
  "a session opencode's database does not hold forgets nothing");
const ocDone = await forgetForCaller({ agent: "opencode", chat: OB, root: OB }, {});
await sweep();
ok(/opencode keeps its own copy.*opencode add-on refuses/.test(ocDone) && count(OA) === 0 && count(OB) === 0 && count(sibling) === 0 && count(OF) === 1, "an opencode subagent's forget takes the chat it works for and itself, and not the fork");
const piDone = await forgetForCaller({ agent: "pi", chat: PI, root: PI }, {});
await sweep();
ok(/pi keeps its own copy/.test(piDone) && count(PI) === 0, "a pi chat leaves the index, and pi keeps its copy");

const { currentGate } = await import("../core/visibility.ts");
const { syncScope, syncs } = await import("../core/sync-rows.ts");
const { writeUserConfig } = await import("../core/user-config.mjs");
const oldRow = be.sessionDocs(O)[0], late = row(O, "codex");
writeUserConfig({ partCuts: { [O]: [oldRow.hash, late.hash] } });
ok(!currentGate(be, true)!.visible([oldRow.id]).has(oldRow.id), "an old index cannot show a forgotten part even in private mode");
ok(!syncs(oldRow, syncScope()) && syncs({ ...oldRow, session_id: F }, syncScope()), "an old index can offer the fork's copy but never the cut");
const put = { op: "put" as const, machine: "other", hash: late.hash, key: null };
be.applyPulled([{ ...put, row: late }, { ...put, row: { ...late, session_id: F } }], 1);
ok(count(O) === 1 && count(F) === 2, "a late pull skips the cut so the fork can keep the same turn");

const { handleHook, journalPath } = await import("../scripts/codex-hook.mjs");
process.env.MEMORY_CODEX_HOOK_TEST = "1";
const pathOf = (id: string) => join(rollouts, "rollout-2026-12-18T10-00-00-" + id + ".jsonl");
const primary = { agent: "codex", root: O, chat: O } as const;
const hookFor = (id: string, event: string) => handleHook({ session_id: id, cwd: root, transcript_path: pathOf(id), hook_event_name: event });
const offer = async (chat: string) => (await forgetForCaller({ ...primary, chat, root: chat }, { preview: true })).match(/deleteAfterClose: ([a-f0-9]{16})/)?.[1];
const noHooks = await offer(O);
hookFor(O, "UserPromptSubmit");
hookFor(F, "UserPromptSubmit");
const code = await offer(O);
ok(!noHooks && !!code && !await offer(R), "only a standalone thread with a live hook gets the delete option");
const deleteAfterClose = code ?? "missing";
ok(/Nothing was forgotten/.test(await forgetForCaller({ ...primary, chat: F, root: F }, { deleteAfterClose })) && count(F) === 2, "switching chats invalidates a delete choice");
const link = pathOf("019b3a1c-2212-7d40-9c1e-0a1b2c3d4e5f");
writeFileSync(link, JSON.stringify({ type: "session_meta", payload: { id: "019b3a1c-2212-7d40-9c1e-0a1b2c3d4e5f", session_id: O } }) + "\n");
ok(/Nothing was forgotten/.test(await forgetForCaller(primary, { deleteAfterClose })), "a subagent joining after preview invalidates the choice");
rmSync(link);
ok(/asks Codex to delete/.test(await forgetForCaller(primary, { deleteAfterClose })) && listed().some(([s, , scope]: string[]) => s === O && scope === "agent"), "the explicit choice records the native scope");

ok(!await offer(O), "even with the journal still present a forgotten chat cannot be offered another scope");
const { deleteClosedCodex } = await import("../core/codex-delete.ts");
const { codexContextFiles } = await import("../core/codex-context.mjs");
const attempts: string[] = [];
const remove = async (_home: string, id: string) => { attempts.push(id); };
const collect = () => deleteClosedCodex(be, () => {}, remove);
await sweep();
hookFor(O, "Stop");
await collect();
ok(!attempts.length, "a turn ending does not close the thread");
handleHook({ session_id: O, cwd: root, transcript_path: pathOf(T), hook_event_name: "SessionEnd" });
await collect();
ok(!attempts.length, "a child thread's close cannot authorize the parent's delete");
hookFor(O, "SessionEnd");
const marker = codexContextFiles(O)[0] + ".closed";
ok(existsSync(marker) && !existsSync(journalPath(O)), "only the close marker is written after the chat is forgotten");
const config = JSON.parse(readFileSync(join(root, "config.json"), "utf8"));
writeUserConfig({ forget: config.forget.map((e: any) => e.session === O ? { ...e, scope: "index" } : e) });
await collect();
ok(!attempts.length, "an index-only promise blocks deletion even with a matching preview and close marker");
writeUserConfig({ forget: [...config.forget, { session: O, agent: "codex", scope: "index" }] });
await collect();
ok(!attempts.length, "an older index-only entry wins over a conflicting native entry for the same chat");
writeUserConfig({ forget: config.forget });
writeFileSync(link, JSON.stringify({ type: "session_meta", payload: { id: "019b3a1c-2212-7d40-9c1e-0a1b2c3d4e5f", session_id: F, forked_from_id: O } }) + "\n");
await collect();
ok(!attempts.length, "a fork created after confirmation prevents deletion of its parent");
rmSync(link);
let refusedDelete = "";
await deleteClosedCodex(be, (s) => { refusedDelete += s; }, async () => { throw new Error("active writer"); });
ok(refusedDelete.includes("active writer") && existsSync(marker) && existsSync(pathOf(O)), "a refusal leaves the rollout alone and the close pending");
await collect();
await collect();
ok(attempts.join() === O && !existsSync(marker), "only the closed, confirmed thread is sent to Codex, once");

if (failed) { console.log(`\n${failed} FAILED`); process.exit(1); }
console.log("\nALL GREEN");
