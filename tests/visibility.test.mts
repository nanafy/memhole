import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-vis-"));
const projects = join(root, "projects");
const lifeDir = join(root, "life");
const config = join(root, "config.json");
writeFileSync(config, "{}");
process.env.MEMHOLE_CONFIG = config;
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.MEMHOLE_DB = join(root, "index.db");
process.env.CLAUDE_PROJECT_DIR = join(root, "elsewhere");
process.env.CLAUDE_CONFIG_DIR = join(root, "claude");
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { projectKey } = await import("../core/harnesses.ts");
const { checkTool, openReadBackend, rerankTool, searchTool, zoomManyTool, zoomTool } = await import("../core/tools.ts");
const { isHelperFile, mainFile } = await import("../core/backend.ts");
const { renderTimeline, timelineTool } = await import("../core/timeline.ts");
const { about } = await import("../core/about.ts");
const { currentGate, UNREADABLE } = await import("../core/visibility.ts");
const { applyMark } = await import("../core/mark.ts");
const { parseArgs } = await import("../core/cli.ts");

const pub = projectKey(join(root, "pub")), life = projectKey(lifeDir);
const line = (o: object) => JSON.stringify(o) + "\n";
let n = 0;
const turn = (sid: string, text: string) =>
  line({ type: "user", uuid: `u${++n}`, sessionId: sid, timestamp: `2026-08-01T10:${String(n).padStart(2, "0")}:00.000Z`, message: { role: "user", content: text } });
const write = (proj: string, sid: string, texts: string[]) => {
  mkdirSync(join(projects, proj), { recursive: true });
  writeFileSync(join(projects, proj, `${sid}.jsonl`), texts.map((t) => turn(sid, t)).join(""));
};
write(pub, "P1", ["orchard fence paperwork in notes.md, public", "orchard hidden turn in notes.md", "orchard private turn in notes.md", "an unrelated closing turn"]);
write(pub, "P2", ["orchard whole private session"]);
write(life, "L1", ["orchard paint plan in the life folder"]);
const ev = (sid: string, type: string, content: unknown) =>
  line({ type, uuid: `u${++n}`, sessionId: sid, timestamp: `2026-08-01T10:${String(n).padStart(2, "0")}:00.000Z`, message: { role: type, content } });
const marker = (sid: string, id: string, action: string, tool = "mcp__plugin_mem_memory-search__memory_private") =>
  ev(sid, "assistant", [{ type: "tool_use", id, name: tool, input: { action } }]) +
  ev(sid, "user", [{ type: "tool_result", tool_use_id: id, content: "marked" }]);
const spanFile = join(projects, pub, "S1.jsonl");
writeFileSync(spanFile, [
  ev("S1", "user", "orchard before the span"), ev("S1", "user", "orchard secret that opens the span"), marker("S1", "T1", "start"),
  ev("S1", "assistant", "orchard answer inside the span"), marker("S1", "T2", "end"), ev("S1", "user", "orchard after the span"),
].join(""));
const opensAt = readFileSync(spanFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((o) => JSON.stringify(o.message?.content).includes("opens the span")).timestamp;
mkdirSync(join(projects, pub, "S1", "subagents"), { recursive: true });
writeFileSync(join(projects, pub, "S1", "subagents", "agent-a.jsonl"), line({ type: "user", uuid: "sub1", sessionId: "S1", isSidechain: true, timestamp: opensAt.replace(":00.000Z", ":30.000Z"), message: { role: "user", content: "a subagent prompt" } }));
writeFileSync(join(projects, pub, "S2.jsonl"), ev("S2", "user", "orchard whole chat marked") + marker("S2", "T3", "chat", "mcp__plugin_memhole_memhole__memory_private") + marker("S2", "T4", "end", "mcp__plugin_memhole_memhole__memory_private"));
writeFileSync(join(projects, pub, "S1", "subagents", "agent-b.jsonl"), line({ type: "user", uuid: "sub2", sessionId: "S1", isSidechain: true, timestamp: "2026-08-31T10:00:00.000Z", message: { role: "user", content: "a helper's task outside the span" } }));
for (const f of ["twin-a", "twin-b"]) writeFileSync(join(projects, pub, `${f}.jsonl`), [1, 2].map((i) => line({ type: "user", uuid: f + i, sessionId: "twin", timestamp: `2026-08-05T10:0${i}:00.000Z`, message: { role: "user", content: `twin session remark ${f} ${i}` } })).join(""));
writeFileSync(join(projects, pub, "S5.jsonl"), Array.from({ length: 10 }, (_, i) => line({ type: "user", uuid: `same${i}`, sessionId: "S5", timestamp: "2026-08-02T10:00:00.000Z", message: { role: "user", content: `tied message ${i}` } })).join(""));
await runIngest({ log: () => {} });

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const db = new Database(getConfig().dbPath, { readonly: true });
const idOf = (like: string) => (db.prepare("SELECT id FROM docs WHERE text LIKE ?").get(`%${like}%`) as { id: number }).id;
const [pubId, hidId, privId, sessId, lifeId] = ["fence paperwork", "hidden turn", "private turn", "whole private", "paint plan"].map(idOf);
const [beforeId, opensId, insideId, afterId, chatId] = ["before the span", "opens the span", "inside the span", "after the span", "whole chat marked"].map(idOf);
const markerIds = (db.prepare("SELECT id FROM docs WHERE tool LIKE '%memory_private'").all() as { id: number }[]).map((r) => r.id);
const opensTs = (db.prepare("SELECT ts FROM docs WHERE id = ?").get(opensId) as { ts: string }).ts;
db.close();
const idOf2 = (like: string) => { const d = new Database(getConfig().dbPath, { readonly: true }); try { return (d.prepare("SELECT id FROM docs WHERE text LIKE ?").get(`%${like}%`) as { id: number }).id; } finally { d.close(); } };

const be = openReadBackend();
const ids = async (mode = {}, extra = {}) => {
  const r = await searchTool(be, { query: "orchard", k: 20, rerank: false, depth: "normal", ...extra }, mode, fakeEncoder);
  return Array.isArray(r) ? r.map((h) => h.id) : r;
};
const orchard = () => [pubId, hidId, privId, sessId, lifeId];
const same = (a: unknown, b: number[]) => Array.isArray(a) && a.filter((x) => orchard().includes(x)).length === b.length && b.every((x) => a.includes(x));

ok(same(await ids(), [pubId, hidId, privId, sessId, lifeId]), "with no marks every orchard turn is found");

applyMark(be, { verb: "hide", ids: [hidId], session: false });
applyMark(be, { verb: "private", ids: [privId], session: false });
applyMark(be, { verb: "private", ids: [sessId], session: true });
applyMark(be, { verb: "private", ids: [], session: false, folder: lifeDir });
const bad = applyMark(be, { verb: "hide", ids: [999_999], session: false });
ok(bad.refused[0]?.reason === "no row with this id" && bad.changed === 0, "an unknown id is refused and changes nothing");

const whole = await searchTool(be, { query: "fence paperwork", depth: "whole", k: 1, rerank: false }, {}, fakeEncoder);
ok("whole" in whole && whole.results.length === 2 && whole.results[0].id === pubId &&
  whole.results[1].text === "an unrelated closing turn", "whole search skips hidden and private neighbours before counting distance");
const expanded = await searchTool(be, { query: "orchard", depth: "whole", rerank: false }, {}, fakeEncoder);
ok("whole" in expanded && expanded.results.some(r => r.id === pubId) &&
  !expanded.results.some(r => [hidId, privId, sessId, lifeId, insideId, chatId].includes(r.id)),
  "a whole search with semantic matches respects hidden turns, private chats, folders and spans");
const windowed = await searchTool(be, { query: "fence paperwork", depth: "whole", until: "2026-08-01T10:03Z", rerank: false }, {}, fakeEncoder);
ok("whole" in windowed && windowed.results.length === 1 && windowed.results[0].id === pubId, "the date bound applies to neighbours too");
const incompatible = await searchTool(be, { query: "fence", depth: "whole", source: "memory" }, {}, fakeEncoder);
const tools = await searchTool(be, { query: "fence", depth: "whole", source: "tool" }, {}, fakeEncoder);
ok("error" in tools && tools.hint.includes("omit source"), "a whole search never suggests turning on tool indexing");
ok("error" in incompatible, "whole search refuses a source it cannot include");
ok(same(await ids(), [pubId]), "outside private mode only the unmarked turn is found");
ok(same(await ids({ private: true }), [pubId, privId, sessId, lifeId]), "--private finds the private turn, session and folder, but not the hidden turn");
process.env.CLAUDE_PROJECT_DIR = join(lifeDir, "sub");
ok(same(await ids(), [pubId, privId, sessId, lifeId]), "a session that runs inside a private folder is in private mode");
ok(same(await ids({ folder: join(root, "elsewhere") }), [pubId]), "a call that names another folder stays public while the env points at a private one");
process.env.CLAUDE_PROJECT_DIR = join(root, "elsewhere");
ok(same(await ids({ folder: join(lifeDir, "sub") }), [pubId, privId, sessId, lifeId]), "a call that names a private folder is private whatever the env says");

const lifeChunks = new Set(be.docMeta([lifeId]).length ? [lifeId] : []);
const docsOf = (cids: number[]) => [...be.chunkDocs(cids).values()];
const dense = docsOf(be.denseKnn(fakeEmbed("orchard"), 100, { excludeProjects: [life] }));
const sparse = docsOf(be.bm25('"orchard"', 100, { excludeProjects: [life] }));
ok(dense.length > 0 && sparse.length > 0 && ![...dense, ...sparse].some((d) => lifeChunks.has(d)), "the dense and keyword lanes both skip an excluded project");

const miss = await ids({}, { project: life });
ok(!Array.isArray(miss) && !(miss as any).known_keys.includes(life), "a private folder's project is unknown outside private mode, and not suggested");

const zPriv = zoomTool(be, { id: privId });
ok("error" in zPriv && /no doc/.test(zPriv.error), "zoom on a private turn answers as if it were not there");
const zPub = zoomTool(be, { id: pubId, after: 5 });
const window = "turns" in zPub ? zPub.turns.map((t) => t.id) : [];
ok(window.includes(pubId) && !window.includes(hidId) && !window.includes(privId) && window.length === 2, "zoom drops hidden and private neighbours from the window");
const zAll = zoomTool(be, { id: pubId, after: 5 }, { private: true });
ok("turns" in zAll && zAll.turns.length === 3, "in private mode the window holds the private neighbour but not the hidden one");

const many = zoomManyTool(be, { ids: [pubId, privId, hidId] });
ok("opened" in many && many.opened.length === 1 && many.opened[0].id === pubId && many.not_found.join() === [privId, hidId].join(), "opening several turns leaves out the private and the hidden one");

const lineIds = async (args: object, mode = {}) => {
  const r = await timelineTool(be, args, mode, fakeEncoder);
  return "error" in r ? r.error : r.lines.map((l) => l.id);
};
ok(same(await lineIds({ queries: ["orchard", "orchard paint"] }), [pubId]) && same(await lineIds({ queries: ["orchard"] }, { private: true }), [pubId, privId, sessId, lifeId]),
  "a timeline shows private turns only in private mode, and never a hidden one");
const typedPub = await lineIds({ chat: pubId }), typedAll = await lineIds({ chat: pubId }, { private: true });
ok(typedPub.length === 2 && typedPub[0] === pubId && typedAll.length === 3 && !typedPub.includes(hidId as never), "the typed messages of a chat leave out the same turns");
ok(/no doc/.test(String(await lineIds({ chat: privId }))), "a chat named by a private turn answers as if it were not there");
const span = await lineIds({ chat: beforeId });
ok(JSON.stringify(span) === JSON.stringify([beforeId, afterId]), "a chat's typed messages skip a private span, the replies and the subagent's prompt");
const paged = await timelineTool(be, { chat: afterId, lines: 1 }, { private: true }, fakeEncoder);
ok("lines" in paged && paged.lines[0].id === afterId && paged.more_before === 2 && paged.more_after === 0, "a page of a chat holds the turn it was asked for and counts the rest");
ok(mainFile("C:/subagents/sessions/rollout-1.jsonl") === "C:/subagents/sessions/rollout-1.jsonl" && !isHelperFile("G:/my-subagents-project/a.jsonl") &&
  mainFile("C:/p/S1/subagents/workflows/wf_1/agent-a.jsonl") === "C:/p/S1.jsonl", "a folder named subagents does not make a chat a helper's");
const twins = await timelineTool(be, { queries: ["twin session remark"] }, {}, fakeEncoder);
ok("lines" in twins && twins.lines.filter((l) => l.text.includes("twin session")).length === 4 && !(twins.chats ?? []).some((c) => twins.lines.find((l) => l.id === c.id)!.text.includes("twin session")),
  "two chats that share a session id are counted apart");
const helperId = idOf2("task outside the span");
const said = await timelineTool(be, { queries: ["helper's task outside the span", "before the span"] }, {}, fakeEncoder);
ok("lines" in said && said.lines.find((l) => l.id === helperId)?.who === "agent-prompt" && said.lines.find((l) => l.id === beforeId)?.who === "user" && renderTimeline(said).includes("The user did not type it"),
  "a task an agent wrote for its helper is not shown as the user's words");
ok(JSON.stringify(await lineIds({ chat: helperId })) === JSON.stringify([beforeId, afterId]), "the chat of a helper's line is the chat that started it");
const tied = Array.from({ length: 10 }, (_, i) => idOf2(`tied message ${i}`)), reached = new Set<number>();
for (let next: number | undefined = tied[9]; next !== undefined && !reached.has(-next);) {
  const r = await timelineTool(be, { chat: next, lines: 4 }, {}, fakeEncoder);
  if (!("lines" in r) || !r.lines.some((l) => l.id === next)) break;
  reached.add(-next);
  for (const l of r.lines) reached.add(l.id);
  next = r.more_before ? r.lines[0].id : undefined;
}
ok(tied.every((t) => reached.has(t)), "paging back through messages of one instant reaches every one");
ok("chats" in said && said.chats!.every((c) => said.lines.some((l) => l.id === c.id) && c.typed > 1) && said.chats!.some((c) => c.typed === 10) && !said.chats!.some((c) => c.id === chatId),
  "a timeline names the chats its lines come from, counting only messages this reader may see");

const audit = checkTool(be, {
  query: "How many days did I work in August?", ids: [pubId, privId, hidId, sessId, lifeId],
  check: { draft: "Five", until: "2026-08-31", days: [{ day: 1, id: privId }] },
});
ok("results" in audit && audit.results?.length === 1 && audit.results[0].id === pubId && audit.not_found === 4 &&
  audit.calendar?.rejected?.[0].why === "missing source", "a draft check cannot use a private, hidden or excluded user's turn");
const rr = async (mode = {}) => {
  const r = await rerankTool(be, { query: "orchard", ids: [pubId, privId, hidId, lifeId] }, mode, fakeEncoder);
  return "error" in r ? r.error : `${r.results.map((h) => h.id).sort((a, b) => a - b).join()} / ${r.not_found}`;
};
ok(await rr() === `${pubId} / 3`, "rerank drops a private turn, a hidden turn and a private folder's turn outside private mode, and counts them as not found");
ok(await rr({ private: true }) === `${[pubId, privId, lifeId].sort((a, b) => a - b).join()} / 1`, "in private mode rerank keeps the private turns but never the hidden one");

const ab = about(be, "notes.md", pub, currentGate(be)!);
ok(ab.index?.rows.map((r) => r.id).join() === String(pubId) && ab.index?.total === 1, "about lists only the unmarked turn");

applyMark(be, { verb: "unhide", ids: [hidId], session: false });
applyMark(be, { verb: "unprivate", ids: [], session: false, folder: lifeDir });
ok(same(await ids(), [pubId, hidId, lifeId]), "unhide and unprivate bring the turns back");

ok(markerIds.length === 4, "each memory_private call is stored as a tool row");
const pubHits = await ids();
const privHits = await ids({ private: true });
const all = [beforeId, opensId, insideId, afterId, chatId];
ok(Array.isArray(pubHits) && pubHits.includes(beforeId) && pubHits.includes(afterId), "turns outside a span are found");
ok(Array.isArray(pubHits) && ![opensId, insideId, chatId, ...markerIds].some((x) => pubHits.includes(x)), "a span starts at the user message before its call, and chat covers the whole session");
ok(Array.isArray(privHits) && all.every((x) => privHits.includes(x)), "private mode finds every turn in a span");
const zSpan = zoomTool(be, { id: beforeId, after: 10 });
ok("turns" in zSpan && zSpan.turns.map((t) => t.id).join() === [beforeId, afterId].join(), "zoom drops the span from the window");

const { spansFrom } = await import("../core/visibility.ts");
const mk = (ts: string, action: string) => ({ session_id: "S", path: "p", ts, text: `memory_private\n${JSON.stringify({ action })}\nok` });
const sp = spansFrom([mk("2", "end"), mk("3", "start"), mk("4", "start"), mk("5", "end"), mk("6", "start")], () => "1").get("S");
ok(JSON.stringify(sp) === JSON.stringify([{ from: "1", to: "5" }, { from: "1", to: null }]), "an end with no start is ignored, a second start joins the open span, and a start with no end runs on");
const linked = spansFrom([{ session_id: "S1", path: "//elsewhere/S1.jsonl", ts: opensAt.replace(":00.000Z", ":15.000Z"), text: `memory_private\n${JSON.stringify({ action: "start" })}\nok` }], (p, s, t) => be.lastUserTs(p, s, t)).get("S1");
ok(linked?.[0]?.from === opensTs, "a start whose marker spells the file another way still opens at the session's last user message");

const { agedOut } = await import("../core/ingest.ts");
ok(!agedOut({ kind: "tool", ts: "2000-01-01", tool: "mcp__plugin_mem_memory-search__memory_private" }, [], "2026-01-01")
  && !agedOut({ kind: "tool", ts: "2000-01-01", tool: "mcp__plugin_memhole_memhole__memory_private" }, [], "2026-01-01")
  && agedOut({ kind: "tool", ts: "2000-01-01", tool: "Bash" }, [], "2026-01-01"), "the tool age-out never deletes a marker");

const { execFileSync } = await import("node:child_process");
const beam = (cwd: string) => execFileSync(process.execPath, [join(import.meta.dirname, "..", "core", "checkpoint-start.mjs")], {
  input: JSON.stringify({ source: "startup", transcript_path: join(projects, pub, "NEW.jsonl"), cwd }), env: process.env,
}).toString();
const { utimesSync } = await import("node:fs");
utimesSync(spanFile, new Date(), new Date(Date.now() + 60_000));
const out = beam(join(root, "elsewhere"));
ok(out.includes("before the span") && out.includes("after the span") && !/opens the span|inside the span/.test(out), "the beam leaves a span out");
applyMark(be, { verb: "private", ids: [], session: false, folder: lifeDir });
const outPrivate = beam(lifeDir);
const publicDraftZoom = zoomTool(be, { id: beforeId, after: 10 }, { folder: lifeDir, publicOnly: true });
applyMark(be, { verb: "unprivate", ids: [], session: false, folder: lifeDir });
ok(/opens the span/.test(outPrivate), "a session in a private folder beams the span");
ok("turns" in publicDraftZoom && publicDraftZoom.turns.map((turn) => turn.id).join() === [beforeId, afterId].join(),
  "public-only zoom drops private replies even in a private workspace");

const { isInside } = await import("../core/names.mjs");
const { PROJECT_ALIASES, projectScope } = await import("../core/projects.ts");
const { sessionRecap } = await import("../core/session-recap.ts");
ok(isInside(projectKey("/w/app/.claude/worktrees/7-x"), projectKey("/w/app")) && isInside(projectKey("/w/app/.out/lab"), projectKey("/w/app"))
  && !["/w/app", "/w/app-old", "/w/app/sub", "/w/app - old", "/w/.app"].some((f) => isInside(projectKey(f), projectKey("/w/app"))),
  "a worktree and a scratch dot folder are inside the project; the project itself, a plain subfolder and neighbours are not");
ok(isInside("c--app--claude-worktrees-x", "C--app") && !isInside("C--app", "C"), "a drive letter's case makes no difference, and a bare drive letter holds nothing");
PROJECT_ALIASES["C--code-app"] = PROJECT_ALIASES["C--old-app"] = ["C--code-app", "C--old-app"];
ok([["C--code-app"], []].every((k) => projectScope([...k, "C--old-app--claude-worktrees-1"], "c--code-app").keys.length === k.length + 1), "a moved project keeps the worktrees of its old folder, whatever the letter case asked for");
ok(!projectScope(["C--old-app--claude-worktrees-1"], "C--code-app", ["C--code-app"]).keys.length, "a private project that was moved keeps the worktrees of its old folder closed too");
delete PROJECT_ALIASES["C--code-app"]; delete PROJECT_ALIASES["C--old-app"];
ok(projectScope(["C--app", "C--app--out", "C--app--secret-notes"], "C--app", ["C--app--secret"]).keys.join() === "C--app,C--app--out", "a public project leaves out every folder inside a private one within it, a plain subfolder too");
const tree = join(root, "pub", ".claude", "worktrees", "7-trees"), lab = join(lifeDir, ".out", "lab"), bare = join(root, "bare");
write(projectKey(join(bare, ".claude", "worktrees", "1")), "W3", ["orchard bare report in trees.md"]);
mkdirSync(join(projects, projectKey(tree)), { recursive: true });
writeFileSync(join(projects, projectKey(tree), "W1.jsonl"), line({ type: "user", uuid: "w1", sessionId: "W1", timestamp: "2026-09-05T10:00:00.000Z", message: { role: "user", content: "orchard worktree report in trees.md" } }));
write(pub + "-old", "O1", ["orchard neighbour report in trees.md"]);
write(projectKey(lab), "W2", ["orchard lab result in trees.md"]);
await runIngest({ log: () => {} });
const inner = openReadBackend();
const [treeId, oldId, labId, bareId] = ["worktree report", "neighbour report", "lab result", "bare report"].map(idOf2);
const found = async (args: object, mode = {}) => {
  const s = await searchTool(inner, { query: "orchard", k: 30, rerank: false, depth: "normal", ...args }, mode, fakeEncoder), t = await timelineTool(inner, { queries: ["orchard"], ...args }, mode, fakeEncoder);
  return [Array.isArray(s) ? s.map((h) => h.id) : [], "error" in t ? [] : t.lines.map((l) => l.id)];
};
const discussed = (project: string) => about(inner, "trees.md", project, currentGate(inner)!).index!.rows.map((r) => r.id);
ok((await found({ project: pub })).every((r) => r.includes(treeId) && r.includes(pubId) && !r.includes(oldId)) && discussed(pub).join() === `${treeId}`,
  "a search, a timeline and about on a project reach a chat in its worktree, and not its neighbour's");
ok((await found({ project: projectKey(tree) })).every((r) => r.includes(treeId) && !r.includes(pubId)), "the worktree's own key still means the worktree alone");
ok((await found({ project: life })).every((r) => r.includes(labId)), "before the mark the lab chat shows under its project");
ok((await found({ project: projectKey(bare) })).every((r) => r.includes(bareId)) && discussed(projectKey(bare)).join() === `${bareId}`, "a project whose every chat ran in a worktree is found by its own name");
applyMark(inner, { verb: "private", ids: [], session: false, folder: lifeDir });
applyMark(inner, { verb: "private", ids: [], session: false, folder: bare });
ok((await Promise.all([life, projectKey(bare)].map((project) => found({ project })))).flat().every((r) => !r.length) && !discussed(life).length && !discussed(projectKey(bare)).length,
  "asking for a private project shows nothing, the folders inside it included, even when it has no chat of its own");
ok((await found({ project: life }, { folder: lab })).every((r) => r.includes(labId) && r.includes(lifeId)), "a session inside it still reaches both");
const recapDb = new Database(getConfig().dbPath, { readonly: true });
const recap = sessionRecap(recapDb, inner, currentGate(inner)!, join(root, "pub"), "new", "vis-test").join();
ok(recap.includes("Previous session") && !recap.includes("worktree report"), "the start recap stays on the exact folder");
recapDb.close();
rmSync(join(tmpdir(), "vis-test-last-session"), { recursive: true, force: true });
inner.close();

writeFileSync(config, "{ not json");
const broken = await ids();
ok(!Array.isArray(broken) && (broken as any).error === UNREADABLE, "a broken config.json returns no hits");
const zBroken = zoomTool(be, { id: pubId });
ok("error" in zBroken && zBroken.error === UNREADABLE, "and no zoom");
let threw = false; try { applyMark(be, { verb: "hide", ids: [pubId], session: false }); } catch { threw = true; }
ok(threw, "and marking refuses rather than rewrite the file");
be.close();

const p = (a: string[]) => parseArgs(a) as any;
ok(p(["hide", "12", "13"]).mark?.ids.join() === "12,13", "`hide 12 13` marks two turns");
ok(p(["private", "12", "--session"]).mark?.session === true, "`private 12 --session` marks the session");
ok(p(["private", "C:/notes/journal"]).mark?.folder === "C:/notes/journal", "`private <folder>` marks a folder");
ok(p(["hide"]).cmd === "mark" && p(["hide", "the", "box"]).cmd === "search", "`hide` alone lists marks; `hide` with words is a search");
ok(p(["orchard", "--private"]).mode?.private === true, "--private turns on private mode for a search");
ok(p(["zoom", "12", "--public"]).mode?.publicOnly === true, "--public keeps zoom evidence public in a private workspace");

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} visibility check(s) failed`); process.exit(1); }
console.log("\nall visibility checks passed");
