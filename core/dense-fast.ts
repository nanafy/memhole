import { placeRevision } from "./index-values.mjs";
import usearch from "usearch";
import type { Database_ } from "./db.ts";
import type { Filters } from "./backend.ts";
import { EMBED } from "./models.ts";
import { isLaneSource } from "./lanes.ts";


type ChunkRow = { chunk_id: number; validity: Buffer; rowids: Buffer };
type ChunkEntry = {
  validity: Buffer;
  rowids: Buffer;
  rid: BigInt64Array;
  vecs: Float32Array;
  live: number;
  folder: Uint32Array; project: Uint16Array; source: Uint16Array; agent: Uint16Array;
};
type Lane = { places?: string; version: string; chunks: Map<number, ChunkEntry>; dict: Map<string, number> };
const caches = new WeakMap<Database_, Map<string, Lane>>();
const NONE = 0xffff;

function bitSet(buf: Buffer, i: number): boolean {
  return !!(buf[i >> 3] & (1 << (i & 7)));
}

function at0<T extends Float32Array | BigInt64Array>(make: (b: ArrayBuffer) => T, buf: Buffer): T {
  if (buf.byteOffset !== 0) throw new Error(`[dense-fast] a blob came back at byteOffset ${buf.byteOffset}, not 0`);
  return make(buf.buffer as ArrayBuffer);
}

function fetchCodes(db: Database_, lane: Lane, entries: ChunkEntry[]): void {
  const code = (s: string) => {
    let c = lane.dict.get(s);
    if (c === undefined) {
      c = lane.dict.size;
      if (c >= NONE) throw new Error("[dense-fast] more than 65,534 distinct project/source/agent values");
      lane.dict.set(s, c);
    }
    return c;
  };
  const cols = new Set((db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).map((c) => c.name));
  const stmt = db.prepare(`SELECT c.id AS cid, d.project, d.source${cols.has("folder") ? ", d.folder" : ""}${cols.has("agent") ? ", d.agent" : ""}
    FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE c.id IN (SELECT value FROM json_each(?))`);
  for (const e of entries) {
    const slotOf = new Map<number, number>();
    for (let i = 0; i < e.project.length; i++) if (bitSet(e.validity, i)) slotOf.set(Number(e.rid[i]), i);
    for (const i of slotOf.values()) { e.project[i] = code(""); e.source[i] = code(""); e.agent[i] = code("claude"); }
    const rows = stmt.all(JSON.stringify([...slotOf.keys()])) as { cid: number; folder?: number; project: string; source: string; agent?: string }[];
    for (const r of rows) {
      const i = slotOf.get(r.cid)!;
      e.folder[i] = r.folder ?? 0; e.project[i] = code(r.project); e.source[i] = code(r.source); e.agent[i] = code(r.agent ?? "claude");
    }
  }
}

function getLane(db: Database_, lane: string): Lane {
  const version = `${db.pragma("data_version", { simple: true })}:${db.prepare("SELECT total_changes()").pluck().get()}`;
  let byDb = caches.get(db);
  if (!byDb) { byDb = new Map(); caches.set(db, byDb); }
  const prev = byDb.get(lane);
  if (prev && prev.version === version) return prev;

  const next: Lane = { version, places: placeRevision(db), chunks: new Map(), dict: prev?.dict ?? new Map() };
  const D = EMBED.dim;
  const blobOf = db.prepare(`SELECT vectors FROM ${lane}_vector_chunks00 WHERE rowid = ?`).pluck();
  const changed: ChunkEntry[] = [];
  for (const c of db.prepare(`SELECT chunk_id, validity, rowids FROM ${lane}_chunks ORDER BY chunk_id`).all() as ChunkRow[]) {
    const old = prev?.chunks.get(c.chunk_id);
    if (old && old.validity.equals(c.validity) && old.rowids.equals(c.rowids)) {
      next.chunks.set(c.chunk_id, old);
      if (prev?.places !== next.places) changed.push(old);
      continue;
    }
    const slots = c.validity.length * 8;
    let last = -1, live = 0;
    for (let i = 0; i < slots; i++) if (bitSet(c.validity, i)) { last = i; live++; }
    if (live === 0) continue;
    const blob = blobOf.get(c.chunk_id) as Buffer | undefined;
    if (!blob) throw new Error(`${lane}_vector_chunks00 has no row for chunk_id ${c.chunk_id} (${lane}_chunks and its vector chunk have gone out of sync)`);
    const e: ChunkEntry = {
      validity: c.validity, rowids: c.rowids, live,
      rid: at0((b) => new BigInt64Array(b, 0, slots), c.rowids),
      vecs: at0((b) => new Float32Array(b, 0, (last + 1) * D), blob),
      folder: new Uint32Array(last + 1), project: new Uint16Array(last + 1).fill(NONE), source: new Uint16Array(last + 1).fill(NONE), agent: new Uint16Array(last + 1).fill(NONE),
    };
    next.chunks.set(c.chunk_id, e);
    changed.push(e);
  }
  fetchCodes(db, next, changed);
  byDb.set(lane, next);
  return next;
}

export function windowClauses(f: Filters): { clauses: string[]; args: string[] } {
  const clauses: string[] = [], args: string[] = [];
  if (f.since) { clauses.push("ts >= ?"); args.push(f.since); }
  if (f.until) { clauses.push("ts < ?"); args.push(f.until); }
  return { clauses, args };
}

function chunksInWindow(db: Database_, f: Filters): Set<number> {
  const { clauses, args } = windowClauses(f);
  const sql = `SELECT c.id FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE ${clauses.map((w) => `d.${w}`).join(" AND ")}`;
  const ids = new Set<number>();
  for (const id of db.prepare(sql).pluck().iterate(...args)) ids.add(id as number);
  return ids;
}

export function denseKnnFast(db: Database_, lane: string, qvec: Float32Array, k: number, f: Filters): number[] {
  if (k <= 0) return [];
  const L = getLane(db, lane);
  const D = EMBED.dim;
  const codeOf = (s: string) => L.dict.get(s) ?? NONE;
  const projects = f.projectKeys?.length ? new Set(f.projectKeys.map(codeOf)) : null;
  const excluded = f.excludeProjects?.length ? new Set(f.excludeProjects.map(codeOf)) : null;
  const source = f.source && !isLaneSource(f.source) ? codeOf(f.source) : -1;
  const agent = f.agent ? codeOf(f.agent) : -1;
  const places = f.gate?.folders, known = places && new Set([...places.keys].map(codeOf));
  const inWindow = f.since || f.until ? chunksInWindow(db, f) : null;
  const q = qvec.byteOffset === 0 ? qvec : new Float32Array(qvec);

  let candIds: number[] = [];
  let candDists: number[] = [];
  const top = () => candIds.map((_, i) => i).sort((a, b) => candDists[a] - candDists[b] || candIds[a] - candIds[b]).slice(0, k);
  let bar = Infinity;
  let keep = new Uint8Array(1024);
  for (const e of L.chunks.values()) {
    const n = e.project.length;
    if (keep.length < n) keep = new Uint8Array(n);
    let kept = 0;
    for (let i = 0; i < n; i++) {
      const p = e.project[i];
      const ok = p !== NONE && (!projects || projects.has(p)) && (!excluded || !excluded.has(p)) && (source < 0 || e.source[i] === source) && (agent < 0 || e.agent[i] === agent)
        && (!places || (e.folder[i] ? places.open[e.folder[i]] === 1 : known!.has(p))) && (!inWindow || inWindow.has(Number(e.rid[i])));
      keep[i] = ok ? 1 : 0; kept += keep[i];
    }
    if (kept === 0) continue;
    const want = Math.min(k, kept);
    const r = usearch.exactSearch(e.vecs, q, D, Math.min(n, want + n - kept), usearch.MetricKind.L2sq, 1);
    const keys = new Uint32Array((r.keys as BigUint64Array).buffer), dists = r.distances as Float32Array;
    for (let j = 0, got = 0; got < want && j < dists.length && dists[j] <= bar; j++) {
      const i = keys[2 * j];
      if (!keep[i]) continue;
      candIds.push(Number(e.rid[i])); candDists.push(dists[j]); got++;
    }
    if (candIds.length >= 2 * k) {
      const best = top();
      candIds = best.map((i) => candIds[i]); candDists = best.map((i) => candDists[i]);
      bar = candDists[k - 1];
    }
  }
  return top().map((i) => candIds[i]);
}
