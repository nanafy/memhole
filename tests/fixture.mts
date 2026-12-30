import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { existsSync, rmSync, writeFileSync, mkdtempSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { openDb, schemaVersion, assertSchema, writeMeta, hasAgentShape, SCHEMA_VERSION } from "../core/db.ts";
import { migrateAgent } from "../core/migrations/agent.ts";
import { EMBED } from "../core/models.ts";
import { classify } from "../core/classify.ts";
import { passagesFor } from "../core/ingest.ts";
import { retrievePools, hybridSearch, zoom, sortByTime, POOL, RERANK_TOP, type Hit } from "../core/search.ts";
import { SqliteBackend } from "../core/backend.ts";
import { resolveProjectKeys, REPO_ROOTS } from "../core/projects.ts";
import { about } from "../core/about.ts";
import { checkTool, rerankTool, searchTool, zoomManyTool, zoomTool } from "../core/tools.ts";
import { shownMessages } from "../core/whole-turns.mjs";
import { excerpt } from "../core/excerpt.ts";
import { interleave, renderTimeline, timelineTool } from "../core/timeline.ts";
import { leanReply } from "../core/lean-reply.ts";
import { OMITTED } from "../core/whole.ts";
import { DEEP_DIRECTIVE } from "../core/deep-directive.ts";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const K = 8;
const ALPHA = "proj-alpha", BETA = "proj-beta";

type Doc = { source: string; project: string; role: string | null; ts: string | null; path: string; text: string; session_id?: string | null; kind?: "tool"; tool?: string; agent?: string };

const WORDS = ["schema","retrieval","embedding","chunk","filter","reranker","index","vector","keyword","fusion","latency","recall","migration","hook","token","cosine","bucket","cache","pipeline","query"];

function filler(project: string, count: number): Doc[] {
  const out: Doc[] = [];
  for (let i = 0; i < count; i++) {
    const w1 = WORDS[i % WORDS.length], w2 = WORDS[(i * 7 + 3) % WORDS.length];
    out.push({
      source: "transcript", project, role: i % 2 ? "user" : "assistant",
      ts: `2026-07-${String(1 + (i % 27)).padStart(2, "0")}T10:00:00.000Z`,
      path: `fixture/${project}/session-${i}.jsonl`,
      text: `In project ${project} we discussed topic ${i}: the ${w1} approach and how ${w2} affects it. This message is about ${w1} and ${w2} in project ${project}.`,
    });
  }
  return out;
}

const longBody = ("Project proj-alpha long note. " +
  Array.from({ length: 40 }, (_, i) => `Paragraph ${i} covers the ${WORDS[i % WORDS.length]} decision and the ${WORDS[(i * 5) % WORDS.length]} tradeoff in detail, distinct prose so a passage past the first chunk is retrievable.`).join(" "));

const archivedBody = "<task-notification>\n" + ("This is harness-injected status chatter that must never be indexed. " +
  Array.from({ length: 25 }, (_, i) => `Injected line ${i} about the ${WORDS[(i * 3) % WORDS.length]} subsystem, verbose enough to lift a span from.`).join(" "));

const docs: Doc[] = [
  ...filler(ALPHA, 62),
  ...filler(BETA, 25),
  ...filler(ALPHA, 12).map((d, i) => ({ ...d, path: `fixture/proj-alpha/codex-${i}.jsonl`, text: `Codex rollout. ${d.text}`, agent: "codex" })),
  { source: "transcript", project: ALPHA, role: "assistant", ts: "2026-07-15T12:00:00.000Z", path: "fixture/proj-alpha/long.jsonl", text: longBody },
  { source: "memory", project: ALPHA, role: null, ts: "2026-07-14T00:00:00.000Z", path: "fixture/proj-alpha/note-a.md", text: "Memory note in project alpha about the schema decision and the reranker approach.", session_id: null },
  { source: "memory", project: ALPHA, role: null, ts: "2026-07-16T00:00:00.000Z", path: "fixture/proj-alpha/note-b.md", text: "Another alpha memory note about topic recall and the vector index.", session_id: null },
  { source: "transcript", project: BETA, role: "user", ts: "2026-07-09T09:00:00.000Z", path: "fixture/proj-beta/rare.jsonl", text: "In project beta a very rare token zqxwvu_uniquemarker appears exactly once for a keyword test." },
  { source: "transcript", project: ALPHA, role: "assistant", ts: "2026-07-20T08:00:00.000Z", path: "fixture/proj-alpha/injected.jsonl", text: archivedBody },
  ...[0, 1, 2, 3, 4].map((i) => ({ source: "transcript", project: ALPHA, role: i % 2 ? "assistant" : "user", ts: `2026-08-01T10:0${i}:00.000Z`, path: "fixture/proj-alpha/mixed.jsonl", session_id: "sess-mixed", text: `Parent turn ${i} of the mixed session discussing the zoom window contract.` })),
  ...[1, 2, 3].map((i) => ({ source: "transcript", project: ALPHA, role: "assistant", ts: `2026-08-01T10:0${i}:30.000Z`, path: "fixture/proj-alpha/subagents/agent-1.jsonl", session_id: "sess-mixed", text: `Subagent turn ${i} inside the same session id but a different transcript file.` })),
  { source: "transcript", project: ALPHA, role: "user", ts: "2026-08-02T09:00:00.000Z", path: "fixture/proj-alpha/like.jsonl", text: "Please open my_file.ts and check the export." },
  { source: "transcript", project: ALPHA, role: "user", ts: "2026-08-02T09:01:00.000Z", path: "fixture/proj-alpha/like.jsonl", text: "Please open my-file.ts and check the export." },
  { source: "tool", project: BETA, role: "tool", ts: "2026-08-03T09:00:00.000Z", path: "fixture/proj-beta/tools.jsonl", kind: "tool", tool: "Bash", text: 'Bash\n{"command":"cat deploy.env"}\nDEPLOY_KEY=qqtoollanemarker for the beta deploy' },
];

const dbPath = join(tmpdir(), `ms-fixture-${process.pid}.db`);
for (const ext of ["", "-wal", "-shm"]) rmSync(dbPath + ext, { force: true });
const db: Database.Database = openDb(dbPath);
const be = new SqliteBackend(db);
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const rows = docs.map((d) => ({
  source: d.source, project: d.project, role: d.role, ts: d.ts, path: d.path, text: d.text,
  session_id: d.session_id !== undefined ? d.session_id : (d.ts ? d.path : null),
  hash: sha(d.path + d.text), kind: d.kind ?? classify(d.text), agent: d.agent ?? "claude", tool: d.tool ?? null,
}));
const perRow = rows.map((r) => passagesFor(r, ["*"]));
be.writeRows(rows, perRow, perRow.flat().map(fakeEmbed).map((v) => Array.from(v)));

const results: { id: string; ok: boolean; detail: string }[] = [];
const check = (id: string, ok: boolean, detail: string) => results.push({ id, ok, detail });

check("V1", schemaVersion(db) === SCHEMA_VERSION, `user_version ${schemaVersion(db)} (want ${SCHEMA_VERSION})`);
{
  db.pragma("user_version = 0");
  let accepted = false;
  try { assertSchema(db); accepted = true; } catch {  }
  const stamped = schemaVersion(db);
  const brokenPath = join(tmpdir(), `ms-fixture-broken-${process.pid}.db`);
  for (const ext of ["", "-wal", "-shm"]) rmSync(brokenPath + ext, { force: true });
  const broken = openDb(brokenPath);
  broken.exec("DROP TABLE chunks"); broken.pragma("user_version = 0"); broken.close();
  let refused = "";
  try { openDb(brokenPath); } catch (e) { refused = (e as Error).message.split("\n")[0]; }
  for (const ext of ["", "-wal", "-shm"]) rmSync(brokenPath + ext, { force: true });
  check("V2", accepted && stamped === SCHEMA_VERSION && /schema version is 0/.test(refused),
    `legacy-complete db: accepted=${accepted}, stamped to ${stamped}; missing-chunks db: ${refused ? `refused ("${refused}")` : "ACCEPTED (wrong)"}`);
}
{
  db.prepare("UPDATE meta SET value = ? WHERE key = 'embed_model'").run("some-other-model");
  let msg = "";
  try { assertSchema(db); } catch (e) { msg = (e as Error).message; }
  db.prepare("UPDATE meta SET value = ? WHERE key = 'embed_model'").run(EMBED.id);
  let after = "";
  try { assertSchema(db); } catch (e) { after = (e as Error).message; }
  check("V3", /some-other-model/.test(msg) && /migrate:reembed/.test(msg) && after === "",
    msg ? `mismatch refused ("${msg.split("\n")[0].slice(0, 90)}…"); restored model accepted=${after === ""}` : "mismatch ACCEPTED (wrong)");
}
{
  const v4Path = join(tmpdir(), `ms-fixture-v4-${process.pid}.db`);
  const bakPath = v4Path + ".pre-agent.bak";
  const clean = () => { for (const p of [v4Path, v4Path + "-wal", v4Path + "-shm", bakPath]) rmSync(p, { force: true }); };
  const counts = (d: Database.Database) => ["docs", "chunks", "vec", "fts"].map((t) => (d.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n);
  const q = "alpha topic approach message";
  const buildV4 = (damage: (d: Database.Database) => void = () => {}) => {
    clean();
    const old = new Database(v4Path);
    sqliteVec.load(old);
    old.exec(`CREATE TABLE docs (id INTEGER PRIMARY KEY, source TEXT NOT NULL, project TEXT NOT NULL, session_id TEXT, role TEXT, ts TEXT,
                path TEXT NOT NULL, hash TEXT NOT NULL, text TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'conversation');
              CREATE TABLE chunks (id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL, text TEXT NOT NULL);
              CREATE VIRTUAL TABLE vec USING vec0(embedding float[${EMBED.dim}], project text, source text);
              CREATE VIRTUAL TABLE fts USING fts5(text, tokenize = 'porter unicode61');`);
    writeMeta(old);
    old.pragma("user_version = 4");
    old.exec(`ATTACH DATABASE '${dbPath.replace(/'/g, "''")}' AS src`);
    old.exec(`INSERT INTO docs SELECT id, source, project, session_id, role, ts, path, hash, text, kind FROM src.docs;
              INSERT INTO chunks SELECT id, doc_id, text FROM src.chunks;
              INSERT INTO vec(rowid, embedding, project, source) SELECT rowid, embedding, project, source FROM src.vec;
              INSERT INTO fts(rowid, text) SELECT rowid, text FROM src.fts;`);
    old.exec("DETACH DATABASE src");
    const before = counts(old);
    damage(old);
    old.close();
    return before;
  };

  {
    const before = buildV4();
    let failed = "";
    try {
      await migrateAgent(v4Path, () => {}, { beforeVerify: () => { throw new Error("planned failure after the rebuild"); } });
    } catch (e) { failed = (e as Error).message; }
    const kept = new Database(v4Path);
    sqliteVec.load(kept);
    const shape = hasAgentShape(kept), version = schemaVersion(kept), after = counts(kept);
    const knn = kept.prepare("SELECT rowid FROM vec WHERE embedding MATCH ? AND k = ? AND project = ?").all(fakeEmbed(q), K, ALPHA).length;
    kept.close();
    const bakLeft = existsSync(bakPath);
    check("V5", /nothing changed/.test(failed) && !shape && version === 4 && before.join() === after.join() && knn === K && !bakLeft,
      `failed upgrade ${failed ? "threw" : "DID NOT THROW"}; after rollback: agent shape ${shape}, version ${version}, counts ${before.join("/")} -> ${after.join("/")}, v4 knn ${knn}/${K}, backup ${bakLeft ? "LEFT BEHIND" : "removed"}`);
  }

  {
    let movedDoc = 0;
    const before = buildV4((d) => {
      d.prepare("INSERT INTO vec(rowid, embedding, project, source) VALUES (?, ?, ?, ?)").run(999999n, fakeEmbed("orphan"), ALPHA, "transcript");
      movedDoc = (d.prepare("SELECT doc_id FROM chunks ORDER BY id LIMIT 1").get() as any).doc_id;
      d.prepare("UPDATE docs SET project = 'proj-moved' WHERE id = ?").run(movedDoc);
    });
    let upgraded = false, err = "";
    try { upgraded = await migrateAgent(v4Path, () => {}); } catch (e) { err = (e as Error).message; }
    const up = new Database(v4Path);
    sqliteVec.load(up);
    const after = counts(up);
    const orphan = (up.prepare("SELECT COUNT(*) n FROM vec WHERE rowid = 999999").get() as any).n;
    const movedChunks = (up.prepare("SELECT COUNT(*) n FROM chunks WHERE doc_id = ?").get(movedDoc) as any).n;
    const movedVec = (up.prepare("SELECT COUNT(*) n FROM vec v JOIN chunks c ON c.id = v.rowid WHERE c.doc_id = ? AND v.project = 'proj-moved'").get(movedDoc) as any).n;
    up.close();
    check("V6", upgraded && before.join() === after.join() && orphan === 0 && movedChunks > 0 && movedVec === movedChunks,
      err ? `upgrade REFUSED: ${err.slice(0, 90)}` : `counts ${before.join("/")} -> ${after.join("/")}; orphan vector left ${orphan}; moved doc's vectors carry its new project ${movedVec}/${movedChunks}`);
  }

  {
    buildV4();
    const old = new Database(v4Path, { readonly: true });
    sqliteVec.load(old);
    const ob = new SqliteBackend(old);
    const claude = await hybridSearch(ob, q, K, { agent: "claude" }, "relevance", false, fakeEncoder);
    const codex = await hybridSearch(ob, q, K, { agent: "codex" }, "relevance", false, fakeEncoder);
    const agents = ob.distinctAgents().join(",");
    old.close();
    check("A3", claude.length === K && claude.every((h) => h.agent === "claude") && codex.length === 0 && agents === "claude",
      `v4 file: agent claude ${claude.length}/${K} hits tagged ${[...new Set(claude.map((h) => h.agent))].join(",")}; agent codex ${codex.length} hits; distinct agents ${agents}`);
  }

  const before = buildV4();
  let refused = "";
  try { openDb(v4Path).close(); } catch (e) { refused = (e as Error).message; }
  const upgraded = await migrateAgent(v4Path, () => {});
  const again = await migrateAgent(v4Path, () => {});
  const up = openDb(v4Path);
  const after = ["docs", "chunks", "vec", "fts"].map((t) => (up.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as any).n);
  const disagree = (up.prepare(`SELECT COUNT(*) n FROM vec v JOIN chunks c ON c.id = v.rowid JOIN docs d ON d.id = c.doc_id
    WHERE v.agent IS NOT d.agent OR v.project IS NOT d.project OR d.agent <> 'claude'`).get() as any).n;
  const tagged = up.prepare("SELECT rowid FROM vec WHERE embedding MATCH ? AND k = ? AND agent = 'claude'").all(fakeEmbed(q), K).length;
  const hits = (await hybridSearch(new SqliteBackend(up), q, K, {}, "relevance", false, fakeEncoder)).length;
  const version = schemaVersion(up);
  up.close();
  clean();
  check("V4", /migrate:agent/.test(refused) && upgraded && !again && before.join() === after.join() && disagree === 0 && tagged === K && hits === K && version === SCHEMA_VERSION,
    `writer ${refused ? "refused v4" : "ACCEPTED v4 (wrong)"}; upgraded=${upgraded}, rerun=${again}; counts ${before.join("/")} -> ${after.join("/")}; ${disagree} vectors disagree; agent-filtered knn ${tagged}/${K}; search ${hits}/${K}; version ${version}`);
}

const QUERIES = ["alpha topic approach message", "alpha schema reranker decision", "alpha vector index recall"];
const { currentGate } = await import("../core/visibility.ts");
const alphaKeys = resolveProjectKeys(be.projects(currentGate(be)!), ALPHA).keys;
const inGroup = (p: string) => alphaKeys.includes(p);

let f1 = 0, f2 = 0;
for (const q of QUERIES) {
  const hits = await hybridSearch(be, q, K, { projectKeys: alphaKeys }, "relevance", false, fakeEncoder);
  if (hits.filter((h) => inGroup(h.project)).length === K) f1++;
  if (hits.length > 0 && hits.every((h) => inGroup(h.project))) f2++;
}
check("F1", f1 === QUERIES.length, `${f1}/${QUERIES.length} queries returned ${K} in-group hits`);
check("F2", f2 === QUERIES.length, `${f2}/${QUERIES.length} queries returned only in-group hits`);

let minDense = Infinity, minSparse = Infinity;
for (const q of QUERIES) {
  const p = retrievePools(be, fakeEmbed(q), q, { projectKeys: alphaKeys });
  minDense = Math.min(minDense, p.dense.length);
  minSparse = Math.min(minSparse, p.sparse.length);
}
check("F7", minDense >= POOL && minSparse > 0, `dense pool min ${minDense}/${POOL}, BM25 pool min ${minSparse} (>0)`);

const collapseHits = await hybridSearch(be, "alpha long note passage tradeoff", 20, {}, "relevance", false, fakeEncoder);
const ids = collapseHits.map((h) => h.id);
check("C1", new Set(ids).size === ids.length, `${ids.length} hits, ${new Set(ids).size} distinct doc ids`);

const nonConv = (db.prepare("SELECT COUNT(*) n FROM docs WHERE kind NOT IN ('conversation', 'tool')").get() as any).n;
const nonConvChunks = (db.prepare("SELECT COUNT(*) n FROM chunks WHERE doc_id IN (SELECT id FROM docs WHERE kind NOT IN ('conversation', 'tool'))").get() as any).n;
check("W1", nonConv > 0 && nonConvChunks === 0, `${nonConv} archived docs own ${nonConvChunks} chunks (must be 0)`);

const inj = db.prepare("SELECT id, text FROM docs WHERE kind NOT IN ('conversation', 'tool') ORDER BY LENGTH(text) DESC LIMIT 1").get() as { id: number; text: string };
const span = inj.text.slice(600, 900).replace(/\s+/g, " ").trim();
const injPools = retrievePools(be, fakeEmbed(span), span);
check("W2", !injPools.dense.includes(inj.id) && !injPools.sparse.includes(inj.id), `archived doc ${inj.id} ${injPools.dense.includes(inj.id) || injPools.sparse.includes(inj.id) ? "REACHABLE" : "absent from both pools"}`);

let disagree = 0;
for (const r of db.prepare("SELECT text, kind FROM docs WHERE kind <> 'tool'").iterate() as any) if (classify(r.text) !== r.kind) disagree++;
check("W3", disagree === 0, `${disagree} rows disagree with classify()`);

const toolDoc = db.prepare("SELECT id, text FROM docs WHERE kind = 'tool'").get() as { id: number; text: string };
const laneQ = "cat deploy.env DEPLOY_KEY qqtoollanemarker";
const normalPools = retrievePools(be, fakeEmbed(laneQ), laneQ);
const normalHits = await hybridSearch(be, laneQ, K, {}, "relevance", false, fakeEncoder);
const laneHits = await hybridSearch(be, laneQ, K, { source: "tool" }, "relevance", false, fakeEncoder);
check("L2", !normalPools.dense.includes(toolDoc.id) && !normalPools.sparse.includes(toolDoc.id) && normalHits.every((h) => h.source !== "tool") && laneHits[0]?.id === toolDoc.id && laneHits.every((h) => h.source === "tool"),
  `normal search: tool doc ${normalPools.dense.includes(toolDoc.id) || normalPools.sparse.includes(toolDoc.id) ? "IN a pool" : "absent from both pools"}; source 'tool': ${laneHits.length} hit(s), first ${laneHits[0]?.id} (want ${toolDoc.id})`);

{
  const docPath = join(tmpdir(), `ms-fixture-doc-${process.pid}.db`);
  for (const ext of ["", "-wal", "-shm"]) rmSync(docPath + ext, { force: true });
  const ddb = openDb(docPath);
  const dbe = new SqliteBackend(ddb);
  dbe.writeRows(rows, perRow, perRow.flat().map(fakeEmbed).map((v) => Array.from(v)));
  const pdfText = "AB1234 datasheet\n\nThe alpha topic approach message: soft-start capacitor qqdoclanemarker sets the ramp.";
  const pdfRow = { source: "document", project: "C--Notes", role: null, ts: "2026-08-04T09:00:00.000Z", path: "C:/Notes/ab1234.pdf", text: pdfText,
    session_id: null, hash: sha("doc" + pdfText), kind: "conversation" as const, agent: "notes", tool: null };
  const pdfPassages = [passagesFor(pdfRow, [])];
  dbe.writeRows([pdfRow], pdfPassages, pdfPassages.flat().map(fakeEmbed).map((v) => Array.from(v)));
  const queries = ["alpha topic approach message", "soft-start capacitor qqdoclanemarker", "schema decision reranker", laneQ];
  let same = 0;
  for (const qq of queries) {
    const a = (await hybridSearch(be, qq, K, {}, "relevance", false, fakeEncoder)).map((h) => h.id).join(",");
    const b = (await hybridSearch(dbe, qq, K, {}, "relevance", false, fakeEncoder)).map((h) => h.id).join(",");
    if (a === b) same++;
  }
  const docId = (ddb.prepare("SELECT id FROM docs WHERE source = 'document'").get() as { id: number }).id;
  const docHits = await hybridSearch(dbe, "soft-start capacitor qqdoclanemarker", K, { source: "document" }, "relevance", false, fakeEncoder);
  const inConv = (ddb.prepare("SELECT COUNT(*) n FROM fts WHERE rowid IN (SELECT id FROM chunks WHERE doc_id = ?)").get(docId) as { n: number }).n;
  const docMiss = await searchTool(be, { query: "anything", source: "document" });
  const mirrored = dbe.memRowsByPath(pdfRow.path, "notes").length === 1 && dbe.allMemRows().some((r) => Number(r.id) === docId) &&
    dbe.memCountUnder("notes", "C--Notes", "C:/Notes/") === 1;
  dbe.purgeDocs([docId], "local");
  const left = ["vec_doc", "fts_doc", "chunks"].map((t) => (ddb.prepare(`SELECT COUNT(*) n FROM ${t}`).get() as { n: number }).n);
  const purged = left[0] === 0 && left[1] === 0 && left[2] === perRow.flat().length;
  ddb.close();
  for (const ext of ["", "-wal", "-shm"]) rmSync(docPath + ext, { force: true });
  check("L3", same === queries.length && docHits[0]?.id === docId && docHits.every((h) => h.source === "document") && inConv === 0 && "error" in docMiss && docMiss.requested === "document" && mirrored && purged,
    `normal search identical with a document added: ${same}/${queries.length}; source 'document': ${docHits.length} hit(s), first ${docHits[0]?.id} (want ${docId}); conversation keyword rows for it ${inConv}; empty document lane -> ${"error" in docMiss ? "error" : "hits"}; mirror lookups ${mirrored}; after purge vec_doc/fts_doc/chunks ${left.join("/")}`);
}

const distinct = be.projects(currentGate(be)!);
const cased = resolveProjectKeys(distinct, ALPHA.toUpperCase());
check("N1", cased.keys.length === 1 && cased.keys[0] === ALPHA, `resolve("${ALPHA.toUpperCase()}") -> ${JSON.stringify(cased.keys)}`);
const miss = resolveProjectKeys(distinct, "totally-not-a-real-project-zzz");
check("N2", miss.keys.length === 0 && miss.suggestions.length > 0, `keys=${miss.keys.length}, suggestions=${miss.suggestions.length}`);

{
  const hits = await hybridSearch(be, "alpha topic approach message", K, { projectKeys: alphaKeys }, "relevance", true, fakeEncoder);
  check("E1", hits.length === K && hits.every((h) => inGroup(h.project)) && new Set(hits.map((h) => h.id)).size === K,
    `reranked via fakeEncoder: ${hits.length} hits, all in group, distinct`);
}

const parentIds = (db.prepare("SELECT id FROM docs WHERE path = ? ORDER BY ts").all("fixture/proj-alpha/mixed.jsonl") as { id: number }[]).map((r) => r.id);
const subIds = new Set((db.prepare("SELECT id FROM docs WHERE path LIKE ?").all("%/subagents/%") as { id: number }[]).map((r) => r.id));
const zWide = zoom(be, parentIds[2]);
const zLeak = zWide ? zWide.window.filter((t) => subIds.has(t.id)).length : -1;
check("Z1", !!zWide && zLeak === 0 && zWide.window.map((t) => t.id).join(",") === parentIds.join(","),
  zWide ? `window ${zWide.window.map((t) => t.id).join(",")} (parent ${parentIds.join(",")}), ${zLeak} subagent turn(s) leaked` : "zoom returned null");
const zTight = zoom(be, parentIds[2], { before: 1, after: 1 });
check("Z2", !!zTight && zTight.moreBefore === 1 && zTight.moreAfter === 1 && zTight.window.length === 3,
  zTight ? `before=1/after=1 -> window ${zTight.window.length}, more_before ${zTight.moreBefore}, more_after ${zTight.moreAfter} (session-keyed would say 3/3)` : "zoom returned null");
const noteId = (db.prepare("SELECT id FROM docs WHERE source = 'memory' LIMIT 1").get() as { id: number }).id;
const zNote = zoom(be, noteId);
check("Z3", !!zNote && zNote.window.length === 1 && zNote.window[0].target && zNote.moreBefore === 0 && zNote.moreAfter === 0,
  zNote ? `note zoom -> ${zNote.window.length} turn(s), more ${zNote.moreBefore}/${zNote.moreAfter}` : "zoom returned null");

const monotonic = (hits: Hit[], dir: 1 | -1) => hits.every((h, i) => i === 0 || (!!h.ts && !!hits[i - 1].ts && dir * (h.ts < hits[i - 1].ts! ? -1 : h.ts > hits[i - 1].ts! ? 1 : 0) >= 0));
const recent = await hybridSearch(be, "alpha schema reranker decision", K, { projectKeys: alphaKeys }, "recent", false, fakeEncoder);
const oldest = await hybridSearch(be, "alpha schema reranker decision", K, { projectKeys: alphaKeys }, "oldest", false, fakeEncoder);
check("S1", recent.length === K && oldest.length === K && monotonic(recent, -1) && monotonic(oldest, 1),
  `recent ts: ${recent.map((h) => h.ts?.slice(5, 10)).join(" > ")} | oldest ts: ${oldest.map((h) => h.ts?.slice(5, 10)).join(" < ")}`);
const mk = (id: number, ts: string | null, rrf: number): Hit => ({ id, source: ts && id > 100 ? "memory" : "transcript", agent: "claude", project: ALPHA, role: null, machine: null, path: "", ts, text: "", rrf, dense_rank: null, bm25_rank: null });
const synth = [mk(1, "2026-07-01T00:00:00Z", 0.9), mk(101, "2026-07-10T00:00:00Z", 0.5), mk(2, "2026-07-20T00:00:00Z", 0.8), mk(3, null, 0.7)];
const sRecent = sortByTime(synth, "recent").map((h) => h.id).join(","), sOldest = sortByTime(synth, "oldest").map((h) => h.id).join(",");
check("S2", sRecent === "2,101,1,3" && sOldest === "1,101,2,3", `recent ${sRecent} (want 2,101,1,3) | oldest ${sOldest} (want 1,101,2,3); null-ts last`);

const under = about(be, "my_file.ts", ALPHA);
check("L1", under.index?.total === 1 && under.index.rows[0]?.text.includes("my_file.ts"),
  `about("my_file.ts") matched ${under.index?.total} row(s) (want 1; unescaped LIKE also matches my-file.ts)`);

{
  const repo = mkdtempSync(join(tmpdir(), "ms-about-"));
  REPO_ROOTS["about-fixture"] = repo;
  try {
    execFileSync("git", ["init", "--quiet", repo], { windowsHide: true });
    for (const path of ["README.md", "site/README.md", "vendor/README.md", "a/nested.ts", "b/nested.ts"]) {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), `file ${path}\n`);
    }
    execFileSync("git", ["add", "."], { cwd: repo, windowsHide: true });
    for (const path of ["README.md", "site/README.md"]) {
      const result = about(be, `${path}:1`, "about-fixture");
      check("L4", !result.ambiguous && result.file?.path === path, `exact ${path} wins over suffix matches`);
    }
    const ambiguous = about(be, "nested.ts:1", "about-fixture");
    check("L5", ambiguous.ambiguous?.matched === 2, "a basename without an exact root match stays ambiguous");
    const missing = about(be, "missing.ts:1", "about-fixture");
    check("L6", !missing.file && missing.sources_unavailable.includes("file"), "an absent filename stays unavailable");
  } finally {
    delete REPO_ROOTS["about-fixture"];
    rmSync(repo, { recursive: true, force: true });
  }
}

{
  const zt = zoomTool(be, { id: parentIds[2], before: 1, after: 1 });
  const okShape = !("error" in zt) && zt.more_before === 1 && zt.more_after === 1 && zt.turns.length === 3
    && zt.hint.startsWith("clipped window") && zt.turns[1].target === true && zt.turns[0].target === undefined && zt.turns[1].truncated === undefined;
  check("T1", okShape && "error" in zoomTool(be, { id: 987654321 }),
    "error" in zt ? zt.error : `zoomTool: more ${zt.more_before}/${zt.more_after}, ${zt.turns.length} turns, target true only on the hit; unknown id -> error`);
  const st = await searchTool(be, { query: "anything", project: "totally-not-a-real-project-zzz" });
  check("T2", "error" in st && st.requested === "totally-not-a-real-project-zzz" && st.known_keys.length > 0 && st.hint.includes("known_keys"),
    "error" in st ? `searchTool project miss -> error, ${st.known_keys.length} known keys` : "searchTool returned hits for an unknown project");
}

{
  const emptyPath = join(tmpdir(), `ms-fixture-empty-${process.pid}.db`);
  const cfgPath = join(tmpdir(), `ms-fixture-${process.pid}.json`);
  const emptyDb = openDb(emptyPath);
  const emptyBe = new SqliteBackend(emptyDb);
  process.env.MEMHOLE_CONFIG = cfgPath;
  writeFileSync(cfgPath, JSON.stringify({ index: { tools: [] } }));
  const off = await searchTool(emptyBe, { query: "cat deploy.env", source: "tool" });
  writeFileSync(cfgPath, JSON.stringify({ index: { tools: ["mcp__*"] } }));
  const pending = await searchTool(emptyBe, { query: "cat deploy.env", source: "tool" });
  const emptyHas = emptyBe.laneHasPassages("tool");
  emptyDb.close();
  delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
  for (const p of [emptyPath, `${emptyPath}-wal`, `${emptyPath}-shm`, cfgPath]) rmSync(p, { force: true });
  check("T3", "error" in off && off.hint.includes("memory_setup") && "error" in pending && pending.hint.includes("memory_refresh") && !emptyHas && be.laneHasPassages("tool"),
    `tools []: ${"error" in off ? off.hint.slice(0, 60) : "hits"}; tools set: ${"error" in pending ? pending.hint.slice(0, 50) : "hits"}; fixture lane has passages ${be.laneHasPassages("tool")}`);
}

{
  const firstPath = join(tmpdir(), `ms-fixture-first-${process.pid}.db`);
  for (const ext of ["", "-wal", "-shm"]) rmSync(firstPath + ext, { force: true });
  const fdb = openDb(firstPath);
  const fbe = new SqliteBackend(fdb);
  const q = "alpha topic approach message";
  const early = await searchTool(fbe, { query: q, rerank: false, depth: "normal" }, {}, fakeEncoder);
  fbe.writeRows(rows, perRow, perRow.flat().map(fakeEmbed).map((v) => Array.from(v)));
  const partial = await searchTool(fbe, { query: q, rerank: false }, {}, fakeEncoder);
  fbe.markFirstIndexDone();
  const done = await searchTool(fbe, { query: q, rerank: false }, {}, fakeEncoder);
  const none = await searchTool(fbe, { query: q, since: "2030-01-01", rerank: false, depth: "normal" }, {}, fakeEncoder);
  fdb.close();
  for (const ext of ["", "-wal", "-shm"]) rmSync(firstPath + ext, { force: true });
  const partialNote = "depth" in partial && partial.results.length > 0 && partial.keep_going.startsWith("The first index") && partial.keep_going.endsWith(DEEP_DIRECTIVE);
  check("T4", "error" in early && early.hint.includes("first index") && partialNote && "depth" in done && done.keep_going === DEEP_DIRECTIVE && Array.isArray(none) && none.length === 0,
    `empty, pending -> ${"error" in early ? early.error : "a bare answer"}; hits, pending -> ${partialNote ? "a note before the directive" : "no note"}; ` +
    `after the first index -> ${"depth" in done && done.keep_going === DEEP_DIRECTIVE ? "the directive alone" : "something else"}, empty -> ${Array.isArray(none) ? `${none.length} hits` : "an error"}`);
}

{
  const sPath = join(tmpdir(), `ms-fixture-since-${process.pid}.db`);
  for (const ext of ["", "-wal", "-shm"]) rmSync(sPath + ext, { force: true });
  const sdb = openDb(sPath);
  const sbe = new SqliteBackend(sdb);
  const said = (day: string, text: string, i: number) => ({
    source: "transcript", project: ALPHA, role: "assistant", ts: `2026-12-${day}T10:00:00.000Z`,
    path: `fixture/since/s${i}.jsonl`, session_id: `since-${i}`, text,
    hash: sha(`since${i}${text}`), kind: classify(text), agent: "claude", tool: null,
  });
  const old = "Chrome saves downloads to the old downloads folder on the closed drive.";
  const srows = [
    ...["01", "02", "03", "04"].map((d, i) => said(d, old, i)),
    said("06", "You moved Chrome downloads to the inbox folder, so Chrome saves downloads there now.", 9),
  ];
  const sper = srows.map((r) => passagesFor(r, ["*"]));
  sbe.writeRows(srows, sper, sper.flat().map(fakeEmbed).map((v) => Array.from(v)));
  const moved = sdb.prepare("SELECT id FROM docs WHERE path = 'fixture/since/s9.jsonl'").pluck().get() as number;
  const q = old;
  const deep = await searchTool(sbe, { query: q, rerank: false }, {}, fakeEncoder);
  const timed = await searchTool(sbe, { query: q, rerank: false, sort: "recent" }, {}, fakeEncoder);
  const plain = await searchTool(sbe, { query: q, rerank: false, depth: "normal" }, {}, fakeEncoder);
  const whole = await searchTool(sbe, { query: q, depth: "whole", rerank: false, since: "2026-12-05" }, {}, fakeEncoder);
  check("S4", "whole" in whole && whole.results.length === 1 && whole.results[0].id === moved,
    "whole search respects the time window even with only assistant matches");
  const last = await searchTool(sbe, { query: "inbox folder moved", rerank: false, since: "2026-12-05" }, {}, fakeEncoder);
  const large = said("07", "indigo ".repeat(3200), 10);
  const texts = passagesFor(large, ["*"]);
  sbe.writeRows([large], [texts], texts.map(fakeEmbed).map(v => Array.from(v)));
  const big = await searchTool(sbe, { query: "indigo", depth: "whole", rerank: false, since: "2026-12-07" }, {}, fakeEncoder);
  check("S5", "whole" in big && !big.results.length && big.omitted.length === 1 &&
    sbe.getDoc(big.omitted[0])?.text === large.text, "an oversized turn keeps its zoom id without a partial quote");
  const requests = Array.from({ length: RERANK_TOP + 5 }, (_, i) => ({
    ...said("08", "orchard schedule " + i, i + 20), role: "user",
  }));
  const extra = requests.map(r => passagesFor(r, ["*"]));
  sbe.writeRows(requests, extra, extra.flat().map(fakeEmbed).map(v => Array.from(v)));
  const ask = { query: "orchard schedule", depth: "whole" as const, since: "2026-12-08", rerank: false };
  const reused = await searchTool(sbe, ask, {}, fakeEncoder);
  check("S6", "whole" in reused && new Set(reused.results.map(r => r.id)).size === RERANK_TOP &&
    reused.results.length === RERANK_TOP, "whole search takes each of its matches once");
  const limited = await searchTool(sbe, { ...ask, k: 1 }, {}, fakeEncoder);
  check("S7", "whole" in limited && limited.results.length === 1, "an explicit k limits the direct matches");
  const crowded = requests.map((r, i) => ({ ...said("09", r.text + " multilingual ".repeat(80), 100 + i), role: "user" }));
  const chunks = crowded.map(r => passagesFor(r, ["*"]));
  sbe.writeRows(crowded, chunks, chunks.flat().map(fakeEmbed).map(v => Array.from(v)));
  const capped = await searchTool(sbe, { ...ask, since: "2026-12-09" }, {}, fakeEncoder);
  check("S8", "whole" in capped && capped.omitted.length > 0 && Buffer.byteLength(leanReply(capped)) <= 20 * 1024 &&
    capped.omitted.length === OMITTED && new Set([...capped.results.map(r => r.id), ...capped.omitted]).size === capped.results.length + OMITTED &&
    capped.results.every(r => sbe.getDoc(r.id)?.text === r.text), "a reply stays under the byte limit, holds whole messages, and names the best of what did not fit");
  const record = (i: number, ts: string, text: string, project = ALPHA) => {
    const row = { ...said("10", text, 200 + i), role: "user", ts: ts + ":00.000Z", project };
    const parts = passagesFor(row, ["*"]);
    sbe.writeRows([row], [parts], parts.map(fakeEmbed).map(v => Array.from(v)));
    return sdb.prepare("SELECT id FROM docs WHERE path = ?").pluck().get(row.path) as number;
  };
  const early = record(1, "2024-01-15T09:30", "I ran a race on February 12.");
  const race = record(2, "2024-03-01T09:30", "I ran a race on the 28th and 29th of February. March 2 is next.");
  const query = "How many days did I run a race in February?";
  const when = { draft: "Four", until: "2024-03-01" };
  const review = (args: Parameters<typeof checkTool>[1]) => {
    const result = checkTool(sbe, args);
    if ("error" in result) throw new Error(result.error);
    return result;
  };
  const missed = review({ query, ids: [early], check: { ...when, days: [{ day: 12, id: early }] } });
  check("AC1", missed.calendar?.rejected?.[0].why === "reported before month" && missed.related?.ids.join() === String(race),
    "reject an early report and surface the cutoff day's overlooked evidence");
  const days = [2, 28, 29, 29, 30].map(day => ({ day, id: race }));
  const recount = review({ query, ids: [race], check: { ...when, days } });
  check("AC2", recount.calendar?.candidate_days?.join() === "28,29" && recount.calendar.distinct === 2,
    "count a leap day once, dropping impossible days and dates from a different month");
  const inTree = record(90, "2024-01-16T09:30", "I ran a race in the worktree chat.", ALPHA + "--claude-worktrees-1"), nextDoor = record(91, "2024-01-17T09:30", "I ran a race next door.", ALPHA + "-old");
  const across = (id: number) => review({ query, ids: [early, id], check: { ...when, days: [{ day: 12, id: early }] } }).related?.ids.join();
  check("AC2b", across(inTree) === String(race) && across(nextDoor) === undefined, "ids from a project and its worktree still get the cutoff day's report, ids from two projects do not");
  const sibling = record(92, "2024-03-01T10:30", "I ran a race on the 27th of February.", ALPHA + "--claude-worktrees-2"), other = record(93, "2024-01-18T09:30", "I ran a race in the other worktree.", ALPHA + "--claude-worktrees-2");
  check("AC2c", review({ query, ids: [inTree, other], check: { ...when, days: [{ day: 12, id: inTree }] } }).related?.ids.join() === String(sibling), "ids from two worktrees of one project are one history");
  const bad = checkTool(sbe, { query, ids: [race], check: { ...when, until: "2024-13-01" } });
  check("AC3", "error" in bad, "reject malformed dates without opening a broader window");
  const exact = record(3, "2024-03-02T09:30", "I currently have 849 cedar seedlings.");
  const approx = record(4, "2024-03-02T10:00", "I have about 800 cedar seedlings now.");
  const low = record(5, "2024-03-03T11:00", "I now have 300 cedar seedlings.");
  const total = (ids: number[]) => review({
    query: "How many cedar seedlings do I have now?", ids,
    check: { draft: "300. Earlier reports of 849 and 800 conflict.", until: "2024-03-05" },
  }).counts;
  check("AC4", total([exact, approx, low])?.conflicting.id === low && !total([exact, exact, low]),
    "point out an exact and rounded pair in different chats without treating copies as corroboration");
  const fixed = record(6, "2024-03-04T09:30", "Correction, the cedar seedlings were counted twice.");
  check("AC5", !total([exact, approx, low, fixed]), "a correction blocks the count suggestion");
  const art = record(7, "2024-03-06T09:30", "Any tips for drawing with @InkFox on SketchBook?");
  const advice = (singleHistory: boolean, until: string, revision = "Use a pencil.") => review({
    query: "Any ideas for my art?", ids: [art],
    check: { draft: "Try @InkFox on SketchBook", singleHistory, until, revision },
  });
  const goal = "I'm trying to improve my design skills. Any advice for SketchBook?";
  record(8, "2024-03-06T10:00", goal + " Elsewhere.", BETA);
  const target = record(9, "2024-03-07T10:00", goal);
  const result = advice(true, "2024-03-07");
  check("AC6", result.possible_goal?.id === target && result.results?.some(r => r.id === target) &&
    !advice(false, "2024-03-07").possible_goal && !advice(true, "2024-03-06").possible_goal,
    "only look up a goal inside a single history, project and time window and include its id on the forget trail");
  check("AC7", !!result.dropped?.names.includes("@InkFox") && !advice(false, "2024-03-07", "Try @InkFox").dropped &&
    !advice(false, "2024-03-07", "Avoid that app.").dropped, "flag lost names unless kept or deliberately excluded");
  record(10, "2024-03-08T10:00", "I stopped using SketchBook.");
  check("AC8", !advice(true, "2024-03-08").possible_goal, "do not restore a goal after a reversal");
  const travel = record(11, "2024-03-01T11:00", "I flew to the race on February 15. I missed the race on February 16.");
  const proposed = [15, 16].map(day => ({ day, id: travel }));
  const skipped = review({ query, ids: [travel], check: { ...when, days: proposed } });
  check("AC9", skipped.calendar?.distinct === 0 && skipped.calendar.rejected.length === 2,
    "travel and a missed event do not establish attendance");
  const summary = record(12, "2024-03-01T12:00", "This session is being continued. I ran on February 18.");
  const synthetic = review({ query, ids: [summary, moved], check: { ...when, until: "2026-12-31" } });
  check("AC10", synthetic.not_found === 2, "a generated summary and an assistant reply are not user evidence");
  sdb.close();
  for (const ext of ["", "-wal", "-shm"]) rmSync(sPath + ext, { force: true });
  const st = "depth" in deep ? deep.since_top : undefined;
  const top = shownMessages(deep)[0], later: { id: number; ts: string | null }[] = shownMessages(st);
  const found = !!st && top?.id !== moved && st.from === top?.ts && later.some((h) => h.id === moved) &&
    later.every((h) => !!h.ts && h.ts > st.from) && st.note.startsWith(`Today is ${st.today}.`) && st.note.includes("what is true now");
  const lastSt = "depth" in last ? last.since_top : undefined;
  check("S3", found && "depth" in timed && !timed.since_top && Array.isArray(plain) &&
    !!lastSt && lastSt.results.length === 0 && lastSt.note.includes("found no later turn"),
    `top ${top?.ts?.slice(0, 10)} -> since_top ${st ? later.map((h) => h.ts?.slice(0, 10)).join(",") : "missing"}; ` +
    `sorted by time -> ${"depth" in timed && timed.since_top ? "a since_top" : "none"}; top is newest -> ${lastSt ? `${lastSt.results.length} later` : "missing"}`);
}

{
  const q = "alpha topic approach message";
  const codex = await hybridSearch(be, q, K, { agent: "codex" }, "relevance", false, fakeEncoder);
  const plain = await hybridSearch(be, q, K, {}, "relevance", false, fakeEncoder);
  check("A1", codex.length === K && codex.every((h) => h.agent === "codex") && plain.some((h) => h.agent === "claude"),
    `agent codex: ${codex.length}/${K} hits, agents ${[...new Set(codex.map((h) => h.agent))].join(",")}; unfiltered agents ${[...new Set(plain.map((h) => h.agent))].join(",")}`);
  const miss = await searchTool(be, { query: "anything", agent: "gemini" });
  check("A2", "error" in miss && miss.requested === "gemini" && miss.known_keys.join(",") === "claude,codex",
    "error" in miss ? `searchTool agent miss -> error, known ${miss.known_keys.join(",")}` : "searchTool returned hits for an unknown agent");
}

{
  const win = { since: "2026-07-10T00:00:00.000Z", until: "2026-07-13T00:00:00.000Z" };
  const inWin = new Set((db.prepare("SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.source != 'tool' AND d.ts >= ? AND d.ts < ?").pluck().all(win.since, win.until)) as number[]);
  const all = (db.prepare("SELECT COUNT(*) FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.source != 'tool'").pluck().get()) as number;
  const same = (a: number[], b: Set<number>) => a.length === b.size && a.every((c) => b.has(c));
  const q = fakeEmbed("alpha topic approach message");

  check("D1", inWin.size > 0 && inWin.size < all && same(be.denseKnn(q, all, win), inWin),
    `dense lane, window ${win.since.slice(0, 10)}..${win.until.slice(0, 10)}: ${be.denseKnn(q, all, win).length} chunks, SQL says ${inWin.size} of ${all}`);
  const sparse = be.bm25('"alpha" OR "beta"', all, win);
  check("D2", sparse.length > 0 && sparse.every((c) => inWin.has(c)) && be.bm25('"alpha" OR "beta"', all, {}).length > sparse.length,
    `keyword lane: ${sparse.length} chunks, all inside the window`);

  const note = db.prepare("SELECT d.id, d.ts, c.id AS cid FROM docs d JOIN chunks c ON c.doc_id = d.id WHERE d.path LIKE '%note-b.md'").get() as { id: number; ts: string; cid: number };
  const before = be.denseKnn(q, all, win).includes(note.cid);
  be.setDocTs(note.id, "2026-07-11T00:00:00.000Z");
  const moved = be.denseKnn(q, all, win).includes(note.cid) && be.bm25('"alpha"', all, win).includes(note.cid);
  be.setDocTs(note.id, note.ts);
  const back = !be.denseKnn(q, all, win).includes(note.cid);
  check("D3", !before && moved && back, `note re-stamped into the window: before ${before}, after ${moved}, restored ${back}`);

  const day = await searchTool(be, { query: "alpha topic approach message", k: 20, since: "2026-07-12", until: "2026-07-12", rerank: false, depth: "normal" }, {}, fakeEncoder);
  const days: string[] = shownMessages(day).map((h) => h.ts?.slice(0, 10));
  check("D4", days.length > 0 && days.every((d) => d === "2026-07-12"), `one bare date: ${days.length} hits, days ${[...new Set(days)].join(",")}`);

  const bad = await searchTool(be, { query: "x", since: "yesterday" });
  const flipped = await searchTool(be, { query: "x", since: "2026-08-01", until: "2026-07-01" });
  const rolled = await searchTool(be, { query: "x", since: "2026-02-31" });
  const blank = await searchTool(be, { query: "x", until: "" });
  check("D5", "error" in bad && bad.requested === "yesterday" && "error" in flipped && flipped.hint.includes("earlier") && "error" in rolled && "error" in blank,
    `bad date -> ${"error" in bad ? bad.error : "hits"}; since after until -> ${"error" in flipped ? flipped.error : "hits"}; Feb 31 -> ${"error" in rolled ? "error" : "accepted"}; blank -> ${"error" in blank ? "error" : "accepted"}`);
}

{
  const pool = async (query: string): Promise<number[]> =>
    shownMessages(await searchTool(be, { query, k: 8, rerank: false, depth: "normal" }, {}, fakeEncoder)).map((h) => h.id);
  const ids = [...(await pool("alpha topic approach message")), ...(await pool("beta keyword token"))];
  const distinct = new Set(ids).size;
  const r = await rerankTool(be, { query: "alpha schema reranker decision", ids: [...ids, ...ids, 987654321], k: 5 }, {}, fakeEncoder);
  check("R1", !("error" in r) && r.results.length === Math.min(5, distinct) && r.results.every((h, i) => h.rank === i + 1) && r.not_found === 1,
    "error" in r ? r.error : `${ids.length} pooled ids (${distinct} distinct, one unknown) -> ${r.results.length} ranked, not_found ${r.not_found}`);

  const longId = db.prepare("SELECT id FROM docs WHERE path = 'fixture/proj-alpha/long.jsonl'").pluck().get() as number;
  const passages = db.prepare("SELECT text FROM chunks WHERE doc_id = ? ORDER BY id").pluck().all(longId) as string[];
  const handed: string[][] = [];
  const spy = { ...fakeEncoder, async rerank(q: string, docs: string[]) { handed.push(docs); return fakeEncoder.rerank(q, docs); } };
  const deep = await rerankTool(be, { query: passages.at(-1)!, ids: [...ids.filter((id) => id !== longId).slice(0, 10), longId] }, {}, spy);
  const scored = handed[0]?.at(-1);
  check("R2", passages.length >= 2 && scored === passages.at(-1) && scored !== passages[0] && !("error" in deep) && deep.results[0]?.id === longId,
    `the long note (${passages.length} passages) was scored on passage ${passages.indexOf(scored ?? "") + 1}, the one the question quotes`);

  const found = await searchTool(be, { query: passages.at(-1)!, depth: "normal" }, {}, fakeEncoder);
  const shown = [shownMessages(found).find((h) => h.id === longId)?.text, "error" in deep ? undefined : deep.results[0]?.text];
  check("R4", shown.every((t) => t?.startsWith("…") && t.includes(passages.at(-1)!.slice(0, 200))), `the long note shows its matching passage: ${shown.map((t) => t?.slice(0, 40)).join(" | ")}`);

  const down = await rerankTool(be, { query: "alpha", ids: ids.slice(0, 4) }, {}, { ...fakeEncoder, rerank: async () => null });
  const tooMany = await rerankTool(be, { query: "alpha", ids: Array.from({ length: 121 }, (_, i) => i + 1) }, {}, fakeEncoder);
  check("R3", !("error" in down) && !!down.note && down.results.map((h) => h.id).join() === [...new Set(ids.slice(0, 4))].join() && "error" in tooMany,
    `reranker down -> ${"error" in down ? down.error : `note "${down.note}", order kept`}; 121 ids -> ${"error" in tooMany ? tooMany.error : "accepted"}`);
}

{
  const list = (...ids: number[]) => ids.map((id) => ({ id }));
  const mixed = interleave([list(1, 2, 3, 4), list(5, 1, 6), list()], 5).map((r) => r.id).join();
  check("TL1", mixed === "1,5,2,3,6" && interleave([], 5).length === 0, `each question gives one turn in order, a shared turn counts once: ${mixed}`);

  const one = await timelineTool(be, { queries: ["alpha topic approach message"], lines: 10 }, {}, fakeEncoder);
  const two = await timelineTool(be, { queries: ["alpha topic approach message", "beta keyword token"], lines: 10 }, {}, fakeEncoder);
  const times = "error" in two ? [] : two.lines.map((l) => l.ts).filter((t) => t !== null);
  const added = "error" in one || "error" in two ? 0 : two.lines.filter((l) => !one.lines.some((o) => o.id === l.id)).length;
  const text = renderTimeline(two);
  check("TL2", times.length > 1 && times.every((t, i) => !i || times[i - 1]! <= t!) && added > 0 && text.split("\n").filter((l) => /^\d+ (\d{4}-|no date)/.test(l)).length === 10,
    `two questions -> 10 dated lines, oldest first, ${added} of them not under the first question alone`);

  const neither = await timelineTool(be, {}, {}, fakeEncoder), both = await timelineTool(be, { queries: ["x"], chat: 1 }, {}, fakeEncoder);
  const lost = await timelineTool(be, { queries: ["x"], project: "totally-not-a-real-project-zzz" }, {}, fakeEncoder);
  check("TL3", "error" in neither && "error" in both && "known_keys" in lost, "neither or both of queries and chat -> error; an unknown project names the known ones");

  const whole = "we proposed A but cancelled it on Friday";
  const cuts = [excerpt(whole, undefined, 99), excerpt(whole, "proposed A", 11), excerpt(whole, undefined, 11), excerpt(whole, "not in it", 99), excerpt(whole, "Friday", 22)];
  check("TL5", cuts.join("|") === "we proposed A but cancelled it on Friday|…proposed A …|we proposed…|…not in it…|…cancelled it on Friday",
    `a text goes on from its matching passage, starts sooner when the message ends first, and marks each side that is cut: ${cuts.join(" | ")}`);

  const many = zoomManyTool(be, { ids: [parentIds[2], parentIds[3], parentIds[2], 987654321] });
  check("TL4", !("error" in many) && many.opened.map((o) => o.id).join() === `${parentIds[2]},${parentIds[3]}` && many.opened.every((o) => o.turns.length === 1) && many.not_found.join() === "987654321",
    "error" in many ? many.error : `${many.opened.length} turns opened in one call, each alone; the unknown id is named`);
}

db.close();
for (const ext of ["", "-wal", "-shm"]) rmSync(dbPath + ext, { force: true });
console.log(`fixture: ${docs.length} synthetic docs, ${alphaKeys.length ? "" : "NO "}alpha group\n`);
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`  [${r.ok ? "PASS" : "FAIL"}] ${r.id}  ${r.detail}`);
console.log(failed.length ? `\nFAIL — ${failed.map((f) => f.id).join(", ")}` : `\nOK — all ${results.length} fixture checks green`);
process.exit(failed.length ? 1 : 0);
