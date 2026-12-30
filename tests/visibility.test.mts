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
process.env.MEMHOLE_RECAP = "on";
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
const { shownMessages } = await import("../core/whole-turns.mjs");
const { isHelperFile, mainFile } = await import("../core/backend.ts");
const { renderTimeline, timelineTool } = await import("../core/timeline.ts");
const { about } = await import("../core/about.ts");
const { currentGate, makeGate, readRules, UNREADABLE } = await import("../core/visibility.ts");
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
const midTurn = (uuid: string, second: number, prompt: unknown, origin?: object, entrypoint = "cli", sid = "S1") => line({ type: "attachment", uuid, sessionId: sid, entrypoint, timestamp: opensAt.replace(":00.000Z", `:${second}.000Z`), attachment: { type: "queued_command", prompt, commandMode: "prompt", origin } });
const spanLines = readFileSync(spanFile, "utf8").split(/(?<=\n)/);
spanLines.splice(2, 0, midTurn("q1", 10, "orchard typed while working, one", { kind: "human" }), midTurn("q2", 11, [{ type: "text", text: "orchard typed while working, two" }, { type: "image", source: {} }]),
  midTurn("q3", 12, "orchard from another chat", { kind: "peer" }), midTurn("q4", 13, "orchard from an agent", undefined, "sdk-cli"));
writeFileSync(spanFile, spanLines.slice(0, 6).join(""));
await runIngest({ log: () => {} });
writeFileSync(spanFile, spanLines.join(""));
writeFileSync(join(projects, pub, "S6.jsonl"), midTurn("q5", 14, "typed before the private turn", { kind: "human" }, "cli", "S6") + ev("S6", "user", "opens the private turn") + midTurn("q6", 15, "typed inside the private turn", { kind: "human" }, "cli", "S6") + marker("S6", "T6", "start"));
const called = (id: string, name: string, content: string, more = {}) => ev("S7", "assistant", [{ type: "tool_use", id, name, input: {} }]) + JSON.stringify({ ...JSON.parse(ev("S7", "user", [{ type: "tool_result", tool_use_id: id, content }])), ...more }) + "\n";
const box = (q: string, a: string, notes?: string) => ({ toolUseResult: { questions: [{ question: q }, { question: "Skipped?" }], answers: { [q]: a, "Skipped?": "" }, annotations: notes ? { [q]: { notes } } : {} } });
writeFileSync(join(projects, pub, "S7.jsonl"), ev("S7", "user", "plan the orchard wall") + called("A1", "AskUserQuestion", "Your questions have been answered", box("Which quincewall?", "The tall one", "but not in winter"))
  + called("A2", "Bash", "The user doesn't want to proceed with this tool use. The tool use was rejected. To tell you how to proceed, the user said:\nuse the medlargate\n\nNote: The user's next message may contain a correction.")
  + called("P1", "ExitPlanMode", "User has approved your plan. You can now start coding.", { toolUseResult: { plan: "# Prune the plumcot\n1. Sharpen", isAgent: false, filePath: "p.md" } })
  + called("P2", "ExitPlanMode", "Your plan has been submitted to the team lead for approval.", { toolUseResult: { plan: "# Fell the plumcot", isAgent: true, awaitingLeaderApproval: true } })
  + called("A3", "Bash", "The user doesn't want to proceed with this tool use. The tool use was rejected.")
  + ev("S7", "user", "now the private part") + called("A4", "AskUserQuestion", "Your questions have been answered", box("Which secretwall?", "none")) + marker("S7", "T7", "start"));
mkdirSync(join(projects, pub, "S1", "subagents"), { recursive: true });
writeFileSync(join(projects, pub, "S1", "subagents", "agent-a.jsonl"), line({ type: "user", uuid: "sub1", sessionId: "S1", isSidechain: true, timestamp: opensAt.replace(":00.000Z", ":30.000Z"), message: { role: "user", content: "a subagent prompt" } }));
writeFileSync(join(projects, pub, "S2.jsonl"), ev("S2", "user", "orchard whole chat marked") + marker("S2", "T3", "chat", "mcp__plugin_memhole_memhole__memory_private") + marker("S2", "T4", "end", "mcp__plugin_memhole_memhole__memory_private"));
writeFileSync(join(projects, pub, "S1", "subagents", "agent-b.jsonl"), line({ type: "user", uuid: "sub2", sessionId: "S1", isSidechain: true, timestamp: "2026-08-31T10:00:00.000Z", message: { role: "user", content: "a helper's task outside the span" } }));
for (const f of ["twin-a", "twin-b"]) writeFileSync(join(projects, pub, `${f}.jsonl`), [1, 2].map((i) => line({ type: "user", uuid: f + i, sessionId: "twin", timestamp: `2026-08-05T10:0${i}:00.000Z`, message: { role: "user", content: `twin session remark ${f} ${i}` } })).join(""));
writeFileSync(join(projects, pub, "S8.jsonl"), line({ type: "assistant", uuid: "epoch", sessionId: "S8", timestamp: "1970-01-01T00:00:00.000Z", message: { role: "assistant", content: "a reply from a clock at zero" } }) + marker("S8", "T8", "start"));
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
const typedRows = db.prepare("SELECT id, role, kind, key FROM docs WHERE text LIKE 'orchard typed while working%' ORDER BY key").all() as { id: number; role: string; kind: string; key: string }[];
const otherRow = db.prepare("SELECT 1 FROM docs WHERE text LIKE '%from another chat' OR text LIKE '%from an agent'").get();
const answers = db.prepare("SELECT id, role, kind, key, text FROM docs WHERE session_id = 'S7' AND tool = 'said in a call' ORDER BY id").all() as { id: number; role: string; kind: string; key: string; text: string }[];
const s6 = db.prepare("SELECT key FROM docs WHERE session_id = 'S6' AND role = 'user' ORDER BY id").pluck().all().length;
const s6Mid = db.prepare("SELECT text FROM docs WHERE session_id = 'S6' AND tool = 'typed while working'").pluck().all().join();
db.close();
const idOf2 = (like: string) => { const d = new Database(getConfig().dbPath, { readonly: true }); try { return (d.prepare("SELECT id FROM docs WHERE text LIKE ?").get(`%${like}%`) as { id: number }).id; } finally { d.close(); } };

const be = openReadBackend();
const ids = async (mode = {}, extra = {}) => {
  const r = await searchTool(be, { query: "orchard", k: 20, rerank: false, depth: "normal", ...extra }, mode, fakeEncoder);
  return Array.isArray(r) ? shownMessages(r).map((h) => h.id) : r;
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

const every = be.docMeta((be as any).db.prepare("SELECT DISTINCT doc_id FROM chunks JOIN docs d ON d.id = doc_id WHERE d.source <> 'tool'").pluck().all()), marked = readRules()!, metaOf = (id: number) => be.docMeta([id])[0], callOf = metaOf(be.withTwins([answers[0].id])[1]);
const agree = (more: object, privateOn = false) => {
  const gate = makeGate(be, { ...marked, ...more }, privateOn), seen = gate.visible(every.map((m) => m.id)), listed = new Set(gate.hidden()), open = every;
  return open.every((m) => seen.has(m.id) !== listed.has(m.id)) ? open.filter((m) => listed.has(m.id)).length : NaN;
};
const counts = [agree({}), agree({ forget: ["P1"] }), agree({ cuts: new Map([["P1", metaOf(pubId).ts!], ["S1", metaOf(afterId).ts!]]) }), agree({ parts: new Map([["P1", new Set([metaOf(pubId).hash])]]) }), agree({}, true), agree({ hidden: [callOf.hash] }, true),
  ...[0, 500].map((late) => agree({ cuts: new Map([["S1", new Date(Date.parse(metaOf(afterId).ts!) + late).toISOString()]]) }))];
ok(counts.every((c) => c > 0) && counts[1] > counts[0] && counts[2] > counts[0] && counts[3] === counts[0] + 1 && counts[4] === 1 && counts[5] === 1 && counts[7] === counts[6] - 1, `the list of hidden messages is what asking about each one says (${counts})`);

const whole = await searchTool(be, { query: "fence paperwork", depth: "whole", k: 1, rerank: false }, {}, fakeEncoder);
ok("whole" in whole && whole.results.map((r) => r.id).join() === `${pubId}`, "a whole search for one exchange shows no hidden or private message beside it");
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
ok("lines" in paged && paged.lines[0].id === afterId && paged.more_before === 4 && paged.more_after === 0, "a page of a chat holds the turn it was asked for and counts the rest");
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

const bm = be.bm25.bind(be);
let narrowed = false;
be.bm25 = (query, k, filters) => { narrowed = !!filters.gate?.folders; return bm(query, k, filters); };
const audit = checkTool(be, {
  query: "How many days did I work in August?", ids: [pubId, privId, hidId, sessId, lifeId],
  check: { draft: "Five", until: "2026-08-31", days: [{ day: 1, id: privId }] },
});
be.bm25 = bm;
ok(narrowed, "the answer check narrows its keyword pool before the limit");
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

ok(typedRows.map((r) => `${r.key} ${r.role} ${r.kind}`).join() === "q1 user conversation,q2 user conversation", "a message typed while Claude worked is stored as the person's, as text or as blocks");
ok(!otherRow, "a queued message that no person typed is not");
ok(s6 === 2 && s6Mid === "typed before the private turn", "one in a turn that turned private is left out, and one in the turn before it is not");
ok(be.lastUserTs(spanFile, "S1", opensAt.replace(":00.000Z", ":20.000Z")) === opensAt, "and a private span starts at the message that opened the turn, before it");
const typedSeen = await ids(), typedPriv = await ids({ private: true });
ok(Array.isArray(typedSeen) && Array.isArray(typedPriv) && typedRows.every((r) => !typedSeen.includes(r.id) && typedPriv.includes(r.id)), "inside a private span it shows only in private mode");

ok(answers.map((r) => `${r.key} ${r.role} ${r.kind} ${r.text}`).join("|") === "A1 user conversation [Claude asked] Which quincewall?\n[The user answered] The tall one (but not in winter)|A2 user conversation [The user refused a step and said] use the medlargate|P1 assistant conversation [Plan the user approved]\n# Prune the plumcot\n1. Sharpen",
  "an answer is stored under its question, a refusal by its words and an approved plan whole, and no answer from a turn that turned private");
const seenBoth = () => [zoomTool(be, { id: answers[0].id, before: 0, after: 0 }), zoomTool(be, { id: twinId, before: 0, after: 0 })].map((z) => "turns" in z).join();
const twinId = be.withTwins([answers[0].id])[1];
applyMark(be, { verb: "hide", ids: [twinId], session: false });
const hiddenBoth = seenBoth();
applyMark(be, { verb: "unhide", ids: [answers[0].id], session: false });
const atFirst = readFileSync(config, "utf8"), given = JSON.parse(atFirst), callHash = be.docMeta([twinId])[0].hash;
writeFileSync(config, JSON.stringify({ ...given, hidden: [...(given.hidden ?? []), callHash] }));
ok(seenBoth() === "false,false", `an older mark on the call's row covers the answer stored later (${seenBoth()})`);
writeFileSync(config, atFirst);
ok(hiddenBoth === "false,false" && seenBoth() === "true,true", `hiding the call's row hides the answer too, and unhide brings both back (${hiddenBoth}, ${seenBoth()})`);

applyMark(be, { verb: "unhide", ids: [hidId], session: false });
applyMark(be, { verb: "unprivate", ids: [], session: false, folder: lifeDir });
ok(same(await ids(), [pubId, hidId, lifeId]), "unhide and unprivate bring the turns back");

ok(markerIds.length === 7, "each memory_private call is stored as a tool row");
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
const beam = (cwd: string, project = pub, env = {}) => execFileSync(process.execPath, [join(import.meta.dirname, "..", "core", "checkpoint-start.mjs")], {
  input: JSON.stringify({ source: "startup", transcript_path: join(projects, project, "NEW.jsonl"), cwd }), env: { ...process.env, SWITCHBOARD_HOME: join(root, "switchboard"), ...env },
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

const others = new Database(getConfig().dbPath);
const elsewhere = (chat: string, agent: string, ts: string, tool: string | null = null, project = pub) => Number(others.prepare(
  "INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent, tool) VALUES ('transcript', ?, ?, 'user', ?, ?, ?, 'said elsewhere', ?, ?, ?)",
).run(project, chat, ts, `elsewhere/${chat}`, `${chat}@${ts}`, tool ? "tool" : "conversation", agent, tool).lastInsertRowid);
const lastOf = (id: number) => `\`chat: ${id}\``;
elsewhere("older", "codex", "2026-07-01T10:00:00Z");
ok(!/another agent/i.test(beam(join(root, "elsewhere"))), "a chat of another agent from before the last Claude Code chat is not named");
const later = elsewhere("later", "codex", "2026-08-03T10:00:00Z");
elsewhere("later", "codex", "2026-08-03T11:00:00Z"); elsewhere("secret", "codex", "2026-08-04T10:00:00Z"); elsewhere("helper", "codex", "2026-08-04T11:00:00Z");
const spanned = elsewhere("span", "antigravity", "2026-08-05T10:00:00Z"); elsewhere("span", "antigravity", "2026-08-05T10:01:00Z", "memory_private");
mkdirSync(join(root, "switchboard"));
writeFileSync(join(root, "switchboard", "chats.jsonl"), line({ chat: "helper", cli: "codex", name: "codex-1", by: "S1", at: "2026-08-04T11:00:00Z" }));
const before = readFileSync(config, "utf8"), marks = JSON.parse(before);
writeFileSync(config, JSON.stringify({ ...marks, hidden: [...(marks.hidden ?? []), "later@2026-08-03T11:00:00Z"], private: { ...marks.private, sessions: [...(marks.private?.sessions ?? []), "secret"], folders: [lifeDir] } }));
const named = beam(join(root, "elsewhere")), namedPrivate = beam(lifeDir);
ok(named.includes("after your last Claude Code chat") && named.includes(`Codex, last message 2026-08-03 10:00 UTC: \`memory_timeline\` with ${lastOf(later)}`) && named.includes("after the span"), "a later one is named with its last visible message, above the beam");
ok(named.split("last message").length === 2, "one that is private, was private for a stretch, or was started by another chat is not");
ok(namedPrivate.split("last message").length === 4 && namedPrivate.includes(lastOf(spanned)), "a session in a private folder is told of the private ones too");
const rollout = join(root, "rollout-helper.jsonl");
writeFileSync(rollout, line({ type: "session_meta", payload: { id: "native", session_id: "later" } }));
elsewhere("native", "codex", "2026-08-06T09:00:00Z"); others.prepare("UPDATE docs SET path = ? WHERE session_id = 'native'").run(rollout);
elsewhere("silent", "antigravity", "2026-08-06T09:00:00Z"); others.prepare("UPDATE docs SET role = 'assistant' WHERE session_id = 'silent'").run();
ok(beam(join(root, "elsewhere")) === named, "a Codex helper's chat is not named, nor one in which nobody typed");
others.prepare("DELETE FROM docs WHERE session_id = 'native'").run();
for (const [chat, key] of [["m1", pub.toUpperCase()], ["m2", pub.toLowerCase()], ["m3", "moved-from"]]) elsewhere(chat, "pi", "2026-08-06T10:00:00Z", null, key);
writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), aliasPairs: [[pub, "moved-from"]] }));
const crowded = beam(join(root, "elsewhere"));
const folds = process.platform !== "linux";
ok(crowded.split("- pi, last message").length === (folds ? 4 : 2) && crowded.includes("- and more before these") === folds, "the newest three are named, under the project's old name and in any letter case where folders have none");
writeFileSync(config, JSON.stringify({ ...marks, private: { ...marks.private, projects: ["Moved-From"] }, aliasPairs: [[pub, "moved-from"]] }));
ok(!beam(join(root, "elsewhere")).includes("nother agent"), "a project that is private under its old name names none");
writeFileSync(config, before);
elsewhere("alone", "opencode", "2026-08-06T10:00:00Z", null, "only-there");
ok(/Another agent worked in this project:.*opencode, last message/s.test(beam(join(root, "elsewhere"), "only-there")), "a project with no Claude Code chat yet names them too");
write("quiet", "Q1", ["orchard plan in a quiet folder"]); write("quiet", "Q2", ["[removed]"]);
utimesSync(join(projects, "quiet", "Q2.jsonl"), new Date(), new Date(Date.now() + 60_000));
elsewhere("old", "codex", "2026-07-01T10:00:00Z", null, "quiet"); elsewhere("since", "codex", "2026-08-06T10:00:00Z", null, "quiet");
const quiet = beam(join(root, "elsewhere"), "quiet");
ok(quiet.includes("plan in a quiet folder") && quiet.split("Codex, last message").length === 2 && quiet.includes("2026-08-06"), "a last chat with nothing to show is passed over for the one before it");
ok(!beam(join(root, "elsewhere"), pub, { MEMHOLE_RECAP: "off" }).includes("nother agent"), "and none are named with the recap off");
others.prepare("DELETE FROM docs WHERE path LIKE 'elsewhere/%'").run(); others.close(); writeFileSync(config, before);

const { isInside } = await import("../core/names.mjs");
const { projectScope } = await import("../core/projects.ts");
const { sessionRecap } = await import("../core/session-recap.ts");
ok(isInside(projectKey("/w/app/.claude/worktrees/7-x"), projectKey("/w/app")) && isInside(projectKey("/w/app/.out/lab"), projectKey("/w/app"))
  && !["/w/app", "/w/app-old", "/w/app/sub", "/w/app - old", "/w/.app"].some((f) => isInside(projectKey(f), projectKey("/w/app"))),
  "a worktree and a scratch dot folder are inside the project; the project itself, a plain subfolder and neighbours are not");
ok(isInside("c--app--claude-worktrees-x", "C--app") && !isInside("C--app", "C"), "a drive letter's case makes no difference, and a bare drive letter holds nothing");
const moves: [string, string][] = [["C--code-app", "C--old-app"]];
ok([["C--code-app"], []].every((k) => projectScope([...k, "C--old-app--claude-worktrees-1"], "c--code-app", moves).keys.length === k.length + 1), "a moved project keeps the worktrees of its old folder, whatever the letter case asked for");
const tree = join(root, "pub", ".claude", "worktrees", "7-trees"), lab = join(lifeDir, ".out", "lab"), bare = join(root, "bare");
write(projectKey(join(bare, ".claude", "worktrees", "1")), "W3", ["orchard bare report in trees.md"]);
mkdirSync(join(projects, projectKey(tree)), { recursive: true });
writeFileSync(join(projects, projectKey(tree), "W1.jsonl"), line({ type: "user", uuid: "w1", sessionId: "W1", timestamp: "2026-09-05T10:00:00.000Z", message: { role: "user", content: "orchard worktree report in trees.md" } }));
write(pub + "-old", "O1", ["orchard neighbour report in trees.md"]);
write(projectKey(lab), "W2", ["orchard lab result in trees.md"]);
const child = join(lifeDir, "sub"), neighbour = lifeDir + "-sub", shared = projectKey(child);
const sample = (cwd: string, label: string) => line({ ...JSON.parse(turn("move", "orchard trees.md please prune the old pear tree " + label)), cwd });
mkdirSync(join(projects, shared), { recursive: true });
writeFileSync(join(projects, shared, "move.jsonl"), sample(neighbour, "next door") + sample(join(child, "deep"), "inside now"));
const visit = projectKey(join(root, "visit"));
mkdirSync(join(projects, visit), { recursive: true });
writeFileSync(join(projects, visit, "visit.jsonl"), [join(root, "visit"), child, undefined, join(root, "visit")].map((cwd, i) =>
  line({ ...JSON.parse(turn("visit", ["arrival", "private visit", "inherited private turn", "back again"][i])), cwd })).join(""));
const start = join(lifeDir, "secret-client"), from = projectKey(start);
mkdirSync(join(projects, from), { recursive: true });
writeFileSync(join(projects, from, "left.jsonl"), sample(start, "began inside") + sample(neighbour, "moved outside"));
const notesRoot = lifeDir + "-notes", appRoot = lifeDir + "-app";
mkdirSync(join(notesRoot, "topics"), { recursive: true });
writeFileSync(join(notesRoot, "topics", "fruit.md"), "public notes below the root");
writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), index: { folders: [notesRoot] } }));
const helpers = join(projects, projectKey(appRoot), "app", "subagents");
mkdirSync(helpers, { recursive: true });
for (const [label, cwd] of [["package", join(appRoot, "packages", "web")], ["worktree", join(appRoot, ".claude", "worktrees", "one")]])
  writeFileSync(join(helpers, "agent-" + label + ".jsonl"), line({ ...JSON.parse(turn("app", "public helper in " + label)), cwd }));
const helperDir = join(projects, "C--priv", "c", "subagents");
mkdirSync(helperDir, { recursive: true });
for (const [path, cwd, label] of [[join(helperDir, "..", "..", "c.jsonl"), "C:/priv", "owner"], [join(helperDir, "agent-1.jsonl"), "C:/pub", "subagent"]])
  writeFileSync(path, line({ ...JSON.parse(turn("c", "gooseberry " + label)), cwd }));
write("only-private", "X", ["orchard private chat alone"]);
write("only-forgotten", "Y", ["orchard forgotten chat alone"]);
write(projectKey(join(lifeDir, "unknown")), "U", ["orchard missing its folder"]);
applyMark(be, { verb: "private", ids: [], session: false, folder: child });
const raw = beam(neighbour, shared);
const visitRaw = beam(neighbour, visit);
ok(visitRaw.includes("back again") && !visitRaw.includes("inherited private"), "raw lines with no cwd stay in the last folder");
ok(raw.includes("next door") && !raw.includes("inside now"), "raw start reads each line's folder before a sweep");
ok(!currentGate(be, false, neighbour)!.visible([insideId]).size, "a public neighbour cannot enter private mode with the same key");
applyMark(be, { verb: "unprivate", ids: [], session: false, folder: child });
await runIngest({ log: () => {} });
const writer = (await import("../core/backend.ts")).makeBackend();
const fixtures = [
  ["transcript", "codex", neighbour], ["transcript", "codex", child], ["tool", "codex", child], ["document", "notes", child],
  ["memory", "notes", child], ["memory", "claude", join(projects, shared, "memory")], ["transcript", "pi", join(lifeDir, ".out", "more")],
  ["transcript", "hermes", join(lifeDir, ".claude", "worktrees", "1")],
].map(([source, agent, folder], i) => ({ project: shared, session_id: source === "memory" || source === "document" ? null : "case" + i,
  role: "user", ts: "2026-10-01T00:0" + i + ":00Z", text: "kiwifruit " + i, path: "case" + i, hash: "case" + i, source, agent, folder, kind: source === "tool" ? "tool" : "conversation" }));
writer.writeRows(fixtures, fixtures.map((r) => [r.text]), fixtures.map((r) => Array.from(fakeEmbed(r.text))));
const onlyTool = { ...fixtures[2], project: "tool-only", folder: "/tools", session_id: "tools", hash: "toolonly", text: "rhubarb extract", tool: "Bash", role: "tool" };
writer.writeRows([onlyTool], [[onlyTool.text]], [Array.from(fakeEmbed(onlyTool.text))]);
const inner = openReadBackend();
const toolHit = await searchTool(inner, { project: "tool-only", source: "tool", query: "rhubarb", rerank: false }, {}, fakeEncoder);
ok(!("error" in toolHit) && JSON.stringify(toolHit).includes("rhubarb extract"), "search reaches a project whose only rows are tool calls");
applyMark(inner, { verb: "private", ids: [], session: false, folder: "C:/priv" });
const helperHits = await searchTool(inner, { query: "gooseberry", rerank: false }, {}, fakeEncoder);
const missing = (await import("../core/tools.ts")).searchFilters(inner, { project: "unknownzz" }, currentGate(inner)!);
ok(!/gooseberry|agent-1|C--priv/.test(JSON.stringify(helperHits)) && !currentGate(inner)!.visible([idOf2("gooseberry subagent")]).size &&
  "known_keys" in missing && !missing.known_keys.includes("C--priv"), "a public subagent of a private project gives away no turn, path or suggested key");
applyMark(inner, { verb: "unprivate", ids: [], session: false, folder: "C:/priv" });
const [treeId, oldId, labId, bareId] = ["worktree report", "neighbour report", "lab result", "bare report"].map(idOf2);
const found = async (args: object, mode = {}) => {
  const s = await searchTool(inner, { query: "orchard", k: 30, rerank: false, depth: "normal", ...args }, mode, fakeEncoder), t = await timelineTool(inner, { queries: ["orchard"], ...args }, mode, fakeEncoder);
  return [shownMessages(s).map((h) => h.id), "error" in t ? [] : t.lines.map((l) => l.id)];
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
ok(!beam(neighbour, from).includes("moved outside"), "a private start stays private in the raw hook");
ok(!inner.projects(currentGate(inner)!).includes(from) && (await found({ project: from })).every(r => !r.length), "a private start cannot give away its name after moving out");
ok(!("turns" in zoomTool(inner, { id: idOf2("inherited private turn") })), "zoom cannot read a line that inherited a private cwd");
const [next, inside, lost] = ["tree next door", "tree inside now", "missing its folder"].map(idOf2);
const [outside, ...blocked] = fixtures.map((r) => idOf2(r.text)), gate = currentGate(inner)!, rules = readRules()!;
for (const label of ["public notes below the root", "public helper in package", "public helper in worktree"])
  ok(gate.visible([idOf2(label)]).size === 1, label + " stays visible beside a private folder with a shared prefix");
const collision = makeGate(inner, { ...rules, private: { ...rules.private, folders: [child], projects: [shared] } }, false);
ok(collision.visible([next, inside]).size === 1 && collision.visible([next]).has(next), "a local path wins over its own duplicate sync key");
ok(gate.visible([next, outside, inside, lost, ...blocked]).size === 2 && gate.visible([next, outside]).size === 2, "known paths decide each row, including both sorts of notes, and unknown paths use the key");
ok((await found({ project: shared })).every((ids) => ids.includes(next) && !ids.includes(inside)) && !("turns" in zoomTool(inner, { id: inside })), "search, timeline and zoom protect the private part of a moved chat");
ok(inner.indexDiscussion([shared], "%kiwifruit%", 1, 40, gate.folders).total === 1, "about counts only open rows before the limit");
ok(!inner.typed(gate.folders).some(r => blocked.includes(r.id)), "repeats reads no private candidate");
ok(discussed(shared).includes(next) && !discussed(shared).includes(inside), "about sees the neighbour alone");
const { findPairs } = await import("../core/repeats.ts");
const pairs = (await findPairs(inner, gate, 0.9)).rows.map((r) => r.id);
ok(pairs.includes(next) && !pairs.includes(inside), "repeats sees only the public message");
const miss2 = (await import("../core/tools.ts")).searchFilters(inner, { project: "unknownzz" }, makeGate(inner, { ...rules, forget: ["Y"], private: { ...rules.private, sessions: ["X"] } }, false));
const neighbours = [shared, projectKey(appRoot), projectKey(notesRoot)].sort();
ok("known_keys" in miss2 && miss2.known_keys.filter(k => k.startsWith("only-") || k.startsWith(life)).sort().join() === neighbours.join(),
  "suggestions hide private and forgotten projects but keep the mixed project and both neighbours");
const remote = makeGate(inner, { ...rules, private: { ...rules.private, folders: [], projects: [shared] } }, false);
ok(!remote.visible([next, inside]).size, "a mark from another machine closes the key");
for (const source of ["transcript", "tool", "document", "memory"]) {
  const f = { source, gate }, vec = fakeEmbed("kiwifruit");
  const ids = (chunks: number[]) => [...inner.chunkDocs(chunks).values()];
  const hits = [inner.bm25('"kiwifruit"', 100, f), inner.denseKnn(vec, 100, f)];
  if (source === "transcript") hits.push(inner.sentenceKnn(vec, 100, f));
  ok(hits.every((h) => !ids(h).some((id) => blocked.includes(id) || id === inside) && (source !== "transcript" || ids(h).includes(outside))), source + " filters folders before ranking");
}
const compact = (await import("../core/compact-list.mjs")).render([{ hits: [next, inside].map((id) => ({ id })) }]);
ok(compact.includes("next door") && !compact.includes("inside now"), "compaction quotes only the public turn");
const other = beam(neighbour, shared);
ok(other.includes(lastOf(outside)) && !other.includes(lastOf(blocked[0])), "the raw hook names only visible other chats");
const recapDb = new Database(getConfig().dbPath, { readonly: true });
const visited: number[] = [];
const beside = sessionRecap(recapDb, inner, { ...gate, visible(ids) { visited.push(...ids); return gate.visible(ids); } }, neighbour, "new", "vis-test").join();
ok(!visited.includes(blocked[0]), "the recap skips a private chat before loading its messages");
ok(beside.includes("kiwifruit 0") && !beside.includes("kiwifruit 1"), "the indexed start skips newer private chats");
(await import("../core/mark.ts")).keepPrivate(inner, [inside, next]);
ok(readRules()!.private.turns.includes(inner.docMeta([inside])[0].hash) && !readRules()!.private.turns.includes(inner.docMeta([next])[0].hash), "a forget carries only the private mark to another chat");
const recap = sessionRecap(recapDb, inner, currentGate(inner)!, join(root, "pub"), "new", "vis-test").join();
ok(recap.includes("Previous session") && !recap.includes("worktree report"), "the start recap stays on the exact folder");
const { folderRule } = await import("../core/index-values.mjs");
ok(!folderRule({ folders: ["/"] }).closed("//host/share/public"), "a POSIX root does not contain a Windows network share");
const windows = folderRule({ folders: ["C:/Life/Sub", "//Server/Share/Job"] });
ok(windows.closed("\\\\?\\C:\\Life\\Sub\\deep") && windows.closed("\\\\?\\UNC\\server\\share\\job\\a") && windows.closed("\\\\server\\share\\job"), "drive and UNC device paths match regular Windows paths");
ok(folderRule({ folders: ["C:\\"] }).unknown("c--work") && folderRule({ folders: ["/"] }).unknown("-work"), "drive and POSIX roots cover keys without a folder");
ok(folderRule({ projects: ["-srv-ops"] }).closed("/srv/ops/sub") && !folderRule({ folders: [process.cwd().slice(0, 2) + "/home"] }).closed("/home/alice"), "POSIX folders keep their own root on Windows");
ok(folderRule({ projects: ["a"] }, [["b", "c"], ["a", "b"]]).unknown("c"), "aliases close a chain in either order");
{
  const here = process.cwd(), at = join(root, "here"), below = join(root, "elsewhere");
  for (const d of [at, below]) mkdirSync(d, { recursive: true });
  try {
    process.chdir(at);
    const first = folderRule({ folders: [at] }).closed("job");
    process.chdir(below);
    ok(first && !folderRule({ folders: [at] }).closed("job"), "a relative folder is read from where the program stands now");
  } finally { process.chdir(here); }
}
const saved = readFileSync(config, "utf8");
writeFileSync(config, JSON.stringify({ private: { folders: ["C:/old/secret"] }, aliasPairs: [["middle", shared], ["C--old-secret", "middle"]] }));
ok(!currentGate(inner, false, "C:/other")!.visible([outside]).size && !currentGate(inner, false, neighbour)!.visible([outside]).size && currentGate(inner, true, neighbour)!.visible([outside]).size === 1,
  "a server sees an alias edit: the renamed project is hidden, also from a chat in it, until the person asks");
{
  const moved = folderRule({ folders: ["C:/now/app"], projects: ["C--now-app", "C--far-job"] }, [["C--now-app", "C--old-app"]]);
  ok(moved.unknown("c--old-app") && !moved.closed("C:/old-app") && !moved.closed("C:/now-app") && moved.closed("C:/now/app/sub") && moved.closed("C:/far/job/sub"),
    "private mode opens in what the person marked, and never in a folder with the short name of its older place");
}
ok((await import("../core/projects.ts")).projectGroup(shared).includes("C--old-secret"), "project grouping sees the same edited chain");
writeFileSync(config, saved);
for (const aliasPairs of ["not-an-array", [[null, "C--foo"]]]) {
  writeFileSync(config, JSON.stringify({ aliasPairs, private: { folders: [null, 42, "", lifeDir], projects: ["", null] } }));
  let safe = false;
  try {
    const group = (await import("../core/projects.ts")).projectGroup("C--foo");
    const shown = (await import("../core/compact-list.mjs")).render([{ hits: [{ id: next }, { id: inside }] }]);
    safe = group.join() === "C--foo" && !currentGate(inner, false, process.cwd())!.visible([inside]).size &&
      shown.includes("next door") && !shown.includes("inside now") && beam(neighbour, shared).includes("next door");
  } catch {}
  ok(safe, "bad entries are skipped in project groups, private mode, start and compact hooks: " + JSON.stringify(aliasPairs));
}
writeFileSync(config, saved);
const extra = [join(child, "new"), join(root, "public-new"), undefined, "/srv/ops/sub", undefined, undefined, undefined].map((folder, i) =>
  ({ ...fixtures[0], folder, hash: "race" + i, text: "race" + i, project: [shared, "public-new", "new-key", "-srv-ops-sub", "C--work", "-work", "?"][i] }));
inner.denseKnn(fakeEmbed("race"), 100, { gate });
writer.writeRows(extra, extra.map(r => [r.text]), extra.map(r => Array.from(fakeEmbed(r.text))));
await writer.fillSentences(async texts => texts.map(t => Array.from(fakeEmbed(t))), Infinity, () => {});
writer.close();
const latest = recapDb.prepare("SELECT d.id, c.id cid FROM docs d JOIN chunks c ON c.doc_id=d.id WHERE hash LIKE 'race%' ORDER BY hash").all() as { id: number; cid: number }[];
const born = latest.map(r => r.id), hitsAfter = inner.denseKnn(fakeEmbed("race"), 100, { gate });
ok(!gate.visible(born).size && latest.every(r => !hitsAfter.includes(r.cid)), "a gate hides new folders and keys written on another connection");
ok(currentGate(inner)!.visible(born).size === 5 && !currentGate(inner)!.visible([born[0]]).size, "a fresh gate admits just the new public rows");
ok(!makeGate(inner, { ...rules, private: { ...rules.private, projects: ["-srv-ops"] } }, false).visible([born[3]]).size, "a remote mark hides a POSIX subfolder on any machine");
const rootsOnly = makeGate(inner, { ...rules, private: { ...rules.private, folders: ["C:/", "/"], projects: [] } }, false);
ok(!rootsOnly.visible(born.slice(4)).size, "old rows under roots and rows with no usable workspace key stay private");
const movedTree = makeGate(inner, { ...rules, aliasPairs: [["old-key", pub]], private: { ...rules.private, folders: [], projects: ["old-key"] } }, false);
ok(!movedTree.visible([treeId]).size, "a moved project keeps a worktree with only its old key private");
const chats = [join(projects, visit, "visit.jsonl"), join(projects, shared, "move.jsonl")], moved = idOf2("private visit");
new Database(getConfig().dbPath).exec("UPDATE docs SET folder=NULL WHERE session_id IN ('visit','move'); DELETE FROM file_marks").close();
const server = openReadBackend(), query = "private visit next door";
const ranked = async () => {
  const f = { gate: currentGate(server)! }, v = fakeEmbed(query);
  const hits = shownMessages(await searchTool(server, { query, depth: "normal", k: 30 }, {}, fakeEncoder)).map(h => h.id);
  return [hits, ...[server.denseKnn(v, 100, f), server.sentenceKnn(v, 100, f)].map(c => [...server.chunkDocs(c).values()])]
    .map(ids => ids.filter(id => id === moved || id === next).join());
};
ok((await ranked()).every(ids => ids === String(moved)), "warm searches use the key until the old index gets its folders");
const killed = (await import("node:child_process")).spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
  import { runIngest } from "./core/ingest.ts";
  await runIngest({ chats: process.argv.slice(1), afterChats: async () => process.kill(process.pid, "SIGKILL") });
`, ...chats]);
const clean = await runIngest({ chats, log: () => {} });
ok(!killed.error && killed.status !== 0 && clean.unchanged === 2 && (await ranked()).every(ids => ids === String(next)),
  "after a killed sweep the next sweep hides the moved turn and restores the neighbour on the same server");
server.close();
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
