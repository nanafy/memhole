import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, utimesSync, rmSync, existsSync, statSync, renameSync, symlinkSync, unlinkSync, chmodSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import * as zlib from "node:zlib";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-ingest-"));
const projects = join(root, "projects");
const proj = join(projects, "proj-a");
mkdirSync(join(proj, "subagents"), { recursive: true });
mkdirSync(join(proj, "memory"), { recursive: true });
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.MEMHOLE_DB = join(root, "index.db");

let embedCalls = 0, probeCalls = 0;
let serverDown = false;
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  if (serverDown) throw new Error("ECONNREFUSED");
  const inputs: string[] = JSON.parse(init.body).input;
  if (inputs.length === 1 && inputs[0] === "x") probeCalls++; else embedCalls++;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest, planChats, DOC_PREFIX, readerKey, installedVersion } = await import("../core/ingest.ts");
const { READERS } = await import("../core/harnesses.ts");
const { codexContextFiles } = await import("../core/codex-context.mjs");
const { getConfig, readIndexSettings } = await import("../core/config.ts");
const cfg = getConfig();

const line = (o: object) => JSON.stringify(o) + "\n";
const user = (uuid: string, sid: string, ts: string, text: string, extra: object = {}) =>
  line({ type: "user", uuid, sessionId: sid, timestamp: ts, message: { role: "user", content: text }, ...extra });
const asst = (uuid: string, sid: string, ts: string, text: string) =>
  line({ type: "assistant", uuid, sessionId: sid, timestamp: ts, message: { role: "assistant", content: [{ type: "text", text }, { type: "tool_use", id: "t", name: "Read", input: {} }] } });

const S1 = "sess-0001";
const parent = join(proj, `${S1}.jsonl`);
writeFileSync(parent,
  user("u1", S1, "2026-08-01T10:00:00.000Z", "hello alpha, let us discuss the schema decision") +
  asst("u2", S1, "2026-08-01T10:01:00.000Z", "The schema decision favours a chunk-level index with parent collapse.") +
  user("u3", S1, "2026-08-01T10:02:00.000Z", "Base directory for this skill: /skills/x\n# Some Skill\nlong injected body", { isMeta: true }) +
  user("u4", S1, "2026-08-01T10:03:00.000Z", "<task-notification>\n<task-id>abc</task-id>\nfinished") +
  line({ type: "user", uuid: "u5", sessionId: S1, timestamp: "2026-08-01T10:04:00.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "ok" }] } }) +
  "not json at all\n" +
  line({ type: "progress", uuid: "p1" }),
);
writeFileSync(join(proj, "subagents", "agent-1.jsonl"),
  user("s1", S1, "2026-08-01T10:01:30.000Z", "subagent exploring the repo for the schema question") +
  asst("s2", S1, "2026-08-01T10:02:30.000Z", "Subagent found the reranker approach in search.ts."),
);
const noteA = join(proj, "memory", "note-a.md"), noteB = join(proj, "memory", "note-b.md");
writeFileSync(noteA, "---\nname: note-a\ndescription: x\n---\n\nMemory note A about the vector index and recall.\n");
writeFileSync(noteB, "---\nname: note-b\n---\n\nMemory note B about the reranker tradeoff.\n");
writeFileSync(join(proj, "memory", "MEMORY.md"), "- [note-a](note-a.md)\n");
const noteTime = new Date(1_700_000_000_000);
utimesSync(noteA, noteTime, noteTime);

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const open = () => { const db = new Database(cfg.dbPath, { readonly: true }); sqliteVec.load(db); return db; };
const q = <T = any,>(sql: string, ...a: unknown[]): T[] => { const db = open(); try { return db.prepare(sql).all(...a) as T[]; } finally { db.close(); } };
const n = (sql: string, ...a: unknown[]) => (q<{ n: number }>(sql, ...a)[0]).n;
const quiet = { log: () => {} };

writeFileSync(join(root, "recall.jsonl"), JSON.stringify({ kind: "fire" }));
const r1 = await runIngest(quiet);
ok(!existsSync(join(root, "recall.jsonl")), "a sweep deletes the old recall log beside the index");
ok(r1.written === 9 && r1.found === 9, `run 1 wrote ${r1.written} rows (4 conversation turns + 2 archived + 1 tool pair + 2 notes = 9)`);
ok(n("SELECT COUNT(*) n FROM docs") === 9, "docs holds exactly the 9 rows (malformed and non-message lines skipped; the subagent's unanswered call is not a row)");
ok(n("SELECT COUNT(*) n FROM docs WHERE kind='injected'") === 1 && n("SELECT COUNT(*) n FROM docs WHERE kind='notification'") === 1,
  "isMeta row archived as injected, <task-notification> row as notification");
ok(n("SELECT COUNT(*) n FROM chunks WHERE doc_id IN (SELECT id FROM docs WHERE kind<>'conversation')") === 0, "archived rows own no chunk");
ok(n("SELECT COUNT(*) n FROM chunks") === 6 && n("SELECT COUNT(*) n FROM vec") === 6 && n("SELECT COUNT(*) n FROM fts") === 6, "6 conversation rows -> 6 chunks = 6 vectors = 6 fts rows");
ok(n("SELECT COUNT(*) n FROM docs WHERE path LIKE '%/subagents/%' AND session_id = ?", S1) === 2, "subagent rows keep their own path under the parent's session id");
ok(n("SELECT COUNT(*) n FROM docs WHERE project = 'proj-a'") === 9, "project key parsed from the path after /projects/");
const noteRow = q<{ ts: string; text: string }>("SELECT ts, text FROM docs WHERE source='memory' AND path = ?", noteA.replace(/\\/g, "/"))[0];
ok(!!noteRow && noteRow.ts === statSync(noteA).mtime.toISOString() && noteRow.text.startsWith("Memory note A"), `note carries its file mtime as ts and the body without frontmatter`);
ok(n("SELECT COUNT(*) n FROM docs WHERE path LIKE '%MEMORY.md'") === 0, "MEMORY.md (the index) is not a row");
ok(!existsSync(cfg.lockPath), "lock released after the run");
const { acquireIngestLock } = await import("../core/ingest.ts");
const freshDb = join(root, "no-data-folder-yet", "memory.db");
const releaseFresh = acquireIngestLock(freshDb, () => {});
const tookFresh = existsSync(freshDb + ".lock") && existsSync(freshDb + ".ingest-lock");
releaseFresh();
ok(tookFresh && !existsSync(freshDb + ".lock"),"a first sweep takes its lock before anything made the data folder");
ok(embedCalls === 1 && probeCalls === 1, `one in-process readiness probe + one batch call (${probeCalls}/${embedCalls}); no child process spawned`);
const callsAfter1 = embedCalls;
const meta = q<{ key: string; value: string }>("SELECT key, value FROM meta");
ok(meta.some((m) => m.key === "embed_model"), "fresh index records its embedding model in meta");
ok(!meta.some((m) => m.key === "first_index"), "a first sweep that reaches its end clears the first-index mark");
ok(meta.some((m) => m.key === "keywords_spaced"), "and the sweep has looked for passages in scripts without spaces");
const { makeBackend } = await import("../core/backend.ts");
const newIndex = makeBackend(join(root, "new.db"));
ok(newIndex.firstIndexPending(), "a new index starts with the first-index mark, so gpu auto puts its first sweep on the GPU");
newIndex.markFirstIndexDone();
ok(!newIndex.firstIndexPending(), "marking the first index done clears it");
newIndex.close();
ok(DOC_PREFIX.length > 0, "doc prefix comes from the model registry");

const r2 = await runIngest(quiet);
ok(r2.found === 0 && r2.written === 0 && embedCalls === callsAfter1 && n("SELECT COUNT(*) n FROM docs") === 9, "unchanged corpus: hash-skip everything, zero embed calls");
ok(r2.unchanged === 2, `unchanged corpus: both transcripts are skipped without a read (${r2.unchanged})`);
const noteText = readFileSync(noteA, "utf8");
writeFileSync(noteA, "0".repeat(Buffer.byteLength(noteText)));
utimesSync(noteA, noteTime, noteTime);
const rskip = await runIngest(quiet);
ok(rskip.memReconciled === 0 && rskip.orphansPurged === 0 && embedCalls === callsAfter1 &&
  q<{ text: string }>("SELECT text FROM docs WHERE source='memory' AND path = ?", noteA.replace(/\\/g, "/"))[0]?.text.startsWith("Memory note A"),
  "unchanged note: skipped by its mark without a read, and not purged as deleted");
writeFileSync(noteA, noteText);
const keep = { redactSecrets: false, keepToolDays: null };
ok(readerKey("1.3.0", keep) !== readerKey("1.3.1", keep) && readerKey("1.3.0", keep) !== readerKey("1.3.0", { ...keep, redactSecrets: true }) &&
  readerKey("1.3.0", keep) !== readerKey("1.3.0", { ...keep, keepToolDays: 30 }), "a new mem version or a change to either row setting reads every file again");
ok(/^\d+\.\d+\.\d+/.test(installedVersion()), `a sweep from source reads the real version from package.json, not "dev" (${installedVersion()})`);

writeFileSync(noteA, "---\nname: note-a\n---\n\nMemory note A REWRITTEN about the vector index.\n");
const r3 = await runIngest(quiet);
ok(r3.memReconciled === 1 && r3.written === 1 && n("SELECT COUNT(*) n FROM docs WHERE source='memory'") === 2 &&
   n("SELECT COUNT(*) n FROM docs WHERE text LIKE '%REWRITTEN%'") === 1 && embedCalls === callsAfter1 + 1,
  "edited note: exactly one current row per path, old version gone, one embed call");

const before = q<{ id: number; ts: string }>("SELECT id, ts FROM docs WHERE source='memory' AND path = ?", noteB.replace(/\\/g, "/"))[0];
const later = new Date(Date.now() + 3600_000);
utimesSync(noteB, later, later);
const callsBefore4 = embedCalls;
await runIngest(quiet);
const after = q<{ id: number; ts: string }>("SELECT id, ts FROM docs WHERE source='memory' AND path = ?", noteB.replace(/\\/g, "/"))[0];
ok(after.id === before.id && after.ts !== before.ts && after.ts === statSync(noteB).mtime.toISOString() && embedCalls === callsBefore4,
  "touched note: same row, ts re-stamped to the new mtime, zero embed calls");

rmSync(noteB);
const r5 = await runIngest(quiet);
ok(r5.orphansPurged === 1 && n("SELECT COUNT(*) n FROM docs WHERE source='memory'") === 1 &&
   n("SELECT COUNT(*) n FROM chunks") === n("SELECT COUNT(*) n FROM vec") && n("SELECT COUNT(*) n FROM chunks") === n("SELECT COUNT(*) n FROM fts"),
  "deleted note: orphan row purged, chunks/vec/fts stay in lockstep");

appendFileSync(parent, user("u6", S1, "2026-08-01T10:05:00.000Z", "one more turn appended after the first sweep"));
const callsBefore6 = embedCalls;
const r6 = await runIngest(quiet);
ok(r6.found === 1 && r6.written === 1 && embedCalls === callsBefore6 + 1 && n("SELECT COUNT(*) n FROM docs WHERE source='transcript'") === 7,
  "appended turn: exactly one new row, one embed call");
ok(r6.unchanged === 1, `appended turn: the grown transcript is read, the untouched subagent file is skipped (${r6.unchanged})`);

serverDown = true;
let docCalls = 0;
const cpuEncoder = { ...fakeEncoder, async embedDocs(docs: string[]) { docCalls++; return docs.map(fakeEmbed); } };
appendFileSync(parent, user("u7", S1, "2026-08-01T10:06:00.000Z", "a turn indexed with no embed server at all"));
const callsBefore7 = embedCalls;
const r7cpu = await runIngest({ ...quiet, encoder: cpuEncoder });
ok(r7cpu.written === 1 && docCalls === 1 && embedCalls === callsBefore7 && n("SELECT COUNT(*) n FROM vec") === n("SELECT COUNT(*) n FROM chunks"),
  "no server + no llamaServerBin: in-process encoder embeds the row, zero HTTP calls, vec stays in lockstep");
process.env.EMBED_BACKEND = "server";
appendFileSync(parent, user("u8", S1, "2026-08-01T10:07:00.000Z", "a turn that must fail when the server is forced"));
let forced = "";
try { await runIngest({ ...quiet, encoder: cpuEncoder }); } catch (e) { forced = (e as Error).message; }
ok(/EMBED_BACKEND=server/.test(forced) && !existsSync(cfg.lockPath), "EMBED_BACKEND=server with no server: refuses instead of silently using the CPU, lock released");
delete process.env.EMBED_BACKEND;
serverDown = false;
const callsBefore8 = embedCalls;
const r8 = await runIngest(quiet);
ok(r8.written === 1 && embedCalls === callsBefore8 + 1, "server back: the turn the forced run refused is embedded over HTTP, because a sweep that throws saves no marks");

const cx = (ts: string, type: string, payload: object) => line({ timestamp: ts, type, payload });
const msg = (ts: string, role: string, text: string, extra: object = {}) =>
  cx(ts, "response_item", { type: "message", role, content: [{ type: role === "assistant" ? "output_text" : "input_text", text }], ...extra });
const kinds = (...content_item_kinds: string[]) => ({ internal_chat_message_metadata_passthrough: { content_item_kinds } });
const turns = (ts: string) =>
  msg(ts, "developer", "<permissions instructions>workspace-write</permissions instructions>") +
  msg(ts, "user", "\n<environment_context>\n  <cwd>C:\\code\\demo</cwd>\n</environment_context>") +
  msg(ts, "user", "Summary of the earlier turns in this thread", kinds("compaction.summary")) +
  msg(ts, "user", "how does the codex reader pick a project key") +
  cx(ts, "event_msg", { type: "user_message", message: "how does the codex reader pick a project key", kind: "plain" }) +
  msg(ts, "assistant", "It replaces every non-alphanumeric character of the cwd with a dash.", kinds("unknown")) +
  msg(ts, "user", "yes, read the archived sessions too", kinds("user.answered_question"));
const sessionMeta = (ts: string, id: string, extra: object = {}) =>
  cx(ts, "session_meta", { id, timestamp: ts, cwd: "C:\\code\\demo", originator: "codex", cli_version: "0.0.0", ...extra });
const codexDay = join(root, "codex", "sessions", "2026", "09", "14");
mkdirSync(codexDay, { recursive: true });
const rolloutA = join(codexDay, "rollout-2026-09-14T10-00-00-aaaa.jsonl");
writeFileSync(rolloutA,
  sessionMeta("2026-09-14T10:00:00.000Z", "cx-1") + turns("2026-09-14T10:00:01.000Z") +
  cx("2026-09-14T10:00:02.000Z", "response_item", { type: "function_call", name: "shell", arguments: "{}", call_id: "c1" }) +
  cx("2026-09-14T10:00:03.000Z", "response_item", { type: "function_call_output", call_id: "c1", output: "done" }) +
  cx("2026-09-14T10:00:03.500Z", "response_item", { type: "function_call_output", output: "an output with no call id" }) +
  cx("2026-09-14T10:00:04.000Z", "compacted", { message: "", replacement_history: [{ type: "message", role: "user", content: [{ type: "input_text", text: "a replacement history turn" }] }] }) +
  cx("2026-09-14T10:00:05.000Z", "turn_context", { cwd: "C:\\code\\demo" }),
);
const claudeDocs = n("SELECT COUNT(*) n FROM docs WHERE agent='claude'");
const rc1 = await runIngest(quiet);
const codexRows = q<{ project: string; session_id: string; kind: string; role: string }>("SELECT project, session_id, kind, role FROM docs WHERE agent='codex' AND kind <> 'tool'");
const codexTools = q<{ tool: string; text: string }>("SELECT tool, text FROM docs WHERE agent='codex' AND kind = 'tool'");
ok(rc1.written === 6 && codexRows.length === 5, `codex rollout: 5 message rows and 1 tool row (${rc1.written}); developer, event_msg and compacted lines are not rows`);
ok(codexTools.length === 1 && codexTools[0].tool === "shell" && codexTools[0].text === "shell\n{}\ndone", "a codex call pairs with its output by call_id; an output with no call_id is skipped");
ok(codexRows.filter((r) => r.kind === "conversation").length === 3 && codexRows.filter((r) => r.kind === "injected").length === 2,
  "user-role context kinds are injected; assistant unknown kinds and user.* messages remain conversation");
ok(codexRows.every((r) => r.project === "C--code-demo" && r.session_id === "cx-1" && (r.role === "user" || r.role === "assistant")),
  "project key from session_meta.cwd matches the Claude key for the same folder; session id from session_meta.id");
ok(n("SELECT COUNT(*) n FROM vec WHERE agent='codex'") === 3 && n("SELECT COUNT(*) n FROM docs WHERE agent='claude'") === claudeDocs,
  "codex conversation rows get vectors tagged codex; claude rows untouched");

const rolloutB = join(codexDay, "rollout-2026-09-14T11-00-00-bbbb.jsonl");
writeFileSync(rolloutB,
  sessionMeta("2026-09-14T11:00:00.000Z", "cx-2", { forked_from_id: "cx-1" }) + turns("2026-09-14T11:00:01.000Z") +
  cx("2026-09-14T10:00:02.000Z", "response_item", { type: "function_call", name: "shell", arguments: "{}", call_id: "c1" }) +
  cx("2026-09-14T10:00:03.000Z", "response_item", { type: "function_call_output", call_id: "c1", output: "done" }) +
  cx("2026-09-14T11:00:02.000Z", "event_msg", { type: "thread_settings_applied", thread_id: "cx-2" }) +
  msg("2026-09-14T11:00:03.000Z", "user", "a question only the fork asked") +
  msg("2026-09-14T11:00:04.000Z", "assistant", "an answer only the fork gave"),
);
const rc2 = await runIngest(quiet);
ok(rc2.written === 2 && n("SELECT COUNT(*) n FROM docs WHERE session_id='cx-2'") === 2, `forked rollout: only the 2 new turns are written, not the copied prefix or its tool call (${rc2.written})`);

const archived = join(root, "codex", "archived_sessions");
mkdirSync(archived, { recursive: true });
const archivedA = join(archived, "rollout-2026-09-14T10-00-00-aaaa.jsonl");
renameSync(rolloutA, archivedA);
appendFileSync(archivedA, msg("2026-09-14T12:00:00.000Z", "user", "a turn added after the session was archived"));
const hasZstd = typeof zlib.zstdCompressSync === "function";
writeFileSync(join(codexDay, "rollout-2026-09-13T09-00-00-cccc.jsonl.zst"), hasZstd
  ? zlib.zstdCompressSync(Buffer.from(sessionMeta("2026-09-13T09:00:00.000Z", "cx-zstd") + msg("2026-09-13T09:00:01.000Z", "user", "a compressed Codex session is searchable")))
  : "zstd frame");
let codexLog = "";
const rc3 = await runIngest({ log: (s: string) => { codexLog += s; } });
ok(rc3.written === (hasZstd ? 2 : 1) && (hasZstd
  ? n("SELECT COUNT(*) n FROM docs WHERE session_id='cx-zstd'") === 1
  : /skipped 1 compressed Codex session/.test(codexLog)),
  `archived rollout deduplicates its move; compressed Codex sessions are read when Node supports zstd (${rc3.written})`);
ok(n("SELECT COUNT(*) n FROM chunks") === n("SELECT COUNT(*) n FROM vec") && n("SELECT COUNT(*) n FROM chunks") === n("SELECT COUNT(*) n FROM fts"),
  "chunks/vec/fts stay in lockstep with codex rows");

const toolUse = (uuid: string, ts: string, id: string, name: string, input: object) =>
  line({ type: "assistant", uuid, sessionId: S1, timestamp: ts, message: { role: "assistant", content: [{ type: "tool_use", id, name, input }] } });
const toolResult = (uuid: string, ts: string, id: string, content: unknown) =>
  line({ type: "user", uuid, sessionId: S1, timestamp: ts, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] } });
const token = "ghp_" + "a1B2".repeat(9);
const toolFile = join(proj, "sess-tools.jsonl");
const toolPath = toolFile.replace(/\\/g, "/");
writeFileSync(toolFile,
  user("v1", S1, "2026-08-02T09:00:00.000Z", "read the config and run the build") +
  toolResult("v2", "2026-08-02T09:00:02.000Z", "early", "result written before its call") +
  toolUse("v3", "2026-08-02T09:00:01.000Z", "early", "Read", { file_path: "a.ts" }) +
  toolUse("v4", "2026-08-02T09:00:03.000Z", "unpaired", "Read", { file_path: "b.ts" }) +
  toolResult("v5", "2026-08-02T09:00:04.000Z", "orphan", "a result with no call") +
  toolUse("v6", "2026-08-02T09:00:05.000Z", "bash", "Bash", { command: "npm run build" }) +
  toolResult("v7", "2026-08-02T09:00:06.000Z", "bash", [{ type: "text", text: `built with ${token}` }, { type: "image", source: {} }]) +
  toolUse("v8", "2026-08-02T09:00:07.000Z", "mem", "mcp__plugin_mem_memory-search__memory_search", { query: "x" }) +
  toolResult("v9", "2026-08-02T09:00:08.000Z", "mem", "old hits") +
  asst("v10", S1, "2026-08-02T09:00:09.000Z", "The build passed."),
);
const rt = await runIngest(quiet);
const toolRows = q<{ id: number; tool: string; role: string; source: string; text: string }>("SELECT id, tool, role, source, text FROM docs WHERE path = ? AND kind = 'tool' ORDER BY ts", toolPath);
ok(rt.written === 5 && toolRows.map((r) => r.tool).join(",") === "Read,Bash,mcp__plugin_mem_memory-search__memory_search",
  `tool rows: a result written before its call still pairs; an unpaired call or result is no row (${toolRows.map((r) => r.tool)})`);
ok(toolRows.every((r) => r.role === "tool" && r.source === "tool") && toolRows[0].text === 'Read\n{"file_path":"a.ts"}\nresult written before its call',
  "a tool row holds the name, the input JSON and the result text, in the 'tool' source lane");
ok(toolRows[1].text.endsWith(`built with ${token}`), "by default a secret in tool output is kept verbatim so it can be recalled; the image block adds no text");
ok(n("SELECT COUNT(*) n FROM chunks WHERE doc_id IN (SELECT id FROM docs WHERE kind = 'tool')") === 0, "with no index.tools setting, tool rows own no chunk");

const { zoom } = await import("../core/search.ts");
const { SqliteBackend } = await import("../core/backend.ts");
const zdb = open();
const zbe = new SqliteBackend(zdb);
const turnWindow = zoom(zbe, q<{ id: number }>("SELECT id FROM docs WHERE path = ? AND role = 'user'", toolPath)[0].id)!.window;
const toolWindow = zoom(zbe, toolRows[1].id)!.window;
zdb.close();
ok(turnWindow.length === 2 && turnWindow.every((w) => w.role !== "tool"), "a zoom on a conversation turn windows over turns only");
ok(toolWindow.filter((w) => w.role === "tool").length === 3 && toolWindow.some((w) => w.role === "user"), "a zoom on a tool row shows the tool rows and turns around it");

const setIndex = (index: object) => writeFileSync(join(root, "config.json"), JSON.stringify({ index }));
const chunked = (tool: string) => n("SELECT COUNT(*) n FROM docs d WHERE d.tool = ? AND EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id = d.id)", tool);
const { ALL_LANES } = await import("../core/lanes.ts");
const lockstep = () => {
  const chunks = n("SELECT COUNT(*) n FROM chunks");
  return chunks === ALL_LANES.reduce((s, l) => s + n(`SELECT COUNT(*) n FROM ${l.vec}`), 0) &&
    chunks === ALL_LANES.reduce((s, l) => s + n(`SELECT COUNT(*) n FROM ${l.fts}`), 0) &&
    n("SELECT COUNT(*) n FROM vec WHERE source IN ('tool', 'document')") === 0;
};
setIndex({ tools: ["Read"] });
const callsBeforeOn = embedCalls;
const ron = await runIngest(quiet);
ok(ron.toolsEmbedded === 2 && embedCalls === callsBeforeOn + 1 && chunked("Read") === 2 && chunked("Bash") === 0 && lockstep(),
  `tools ["Read"]: the 2 stored Read rows are embedded in one call, Bash stays archived, indexes in lockstep (${ron.toolsEmbedded})`);
setIndex({ tools: [] });
const roff = await runIngest(quiet);
ok(roff.toolsEmbedded === 0 && chunked("Read") === 2, "tools [] again: the Read chunks stay");
setIndex({ tools: ["*"] });
const rall = await runIngest(quiet);
ok(rall.toolsEmbedded === 2 && chunked("Bash") === 1 && chunked("shell") === 1 && chunked("mcp__plugin_mem_memory-search__memory_search") === 0 && lockstep(),
  `tools ["*"]: every stored tool is embedded except mem's own (${rall.toolsEmbedded})`);

const rerankNames = ["memory_rerank", "mcp__memory_search__memory_rerank", "mcp__plugin_mem_memory-search__memory_rerank", "mcp__memhole__memory_rerank", "mcp__plugin_memhole_memhole__memory_rerank"];
writeFileSync(join(proj, "sess-rerank.jsonl"), rerankNames.map((name, i) =>
  toolUse(`rank-call-${i}`, "2026-08-02T10:00:00.000Z", `rank-${i}`, name, { query: "old fact", ids: [1] }) +
  toolResult(`rank-result-${i}`, "2026-08-02T10:00:01.000Z", `rank-${i}`, "previously recalled fact")
).join(""));
for (const tools of [["mcp__*"], ["*"]]) {
  setIndex({ tools });
  const ranked = await runIngest(quiet);
  ok(ranked.toolsEmbedded === 0 && rerankNames.every(name => chunked(name) === 0) &&
    n("SELECT COUNT(*) n FROM docs WHERE tool LIKE '%memory_rerank'") === rerankNames.length && lockstep(),
    `tools ${JSON.stringify(tools)} stores rerank results without making them searchable`);
}

const secretFile = join(proj, "sess-secret.jsonl");
writeFileSync(secretFile,
  toolUse("x1", "2026-08-03T08:00:00.000Z", "secret", "Bash", { command: "cat .env" }) +
  toolResult("x2", "2026-08-03T08:00:01.000Z", "secret", `GITHUB_TOKEN=${token}`));
setIndex({ tools: ["*"], redactSecrets: true });
const rredact = await runIngest(quiet);
ok(rredact.unchanged === 0, `switching redactSecrets reads every transcript again (${rredact.unchanged} skipped)`);
const secretText = q<{ text: string }>("SELECT text FROM docs WHERE path = ?", secretFile.replace(/\\/g, "/"))[0]?.text ?? "";
ok(secretText.endsWith("GITHUB_TOKEN=[REDACTED:github-pat]"), "with index.redactSecrets true, a token in new tool output is blanked before it is stored");
rmSync(secretFile);
setIndex({ tools: ["*"] });

const bigFile = join(proj, "sess-big.jsonl");
writeFileSync(bigFile,
  toolUse("w1", "2026-08-03T09:00:00.000Z", "big", "Bash", { command: "cat huge.log" }) +
  toolResult("w2", "2026-08-03T09:00:01.000Z", "big", Array.from({ length: 4000 }, (_, i) => `log line ${i} with some words in it`).join("\n").repeat(3)));
const callsBeforeBig = embedCalls;
const rbig = await runIngest(quiet);
const bigChunks = n("SELECT COUNT(*) n FROM chunks WHERE doc_id IN (SELECT id FROM docs WHERE path = ?)", bigFile.replace(/\\/g, "/"));
ok(rbig.written === 1 && bigChunks > 200 && embedCalls - callsBeforeBig === 4 * Math.floor(bigChunks / 200) + Math.ceil((bigChunks % 200) / 64) && lockstep(),
  `a tool output of ${bigChunks} passages is embedded in ${embedCalls - callsBeforeBig} requests of at most 64`);

writeFileSync(join(codexDay, "rollout-2026-09-14T13-00-00-dddd.jsonl"),
  sessionMeta("2026-09-14T13:00:00.000Z", "cx-4") + msg("2026-09-14T13:00:01.000Z", "user", "a codex turn the agents setting leaves out"));
const notesBefore = n("SELECT COUNT(*) n FROM docs WHERE source='memory'");
setIndex({ agents: ["claude"] });
const rclaude = await runIngest(quiet);
ok(rclaude.written === 0 && n("SELECT COUNT(*) n FROM docs WHERE session_id='cx-4'") === 0, "agents [claude]: codex rollouts are not read");
setIndex({ agents: ["codex"] });
const rcodex = await runIngest(quiet);
ok(rcodex.written === 1 && rcodex.orphansPurged === 0 && n("SELECT COUNT(*) n FROM docs WHERE source='memory'") === notesBefore,
  "agents [codex]: the rollout is read, and memory notes are not purged as deleted");
writeFileSync(join(root, "config.json"), "{}");

renameSync(projects, `${projects}-away`);
const rgone = await runIngest(quiet);
renameSync(`${projects}-away`, projects);
ok(rgone.orphansPurged === 0 && n("SELECT COUNT(*) n FROM docs WHERE source='memory'") === notesBefore,
  "a missing Claude projects folder keeps Claude's memory notes, so a moved or unmounted folder costs nothing");

const mirrorAgents = READERS.filter((r) => r.keep === "mirror").map((r) => r.agent);
ok(new Set(mirrorAgents).size === mirrorAgents.length, `every mirror reader has its own agent label, which the orphan pass uses to find a row's reader (${mirrorAgents})`);

const broken = join(proj, "broken");
symlinkSync(join(root, "nowhere"), broken, "junction");
appendFileSync(parent, user("u9", S1, "2026-08-01T10:09:00.000Z", "a turn indexed past a broken link"));
let brokenLog = "";
const rbroken = await runIngest({ log: (s: string) => { brokenLog += s; } });
unlinkSync(broken);
ok(rbroken.written === 1 && rbroken.orphansPurged === 0 && /skipped 1 folder\(s\) or link\(s\) that could not be read/.test(brokenLog),
  "a broken link in a source folder is skipped and logged, and the same sweep still indexes the new turn");

const memRows = () => n("SELECT COUNT(*) n FROM docs WHERE source = 'memory'");
const memBefore = memRows();
symlinkSync(proj, join(projects, "proj-link"), "junction");
await runIngest(quiet);
await runIngest(quiet);
unlinkSync(join(projects, "proj-link"));
ok(memRows() === memBefore, `a memory note reached through a linked folder is read once, sweep after sweep (${memRows()} rows, ${memBefore} before)`);

utimesSync(noteA, new Date(), new Date(Date.now() + 5000));
if (process.platform === "win32") spawnSync("icacls", [noteA, "/deny", `${process.env.USERNAME}:(R)`], { stdio: "ignore" });
else chmodSync(noteA, 0);
const noteLocked = (() => { try { readFileSync(noteA); return false; } catch { return true; } })();
if (noteLocked) {
  appendFileSync(parent, user("u20", S1, "2026-08-01T10:20:00.000Z", "a turn indexed beside a locked note"));
  let lockLog = "";
  const rlock = await runIngest({ log: (s: string) => { lockLog += s; } });
  ok(rlock.written === 1 && rlock.orphansPurged === 0 && memRows() === memBefore && /skipped 1 file\(s\) that could not be read/.test(lockLog),
    "a note that cannot be read is skipped and logged, keeps its row, and the turn in the same sweep is indexed");
} else console.log("skip  this user can read a file with no read permission, so the locked note cannot be tested");
if (process.platform === "win32") spawnSync("icacls", [noteA, "/remove:d", process.env.USERNAME!], { stdio: "ignore" });
else chmodSync(noteA, 0o644);
await runIngest(quiet);

const { projectKey } = await import("../core/harnesses.ts");
const vault = join(root, "My Vault");
mkdirSync(join(vault, ".obsidian", "plugins", "x"), { recursive: true });
mkdirSync(join(vault, ".trash"), { recursive: true });
mkdirSync(join(vault, "Daily"), { recursive: true });
mkdirSync(join(vault, "Templates"), { recursive: true });
writeFileSync(join(vault, ".obsidian", "workspace.json"), "{}");
writeFileSync(join(vault, ".obsidian", "plugins", "x", "README.md"), "a plugin readme that stays out");
writeFileSync(join(vault, ".trash", "old.md"), "a trashed note that stays out");
const daily = join(vault, "Daily", "2026-10-25.md");
writeFileSync(daily, "---\ntags: [journal]\n---\n\nSam asked for vault search today.\n");
writeFileSync(join(vault, "Templates", "Book.md"), "---\nauthor:\ngenre:\n---\n");
const evergreen = join(vault, "Evergreen notes.md");
writeFileSync(evergreen, "Notes that grow over time.\n");
writeFileSync(join(vault, "cover.png"), "png");
symlinkSync(join(root, "nowhere"), join(vault, "broken"), "junction");
const vaultKey = projectKey(vault);
const vaultRows = () => q<{ path: string; text: string; project: string }>("SELECT path, text, project FROM docs WHERE agent = 'notes' ORDER BY path");
const claudeNotes = () => n("SELECT COUNT(*) n FROM docs WHERE source = 'memory' AND agent = 'claude'");
const claudeNotesBefore = claudeNotes();
appendFileSync(parent, user("u10", S1, "2026-08-01T10:10:00.000Z", "a chat turn indexed in the same sweep as the vault"));
setIndex({ folders: [vault] });
let v1log = "";
const rv1 = await runIngest({ log: (s: string) => { v1log += s; } });
const v1 = vaultRows();
ok(rv1.written === 3 && v1.length === 2 && v1.every((r) => !r.path.includes("/.")),
  `notes folder: one row for each of the 2 visible notes with a body, plus the chat turn; nothing under .obsidian or .trash, no .png, no empty template (${v1.length})`);
ok(/skipped 1 folder\(s\) or link\(s\) that could not be read/.test(v1log), "the broken link is skipped and named in the sweep log, and the sweep goes on");
ok(v1.every((r) => r.project === vaultKey) && q("SELECT 1 FROM docs WHERE agent = 'notes' AND source <> 'memory'").length === 0,
  `a note's project is its folder's key (${vaultKey}) and its source is memory`);
ok(v1.find((r) => r.path.endsWith("/Evergreen notes.md"))?.text === "Evergreen notes\n\nNotes that grow over time." &&
  v1.find((r) => r.path.endsWith("/2026-10-25.md"))?.text === "2026-10-25\n\nSam asked for vault search today.",
  "the file name leads a note's text as its title, and front matter is stripped");
ok(claudeNotes() === claudeNotesBefore && lockstep(), "Claude's memory notes are untouched; chunks, vectors and keywords stay in lockstep");
const { folderRows } = await import("../core/cli.ts");
const counted = makeBackend();
ok(folderRows([{ path: vault, found: true }], counted)[0].notes === 2, "memsearch folders counts the notes the index holds from a folder");
counted.close();

writeFileSync(daily, "---\ntags: [journal]\n---\n\nSam asked for vault search, and it shipped.\n");
const rv2 = await runIngest(quiet);
ok(rv2.memReconciled === 1 && vaultRows().length === 2 && vaultRows().some((r) => r.text.endsWith("and it shipped.")), "an edited note: its row is replaced");
rmSync(evergreen);
const rv3 = await runIngest(quiet);
ok(rv3.orphansPurged === 1 && vaultRows().length === 1, "a deleted note: its row leaves the index");

const locked = join(vault, "Locked.md");
writeFileSync(locked, "a note that will be locked\n");
await runIngest(quiet);
utimesSync(locked, new Date(), new Date(Date.now() + 5000));
if (process.platform === "win32") spawnSync("icacls", [locked, "/deny", `${process.env.USERNAME}:(R)`], { stdio: "ignore" });
else chmodSync(locked, 0);
const lockedNow = (() => { try { readFileSync(locked); return false; } catch { return true; } })();
if (lockedNow) {
  appendFileSync(parent, user("u11", S1, "2026-08-01T10:11:00.000Z", "a chat turn indexed beside a locked note"));
  let lockLog = "";
  const rlock = await runIngest({ log: (s: string) => { lockLog += s; } });
  ok(rlock.written === 1 && rlock.orphansPurged === 0 && vaultRows().length === 2 && /skipped 1 file\(s\) that could not be read/.test(lockLog),
    "a note that cannot be read is skipped and logged, keeps its row, and the chat turn in the same sweep is indexed");
} else console.log("skip  this user can read a file with no read permission, so the locked note cannot be tested");
if (process.platform === "win32") spawnSync("icacls", [locked, "/remove:d", process.env.USERNAME!], { stdio: "ignore" });
else chmodSync(locked, 0o644);
rmSync(locked);
await runIngest(quiet);
writeFileSync(join(root, "config.json"), '{ "index": { "folders": [ ');
const rbad = await runIngest(quiet);
setIndex({ folders: [vault] });
ok(rbad.orphansPurged === 0 && vaultRows().length === 1, "a config.json that does not parse leaves the notes folders as they are");

renameSync(vault, `${vault}-away`);
const rv4 = await runIngest(quiet);
renameSync(`${vault}-away`, vault);
ok(rv4.orphansPurged === 0 && vaultRows().length === 1, "a listed folder that is missing, such as an unplugged drive, keeps its notes");

setIndex({ folders: [vault, join(vault, "Daily"), proj] });
const rv5 = await runIngest(quiet);
ok(vaultRows().filter((r) => r.path.endsWith("/2026-10-25.md")).length === 1 && n("SELECT COUNT(*) n FROM docs WHERE agent = 'notes' AND path LIKE '%/memory/note-a.md'") === 0 &&
  claudeNotes() === claudeNotesBefore && rv5.orphansPurged === 0,
  "a folder inside another is read once, and a folder holding Claude's memory notes leaves them to Claude");

renameSync(projects, `${projects}-away`);
const rclaudeGone = await runIngest(quiet);
renameSync(`${projects}-away`, projects);
ok(rclaudeGone.orphansPurged === 0 && vaultRows().length === 2, "a notes folder inside a missing Claude projects folder keeps its notes too");

setIndex({ folders: [join(vault, "Daily")] });
await runIngest(quiet);
const dailyKey = projectKey(join(vault, "Daily"));
ok(vaultRows().length === 1 && vaultRows()[0].project === dailyKey, "a note another folder claims after the list changes moves to that folder's project");

setIndex({ folders: [] });
const rv6 = await runIngest(quiet);
ok(vaultRows().length === 0 && rv6.orphansPurged >= 1 && claudeNotes() === claudeNotesBefore && lockstep(),
  "folders taken off the list lose their notes; Claude's notes stay");

setIndex({ folders: [vault, join(vault, "Daily")] });
await runIngest(quiet);
rmSync(join(vault, "Daily"), { recursive: true });
const rnested = await runIngest(quiet);
ok(rnested.orphansPurged >= 1 && vaultRows().length === 0, "a listed folder deleted inside another listed folder loses its notes, since nothing was unplugged");
setIndex({ folders: [] });
await runIngest(quiet);
const noteAsNotes = () => n("SELECT COUNT(*) n FROM docs WHERE agent = 'notes' AND path LIKE '%/memory/note-a.md'");
setIndex({ agents: ["codex"], folders: [proj] });
await runIngest(quiet);
const whileOff = noteAsNotes();
setIndex({ folders: [proj] });
await runIngest(quiet);
ok(claudeNotes() === claudeNotesBefore && whileOff === 1 && noteAsNotes() === 0,
  "a notes folder over Claude's memory notes while Claude is off leaves Claude's rows alone, and its copy goes once Claude reads them again");

const other = join(root, "Other Notes");
mkdirSync(other, { recursive: true });
writeFileSync(join(other, "linked.md"), "a note reached two ways\n");
symlinkSync(other, join(vault, "linked"), "junction");
setIndex({ folders: [vault, other] });
await runIngest(quiet);
await runIngest(quiet);
ok(n("SELECT COUNT(*) n FROM docs WHERE agent = 'notes' AND text LIKE '%a note reached two ways%'") === 1, "a folder linked into a vault and also listed is read once, sweep after sweep");
unlinkSync(join(vault, "linked"));

const pinned = join(vault, "Pinned.md");
writeFileSync(pinned, "a note that becomes a broken link\n");
await runIngest(quiet);
rmSync(pinned);
let fileLink = true;
try { symlinkSync(join(root, "unplugged.md"), pinned, "file"); } catch { fileLink = false; }
if (fileLink) {
  const rpin = await runIngest(quiet);
  ok(rpin.orphansPurged === 0 && vaultRows().some((r) => r.path.endsWith("/Pinned.md")), "a broken link to one note keeps that note's row");
  unlinkSync(pinned);
} else console.log("skip  this user may not create a file link (Windows without Developer Mode)");

const work = join(root, "notes", "work"), dash = join(root, "notes-work"), tilde = join(root, "home", "tilde notes");
for (const [dir, count] of [[work, 2], [dash, 3], [tilde, 1]] as const) {
  mkdirSync(dir, { recursive: true });
  for (let i = 0; i < count; i++) writeFileSync(join(dir, `n${i}.md`), `note ${i}\n`);
}
const homeWas = { USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME };
process.env.USERPROFILE = process.env.HOME = join(root, "home");
setIndex({ folders: [work, dash, "~/tilde notes"] });
await runIngest(quiet);
const { setupStatus } = await import("../core/setup.ts");
const countBe = makeBackend();
const countRows = folderRows(setupStatus().folders ?? [], countBe);
countBe.close();
for (const [k, v] of Object.entries(homeWas)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
ok(countRows.map((r) => r.notes).join() === "2,3,1", `memsearch folders counts each folder's own notes, also when two share a project key and for a ~ folder (${countRows.map((r) => r.notes).join()})`);

const shelf = join(root, "shelf"), nested = join(shelf, "inner"), emptied = join(root, "emptied");
mkdirSync(join(shelf, "node_modules", "pkg"), { recursive: true });
mkdirSync(join(shelf, "sess", "tool-results"), { recursive: true });
mkdirSync(nested, { recursive: true });
mkdirSync(emptied, { recursive: true });
writeFileSync(join(shelf, "plain.txt"), "A plain text note about green tea.\n");
writeFileSync(join(shelf, "long name.markdown"), "Markdown saved with the long extension.\n");
writeFileSync(join(shelf, "utf16.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("Notes saved by PowerShell 5.1.\n", "utf16le")]));
writeFileSync(join(shelf, "utf16be.txt"), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("Big-endian notes.\n", "utf16le").swap16()]));
writeFileSync(join(shelf, "bom.md"), "﻿---\ntags: [x]\n---\n\nBody after a byte-order mark.\n");
writeFileSync(join(shelf, "data.txt"), Buffer.from([0x61, 0x00, 0x62, 0x00, 0x00, 0x01, 0x02]));
writeFileSync(join(shelf, "utf32.txt"), Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x41, 0x00, 0x00, 0x00]));
writeFileSync(join(shelf, "dump.txt"), "x".repeat(300 * 1024));
writeFileSync(join(shelf, "growing.md"), "A short note for now.\n");
writeFileSync(join(shelf, "steady.md"), "A note that never changes.\n");
writeFileSync(join(shelf, "node_modules", "pkg", "README.md"), "a package readme that stays out\n");
writeFileSync(join(shelf, "sess", "tool-results", "out.txt"), "saved tool output, which has its own lane\n");
writeFileSync(join(nested, "deep.md"), "A note in a folder listed inside another.\n");
writeFileSync(join(emptied, "the only note.md"), "The only note in this folder.\n");
const shelfRows = () => q<{ path: string; text: string; project: string }>("SELECT path, text, project FROM docs WHERE agent = 'notes' AND (path LIKE ? OR path LIKE ?) ORDER BY path",
  shelf.replace(/\\/g, "/") + "/%", emptied.replace(/\\/g, "/") + "/%");
const textOf = (name: string) => shelfRows().find((r) => r.path.endsWith("/" + name))?.text;
setIndex({ folders: [shelf, nested, emptied] });
let rulesLog = "";
await runIngest({ log: (s: string) => { rulesLog += s; } });
ok(textOf("plain.txt") === "plain\n\nA plain text note about green tea." && textOf("long name.markdown") === "long name\n\nMarkdown saved with the long extension.",
  "a .txt and a .markdown note are read, each titled by its file name");
ok(textOf("utf16.txt") === "utf16\n\nNotes saved by PowerShell 5.1." && textOf("utf16be.txt") === "utf16be\n\nBig-endian notes." && textOf("bom.md") === "bom\n\nBody after a byte-order mark.",
  "UTF-16 text is decoded by its byte-order mark, and a UTF-8 mark no longer hides the front matter");
ok(!textOf("data.txt") && !textOf("utf32.txt") && !textOf("dump.txt") && /skipped 2 file\(s\) that are not text/.test(rulesLog) && /skipped 1 file\(s\) over 256 KB/.test(rulesLog),
  "data, UTF-32 text and a file over 256 KB give no row, and the sweep log names each reason");
ok(!shelfRows().some((r) => r.path.includes("/node_modules/") || r.path.includes("/tool-results/")), "node_modules and tool-results folders inside a notes folder are skipped");
ok(shelfRows().find((r) => r.path.endsWith("/deep.md"))?.project === projectKey(nested), "a folder listed after the folder it sits in keeps its own label");
writeFileSync(join(shelf, "growing.md"), "y".repeat(300 * 1024));
const rgrow = await runIngest(quiet);
ok(!textOf("growing.md") && rgrow.orphansPurged >= 1, "a note that grows past 256 KB loses its row");
const steady = join(shelf, "steady.md");
if (process.platform === "win32") spawnSync("icacls", [steady, "/deny", `${process.env.USERNAME}:(R)`], { stdio: "ignore" });
else chmodSync(steady, 0);
const steadyLocked = (() => { try { readFileSync(steady); return false; } catch { return true; } })();
if (steadyLocked) {
  let steadyLog = "";
  await runIngest({ log: (s: string) => { steadyLog += s; } });
  ok(!/could not be read/.test(steadyLog) && textOf("steady.md") !== undefined, "an unchanged note is not opened again, so a lock that came later goes unnoticed and its row stays");
} else console.log("skip  this user can read a file with no read permission, so the unchanged note cannot be tested");
if (process.platform === "win32") spawnSync("icacls", [steady, "/remove:d", process.env.USERNAME!], { stdio: "ignore" });
else chmodSync(steady, 0o644);
rmSync(join(emptied, "the only note.md"));
const rempty = await runIngest(quiet);
ok(textOf("the only note.md") === undefined && rempty.orphansPurged >= 1, "the last note deleted from a listed folder leaves the index");

setIndex({ folders: [] });
await runIngest(quiet);

const longDir = join(root, "long notes");
mkdirSync(longDir);
for (const name of ["one", "two", "three"]) writeFileSync(join(longDir, `${name}.txt`), `${name} `.repeat(Math.floor(240_000 / (name.length + 1))));
setIndex({ folders: [longDir] });
serverDown = true;
let longCalls = 0;
const dyingEncoder = { ...fakeEncoder, async embedDocs(docs: string[]) { if (++longCalls === 2) throw new Error("killed mid-sweep"); return docs.map(fakeEmbed); } };
let died = "";
try { await runIngest({ ...quiet, encoder: dyingEncoder }); } catch (e) { died = (e as Error).message; }
const longRows = () => n("SELECT COUNT(*) n FROM docs WHERE agent = 'notes' AND path LIKE '%/long notes/%'");
ok(/killed mid-sweep/.test(died) && longRows() === 1 && lockstep(), `a sweep that dies on its second batch keeps the long note its first batch wrote (${longRows()} of 3)`);
const rlong = await runIngest({ ...quiet, encoder: cpuEncoder });
ok(rlong.written === 2 && longRows() === 3, `the next sweep writes the other two and does not store the first again (${rlong.written})`);
serverDown = false;
setIndex({ folders: [] });
await runIngest(quiet);

const { textPdf, passwordPdf, bombPdf } = await import("./fixture/pdf-make.mts");
const { PDF_LIMITS } = await import("../core/pdf.ts");
const pdfDir = join(root, "papers");
mkdirSync(pdfDir);
const goodPdf = join(pdfDir, "ab1234.pdf"), bombFile = join(pdfDir, "bomb.pdf");
writeFileSync(goodPdf, textPdf([["Soft-start sets the ramp of the boost converter."]], { title: "AB1234 Boost Controller" }));
writeFileSync(join(pdfDir, "locked.pdf"), passwordPdf());
writeFileSync(join(pdfDir, "scan.pdf"), textPdf([[" "]]));
writeFileSync(bombFile, bombPdf(400));
const savedMB = PDF_LIMITS.maxMB;
PDF_LIMITS.maxMB = 300;
setIndex({ folders: [pdfDir] });
let pdfLog = "";
await runIngest({ log: (s: string) => { pdfLog += s; } });
const docRows = () => q<{ id: number; path: string; text: string; source: string; agent: string }>("SELECT id, path, text, source, agent FROM docs WHERE path LIKE '%/papers/%'");
const d1 = docRows();
const inConversationLane = n("SELECT COUNT(*) n FROM fts WHERE rowid IN (SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.source = 'document')");
ok(d1.length === 1 && d1[0].source === "document" && d1[0].agent === "notes" && d1[0].text === "ab1234\n\nAB1234 Boost Controller\n\nSoft-start sets the ramp of the boost converter." &&
  n("SELECT COUNT(*) n FROM vec_doc") > 0 && inConversationLane === 0 && lockstep(),
  `a PDF is one row in the document lane, titled by file name then its own title, none of it in the normal search's tables (${JSON.stringify(d1.map((r) => r.text))})`);
ok(/skipped 1 file\(s\) with a password/.test(pdfLog) && /skipped 1 file\(s\) with no text \(scans\)/.test(pdfLog) && /skipped 1 PDF\(s\) the reader gave up on.*used over 300 MB/.test(pdfLog),
  "the locked PDF and the scan are left out and named, and the bomb is given up on and named");
PDF_LIMITS.maxMB = savedMB;
let pdfLog2 = "";
await runIngest({ log: (s: string) => { pdfLog2 += s; } });
ok(docRows().length === 1 && /gave up on/.test(pdfLog2) && /with a password/.test(pdfLog2), "an unchanged given-up or left-out PDF keeps its outcome without being read again");
const lockedFile = join(pdfDir, "locked.pdf"), wholeSecond = new Date(1_700_000_100_000);
utimesSync(lockedFile, wholeSecond, wholeSecond);
await runIngest(quiet);
const readable = textPdf([["Unlocked words."]]);
writeFileSync(lockedFile, Buffer.concat([readable, Buffer.alloc(statSync(lockedFile).size - readable.length, 0x20)]));
utimesSync(lockedFile, wholeSecond, wholeSecond);
await runIngest(quiet);
ok(!docRows().some((r) => r.path.endsWith("/locked.pdf")), "an unchanged left-out PDF is not read again");
utimesSync(lockedFile, new Date(Date.now() + 5_000), new Date(Date.now() + 5_000));
await runIngest(quiet);
ok(docRows().some((r) => r.path.endsWith("/locked.pdf") && r.text.includes("Unlocked words.")), "once the left-out PDF changes, it is read again");
const bombLater = new Date(Date.now() + 5_000);
utimesSync(bombFile, bombLater, bombLater);
await runIngest(quiet);
ok(docRows().some((r) => r.path.endsWith("/bomb.pdf") && r.text.includes("bomb page words")), "once the given-up PDF changes, it is read again");
writeFileSync(bombFile, passwordPdf());
await runIngest(quiet);
ok(!docRows().some((r) => r.path.endsWith("/bomb.pdf")) && lockstep(), "an indexed PDF that is now left out loses its rows in every lane");
unlinkSync(goodPdf);
const rpdf = await runIngest(quiet);
ok(!docRows().some((r) => r.path.endsWith("/ab1234.pdf")) && rpdf.orphansPurged >= 1 && lockstep(), "a deleted PDF leaves the index and its document-lane rows go with it");
setIndex({ folders: [] });
await runIngest(quiet);
writeFileSync(join(root, "config.json"), "{}");

writeFileSync(cfg.lockPath, "pid 999999999");
const r7 = await runIngest(quiet);
ok(r7.found === 0 && !existsSync(cfg.lockPath), "stale lock (dead pid) is cleared and the run proceeds");
writeFileSync(cfg.lockPath, `pid ${process.pid}`);
let refused = "";
try { await runIngest(quiet); } catch (e) { refused = (e as Error).message; }
rmSync(cfg.lockPath, { force: true });
ok(/REFUSING/.test(refused), `live lock holder is refused ("${refused.slice(0, 40)}…")`);

const now = new Date().toISOString();
const agedFile = join(proj, "sess-aged.jsonl");
const agedPath = agedFile.replace(/\\/g, "/");
writeFileSync(agedFile,
  user("o1", S1, "2020-01-01T08:00:00.000Z", "a turn from 2020 is never deleted") +
  toolUse("o2", "2020-01-01T08:00:01.000Z", "oldbash", "Bash", { command: "ls" }) +
  toolResult("o3", "2020-01-01T08:00:02.000Z", "oldbash", "listing from 2020") +
  toolUse("o4", "2020-01-01T08:00:03.000Z", "oldread", "Read", { file_path: "c.ts" }) +
  toolResult("o5", "2020-01-01T08:00:04.000Z", "oldread", "file from 2020") +
  toolUse("o6", now, "newbash", "Bash", { command: "pwd" }) +
  toolResult("o7", now, "newbash", "listing from today"));
setIndex({ tools: ["Read"] });
await runIngest(quiet);
const cutoff = new Date(Date.now() - 30 * 86_400_000).toISOString();
const stale = "SELECT COUNT(*) n FROM docs WHERE kind = 'tool' AND ts < ? AND (tool IS NULL OR tool <> 'Read')";
const doomed = n(stale, cutoff);
setIndex({ tools: ["Read"], keepToolDays: 30 });
const raged = await runIngest(quiet);
ok(doomed >= 2 && raged.toolsAgedOut === doomed && n(stale, cutoff) === 0 && lockstep(),
  `keepToolDays 30: every older tool row not chosen is deleted with its chunks (${raged.toolsAgedOut} of ${doomed})`);
ok(n("SELECT COUNT(*) n FROM docs WHERE path = ? AND (tool = 'Read' OR kind = 'conversation')", agedPath) === 2 &&
  n("SELECT COUNT(*) n FROM docs WHERE path = ? AND tool = 'Bash'", agedPath) === 1,
  "the 2020 turn, the chosen Read row and today's Bash row are kept");
const ragain = await runIngest(quiet);
ok(ragain.written === 0 && ragain.toolsAgedOut === 0, `a second sweep does not store the deleted rows again from transcripts still on disk (${ragain.written})`);

const slash = (p: string) => p.replace(/\\/g, "/");
const rawDb = (fn: (db: InstanceType<typeof Database>) => void) => { const db = new Database(cfg.dbPath); sqliteVec.load(db); try { fn(db); } finally { db.close(); } };
const outbox = (op: string, hash?: string) =>
  hash === undefined ? n("SELECT COUNT(*) n FROM sync_out WHERE op = ?", op) : n("SELECT COUNT(*) n FROM sync_out WHERE op = ? AND hash = ?", op, hash);
const bodyOf = (op: string, hash: string) => JSON.parse(q<{ body: string }>("SELECT body FROM sync_out WHERE op = ? AND hash = ?", op, hash)[0]?.body ?? "{}");
ok(q<{ key: string }>("SELECT key FROM docs WHERE text LIKE 'hello alpha%'")[0]?.key === "u1", "a transcript row keeps its session file's id as its key");
ok(outbox("put") === 0 && outbox("del") === 0, "an index with no sync account queues nothing");

const noteC = join(proj, "memory", "note-c.md");
writeFileSync(noteC, "---\nname: note-c\n---\n\nMemory note C, first version.\n");
await runIngest(quiet);
const pulledNote = (path: string, text: string, hash: string) =>
  ({ source: "memory", project: "proj-a", session_id: null, role: null, ts: now, path, text, hash, kind: "conversation", agent: "claude", tool: null });
const pb = makeBackend();
pb.writeRows([pulledNote(slash(noteC), "Note C as machine B has it", "pulled-c"), pulledNote(slash(join(proj, "memory", "only-on-b.md")), "A note only machine B has", "pulled-d")], [[], []], [], { machine: "mB" });
pb.close();
rawDb((db) => db.prepare("INSERT INTO meta(key, value) VALUES ('sync_machine', 'mA')").run());
const oldC = q<{ hash: string }>("SELECT hash FROM docs WHERE path = ? AND machine IS NULL", slash(noteC))[0].hash;
writeFileSync(noteC, "---\nname: note-c\n---\n\nMemory note C, edited on this machine.\n");
await runIngest(quiet);
ok(n("SELECT COUNT(*) n FROM docs WHERE machine = 'mB'") === 2, "notes pulled from another machine survive the reconcile of a note at the same path and the orphan pass");
const newC = q<{ hash: string; text: string }>("SELECT hash, text FROM docs WHERE path = ? AND machine IS NULL", slash(noteC));
ok(newC.length === 1 && newC[0].text.includes("edited on this machine"), "this machine's own note is still replaced");
ok(outbox("del", oldC) === 1 && bodyOf("del", oldC).why === "replace" && outbox("put", newC[0].hash) === 1,
  "the edit queues a del replace for the old version and a put for the new one");

const syncFile = join(proj, "sess-sync.jsonl");
writeFileSync(syncFile,
  user("y1", S1, now, "a turn written after sync was set up") +
  toolUse("y2", now, "callA", "Bash", { command: "ls" }) + toolResult("y3", now, "callA", "listing") +
  toolUse("y4", now, "callB", "mcp__mem__memory_private", { action: "start" }) + toolResult("y5", now, "callB", "ok"));
await runIngest(quiet);
const rowOf = (sql: string, ...a: unknown[]) => q<{ id: number; hash: string }>(sql, ...a)[0];
const turnY = rowOf("SELECT id, hash FROM docs WHERE text = 'a turn written after sync was set up'");
const bashY = rowOf("SELECT id, hash FROM docs WHERE path = ? AND tool = 'Bash'", slash(syncFile));
const markY = rowOf("SELECT id, hash FROM docs WHERE path = ? AND tool LIKE '%memory_private'", slash(syncFile));
ok(outbox("put", turnY.hash) === 1 && outbox("put", markY.hash) === 1 && outbox("put", bashY.hash) === 0,
  "a new turn and a memory_private call queue a put; tool output stays on this machine");

const rb = makeBackend();
rb.purgeDocs([turnY.id], "rm", [null]);
rb.close();
ok(n("SELECT COUNT(*) n FROM sync_tomb WHERE hash = ? AND key = 'y1'", turnY.hash) === 1 && bodyOf("del", turnY.hash).why === "rm",
  "rm tombs the turn with the key its row kept and queues a del rm");
writeFileSync(join(proj, "sess-copy.jsonl"), user("y1", S1, now, "a turn written after sync was set up"));
const rcopy = await runIngest(quiet);
ok(rcopy.written === 0 && n("SELECT COUNT(*) n FROM docs WHERE hash = ?", turnY.hash) === 0 && outbox("put", turnY.hash) === 1,
  "a turn removed with rm is not stored or queued again from a copy of its session file");
rawDb((db) => db.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent) VALUES ('transcript', 'proj-a', ?, 'user', ?, 'x', ?, 'stored again by an older mem', 'conversation', 'claude')").run(S1, now, turnY.hash));
await runIngest(quiet);
ok(n("SELECT COUNT(*) n FROM docs WHERE hash = ?", turnY.hash) === 0 && outbox("del", turnY.hash) === 1,
  "a sweep deletes a tombed turn that an older mem stored again, and queues no second delete");
const subTurn = rowOf("SELECT id, hash FROM docs WHERE text LIKE 'subagent exploring%'");
const lb = makeBackend();
lb.purgeDocs([subTurn.id], "local");
lb.close();
ok(n("SELECT COUNT(*) n FROM docs WHERE id = ?", subTurn.id) === 0 && outbox("del", subTurn.hash) === 0, "a local delete of a chat turn queues nothing");

rawDb((db) => db.prepare("UPDATE docs SET key = NULL WHERE text LIKE 'hello alpha%'").run());
const delsBefore = outbox("del");
setIndex({ tools: ["Read"] });
const oldBash = join(proj, "sess-old-bash.jsonl");
writeFileSync(oldBash, toolUse("z1", "2020-02-01T08:00:00.000Z", "oldbash2", "Bash", { command: "ls" }) + toolResult("z2", "2020-02-01T08:00:01.000Z", "oldbash2", "listing from 2020"));
await runIngest(quiet);
const storedOld = n("SELECT COUNT(*) n FROM docs WHERE path = ?", slash(oldBash));
setIndex({ tools: ["Read"], keepToolDays: 30 });
await runIngest(quiet);
ok(storedOld === 1 && n("SELECT COUNT(*) n FROM docs WHERE path = ?", slash(oldBash)) === 0 && outbox("del") === delsBefore,
  "tool output aged out by this machine's own setting queues no delete");
ok(q<{ key: string }>("SELECT key FROM docs WHERE text LIKE 'hello alpha%'")[0]?.key === "u1", "a re-read gives a row stored without a key its key");
ok(lockstep(), "every lane still matches chunks after the sync deletes");

const CHAT = "aaaaaaaa-0000-4000-8000-000000000001", OTHER = "aaaaaaaa-0000-4000-8000-000000000002";
const chatFile = join(proj, `${CHAT}.jsonl`), otherFile = join(proj, `${OTHER}.jsonl`), helper = join(proj, CHAT, "subagents", "agent-9.jsonl");
const leaving = join(proj, "memory", "note-leaving.md");
writeFileSync(leaving, "A note about pelicans that goes away.\n");
await runIngest(quiet);
mkdirSync(join(proj, CHAT, "subagents"), { recursive: true });
writeFileSync(chatFile, user("n1", CHAT, "2026-08-02T10:00:00.000Z", "the named chat talks about lighthouses"));
writeFileSync(helper, user("n2", CHAT, "2026-08-02T10:00:30.000Z", "its subagent counts the lighthouses"));
writeFileSync(otherFile, user("o1", OTHER, "2026-08-02T10:00:00.000Z", "another chat talks about windmills"));
const says = (text: string) => n("SELECT COUNT(*) n FROM docs WHERE text LIKE ?", `%${text}%`);
const marksNow = () => new Map(q<{ path: string; mark: string }>("SELECT path, mark FROM file_marks").map((m) => [m.path, m.mark]));
const marksBefore = marksNow(), notesHeld = n("SELECT COUNT(*) n FROM docs WHERE source = 'memory'");
const steps: string[] = [];
const stepping = { ...quiet, after: async () => { steps.push("after"); }, afterChats: async () => { steps.push("afterChats"); } };
rmSync(leaving);
const named = await runIngest({ ...stepping, chats: [CHAT] });
ok(!named.full && named.files === 2 && says("about lighthouses") === 1 && says("counts the lighthouses") === 1, "a chat named by its id is read with its subagents");
ok(says("windmills") === 0 && says("about pelicans") === 1 && n("SELECT COUNT(*) n FROM docs WHERE source = 'memory'") === notesHeld, "no other chat is read, and a deleted note waits for a full sweep");
ok([...marksBefore].every(([path, mark]) => marksNow().get(path) === mark) && marksNow().size === marksBefore.size + 2, "every other file keeps its mark");
appendFileSync(chatFile, user("n3", CHAT, "2026-08-02T10:01:00.000Z", "and then about harbours"));
await runIngest({ ...stepping, chats: [process.platform === "win32" ? chatFile.toUpperCase() : chatFile] });
ok(says("then about harbours") === 1 && n("SELECT COUNT(DISTINCT path) n FROM docs WHERE session_id = ?", CHAT) === 2, "a chat named by its file, in whatever case, keeps the walk's spelling");
const gone = await runIngest({ ...stepping, chats: ["aaaaaaaa-0000-4000-8000-00000000dead", join(root, "config.json"), "../proj-a/sess-0001"] });
ok(gone.files === 0 && gone.written === 0, "a chat with no file, a file outside every root and a name that is no id read nothing");
const whole = await runIngest({ ...stepping, chats: [CHAT], needsFull: () => true });
ok(whole.full && says("windmills") === 1 && says("about pelicans") === 0, "a full sweep reads the rest and drops the deleted note");
ok(whole.written === 1, `the full sweep stores nothing twice (${whole.written} new)`);
ok(steps.join() === "afterChats,afterChats,afterChats,after", "each kind of sweep runs its own closing step");
const thread = "bbbbbbbb-0000-4000-8000-000000000001", day = join(cfg.codexHome, "sessions", "2026", "08", "02");
mkdirSync(day, { recursive: true }); mkdirSync(join(root, "codex-context"), { recursive: true });
const helperThread = thread.replace(/1$/, "2"), rollout = join(day, `rollout-2026-08-02T10-00-00-${thread}.jsonl`);
for (const fp of [rollout, join(day, `rollout-2026-08-02T10-05-00-${helperThread}.jsonl`), ...[thread, helperThread].map((t) => codexContextFiles(t, root)[1])]) writeFileSync(fp, "");
const planned = planChats(cfg, readIndexSettings(), READERS, [rollout]).files.map((f) => `${f.r.id} ${f.fp.split("/").at(-1)!.slice(-20)}`);
ok(planned.filter((f) => f.startsWith("codex ")).length === 2 && planned.filter((f) => f.startsWith("codex-hooks ")).length === 2, `a named Codex chat brings its subagents, each with its journal (${planned.join(", ")})`);
ok(lockstep(), "every lane still matches chunks after sweeps of named chats");
const child = join(root, "life", "sub"), neighbour = join(root, "life-sub"), when = "2026-09-15T00:00:00Z";
const transcript = join(proj, "moved.jsonl");
writeFileSync(transcript, line({ type: "progress", snapshot: "x".repeat(4 * 1024 * 1024) }) +
  user("outside", "moved", when, "first orchard question", { cwd: neighbour }) + user("inside", "moved", when, "second orchard question", { cwd: child }));
writeFileSync(rollout, sessionMeta(when, thread, { cwd: neighbour }) + msg(when, "user", "outside apple") +
  cx(when, "turn_context", { cwd: child }) + msg(when, "user", "inside apple"));
writeFileSync(codexContextFiles(thread, root)[1], [neighbour, child].map((cwd, i) => line({ event: "PostToolUse", session: thread, path: rollout,
  tool: "mcp__mem__memory_private", action: i ? "end" : "start", call: "folder" + i, at: when, cwd })).join(""));
const third = join(root, "third");
appendFileSync(transcript, user("continued", "moved", when, "third orchard question") +
  line({ type: "assistant", sessionId: "moved", message: { content: [{ type: "tool_use", name: "Bash", id: "cross", input: {} }] } }) +
  line({ type: "user", sessionId: "moved", cwd: third, message: { content: [{ type: "tool_result", tool_use_id: "cross", content: "done" }] } }));
appendFileSync(rollout, cx(when, "response_item", { type: "function_call", call_id: "cross2", name: "Bash" }) +
  cx(when, "turn_context", { cwd: third }) + cx(when, "response_item", { type: "function_call_output", call_id: "cross2", output: "done" }));
const noteDir = join(root, "notes266");
mkdirSync(noteDir); writeFileSync(join(noteDir, "crop.md"), "harvest this week");
writeFileSync(join(proj, "memory", "fruit.md"), "orchards again");
setIndex({ agents: "all", folders: [noteDir], tools: ["*"] });
await runIngest(quiet);
const foldersOf = (where: string) => q("SELECT paths FROM docs d JOIN folders f ON d.folder=f.id WHERE " + where + " ORDER BY d.id").map((r) => JSON.parse(r.paths));
const places = (where: string) => foldersOf(where).map((paths) => paths.at(-1));
for (const where of ["session_id='moved' AND source='transcript'", "session_id='" + thread + "' AND source='transcript'", "session_id='" + thread + "' AND tool LIKE '%memory_private'"])
  ok(foldersOf(where)[1]?.join() === [neighbour, child].join(), "each message keeps the starting and current folders: " + where);
ok(foldersOf("d.text='third orchard question'")[0]?.join() === [neighbour, child].join(), "a missing cwd keeps the last folder");
for (const sid of ["moved", thread])
  ok(foldersOf("session_id='" + sid + "' AND tool='Bash'")[0]?.join() === [neighbour, child, third].join(), "the tool keeps start, call and result folders: " + sid);
const notesPlaced = () => slash(places("d.text LIKE '%harvest this week%'")[0] ?? "") === slash(noteDir) &&
  slash(places("d.text='orchards again'")[0] ?? "") === slash(join(proj, "memory"));
ok(notesPlaced(), "both sorts of note keep the containing directory without a session");
const local = makeBackend(), { putRecord } = await import("../integrations/sync/push.ts");
const puts = local.ownRows(q("SELECT hash FROM docs WHERE session_id='moved'").map((r) => r.hash)).map(putRecord);
ok(puts.length === 4 && puts.every((p) => !("folder" in p.row)), "the folder never joins a sync record");
local.close();
const old = new Database(cfg.dbPath);
old.exec("DROP INDEX docs_folder; ALTER TABLE docs DROP COLUMN folder; DROP TABLE folders; DELETE FROM file_marks"); old.close();
const callsBefore = embedCalls, filled = await runIngest(quiet);
ok(!filled.written && embedCalls === callsBefore && places("session_id='moved' AND source='transcript'").join() === [neighbour, child, child].join() && notesPlaced(),
  "an old index gets folders on the ordinary reread without new embeddings");

const chats = Array.from({ length: 100 }, (_, i) => {
  const id = "upgrade" + i, path = join(proj, id + ".jsonl");
  writeFileSync(path, user(id, id, when, "pear harvest " + i, { cwd: child }));
  return path;
});
await runIngest({ ...quiet, chats });
const { passagesOf } = await import("../core/sentences.ts");
const connection = open(), reader = new SqliteBackend(connection);
const scan = () => {
  reader.sentenceKnn(fakeEmbed("pear"), 10, {});
  return passagesOf(connection).blocks.values().next().value;
};
for (const mode of ["interrupted", "complete", "unchanged"]) {
  if (mode !== "unchanged") rawDb(db => db.exec("UPDATE docs SET folder=NULL WHERE session_id LIKE 'upgrade%'; DELETE FROM file_marks"));
  const first = scan(), stop = new Error("stop the sweep");
  let checks = 0, reloads = 0;
  await runIngest({ chats, log: msg => {
    if (!msg.includes(" file ")) return;
    checks++;
    if (scan() !== first) reloads++;
    if (mode === "interrupted") throw stop;
  } }).catch(e => { if (e !== stop) throw e; });
  ok(!!first && checks === (mode === "interrupted" ? 1 : 2) && !reloads && (scan() !== first) === (mode !== "unchanged"),
    `${mode} sweep reloads only at exit and only after a fill (${reloads} during ${checks} searches)`);
}
reader.close();

const owners = makeBackend(join(root, "owners.db")), odb = (owners as any).db;
const own = [null, "?", "parent", "remote", "owner"].map((session_id, i) => ({ session_id, hash: "owner" + i, path: "original", text: "fruit", role: "user", ts: when, project: "fruit", source: "transcript", agent: "claude", kind: "conversation" as const, tool: null }));
for (const row of own) owners.writeRows([row], [[]], [], { machine: row.session_id === "remote" ? "away" : null });
owners.fillKeys(own.map(r => ({ ...r, path: "other", folder: child, session_id: r.session_id === "parent" ? "fork" : r.session_id })));
const assigned = () => odb.prepare("SELECT hash FROM docs WHERE folder IS NOT NULL ORDER BY hash").pluck().all().join();
ok(assigned() === "owner4", "a missing session id needs its own file, and a fork or a remote copy cannot fill a local folder");
owners.fillKeys(own.map(r => ({ ...r, folder: child })));
ok(assigned() === "owner0,owner1,owner2,owner4", "the original file fills even a missing session id, never a remote row");
const plans: string[] = [], prepare = odb.prepare.bind(odb);
odb.prepare = (sql: string) => {
  if (/FROM docs WHERE hash=/.test(sql)) plans.push(prepare("EXPLAIN QUERY PLAN " + sql).all({ hash: "", path: "", session_id: "", key: null, hasFolder: 1 }).map((s: any) => s.detail).join());
  return prepare(sql);
};
owners.fillKeys(own);
odb.prepare = prepare;
ok(plans.length > 0 && plans.every((plan) => /docs_hash/.test(plan)), "a fill finds each message by its hash: " + plans);
owners.adoptMachine("machine-A", "machine-B");
ok(!assigned(), "adopting the index drops the previous machine's folders");
owners.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
