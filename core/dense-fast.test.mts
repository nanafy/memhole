import { tmpdir } from "node:os";
import { join } from "node:path";
import { rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { openDb } from "./db.ts";
import { SqliteBackend } from "./backend.ts";
import { passagesFor } from "./ingest.ts";
import { EMBED } from "./models.ts";
import { denseKnnFast } from "./dense-fast.ts";

const results: { id: string; ok: boolean; detail: string }[] = [];
const check = (id: string, ok: boolean, detail: string) => results.push({ id, ok, detail });

const dbPath = join(tmpdir(), `ms-dense-fast-${process.pid}.db`);
for (const ext of ["", "-wal", "-shm"]) rmSync(dbPath + ext, { force: true });
const db = openDb(dbPath);
const be = new SqliteBackend(db);
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

function rng(seed: number) {
  let s = seed;
  return () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function randUnitVec(next: () => number, dim: number) {
  const v = new Float32Array(dim);
  for (let i = 0; i < dim; i++) v[i] = next() - 0.5;
  let norm = 0; for (let i = 0; i < dim; i++) norm += v[i] * v[i];
  norm = Math.sqrt(norm);
  for (let i = 0; i < dim; i++) v[i] /= norm;
  return v;
}
const rand = rng(20260918);

function filler(project: string, source: string, agent: string, count: number, offset: number) {
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push({
      source, project, role: i % 2 ? "user" : "assistant", ts: `2026-07-${String(1 + (i % 27)).padStart(2, "0")}T10:00:00.000Z`,
      path: `fixture/${project}/${source}-${agent}-${offset + i}.jsonl`,
      text: `unrelated placeholder text for row ${offset + i}, not read by these checks.`,
      session_id: `sess-${offset + i}`, kind: "conversation" as const, agent,
    });
  }
  return out;
}
const rawDocs = [
  ...filler("proj-alpha", "transcript", "claude", 80, 0),
  ...filler("proj-beta", "transcript", "claude", 20, 200),
  ...filler("proj-alpha", "memory", "claude", 10, 300),
  ...filler("proj-alpha", "transcript", "codex", 10, 400),
];
const rows = rawDocs.map((d) => ({ ...d, hash: sha(d.path + d.text), tool: null }));
const perRow = rows.map((r) => passagesFor(r, ["*"]));
if (perRow.some((p) => p.length !== 1)) throw new Error("fixture assumes 1 passage per row");
const vecs = rows.map(() => randUnitVec(rand, EMBED.dim));
be.writeRows(rows, perRow, vecs.map((v) => Array.from(v)));

function bruteForce(qvec: Float32Array, k: number, f: { source?: string; projectKeys?: string[]; agent?: string }) {
  const clauses: string[] = []; const args: unknown[] = [];
  if (f.projectKeys?.length) { clauses.push(`project IN (${f.projectKeys.map(() => "?").join(",")})`); args.push(...f.projectKeys); }
  if (f.source) { clauses.push("source = ?"); args.push(f.source); }
  if (f.agent) { clauses.push("agent = ?"); args.push(f.agent); }
  return db.prepare(
    `SELECT rowid AS cid, distance FROM vec WHERE embedding MATCH ? AND k = ?` +
    clauses.map((w) => ` AND ${w}`).join("") + ` ORDER BY distance`,
  ).all(qvec, k, ...args) as { cid: number; distance: number }[];
}

const K = 20;
const scenarios: { name: string; qi: number; f: { source?: string; projectKeys?: string[]; agent?: string } }[] = [
  { name: "unfiltered", qi: 0, f: {} },
  { name: "project", qi: 0, f: { projectKeys: ["proj-alpha"] } },
  { name: "source", qi: 100, f: { source: "memory" } },
  { name: "agent", qi: 0, f: { agent: "claude" } },
  { name: "project+source", qi: 0, f: { projectKeys: ["proj-alpha"], source: "transcript" } },
];

for (const { name, qi, f } of scenarios) {
  const qvec = vecs[qi];
  const ref = bruteForce(qvec, K, f);
  const got = denseKnnFast(db, "vec", qvec, K, f as any);
  const refIds = ref.map((r) => r.cid);
  const setSame = [...refIds].sort((a, b) => a - b).join() === [...got].sort((a, b) => a - b).join();
  let orderOk = true, detail = "identical order";
  for (let i = 0; i < Math.min(refIds.length, got.length); i++) {
    if (refIds[i] === got[i]) continue;
    const swapRank = refIds.indexOf(got[i]);
    if (swapRank < 0 || Math.abs(ref[i].distance - ref[swapRank].distance) > 1e-3) { orderOk = false; detail = `rank ${i} diverges beyond tie noise`; break; }
    detail = `tie-order swap only (rank ${i} vs ${swapRank}, distances ${ref[i].distance} vs ${ref[swapRank].distance})`;
  }
  check(`SCAN ${name}`, setSame && orderOk, `set-match=${setSame} ${detail}`);
}

{
  const got = denseKnnFast(db, "vec", vecs[0], K, { projectKeys: ["proj-beta"] } as any);
  const meta = db.prepare("SELECT d.project FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE c.id = ?");
  const bad = got.filter((cid) => (meta.get(cid) as { project: string } | undefined)?.project !== "proj-beta");
  check("SOUNDNESS project filter", got.length > 0 && bad.length === 0, `${got.length} hits, ${bad.length} outside proj-beta`);
}

{
  denseKnnFast(db, "vec", vecs[0], K, {});
  const marker = randUnitVec(rand, EMBED.dim);
  const newDoc = {
    source: "transcript", project: "proj-alpha", role: "user", ts: "2026-09-18T00:00:00.000Z",
    path: "fixture/proj-alpha/cache-probe.jsonl", text: "cache invalidation probe row", session_id: "sess-cache-probe",
    kind: "conversation" as const, agent: "claude",
  };
  const newRow = { ...newDoc, hash: sha(newDoc.path + newDoc.text), tool: null };
  const newPassages = passagesFor(newRow, ["*"]);
  be.writeRows([newRow], [newPassages], [Array.from(marker)]);
  const newCid = (db.prepare("SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.path = ?").get(newDoc.path) as { id: number }).id;
  const got = denseKnnFast(db, "vec", marker, 1, {});
  check("CACHE INVALIDATION same-connection", got[0] === newCid, got[0] === newCid ? "new row is its own nearest neighbor" : `nearest is cid ${got[0]}, expected the new row (cid ${newCid})`);
}

{
  denseKnnFast(db, "vec", vecs[0], K, {});
  const other = openDb(dbPath);
  const otherBe = new SqliteBackend(other);
  const marker = randUnitVec(rand, EMBED.dim);
  const newDoc = {
    source: "transcript", project: "proj-alpha", role: "user", ts: "2026-09-18T00:00:00.000Z",
    path: "fixture/proj-alpha/cache-probe-2.jsonl", text: "cache invalidation probe row from another connection", session_id: "sess-cache-probe-2",
    kind: "conversation" as const, agent: "claude",
  };
  const newRow = { ...newDoc, hash: sha(newDoc.path + newDoc.text), tool: null };
  const newPassages = passagesFor(newRow, ["*"]);
  otherBe.writeRows([newRow], [newPassages], [Array.from(marker)]);
  other.close();
  const newCid = (db.prepare("SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.path = ?").get(newDoc.path) as { id: number }).id;
  const got = denseKnnFast(db, "vec", marker, 1, {});
  check("CACHE INVALIDATION other-connection", got[0] === newCid, got[0] === newCid ? "new row is its own nearest neighbor" : `nearest is cid ${got[0]}, expected the new row (cid ${newCid})`);
}

{
  const before = denseKnnFast(db, "vec", vecs[0], K, {});
  const growthVecs = Array.from({ length: 15 }, () => randUnitVec(rand, EMBED.dim));
  const growthDocs = filler("proj-alpha", "transcript", "claude", growthVecs.length, 1000);
  const growthRows = growthDocs.map((d) => ({ ...d, hash: sha(d.path + d.text), tool: null }));
  const growthPassages = growthRows.map((r) => passagesFor(r, ["*"]));
  be.writeRows(growthRows, growthPassages, growthVecs.map((v) => Array.from(v)));
  const afterOld = denseKnnFast(db, "vec", vecs[0], K, {});
  const refOld = bruteForce(vecs[0], K, {}).map((r) => r.cid);
  const setOld = [...afterOld].sort((a, b) => a - b).join() === [...refOld].sort((a, b) => a - b).join();
  const afterNew = denseKnnFast(db, "vec", growthVecs[0], 1, {});
  const newCid = (db.prepare("SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.path = ?").get(growthDocs[0].path) as { id: number }).id;
  check("PURE GROWTH old query still correct", setOld, `before=${before.length} hits, after growth set-match=${setOld}`);
  check("PURE GROWTH new row reachable", afterNew[0] === newCid, afterNew[0] === newCid ? "new row is its own nearest neighbor" : `nearest is cid ${afterNew[0]}, expected ${newCid}`);
}

{
  const targetCid = denseKnnFast(db, "vec", vecs[10], 1, {})[0];
  const targetDocId = (db.prepare("SELECT doc_id FROM chunks WHERE id = ?").get(targetCid) as { doc_id: number }).doc_id;
  be.setDocTs(targetDocId, "2026-09-19T00:00:00.000Z");
  const got = denseKnnFast(db, "vec", vecs[10], K, { projectKeys: ["proj-alpha"] } as any);
  const ref = bruteForce(vecs[10], K, { projectKeys: ["proj-alpha"] }).map((r) => r.cid);
  const setSame = [...got].sort((a, b) => a - b).join() === [...ref].sort((a, b) => a - b).join();
  check("METADATA-ONLY REFRESH filter still correct after a docs-only write", setSame, `set-match=${setSame} (${got.length} hits)`);
}

{
  const purgeTarget = denseKnnFast(db, "vec", vecs[20], 1, {})[0];
  const purgeDocId = (db.prepare("SELECT doc_id FROM chunks WHERE id = ?").get(purgeTarget) as { doc_id: number }).doc_id;
  be.purgeDocs([purgeDocId], "local");
  const got = denseKnnFast(db, "vec", vecs[20], K, {});
  const ref = bruteForce(vecs[20], K, {}).map((r) => r.cid);
  const setSame = [...got].sort((a, b) => a - b).join() === [...ref].sort((a, b) => a - b).join();
  check("PURGE FALLBACK purged row absent and set matches brute force", setSame && !got.includes(purgeTarget), `set-match=${setSame}, purged cid ${purgeTarget} present=${got.includes(purgeTarget)}`);
}

{
  const reuseTarget = denseKnnFast(db, "vec", vecs[30], 1, {})[0];
  const reuseDocId = (db.prepare("SELECT doc_id FROM chunks WHERE id = ?").get(reuseTarget) as { doc_id: number }).doc_id;
  const validityOf = () => (db.prepare("SELECT validity FROM vec_chunks ORDER BY chunk_id").pluck().all() as Buffer[]).map((b) => b.toString("hex")).join();
  const plug = filler("proj-alpha", "transcript", "claude", 1, 4000).map((d) => ({ ...d, hash: sha(d.path + d.text), tool: null }));
  be.writeRows(plug, plug.map((r) => passagesFor(r, ["*"])), [Array.from(randUnitVec(rand, EMBED.dim))]);
  denseKnnFast(db, "vec", vecs[30], 1, {});
  const validityBefore = validityOf();
  be.purgeDocs([reuseDocId], "local");
  const marker = randUnitVec(rand, EMBED.dim);
  const newDoc = {
    source: "transcript", project: "proj-alpha", role: "user", ts: "2026-09-19T00:00:00.000Z",
    path: "fixture/proj-alpha/slot-reuse-probe.jsonl", text: "slot reuse probe row", session_id: "sess-slot-reuse",
    kind: "conversation" as const, agent: "claude",
  };
  const newRow = { ...newDoc, hash: sha(newDoc.path + newDoc.text), tool: null };
  be.writeRows([newRow], [passagesFor(newRow, ["*"])], [Array.from(marker)]);
  check("SLOT REUSE the new row took the freed slot", validityOf() === validityBefore, "validity bitmap byte-identical after purge+insert");
  const newCid = (db.prepare("SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.path = ?").get(newDoc.path) as { id: number }).id;
  const gotNew = denseKnnFast(db, "vec", marker, 1, {});
  const gotOld = denseKnnFast(db, "vec", vecs[30], K, {});
  const refOld = bruteForce(vecs[30], K, {}).map((r) => r.cid);
  const oldSetSame = [...gotOld].sort((a, b) => a - b).join() === [...refOld].sort((a, b) => a - b).join();
  check("SLOT REUSE new row reachable", gotNew[0] === newCid, gotNew[0] === newCid ? "new row is its own nearest neighbor" : `nearest is cid ${gotNew[0]}, expected ${newCid}`);
  check("SLOT REUSE purged row gone, set matches brute force", oldSetSame && !gotOld.includes(reuseTarget), `set-match=${oldSetSame}, purged cid ${reuseTarget} present=${gotOld.includes(reuseTarget)}`);
}

{
  const bulkVecs = Array.from({ length: 1000 }, () => randUnitVec(rand, EMBED.dim));
  const bulkDocs = filler("proj-alpha", "transcript", "claude", bulkVecs.length, 5000);
  const bulkRows = bulkDocs.map((d) => ({ ...d, hash: sha(d.path + d.text), tool: null }));
  be.writeRows(bulkRows, bulkRows.map((r) => passagesFor(r, ["*"])), bulkVecs.map((v) => Array.from(v)));
  const chunkCount = (db.prepare("SELECT count(*) AS n FROM vec_chunks").get() as { n: number }).n;
  const gotOld = denseKnnFast(db, "vec", vecs[0], K, {});
  const refOld = bruteForce(vecs[0], K, {}).map((r) => r.cid);
  const oldSetSame = [...gotOld].sort((a, b) => a - b).join() === [...refOld].sort((a, b) => a - b).join();
  const gotNew = denseKnnFast(db, "vec", bulkVecs[999], 1, {});
  const newCid = (db.prepare("SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE d.path = ?").get(bulkDocs[999].path) as { id: number }).id;
  check("MULTI-CHUNK crosses a second chunk_id", chunkCount > 1, `${chunkCount} vec_chunks rows after ${bulkVecs.length}-row bulk insert`);
  check("MULTI-CHUNK old query still correct across both chunks", oldSetSame, `set-match=${oldSetSame}`);
  check("MULTI-CHUNK new row (new chunk) reachable", gotNew[0] === newCid, gotNew[0] === newCid ? "new row is its own nearest neighbor" : `nearest is cid ${gotNew[0]}, expected ${newCid}`);
}

db.close();
for (const ext of ["", "-wal", "-shm"]) rmSync(dbPath + ext, { force: true });

const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? "ok" : "FAIL"}  ${r.id}: ${r.detail}`);
if (failed.length) { console.error(`\n${failed.length} FAILED`); process.exit(1); }
console.log("\nALL GREEN");
