import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { agyChat, forgetAgyFiles, OPEN_MS, sealAgy } from "../core/agy-forget.ts";
import { dropSummaries } from "../core/agy-scrub.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const work = mkdtempSync(join(tmpdir(), "ms-agy-forget-"));
const home = join(work, "antigravity-cli"), data = join(home, "plugin_data", "memhole");
const A = "11111111-2222-4333-8444-555555555555", B = "66666666-7777-4888-9999-000000000000";
const now = Date.now();
const turn = (sid: string, open: boolean, at = now) => { mkdirSync(join(data, "turns"), { recursive: true }); writeFileSync(join(data, "turns", sid), JSON.stringify({ open, at: new Date(at).toISOString() })); };

ok(agyChat("") === null, "outside agy there is no agy chat");
ok("error" in (agyChat(data, now) as object), "with no turn seen it names no chat");
turn(A, true);
ok(JSON.stringify(agyChat(data, now)) === JSON.stringify({ session: A }), "the one chat with a turn running is the one that asked");
turn(B, true);
ok(/2 agy chats/.test((agyChat(data, now) as { error: string }).error), "two chats with turns running name neither");
turn(B, false);
ok(JSON.stringify(agyChat(data, now)) === JSON.stringify({ session: A }), "a chat whose turn stopped does not count");
turn(B, true, now - OPEN_MS - 1000);
ok(JSON.stringify(agyChat(data, now)) === JSON.stringify({ session: A }), "a turn that never stopped stops counting after half an hour");
mkdirSync(join(data, "turns", "not-an-id"), { recursive: true });
ok(JSON.stringify(agyChat(data, now)) === JSON.stringify({ session: A }), "a name that is no chat id is left alone");

sealAgy(data, A);
ok(existsSync(join(data, "sealed", A)), "sealing writes the chat's mark");

const brain = join(home, "brain", A), db = join(home, "conversations", `${A}.db`), other = join(home, "conversations", `${B}.db`), shared = join(home, "conversation_summaries.db");
mkdirSync(join(brain, ".system_generated", "logs"), { recursive: true });
writeFileSync(join(brain, ".system_generated", "logs", "transcript_full.jsonl"), "{}\n");
mkdirSync(join(home, "conversations"), { recursive: true });
for (const f of [db, `${db}-wal`, other]) writeFileSync(f, "x");
const list = new Database(shared);
list.pragma("journal_mode = WAL");
list.exec(`CREATE TABLE conversation_summaries (conversation_id text, title text NOT NULL DEFAULT "", preview text NOT NULL DEFAULT "");
  CREATE VIRTUAL TABLE conversations_fts USING fts5(conversation_id UNINDEXED, user_body, agent_body);
  CREATE TABLE conversation_parents (conversation_id TEXT PRIMARY KEY, parent_id TEXT NOT NULL) WITHOUT ROWID;`);
for (const [sid, word] of [[A, "giraffezork"], [B, "walrusplim"]]) {
  list.prepare("INSERT INTO conversation_summaries VALUES (?, '', ?)").run(sid, `about the ${word}`);
  list.prepare("INSERT INTO conversations_fts VALUES (?, ?, '')").run(sid, `tell me about the ${word}`);
  list.prepare("INSERT INTO conversation_parents VALUES (?, 'p')").run(sid);
}
list.close();
const field = (n: number, body: Buffer) => Buffer.concat([Buffer.from([(n << 3) | 2, body.length]), body]);
const entry = (sid: string, text: string) => field(1, Buffer.concat([field(1, Buffer.from(sid)), field(2, field(1, Buffer.from(text)))]));
const pb = join(home, "jetbox_summaries_proto.pb"), cache = join(home, "cache", "last_conversations.json"), history = join(home, "history.jsonl");
writeFileSync(pb, Buffer.concat([entry(A, "about the giraffezork"), entry(B, "about the walrusplim")]));
mkdirSync(join(home, "cache"), { recursive: true });
writeFileSync(cache, JSON.stringify({ "G:\\a": A, "G:\\b": B }, null, 2));
writeFileSync(history, [`{"display":"giraffezork","conversationId":"${A}"}`, `{"display":"no id"}`, `{"display":"walrusplim","conversationId":"${B}"}`].join("\n"));
const old = (now - 10 * 60_000) / 1000;
const age = (p: string) => utimesSync(p, old, old);

ok(forgetAgyFiles(home, data, [A], now).length === 0 && existsSync(db), "a chat with a turn running keeps its files");
turn(A, false);
ok(forgetAgyFiles(home, data, [A], now).length === 0 && existsSync(db), "a chat agy wrote in the last five minutes keeps its files");
for (const p of [join(brain, ".system_generated", "logs", "transcript_full.jsonl"), join(brain, ".system_generated", "logs"), join(brain, ".system_generated"), brain, db, `${db}-wal`]) age(p);
const done = forgetAgyFiles(home, data, [A, "not-an-id"], now);
ok(done.join() === A && !existsSync(brain) && !existsSync(db) && !existsSync(`${db}-wal`), "a quiet forgotten chat loses its brain folder and its database");
ok(existsSync(other) && existsSync(shared), "another chat's database and agy's shared files stay");
const rows = new Database(shared, { readonly: true });
const ids = (t: string) => (rows.prepare(`SELECT conversation_id AS c FROM ${t}`).all() as { c: string }[]).map((r) => r.c).join();
ok(ids("conversation_summaries") === B && ids("conversations_fts") === B && ids("conversation_parents") === B, "its rows leave agy's list of chats and keep the other chat's");
ok((rows.prepare("SELECT count(*) AS n FROM conversations_fts WHERE conversations_fts MATCH 'giraffezork'").get() as { n: number }).n === 0, "agy's search no longer finds its words");
rows.close();
const disk = () => [shared, `${shared}-wal`].filter(existsSync).map((p) => readFileSync(p, "latin1")).join("");
ok(!disk().includes("giraffezork") && disk().includes("walrusplim"), "its text is blanked on disk, not only unlinked");
const left = readFileSync(pb);
ok(!left.includes("giraffezork") && left.includes("walrusplim") && left.equals(entry(B, "about the walrusplim")), "its entry leaves the summary file and the other entry stays byte for byte");
ok(JSON.stringify(JSON.parse(readFileSync(cache, "utf8"))) === JSON.stringify({ "G:\\b": B }), "its folder leaves the last-chat cache");
ok(readFileSync(history, "utf8") === `{"display":"no id"}\n{"display":"walrusplim","conversationId":"${B}"}`, "its typed prompts leave the history and a line with no id stays");
ok(!existsSync(join(data, "turns", A)) && existsSync(join(data, "sealed", A)), "its turn mark goes and its seal stays");
const before = [pb, cache, history].map((p) => statSync(p).mtimeMs).join();
ok(forgetAgyFiles(home, data, [A], now).length === 0, "a second run finds nothing left");
ok([pb, cache, history].map((p) => statSync(p).mtimeMs).join() === before, "a second run writes no shared file");

const C = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
writeFileSync(cache, JSON.stringify({ "G:\\c": C }, null, 2));
forgetAgyFiles(home, data, [C], now);
ok(readFileSync(cache, "utf8") === "{}", "a forgotten chat with no files of its own still leaves the cache");

const odd = Buffer.from([0x10, 0x05]);
writeFileSync(pb, odd);
writeFileSync(cache, JSON.stringify({ "G:\\c": C }, null, 2));
const said: string[] = [];
forgetAgyFiles(home, data, [C], now, (s) => said.push(s));
ok(readFileSync(pb).equals(odd) && said.some((s) => /jetbox_summaries_proto\.pb: field 2/.test(s)), "an unknown summary file is left whole and logged");
ok(readFileSync(cache, "utf8") === "{}", "one unknown file does not stop the others");
ok(dropSummaries(Buffer.concat([entry(A, "x")]), new Set([B])) === null, "a summary file without the chat is not rewritten");

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
