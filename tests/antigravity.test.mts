import { appendFileSync, cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-agy-"));
const config = join(root, "config.json");
writeFileSync(config, JSON.stringify({ index: { agents: ["claude"] } }));
process.env.MEMHOLE_CONFIG = config;
process.env.CLAUDE_PROJECTS_DIR = join(root, "projects");
process.env.CODEX_HOME = join(root, "codex");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.MEMHOLE_DB = join(root, "index.db");
cpSync(join(import.meta.dirname, "fixture", "antigravity"), join(root, "agy"), { recursive: true });
const CHAT = "0fc4d2a9-3e3d-4008-8b21-3ba788599ef9";
const log = join(root, "agy", "brain", CHAT, ".system_generated", "logs", "transcript_full.jsonl");
mkdirSync(join(root, "agy", "brain", CHAT, ".system_generated", "logs", "chunks", "transcript_full"), { recursive: true });
cpSync(log, join(root, "agy", "brain", CHAT, ".system_generated", "logs", "chunks", "transcript_full", "00000000.jsonl"));
cpSync(log, join(root, "agy", "brain", CHAT, ".system_generated", "logs", "transcript.jsonl"));
const list = new Database(join(root, "agy", "conversation_summaries.db"));
list.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, workspace_uris text NOT NULL)");
const WORKSPACE = join(root, "fruit");
list.prepare("INSERT INTO conversation_summaries VALUES (?, ?)").run(CHAT, JSON.stringify([pathToFileURL(WORKSPACE).href, "file:///home/linux/other", "file:///%ZZ", pathToFileURL(join(root, "second")).href]));
list.close();

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest } = await import("../core/ingest.ts");
const { projectKey } = await import("../core/harnesses.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const q = <T = any,>(sql: string): T[] => { const db = new Database(process.env.MEMHOLE_DB!, { readonly: true }); sqliteVec.load(db); try { return db.prepare(sql).all() as T[]; } finally { db.close(); } };
const quiet = { log: () => {} };
type Doc = { session_id: string; role: string; text: string; kind: string; project: string; ts: string; tool: string | null };
const docs = (where = "") => q<Doc>(`SELECT session_id, role, text, kind, project, ts, tool FROM docs WHERE agent='antigravity' ${where} ORDER BY ts, id`);

await runIngest(quiet);
ok(docs().length === 0, "index.agents without antigravity reads no agy chat");

writeFileSync(config, JSON.stringify({ index: { agents: "all" } }));
await runIngest(quiet);
const turns = docs("AND source='transcript'");
const tools = docs("AND source='tool'");
ok(turns.filter((t) => t.kind !== "injected").length === 4 && tools.length === 1, `4 turns and 1 tool row from one log, its copies left alone (${turns.length} turns, ${tools.length} tool rows)`);
ok(turns.every((t) => t.session_id === CHAT && t.project === projectKey(WORKSPACE)), "rows carry the chat id and the project of agy's first workspace folder");
ok(q("SELECT paths FROM folders f JOIN docs d ON d.folder=f.id WHERE d.session_id='" + CHAT + "'")[0]?.paths === JSON.stringify([WORKSPACE, "/home/linux/other", join(root, "second")]), "antigravity rows keep their working folders");
ok(turns[0]?.role === "user" && turns[0].text === "Read notes.txt in this folder and tell me in one sentence what the capital of the fruit kingdom is.",
  "the user's turn is what they typed, without the time and settings agy wraps it in");
ok(turns.some((t) => t.role === "assistant" && t.text === "Mango") && turns.some((t) => t.role === "user" && t.text.startsWith("Thanks. Now answer in one word")),
  "both turns of the chat and their replies are kept");
ok(turns.filter((t) => t.kind === "injected").every((t) => t.text.includes("<SYSTEM_MESSAGE>")) && turns.some((t) => t.kind === "injected"),
  "agy's system notes are stored as injected text, which search leaves out");
ok(tools[0]?.tool === "read_file" && tools[0].text.startsWith('read_file\n{"Path":"C:\\\\work\\\\fruit\\\\notes.txt"}\n') && tools[0].text.includes("Mango City"),
  "the file read pairs with its output: name, arguments, then the output");
ok(q("SELECT 1 FROM vec WHERE agent='antigravity'").length === turns.filter((t) => t.kind === "conversation").length, "agy turns get vectors tagged antigravity");

const r2 = await runIngest(quiet);
ok(r2.written === 0, `an unchanged chat writes nothing (${r2.written} written)`);

const step = (o: object) => appendFileSync(log, JSON.stringify(o) + "\n");
step({ step_index: 7, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-05T06:00:00Z", content: "<USER_REQUEST>\nmark this private\n</USER_REQUEST>" });
step({ step_index: 8, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-05T06:00:01Z", tool_calls: [
  { name: "call_mcp_tool", args: { ServerName: "memhole", ToolName: "memory_private", Arguments: { action: "start" } } },
  { name: "list_dir", args: { DirectoryPath: "C:\\work\\fruit" } }] });
step({ step_index: 9, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-05T06:00:02Z", content: "Marked private (start)." });
step({ step_index: 10, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-05T06:00:03Z", content: "notes.txt" });
step({ step_index: 7, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: "2026-12-05T06:01:00Z", content: "<USER_REQUEST>\na different question after a rewind\n</USER_REQUEST>" });
await runIngest(quiet);
const calls = docs("AND source='tool'");
const priv = calls.find((t) => t.tool === "mcp__memhole__memory_private");
ok(priv?.text === 'mcp__memhole__memory_private\n{"action":"start"}\nMarked private (start).', "an MCP call is named as Claude Code names it, so a memory_private call counts");
ok(calls.find((t) => t.tool === "list_dir")?.text.endsWith("\nnotes.txt") === true, "a reply's second call pairs with the second output");
const user = docs("AND source='transcript' AND role='user'").map((t) => t.text);
ok(user.includes("mark this private") && user.includes("a different question after a rewind"), "a rewound step with new text is kept beside the old one");

const { found } = await import("./fixture/folder-search.mts");
const summaries = new Database(join(root, "agy", "conversation_summaries.db"));
step({ type: "USER_INPUT", step_index: 11, created_at: "2026-12-05T06:02:00Z", content: "Add a persimmon" });
summaries.exec("BEGIN EXCLUSIVE");
let skipped = "";
try { await runIngest({ log: (s) => { skipped += s; } }); } finally { summaries.exec("ROLLBACK"); }
ok(skipped.includes("skipped 1 file(s)") && docs("AND role='user' AND source='transcript'").length === user.length, "a locked list reports an unread log and keeps its previous rows");
await runIngest(quiet);
ok(docs("AND text='Add a persimmon'").length === 1, "the next sweep picks up the missing turn without another edit");
for (const [id, addresses] of [["pippin", "[]"], ["quince", '["file:///%ZZ"]'], ["apricot", "{"], ["plum", null], ["pear", null]] as const) {
  if (addresses !== null) summaries.prepare("INSERT INTO conversation_summaries VALUES (?, ?)").run(id, addresses);
  const dir = join(root, "agy", "brain", id, ".system_generated", "logs");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "transcript_full.jsonl"), JSON.stringify({ type: "USER_INPUT", step_index: 1, created_at: "2026-12-05T07:00:00Z", content: "Tell me about " + id }));
}
await runIngest(quiet);
ok(found("pippin", "pippin"), "a private folder leaves an Antigravity chat with an empty workspace list searchable");
ok(found("quince", "quince", []) && docs("AND session_id='quince' AND project='?' AND folder IS NULL").length === 1, "an unusable workspace address keeps its chat indexed under an unknown folder");
ok(found("quince", "quince", []) && !found("quince", "quince"), "a private folder hides an unknown workspace");
summaries.exec("UPDATE conversation_summaries SET workspace_uris='[]' WHERE conversation_id='apricot'");
const marked = join(root, "private");
for (const [id, dir] of [["plum", WORKSPACE], ["pear", marked]]) {
  ok(found(id, id, []) && !found(id, id, [marked]), "an unlisted chat has an unknown folder: " + id);
  summaries.prepare("INSERT INTO conversation_summaries VALUES (?, ?)").run(id, JSON.stringify([pathToFileURL(dir).href]));
  appendFileSync(join(root, "agy", "brain", id, ".system_generated", "logs", "transcript_full.jsonl"), "\n");
}
summaries.close();
await runIngest(quiet);
ok(found("apricot", "apricot"), "a malformed workspace list is retried when repaired");
ok(docs("AND session_id IN ('plum','pear') AND project='?' AND folder IS NOT NULL").length === 2, "a reread fills both folders and keeps the original project");
ok(found("plum", "plum", [marked]), "an open folder makes a previously unlisted chat searchable");
ok(found("pear", "pear", []) && !found("pear", "pear", [marked]), "a private folder keeps a previously unlisted chat hidden");
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
