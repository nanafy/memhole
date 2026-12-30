import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-pi-"));
const config = join(root, "config.json");
writeFileSync(config, JSON.stringify({ index: { agents: ["claude"] } }));
process.env.MEMHOLE_CONFIG = config;
process.env.CLAUDE_PROJECTS_DIR = join(root, "projects");
process.env.CODEX_HOME = join(root, "codex");
process.env.PI_CODING_AGENT_DIR = join(root, "pi");
delete process.env.PI_CODING_AGENT_SESSION_DIR;
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.MEMHOLE_DB = join(root, "index.db");
cpSync(join(import.meta.dirname, "fixture", "pi", "sessions"), join(root, "pi", "sessions"), { recursive: true });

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
const PARENT = "01a19370-f904-7241-bb26-6e9d26c21117", FORK = "01a19372-1402-7496-8ace-2354bb10260d";

ok(getConfig().piSessionsDir === join(root, "pi", "sessions"), "pi's sessions folder follows PI_CODING_AGENT_DIR");
const piDirFor = (dir: string) => spawnSync(process.execPath, ["--import", "tsx", "-e", "import('./core/config.ts').then((m) => process.stdout.write(m.getConfig().piSessionsDir))"],
  { cwd: join(import.meta.dirname, ".."), env: { ...process.env, PI_CODING_AGENT_DIR: dir }, encoding: "utf8" }).stdout;
ok(piDirFor("~/pi-x") === join(homedir(), "pi-x", "sessions"), "a ~ in PI_CODING_AGENT_DIR is the home folder, as pi reads it");
if (process.platform === "win32") ok(piDirFor("/c/pi-x") === "C:\\pi-x\\sessions", "a Git Bash drive path in PI_CODING_AGENT_DIR is read as pi reads it");
await runIngest(quiet);
ok(q("SELECT 1 FROM docs WHERE agent='pi'").length === 0, "index.agents without pi reads no pi session");

writeFileSync(config, JSON.stringify({ index: { agents: "all" } }));
const r1 = await runIngest(quiet);
type Doc = { session_id: string; role: string; text: string; kind: string; project: string; ts: string; tool: string | null };
const turns = q<Doc>("SELECT session_id, role, text, kind, project, ts, tool FROM docs WHERE agent='pi' AND source='transcript'");
const tools = q<Doc>("SELECT session_id, role, text, kind, project, ts, tool FROM docs WHERE agent='pi' AND source='tool'");
ok(r1.written === 13 && turns.length === 11 && tools.length === 2, `11 turns and 2 tool rows, the fork's copy stored once (${r1.written} written)`);
ok(turns.every((t) => (t.role === "user" || t.role === "assistant") && t.project === "C--work-demo" && /^2026-10-31T19:/.test(t.ts)),
  "turns are user and assistant only, with the project of the header's cwd and the entry's own time");
ok(!turns.some((t) => /coding assistant|<tools>|preamble/.test(t.text)), "the system prompt pi saves as a message is not a turn");
ok(turns.some((t) => t.text === "Thanks. Now say something plain.") && turns.some((t) => t.text === "A different follow-up on a second branch."),
  "both branches of the parent are kept");
const forkOnly = turns.filter((t) => /forked copy|shell print/.test(t.text));
ok(forkOnly.length === 4 && forkOnly.every((t) => t.session_id === FORK), "turns only the fork has carry the fork's session id");
ok(turns.filter((t) => t.session_id === PARENT || t.session_id === FORK).length === 11, "every turn carries the id of a session header");
const search = tools.find((t) => t.tool === "mcp__memhole__memory_search");
ok(!!search && search.text.startsWith('mcp__memhole__memory_search\n{"query":"lighthouse keeper door code","depth":"normal"}\n[') && search.text.includes("aubergine-417"),
  "the memory_search call pairs with its result: name, arguments, then the result's text");
const bash = tools.find((t) => t.tool === "bashExecution");
ok(bash?.text === "bashExecution\necho hello from a direct shell command\nhello from a direct shell command\n" && bash.session_id === FORK
  && turns.some((t) => t.role === "user" && t.text === "!echo hello from a direct shell command" && t.kind === "conversation"),
  "a command run with ! is the user's turn, and its output a tool row under pi's name for it");
ok(q("SELECT 1 FROM vec WHERE agent='pi'").length === turns.filter((t) => t.kind === "conversation").length, "pi turns get vectors tagged pi");

const r2 = await runIngest(quiet);
ok(r2.unchanged === 2 && r2.written === 0, `an unchanged session is not read again (${r2.unchanged} unchanged, ${r2.written} written)`);

const edge = (dir: string, name: string, lines: object[]) => {
  mkdirSync(join(root, "pi", "sessions", dir), { recursive: true });
  writeFileSync(join(root, "pi", "sessions", dir, name), lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
};
const at = (day: number, s: number) => `2025-12-0${day}T10:00:0${s}.000Z`;
const say = (role: string, text: string) => ({ role, content: [{ type: "text", text }], timestamp: 0 });
const V1 = [
  { type: "session", id: "v1-session", timestamp: at(1, 0), cwd: "C:\\work\\edge" },
  { type: "message", timestamp: at(1, 1), message: say("user", "Where does the harbour ferry leave from?") },
  { type: "message", timestamp: at(1, 2), message: say("assistant", "From the north pier.") },
];
const SKILL = '<skill name="deploy" location="C:\\skills\\deploy\\SKILL.md">\nReferences are relative to C:\\skills\\deploy.\n\nStep one of the deploy skill.\n</skill>\n\nship the docs site';
edge("--C--work-edge--", "2025-12-01T10-00-00-000Z_v1-session.jsonl", V1);
edge("--C--work-edge--", "2025-12-01T11-00-00-000Z_edge.jsonl", [
  { type: "session", version: 3, id: "edge-session", timestamp: at(1, 0), cwd: "C:\\work\\edge" },
  { type: "message", id: "e1", parentId: null, timestamp: at(1, 1), message: say("system", "You are a careful coding assistant.") },
  { type: "message", id: "e2", parentId: "e1", timestamp: at(1, 2), message: { role: "custom", customType: "note", content: "An extension's own note.", display: true } },
  { type: "message", id: "e3", parentId: "e2", timestamp: at(1, 3), message: say("user", SKILL) },
  { type: "message", id: "e4", parentId: "e3", timestamp: at(1, 4), message: { role: "assistant", content: [{ type: "toolCall", id: "cm1", name: "codemode", arguments: { code: "await memhole.memory_private({ action: 'start' })" } }] } },
  { type: "message", id: "e5", parentId: "e4", timestamp: at(1, 5), message: { role: "toolResult", toolCallId: "cm1", toolName: "codemode", content: [{ type: "text", text: "Marked private (start)." }],
    nestedCalls: { calls: [{ id: "cm1/1", name: "mcp__memhole__memory_private", status: "ok", arguments: { action: "start" } }], complete: true } } },
]);
edge("--C--work-edge--", "notes.jsonl", [{ type: "message", id: "n1", parentId: null, timestamp: at(1, 1), message: say("user", "A line in a file with no header.") }]);
edge("--C--work-zzz--", "2025-12-02T10-00-00-000Z_parent.jsonl", [
  { type: "session", version: 3, id: "par-session", timestamp: at(2, 0), cwd: "C:\\work\\zzz" },
  { type: "message", id: "p1", parentId: null, timestamp: at(2, 1), message: say("user", "The parent's own question.") },
]);
edge("--C--work-aaa--", "2025-12-03T10-00-00-000Z_fork.jsonl", [
  { type: "session", version: 3, id: "frk-session", timestamp: at(3, 0), cwd: "C:\\work\\aaa", parentSession: "C:\\work\\zzz\\parent.jsonl" },
  { type: "message", id: "p1", parentId: null, timestamp: at(2, 1), message: say("user", "The parent's own question.") },
]);
await runIngest(quiet);
const edgeRows = q<Doc>("SELECT session_id, role, text, kind, project, ts, tool FROM docs WHERE agent='pi' AND project IN ('C--work-edge', 'C--work-zzz', 'C--work-aaa')");
ok(q("SELECT paths FROM folders f JOIN docs d ON d.folder=f.id WHERE d.session_id='edge-session'")[0]?.paths === JSON.stringify(["C:\\work\\edge"]), "pi rows keep their working folders");
ok(edgeRows.filter((t) => t.session_id === "v1-session" && t.kind === "conversation").length === 2, "a version-1 file, whose lines have no ids, is read");
ok(!edgeRows.some((t) => /careful coding assistant|extension's own note/.test(t.text)), "system and custom messages with text are not turns");
ok(edgeRows.some((t) => t.kind === "injected" && t.text.startsWith('<skill name="deploy"')) && edgeRows.some((t) => t.kind === "conversation" && t.text === "ship the docs site"),
  "a skill's file is kept out of search and the words typed after it are the turn");
ok(edgeRows.some((t) => t.tool === "mcp__memhole__memory_private" && t.text === 'mcp__memhole__memory_private\n{"action":"start"}\n'),
  "a memory_private call a code-mode script made is stored, so its span can be found");
ok(q("SELECT 1 FROM docs WHERE text LIKE '%file with no header%'").length === 0, "a file whose first line is not a pi header is not read");
const own = edgeRows.filter((t) => t.text === "The parent's own question.");
ok(own.length === 1 && own[0].session_id === "par-session", `a fork walked first leaves the copied turn to its parent (${own.map((t) => t.session_id)})`);

edge("--C--work-edge--", "2025-12-01T10-00-00-000Z_v1-session.jsonl", V1.map((l, i) => (i === 0 ? { ...l, version: 3 } : { ...l, id: `u${i}`, parentId: i > 1 ? `u${i - 1}` : null })));
const r3 = await runIngest(quiet);
ok(r3.written === 0, `pi's upgrade of a version-1 file stores none of its turns again (${r3.written} written)`);

const { forgetForCaller } = await import("../core/forget-agent.ts");
const { readUserConfig, writeUserConfig } = await import("../core/user-config.mjs");
const sid = "019b3a1c-0000-7d40-9c1e-0a1b2c3d4e5f", fork = "019b3a1c-0001-7d40-9c1e-0a1b2c3d4e5f";
const caller = { agent: "pi", root: sid, chat: sid } as const;
const line = (s: number, message: object) => ({ type: "message", timestamp: at(4, s), message });
const parent = [{ type: "session", id: sid }, line(1, say("user", "first")), line(2, say("user", "shared")),
  line(3, say("assistant", "orchard")), line(4, { role: "bashExecution", command: "sample", output: "ghp_" + "a".repeat(36) }),
  line(5, say("user", "last"))];
edge("cuts", "a.jsonl", parent);
edge("cuts", "b.jsonl", [{ type: "session", id: fork }, ...parent.slice(1, 3)]);
await runIngest(quiet);
const { found: searchable } = await import("./fixture/folder-search.mts");
ok(searchable("orchard", sid), "a private folder leaves a pi chat without a directory searchable");
const legacy = new Database(process.env.MEMHOLE_DB!);
legacy.exec("UPDATE docs SET folder=NULL WHERE project='?'; DELETE FROM file_marks");
legacy.close();
ok(!searchable("orchard", sid), "an old ? row stays hidden until the reader confirms it had no folder");
const reread = await runIngest(quiet);
ok(!reread.written && searchable("orchard", sid) && q("SELECT 1 FROM docs d JOIN folders f ON d.folder=f.id WHERE d.text='orchard' AND d.project='?' AND f.paths='[]'").length === 1,
  "an old ? row gains an empty folder list and becomes searchable on reread");
const select = async (about: string[]) => (await forgetForCaller(caller, { about })).match(/^- ([0-9a-f]+)/gm)?.map((s) => s.slice(2)) ?? [];
const parts = await select(["ORCHARD", "sample"]);
const cli = (selection: object) => spawnSync(process.execPath, ["dist/memhole.mjs", "forget", "pi", sid, "--selection", "--yes"],
  { encoding: "utf8", input: JSON.stringify(selection) });
ok(cli({ about: ["orchard"] }).stdout.includes(parts[0]) && cli({}).status !== 0 && !readUserConfig().forget, "the packaged CLI reads the selection and rejects an empty one even with --yes");
const kept = () => q("SELECT text FROM docs WHERE session_id='" + sid + "' ORDER BY ts").map((r) => r.text);
ok(parts.length === 2 && (await select([])).length === 4, "topic selection returns only matching parts, including a match in the reply");
ok(/No part/.test(await forgetForCaller(caller, { minutes: 1 })), "a time filter excludes old parts");
ok(/no part/.test(await forgetForCaller(caller, { parts: [...parts, "unknown"] })) && kept().length === 6, "an unknown part refuses the entire selection");
ok(/2 part.*keeps its own copy/.test(await forgetForCaller(caller, { parts, preview: true })) && kept().length === 6, "preview states the scope and changes nothing");
const result = await forgetForCaller(caller, { parts });
ok(/chat stays open/.test(result) && kept().join() === "first,last" && q("SELECT 1 FROM docs WHERE session_id='" + fork + "' AND text='shared'").length === 1,
  "only the chosen messages go and their shared question moves to the fork");
writeUserConfig({ index: { ...readUserConfig().index, redactSecrets: true } });
edge("cuts", "a.jsonl", [...parent, line(6, say("user", "future"))]);
await runIngest(quiet);
ok(kept().join() === "first,last,future" && !readUserConfig().forget?.some((e: any) => e.session === sid), "a re-read after changing redaction skips the cut and stores the next turn");
const found = line(7, say("assistant", "found\u2028later"));
edge("cuts", "a.jsonl", [...parent, found, line(6, say("user", "future"))]);
edge("cuts", "b.jsonl", [{ type: "session", id: fork }, ...parent.slice(1, 3), found]);
await runIngest(quiet);
ok(kept().join() === "first,last,future" && q("SELECT 1 FROM docs WHERE session_id='" + fork + "' AND text LIKE 'found%'").length === 1, "a turn an earlier release lost stays out of a chat with a forgotten part");

const rebuild = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
  import { runIngest } from "./core/ingest.ts";
  import { fakeEncoder } from "./tests/fixture/fake-encoder.mjs";
  import { makeBackend } from "./core/backend.ts";
  await runIngest({ encoder: fakeEncoder, log: () => {} });
  const be = makeBackend();
  console.log(be.sessionDocs("${sid}").map((r) => r.text).sort().join());
  be.close();
`], { encoding: "utf8", env: { ...process.env, EMBED_BACKEND: "onnx", MEMHOLE_DB: join(root, "rebuilt.db") } });
if (rebuild.status || rebuild.stdout.trim() !== "first,future,last") console.error(rebuild.stderr, rebuild.stdout);
ok(rebuild.status === 0 && rebuild.stdout.trim() === "first,future,last", "the exact cut survives a fresh index without tombstones");
console.log(failed ? `\n${failed} FAILED` : "\nall pi reader tests passed");
process.exit(failed ? 1 : 0);
