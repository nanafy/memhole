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
const { openReadBackend, rerankTool, searchTool, zoomTool } = await import("../core/tools.ts");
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
