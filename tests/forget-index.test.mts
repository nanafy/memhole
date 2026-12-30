import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";
import { callerOf, routeInput, routeRequest } from "../core/caller.mjs";
import { PassThrough } from "node:stream";
import { forgottenChats, isChatId, isSessionId } from "../core/forget-list.mjs";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const call = (meta: object, args: object = {}) => JSON.stringify({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "memory_forget", arguments: args, _meta: meta } });
const idOf = (line: string) => JSON.parse(routeRequest(line)).params._meta.requestId;
const T = "019b3a1c-2b6f-7d40-9c1e-0a1b2c3d4e5f", R = "019b3a1c-0000-7d40-9c1e-0a1b2c3d4e5f";
ok(idOf(call({ threadId: T, sessionId: T, requestId: "trace-1" })) === `mem-codex:${T}`, "a Codex call is named by its thread");
ok(idOf(call({ threadId: T, sessionId: R })) === `mem-codex:${T}~${R}`, "a Codex subagent names the chat it works for");
ok(JSON.parse(routeRequest(call({ threadId: T, requestId: "trace-1" }))).params._meta.memoryOriginalRequestId === "trace-1", "the client's own tracing id is kept beside it");
const A = "2ee7170b-5f29-40dd-abba-09ade62eb5fb";
ok(idOf(call({ "antigravity.google/conversation_id": A, "antigravity.google/root_conversation_id": A })) === `mem-agy:${A}`, "an agy call is named by its conversation");
ok(idOf(call({}, { _chat: { agent: "codex", session: T }, requestId: `mem-codex:${T}` })) === undefined, "ids the model writes into the arguments name nothing");
ok(routeRequest('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"threadId":"x"}}}').includes('"threadId":"x"') && !routeRequest('{"method":"tools/list","params":{"_meta":{"threadId":"x"}}}').includes("mem-"), "only a tool call is routed");
ok(idOf(call({ threadId: "../../x" })) === undefined, "a thread id with a path in it names nothing");
ok(JSON.stringify(callerOf(`mem-codex:${T}~${R}`)) === JSON.stringify({ agent: "codex", chat: T, root: R }), "the caller is the thread and the chat it works for");
ok(JSON.stringify(callerOf("mem-hermes:20261218_205925_864c04")) === JSON.stringify({ agent: "hermes", chat: "20261218_205925_864c04", root: "20261218_205925_864c04" }), "a Hermes call names its session");
ok(callerOf("mem-claude:x") === null && callerOf("trace-1") === null && callerOf(undefined) === null, "any other request id names no caller");
{
  const source = new PassThrough();
  const heard: string[] = [];
  routeInput(source).on("error", (e: Error) => heard.push(e.message));
  source.emit("error", new Error("EPIPE"));
  await new Promise((r) => setImmediate(r));
  ok(heard.join() === "EPIPE", "an error on the agent's pipe reaches the server's transport");
}

for (const id of [A, "20261218_205925_864c04", "local-41f3f087b6112f7f01287e1b64a1daaa23f38b9c8e58495ddd64bed260d5d5c5", "ses_d740a66e5ffeXyz12345678"]) ok(isChatId(id), `${id.slice(0, 24)} is a chat id`);
for (const id of ["..", "walrus", "abcdefghijklmnopqrstuvwx", "../../etc/passwd000000", "a/b1cdefghijklmnopq", ""]) ok(!isChatId(id), `"${id}" is no chat id`);
ok(!isSessionId("20261218_205925_864c04"), "a Claude Code file name is still only a UUID");
ok(JSON.stringify(forgottenChats({ forget: [{ session: A }, { session: "20261218_205925_864c04", agent: "hermes", scope: "index" }, { session: "walrus", agent: "x" }, { session: T, agent: "codex", from: "2026-01-01T00:00:00Z" }] }))
  === JSON.stringify([{ session: A, agent: null, scope: null }, { session: "20261218_205925_864c04", agent: "hermes", scope: "index" }]), "the list keeps each whole chat with its agent and promise, and drops what names no chat");

const root = mkdtempSync(join(tmpdir(), "ms-forget-index-"));
for (const [k, v] of Object.entries({ MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db"), CLAUDE_HOME: join(root, "claude"), CLAUDE_PROJECTS_DIR: join(root, "claude", "projects"), CLAUDE_CONFIG_DIR: join(root, "claude"), HERMES_HOME: join(root, "hermes"), CODEX_HOME: join(root, "codex"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy") })) process.env[k] = v;
delete process.env.MEMORY_DB;
writeFileSync(join(root, "config.json"), "{}");
const { makeBackend } = await import("../core/backend.ts");
const { forgetIndexed, planIndexed } = await import("../core/forget-index.ts");
const be = makeBackend();
const C = "20261218_101010_aaaaaa", D = "20261218_121212_bbbbbb";
const secret = "the zqxcanary walrus plan sails north from the harbour at dawn with three green lanterns lit";
let n = 0;
const row = (session: string, text: string, hash = `h-${session}-${++n}`, role = "user") => ({ source: "transcript", project: "p", session_id: session, role, ts: `2026-12-18T10:${String(n).padStart(2, "0")}:00.000Z`, path: "state.db", text, hash, kind: "conversation", agent: "hermes", tool: null, key: null });
const write = (rows: ReturnType<typeof row>[]) => be.writeRows(rows, rows.map((r) => [r.text]), rows.map((r) => Array.from(fakeEmbed(r.text))));
write([row(C, secret), row(C, "a reply only chat C holds", undefined, "assistant"), row(C, "an opening line chat D also holds", "shared")]);
write([row(D, "an opening line chat D also holds", "shared"), row(D, `later I quoted it: ${secret}`), row(D, "chat D's own walrus question")]);
const texts = (s: string) => be.sessionDocs(s).map((r) => r.text);
const plan = await planIndexed(be, join(root, "claude", "projects"), root, [C], "hermes");
ok(plan.purge.length === 3 && plan.tomb.length === 2 && !plan.tomb.some((t) => t.hash === "shared"), "the plan takes every row of C and tombs only the turns no other chat holds");
const before = texts(D).length;
const { removed } = await forgetIndexed(be, { projectsDir: join(root, "claude", "projects"), dataDir: root, redactSecrets: false }, [C], "hermes");
ok(removed === 3 && texts(C).length === 0, "every row of the forgotten chat leaves the index");
ok(texts(D).includes("an opening line chat D also holds") && texts(D).includes("chat D's own walrus question"), "the other chat keeps the turn it holds too and its own words");
ok(texts(D).length === before - 1 && !texts(D).some((t) => t.includes("zqxcanary")), "a later copy of the forgotten words in another chat goes too");

be.tombChats([{ session: C, agent: "hermes" }]);
write([row(C, "a sweep read this before the forget"), row(D, "chat D goes on")]);
const db = (be as any).db;
const vecOf = (text: string) => Array.from(new Float32Array((db.prepare("SELECT v.embedding AS e FROM chunks c JOIN vec v ON v.rowid = c.id WHERE c.text = ?").get(text) as { e: Buffer }).e.buffer.slice(0)));
ok(texts(C).length === 0 && texts(D).includes("chat D goes on"), "a batch that holds a just-forgotten chat stores only the other chat's rows");
ok(JSON.stringify(vecOf("chat D goes on")) === JSON.stringify(Array.from(new Float32Array(fakeEmbed("chat D goes on")))), "each kept row keeps its own vector");
let refused = "";
try {
  db.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent) VALUES ('transcript', 'p', ?, 'user', '2026-12-18T11:00:00.000Z', 'state.db', 'older', 'an older memhole stores this again', 'conversation', 'hermes')").run(C);
} catch (e) { refused = (e as Error).message; }
ok(/forgotten/.test(refused) && texts(C).length === 0, "an older memhole's insert of a forgotten chat is refused by the trigger");
const stored = be.applyPulled([{ op: "put", hash: "pulled-c", key: null, machine: "m2", row: row(C, "a copy another machine still holds") }, { op: "put", hash: "pulled-d", key: null, machine: "m2", row: row(D, "a turn pulled for chat D") }], 1);
ok(stored === 1 && texts(C).length === 0 && texts(D).includes("a turn pulled for chat D"), "a pull skips the forgotten chat and stores the rest");
ok(be.forgottenTable().join() === C, "the table names the forgotten chat");

const E = "019b3a1c-1111-7d40-9c1e-0a1b2c3d4e5f";
write([row(E, "a codex turn stored by an older writer")]);
writeFileSync(join(root, "config.json"), JSON.stringify({ forget: [{ session: C, agent: "hermes" }, { session: E, agent: "codex" }] }));
const { forgetOthers } = await import("../core/forget-sweep.ts");
await forgetOthers(be, () => {});
ok(texts(E).length === 0 && be.forgottenTable().sort().join() === [C, E].sort().join(), "the sweep removes it and keeps it out from then on");

{
  const { READERS } = await import("../core/harnesses.ts");
  const pi = READERS.find((r) => r.agent === "pi")!;
  const dir = join(root, "pi", "--p--");
  mkdirSync(dir, { recursive: true });
  const P = "019b3a1c-aaaa-7d40-9c1e-0a1b2c3d4e5f", F = "019b3a1c-bbbb-7d40-9c1e-0a1b2c3d4e5f";
  const line = (o: object) => JSON.stringify(o) + "\n";
  const say = (ts: string, role: string, text: string) => line({ type: "message", id: ts.slice(-6), timestamp: ts, message: { role, content: [{ type: "text", text }] } });
  const opening = say("2026-12-18T09:00:00.000Z", "user", "the opening question both pi chats hold");
  writeFileSync(join(dir, "a-parent.jsonl"), line({ type: "session", version: 3, id: P, timestamp: "2026-12-18T09:00:00.000Z", cwd: "/p" }) + opening + say("2026-12-18T09:01:00.000Z", "assistant", "only the parent pi chat says this"));
  writeFileSync(join(dir, "b-fork.jsonl"), line({ type: "session", version: 3, id: F, timestamp: "2026-12-18T09:05:00.000Z", cwd: "/other" }) + opening + say("2026-12-18T09:06:00.000Z", "user", "the fork's own pi question"));
  const read = async (f: string) => pi.rows(join(dir, f), { redactSecrets: false, root: join(root, "pi"), mtime: new Date() });
  const parent = await read("a-parent.jsonl");
  write(parent.map((r) => ({ ...r, tool: null, key: null })) as any);
  write((await read("b-fork.jsonl")).filter((r) => !parent.some((x) => x.hash === r.hash)).map((r) => ({ ...r, tool: null, key: null })) as any);
  ok(texts(P).length === 2 && texts(F).length === 1, "the sweep stores the shared turn once, under the parent");
  const shared = parent.find((r) => r.text.startsWith("the opening"))!.hash;
  const piPlan = await planIndexed(be, join(root, "claude", "projects"), root, [P], "pi");
  ok(piPlan.move.length === 1 && !piPlan.tomb.some((t) => t.hash === shared) && piPlan.tomb.length === 1, "the plan moves the turn the fork holds and tombs only the parent's own");
  await forgetIndexed(be, { projectsDir: join(root, "claude", "projects"), dataDir: root, redactSecrets: false }, [P], "pi");
  ok(texts(P).length === 0 && texts(F).includes("the opening question both pi chats hold") && texts(F).includes("the fork's own pi question"), "the fork keeps the turn it copied, and the parent's rows are gone");
  ok(db.prepare("SELECT paths FROM folders f JOIN docs d ON d.folder=f.id WHERE hash=?").pluck().get(shared) === JSON.stringify(["/p"]), "a shared turn keeps its original folder when a forget moves it");
  ok(db.prepare("SELECT f.* FROM folders f JOIN docs d ON d.folder=f.id WHERE hash=?").get(shared)?.project === "-other", "a moved turn's place follows its new project");
  ok(!texts(F).includes("only the parent pi chat says this"), "the parent's own turn does not move");
  const last = db.prepare("SELECT max(id) FROM folders").pluck().get();
  be.purgeDocs(be.sessionRows(F).map(r => r.id), "local");
  ok(!db.prepare("SELECT 1 FROM folders f WHERE NOT EXISTS (SELECT 1 FROM docs d WHERE d.folder=f.id)").get(), "the last message takes its old place with it");
  db.exec("DELETE FROM folders WHERE id=" + last);
  write([{ ...row("new", "another workspace"), folder: "/new" } as any]);
  ok(db.prepare("SELECT max(id) FROM folders").pluck().get() > last, "a deleted place number cannot be reused");
}

if (failed) { console.log(`\n${failed} FAILED`); process.exit(1); }
console.log("\nALL GREEN");
