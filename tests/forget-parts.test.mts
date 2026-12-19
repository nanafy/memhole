import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-forget-parts-")), temp = join(root, "temp");
const projects = join(root, "projects"), proj = join(projects, "proj-a");
const S = "aaaaaaaa-0000-4000-8000-00000000000a", OTHER = "aaaaaaaa-0000-4000-8000-00000000000b";
for (const d of [join(proj, S, "subagents"), join(root, "sessions"), temp]) mkdirSync(d, { recursive: true });
writeFileSync(join(root, "config.json"), JSON.stringify({ index: {} }));
Object.assign(process.env, { MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db"), CLAUDE_HOME: root, CLAUDE_PROJECTS_DIR: projects,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"), TEMP: temp, TMP: temp, TMPDIR: temp });
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};
const { runIngest } = await import("../core/ingest.ts");
const { makeBackend } = await import("../core/backend.ts");
const { forgetParts, listParts } = await import("../core/forget-parts.ts");
const { liveDropDir, liveDropMatch, readLiveDrop } = await import("../core/live-drop.mjs");
const { planRemoval, removeTurns, scrubWaiting } = await import("../core/remove.ts");

let failed = 0, n = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const line = (type: string, rest: object, sid = S) => {
  n++;
  return JSON.stringify({ type, uuid: `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`, sessionId: sid, timestamp: new Date(Date.parse("2026-08-01T10:00:00Z") + n * 60_000).toISOString(), ...rest }) + "\n";
};
const user = (content: unknown, sid = S) => line("user", { message: { role: "user", content } }, sid);
const ai = (...content: object[]) => line("assistant", { message: { role: "assistant", content } });
const say = (text: string) => ai({ type: "text", text });
const call = (id: string, name: string, input: object) => ai({ type: "tool_use", id, name, input });
const result = (id: string, content: string) => user([{ type: "tool_result", tool_use_id: id, content }]);
const id = (k: number) => String(k).padStart(8, "0");

const long = "the locker at the station opens with the zebra code and the spare key hangs behind the door";
const chat = join(proj, `${S}.jsonl`), other = join(proj, `${OTHER}.jsonl`), helper = join(proj, S, "subagents", "agent-a1.jsonl");
writeFileSync(chat, line("attachment", { attachment: { type: "environment", snapshot: "windows" } }) +
  user("please rename the parser") + say("renamed it") + user("yes") +
  user(long) + ai({ type: "thinking", thinking: "a zebra thought" }) + call("toolu_z", "Grep", { pattern: "zebra" }) + result("toolu_z", "zebra.txt") +
  call("toolu_p", "mcp__x__memory_private", { action: "start" }) + result("toolu_p", "Marked") +
  line("attachment", { attachment: { type: "file", filename: "zebra.txt", content: { type: "text", file: { filePath: "zebra.txt", content: "zebra 1" } } }, rendered: [{ role: "user", content: "Called the Read tool with zebra.txt, and the result was zebra 1" }] }) + say("ok") +
  JSON.stringify({ type: "api-request-blob", message: { role: "user", content: [{ type: "text", text: "<system-reminder>Called the Read tool with zebra.txt, and the result was zebra 1</system-reminder>" }] } }) + String.fromCharCode(10) +
  line("attachment", { attachment: { type: "queued_command", prompt: "zebra two", commandMode: "prompt", origin: { kind: "human" } }, rendered: [{ role: "user", content: "zebra two" }] }) + say("noted"));
const inPart = n - 9;
writeFileSync(helper, JSON.stringify({ type: "user", uuid: "99999999-0000-4000-8000-000000000000", sessionId: S, isSidechain: true, timestamp: new Date(Date.parse("2026-08-01T10:00:30Z") + inPart * 60_000).toISOString(), message: { role: "user", content: "find the zebra" } }) + "\n");
writeFileSync(other, user(`note to self: ${long}`, OTHER) + user("an unrelated message", OTHER));
const age = (...files: string[]) => { const old = new Date(Date.now() - 3_600_000); for (const f of files) utimesSync(f, old, old); };
age(other);
const record = join(root, "sessions", `${process.pid}.json`);
writeFileSync(record, JSON.stringify({ pid: process.pid, sessionId: S }));
await runIngest({ log: () => {} });

const be = makeBackend();
const texts = (sid: string) => be.removalRows(be.sessionRows(sid).map((r) => r.id)).map((r) => r.text).join("\n");
const opts = { projectsDir: projects, dataDir: root, dbPath: join(root, "index.db"), redactSecrets: false, pid: String(process.pid) };
const open = () => be;
const list = listParts(open, opts, ["ZEBRA"]);
const ids = [...list.matchAll(/^- (\w{8}) /gm)].map((m) => m[1]);
ok(ids.join() === [id(5), id(13)].join(), `the list names the two parts that hold the word, a prompt typed while Claude worked among them (${ids})`);
ok(listParts(open, opts, []).match(/^- /gm)!.length === 5, "with no words it names every part");
const last = listParts(open, opts, undefined, 5, Date.parse("2026-08-01T10:17:00Z"));
ok([...last.matchAll(/^- (\w{8}) /gm)].map((m) => m[1]).join() === [id(5), id(13)].join(), "with minutes it names the parts that went on since, the one under way then among them");
appendFileSync(chat, user("forget the zebra stuff") + call("toolu_f", "mcp__x__memory_forget", { about: ["zebra"] }) + result("toolu_f", list) + say("two parts, about the zebra code") + user("go on, yes"));

const before = texts(S);
ok((await forgetParts(makeBackend, opts, [...ids, "deadbeef"], false)).includes("no part deadbeef") && texts(S) === before, "an id the chat does not have deletes nothing");
const count = await forgetParts(open, opts, ids, true);
ok(count.includes("3 part(s)") && count.includes("1 message(s)") && texts(S) === before, "a preview counts the parts, the request and the copy in the other chat, and deletes nothing");
const done = await forgetParts(makeBackend, opts, ids, false);
ok(done.startsWith("Deleted 3 part(s)") && !texts(S).includes("zebra") && texts(S).includes("rename the parser"), "the delete takes the parts out of the index and keeps the rest");
ok(listParts(open, opts, ["zebra"]).startsWith("No part") && !listParts(open, opts, []).includes("zebra"), "a later list never shows them again, while the file still holds them");
ok(!texts(OTHER).includes("zebra") && texts(OTHER).includes("unrelated"), "and the copy in the other chat");
ok(!JSON.parse(readFileSync(join(root, "config.json"), "utf8")).forget, "the chat is not on the forget list, so it stays open");

const live: [string, string[]][] = [["please rename the parser", []], ["yes", []], ["renamed it", []], [long, []], ["", []], ["", ["toolu_z"]], ["", ["toolu_z"]], ["ok", []],
  ["The user sent a new message while you were working:\nzebra two\n\nAnswer it.", []], ["noted", []], ["go on, yes", []], ["ok", []]];
const drop = liveDropMatch(readLiveDrop(liveDropDir(root), S)!, live.map((l) => l[0]), live.map((l) => l[1]));
ok(drop.texts.join() === "3,4,7,8,9" && drop.calls.includes("toolu_z") && !drop.calls.includes("toolu_p"), `the live chat blanks the deleted messages, thinking among them, and no equal short one elsewhere (${drop.texts})`);

appendFileSync(chat, user("and now the tests"));
await runIngest({ log: () => {} });
ok(!texts(S).includes("zebra") && texts(S).includes("now the tests"), "a sweep of the open chat stores the new message and nothing deleted");
const again = (type: string, text: string) => {
  const old = readFileSync(chat, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((e) => e.type === type && JSON.stringify(e.message?.content ?? "").includes(text));
  return line(type, { ...old, uuid: `${id(n + 1)}-0000-4000-8000-000000000000`, origin: { kind: "plugin", name: "memhole" } });
};
appendFileSync(chat, again("user", "rename the parser") + again("assistant", "renamed it") + line("user", { origin: { kind: "plugin", name: "memhole" }, message: { role: "user", content: "[removed]" } }) + say("[removed]") + again("user", "now the tests") + user("and one more thing"));
await runIngest({ log: () => {} });
const count2 = (t: string) => texts(S).split(t).length - 1;
ok(count2("renamed it") === 2 && !texts(S).includes("[removed]"), "a message written twice is stored twice, and a blanked one never");
const said = () => [...listParts(open, opts, []).matchAll(/^- (\w{8}) \S+ \S+ "(.*?)"/gm)].map((m) => m[2]);
ok(said().join() === "(before the first message),please rename the parser,yes,go on, yes,and now the tests,and one more thing", `the list names each message once (${said()})`);
const twice = await planRemoval(be, [be.sessionRows(S).find((r) => be.removalRows([r.id])[0].text === "renamed it")!.id], { projectsDir: projects, redactSecrets: false });
ok(twice.remove.length === 2, "rm of one copy takes both");
await removeTurns(be, twice, root, root);
ok(!count2("renamed it") && liveDropMatch(readLiveDrop(liveDropDir(root), S)!, ["yes do it", "renamed it", "the parser is renamed now"]).texts.join() === "", "they leave the index, and a short text alone stays in the live chat");
await forgetParts(makeBackend, opts, [id(2)], false);
ok(!texts(S).includes("rename the parser") && texts(S).includes("now the tests"), "a forget of that part takes both copies of its message");
rmSync(record);
age(chat, helper, other);
await scrubWaiting(be, projects);
const after = readFileSync(chat, "utf8"), lines = after.trim().split("\n").map((l) => JSON.parse(l));
ok(![after, readFileSync(helper, "utf8"), readFileSync(other, "utf8")].some((t) => /zebra/i.test(t)), "once the chat closes, its file, its helper's and the other chat's hold none of it");
ok(lines.length === n - 1 && after.includes("now the tests") && !/rename/.test(after) && after.includes('"windows"') && after.includes('"action":"start"'), "every line is still there, with the kept text, the chat's setup and the private mark");
const left = be.scrubsWaiting();
ok(left.length === 0, `nothing is left to clean (${left.length ? JSON.stringify(left.slice(0, 3)) : 0})`);
be.close();
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
