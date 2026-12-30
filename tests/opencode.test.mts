import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-opencode-"));
const config = join(root, "config.json");
const dbFile = join(root, "oc", "opencode.db");
writeFileSync(config, JSON.stringify({ index: { agents: ["claude"] } }));
process.env.MEMHOLE_CONFIG = config;
process.env.CLAUDE_PROJECTS_DIR = join(root, "projects");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = dbFile;
process.env.MEMHOLE_DB = join(root, "index.db");

const fixture = JSON.parse(readFileSync(join(import.meta.dirname, "fixture", "opencode", "opencode-1.19.5.json"), "utf8"));
mkdirSync(join(root, "oc"));
const writer = new Database(dbFile);
writer.pragma("journal_mode = WAL");
writer.pragma("foreign_keys = OFF");
for (const sql of fixture.schema) writer.exec(sql);
const insert = (table: string, row: Record<string, unknown>) =>
  writer.prepare(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map((k) => "@" + k).join(", ")})`).run(row);
for (const table of ["session", "message", "part"]) for (const row of fixture.rows[table]) insert(table, row);

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const q = <T = any,>(sql: string): T[] => { const db = new Database(getConfig().dbPath, { readonly: true }); sqliteVec.load(db); try { return db.prepare(sql).all() as T[]; } finally { db.close(); } };
const quiet = { log: () => {} };
const CHAT = "ses_e6c7fb2ceffeuvAbA0VeKKH4ok";

ok(getConfig().opencodeDb === dbFile, "an absolute OPENCODE_DB is the database");
const dbFor = (env: Record<string, string>) => {
  const base = { ...process.env };
  delete base.OPENCODE_DB; delete base.XDG_DATA_HOME;
  return spawnSync(process.execPath, ["--import", "tsx", "-e", "import('./core/config.ts').then((m) => process.stdout.write(m.getConfig().opencodeDb))"],
    { cwd: join(import.meta.dirname, ".."), env: { ...base, ...env }, encoding: "utf8" }).stdout;
};
ok(dbFor({}) === join(homedir(), ".local", "share", "opencode", "opencode.db"), "by default the database is ~/.local/share/opencode/opencode.db, on Windows too");
ok(dbFor({ XDG_DATA_HOME: join(root, "xdg") }) === join(root, "xdg", "opencode", "opencode.db"), "XDG_DATA_HOME moves opencode's data folder");
ok(dbFor({ XDG_DATA_HOME: join(root, "xdg"), OPENCODE_DB: "other.db" }) === join(root, "xdg", "opencode", "other.db"), "a bare OPENCODE_DB name is a file in opencode's data folder");
ok(dbFor({ OPENCODE_DB: ":memory:" }) === "", "an in-memory opencode has no database to read");

await runIngest(quiet);
ok(q("SELECT 1 FROM docs WHERE agent='opencode'").length === 0, "index.agents without opencode reads no opencode chat");

writeFileSync(config, JSON.stringify({ index: { agents: "all" } }));
const r1 = await runIngest(quiet);
ok(q("SELECT paths FROM folders f JOIN docs d ON d.folder=f.id WHERE d.session_id='" + CHAT + "'")[0]?.paths === JSON.stringify(["C:/work/oc/cwd"]), "opencode rows keep their working folders");
type Doc = { session_id: string; role: string; text: string; kind: string; project: string; ts: string; tool: string | null };
const docs = (where = "1") => q<Doc>(`SELECT session_id, role, text, kind, project, ts, tool FROM docs WHERE agent='opencode' AND ${where}`);
const turns = docs("source='transcript'"), tools = docs("source='tool'");
ok(r1.written === 3 && turns.length === 2 && tools.length === 1, `the chat's two turns and its one tool call (${r1.written} written)`);
ok(turns.every((t) => t.session_id === CHAT && t.project === "C--work-oc-cwd" && /^2026-10-31T/.test(t.ts) && t.kind === "conversation")
  && turns.some((t) => t.role === "user" && t.text.includes("lighthouse keeper's door code")) && turns.some((t) => t.role === "assistant" && t.text.startsWith("The search says:")),
  "turns carry the session's id, the project of its folder and the part's own time");
ok(tools[0]?.tool === "memhole_memory_search" && tools[0].text.startsWith('memhole_memory_search\n{"query":"lighthouse keeper door code","depth":"normal"}\n[') && tools[0].text.includes("aubergine-417"),
  "the memory_search call is one tool row: opencode's name for it, its arguments, then its output");
ok(q("SELECT 1 FROM vec WHERE agent='opencode'").length === 2, "opencode turns get vectors tagged opencode");

const r2 = await runIngest(quiet);
ok(r2.unchanged === 1 && r2.written === 0, `an unchanged session is not read again (${r2.unchanged} unchanged, ${r2.written} written)`);

const T = 1793480000000;
const session = (id: string, at: number, more = {}) => insert("session", { ...fixture.rows.session[0], id, slug: id, title: id, time_created: at, time_updated: at, ...more });
const message = (id: string, sessionID: string, at: number, data: object) => insert("message", { id, session_id: sessionID, time_created: at, time_updated: at, data: JSON.stringify(data) });
let partN = 0;
const part = (messageID: string, sessionID: string, data: object, at = T + 500 + partN) =>
  insert("part", { id: `prt_edge${String(++partN).padStart(3, "0")}`, message_id: messageID, session_id: sessionID, time_created: at, time_updated: at, data: JSON.stringify(data) });
session("ses_edge", T + 1000);
const at = (s: number) => T + 1000 + s;
message("msg_e1", "ses_edge", at(1), { role: "user", time: { created: at(1) } });
part("msg_e1", "ses_edge", { type: "text", synthetic: true, text: "Called the Read tool with the following input: {\"filePath\":\"C:/work/notes.md\"}" });
part("msg_e1", "ses_edge", { type: "text", ignored: true, text: "A message the model was never shown." });
part("msg_e1", "ses_edge", { type: "file", mime: "image/png", url: "data:image/png;base64," + "A".repeat(4096) });
part("msg_e1", "ses_edge", { type: "text", text: "Where does the harbour ferry leave from?" });
message("msg_e2", "ses_edge", at(2), { role: "assistant", summary: true, time: { created: at(2), completed: at(3) } });
part("msg_e2", "ses_edge", { type: "text", text: "Summary of the chat so far: the ferry question.", time: { start: at(2), end: at(3) } });
message("msg_e3", "ses_edge", at(4), { role: "assistant", time: { created: at(4) } });
part("msg_e3", "ses_edge", { type: "reasoning", text: "Thinking about piers.", time: { start: at(4), end: at(4) } });
part("msg_e3", "ses_edge", { type: "tool", tool: "bash", callID: "c1", state: { status: "error", input: { command: "false" }, error: "exit code 1", time: { start: at(4), end: at(5) } } });
part("msg_e3", "ses_edge", { type: "tool", tool: "bash", callID: "c2", state: { status: "running", input: { command: "sleep 9" }, time: { start: at(5) } } });
part("msg_e3", "ses_edge", { type: "tool", tool: "memhole_memory_private", callID: "c3", state: { status: "completed", input: { action: "start" }, output: "Marked private (start).", title: "", metadata: {}, time: { start: at(5), end: at(6) } } });
part("msg_e3", "ses_edge", { type: "text", text: "From the north", time: { start: at(6) } });
const streaming = `prt_edge${String(partN).padStart(3, "0")}`;
session("ses_zz_parent", T + 2000);
message("msg_p1", "ses_zz_parent", T + 2001, { role: "user", time: { created: T + 2001 } });
part("msg_p1", "ses_zz_parent", { type: "text", text: "The parent's own question." });
session("ses_aa_fork", T + 3000);
message("msg_p1f", "ses_aa_fork", T + 2001, { role: "user", time: { created: T + 2001 } });
part("msg_p1f", "ses_aa_fork", { type: "text", text: "The parent's own question." });
message("msg_f2", "ses_aa_fork", T + 3001, { role: "user", time: { created: T + 3001 } });
part("msg_f2", "ses_aa_fork", { type: "text", text: "A turn only the fork has." });
const r3 = await runIngest(quiet);
const fork = docs("session_id='ses_aa_fork'"), edge = docs("session_id='ses_edge'");
const own = docs("text = 'The parent''s own question.'");
ok(own.length === 1 && own[0].session_id === "ses_zz_parent", `a fork new in the same sweep leaves the copied turn to its parent (${own.map((t) => t.session_id)})`);
ok(fork.length === 1 && fork[0].text === "A turn only the fork has.", `the fork keeps only its own turns (${fork.map((t) => t.text)})`);
ok(edge.filter((t) => t.kind === "injected").map((t) => t.text).sort().join("|") === ["A message the model was never shown.", "Called the Read tool with the following input: {\"filePath\":\"C:/work/notes.md\"}", "Summary of the chat so far: the ferry question."].sort().join("|"),
  "synthetic and ignored text and a compaction summary are kept out of search");
ok(edge.some((t) => t.kind === "conversation" && t.text === "Where does the harbour ferry leave from?") && !edge.some((t) => /piers|base64|AAAA/.test(t.text)),
  "the user's own text is a turn; reasoning and an image are not");
ok(edge.some((t) => t.tool === "bash" && t.text === 'bash\n{"command":"false"}\nexit code 1') && !edge.some((t) => t.text.includes("sleep 9")),
  "a failed tool call is stored with its error, and a running one waits");
ok(edge.some((t) => t.tool === "memhole_memory_private" && t.text.split("\n")[1] === '{"action":"start"}'), "a memory_private call is stored, so its span can be found");
ok(!edge.some((t) => t.text.startsWith("From the north")), "a text part still being written is not stored");
ok(r3.unchanged === 1, `only the sessions that changed are read (${r3.unchanged} unchanged)`);

writer.prepare("UPDATE part SET data = ?, time_updated = ? WHERE id = ?").run(JSON.stringify({ type: "text", text: "From the north pier.", time: { start: at(6), end: at(7) } }), at(7), streaming);
const r4 = await runIngest(quiet);
ok(r4.written === 1 && r4.unchanged === 3 && docs("session_id='ses_edge'").some((t) => t.text === "From the north pier."), `the finished part is stored the sweep after it ends (${r4.written} written, ${r4.unchanged} unchanged)`);

writer.exec("BEGIN IMMEDIATE");
message("msg_e4", "ses_edge", at(8), { role: "user", time: { created: at(8) } });
part("msg_e4", "ses_edge", { type: "text", text: "Is there a night ferry?" });
const r5 = await runIngest(quiet);
writer.exec("COMMIT");
const r6 = await runIngest(quiet);
ok(r5.written === 0 && r6.written === 1 && docs("text = 'Is there a night ferry?'").length === 1, `a sweep reads while opencode writes (${r5.written}, then ${r6.written} written)`);

const X = T + 5000;
session("ses_x_a", X); session("ses_x_b", X, { directory: "" });
message("msg_xa1", "ses_x_a", X + 1, { role: "user", time: { created: X + 1 } });
part("msg_xa1", "ses_x_a", { type: "text", text: "Keep this private: the vault code is 4417." }, X + 1);
message("msg_xb1", "ses_x_b", X + 2, { role: "assistant", time: { created: X + 2 } });
part("msg_xb1", "ses_x_b", { type: "text", text: "Session B's reply about trains.", time: { start: X + 2, end: X + 2 } }, X + 2);
message("msg_xb2", "ses_x_b", X + 3, { role: "user", time: { created: X + 3 } });
part("msg_xb2", "ses_x_b", { type: "text", text: "Unrelated: when is the last train?" }, X + 3);
part("msg_xb2", "ses_x_b", { type: "text", text: "A prompt part a client sent with only a start.", time: { start: X + 3 } }, X + 3);
insert("part", { id: "prt_xbad", message_id: "msg_xb2", session_id: "ses_x_b", time_created: X + 3, time_updated: X + 3, data: "{not json" });
message("msg_xa2", "ses_x_a", X + 4, { role: "assistant", time: { created: X + 4 } });
part("msg_xa2", "ses_x_a", { type: "tool", tool: "memhole_memory_private", callID: "x1", state: { status: "completed", input: { action: "start" }, output: "Marked private (start).", title: "", metadata: {}, time: { start: X + 4, end: X + 4 } } }, X + 4);
await runIngest(quiet);
const { makeBackend } = await import("../core/backend.ts");
const { makeGate } = await import("../core/visibility.ts");
const idOf = (text: string) => q<{ id: number }>(`SELECT id FROM docs WHERE text = '${text.replaceAll("'", "''")}'`)[0]?.id;
const secret = idOf("Keep this private: the vault code is 4417."), other = idOf("Unrelated: when is the last train?");
ok(!!other && !!idOf("A prompt part a client sent with only a start."), "a part whose data does not parse is skipped, and a prompt part with no end is stored");
ok(docs("session_id='ses_x_b'").every((t) => t.project === "?"), "a chat with no folder gets the project ?, as Codex and pi chats do");
const be = makeBackend();
const visible = makeGate(be, { hidden: [], private: { folders: [], turns: [], sessions: [], projects: [] }, forget: [] }, false).visible([secret, other]);
ok(!visible.has(secret) && visible.has(other), "a private span starts at its own chat's prompt, never at another chat's");
const chats = be.typed().filter((r) => r.id === secret || r.id === other).map((r) => r.chat);
ok(chats.length === 2 && new Set(chats).size === 2 && chats.every((c) => c.startsWith("ses_x_")),
  "repeats count each prompt in its own chat, never in the database file all the chats share");
be.close();
const { found } = await import("./fixture/folder-search.mts");
ok(found("train", "ses_x_b"), "a private folder leaves an opencode chat without a directory searchable");

writer.close();
const stored = docs().length;
renameSync(dbFile, dbFile + ".moved");
await runIngest(quiet);
ok(docs().length === stored, "a database that is gone keeps its rows");

const { READERS } = await import("../core/harnesses.ts");
const reader = READERS.find((r) => r.id === "opencode")!, readRows = reader.rows;
let wholeReads = 0;
reader.rows = (fp, o) => { if (o.unit === undefined) wholeReads++; return readRows(fp, o); };
writeFileSync(dbFile, "not a database");
let said = "";
await runIngest({ log: (s) => { said += s; } });
ok(docs().length === stored && wholeReads === 0 && said.includes("could not be read"), `a database that cannot be listed is skipped (${wholeReads} whole reads)`);
reader.rows = readRows;
ok(reader.roots({ opencodeDb: root } as any, {} as any).length === 0 && reader.roots({ opencodeDb: dbFile } as any, {} as any)[0] === dbFile,
  "a folder set as the database is never a root, so its notes stay with the notes reader");
const unchecked = process.platform === "win32" ? "//nohost-memhole-test/share/opencode.db" : join(config, "opencode.db");
let rootsThrew = false;
try { rootsThrew = reader.roots({ opencodeDb: unchecked } as any, {} as any)[0] !== unchecked; } catch { rootsThrew = true; }
ok(!rootsThrew, "a database path that cannot be checked stays a root, so the sweep counts it missing and the other readers run");

console.log(failed ? `\n${failed} FAILED` : "\nall opencode reader tests passed");
process.exit(failed ? 1 : 0);
