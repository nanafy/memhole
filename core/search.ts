import Database from "better-sqlite3";
import { SqliteBackend } from "./backend.ts";
import type { Backend, DocRow, Filters, Passage } from "./backend.ts";
import type { Encoder } from "./encoder.ts";
import { searchEncoder } from "./onnx-thread.ts";
import { namedDays } from "./named-days.ts";
import { matchTerms } from "./unspaced.ts";

export const RRF_K = 60;
export const POOL = 60;
export const OVERFETCH = 6;
export const SENTENCE_POOL = 150, SENTENCE_RERANK = 60;
export const RERANK_TOP = 32;
const DEFAULT_N = 8;

export const embedQuery = (q: string) => searchEncoder.embedQuery(q);
export const rerank = (query: string, docs: string[]) => searchEncoder.rerank(query, docs);

export type Hit = {
  id: number; source: string; agent: string; project: string; role: string | null; machine: string | null;
  path: string; ts: string | null; text: string; rrf: number; dense_rank: number | null; bm25_rank: number | null;
  passage?: string;
  sentences?: [number, number][];
};

export type { Filters };

export type SortOrder = "relevance" | "recent" | "oldest";

export function ftsQuery(q: string): string {
  return matchTerms(q).join(" OR ") || '""';
}

export function retrievePools(
  beOrDb: Backend | Database.Database,
  qvec: Float32Array,
  query: string,
  filters: Filters = {},
  sparsePre?: number[],
  days?: { since: string; until: string } | null,
): { dense: number[]; sparse: number[]; around: { dense: number[]; sparse: number[] }; chunkText: Map<number, string>; sentences: boolean } {
  const be: Backend = "denseKnn" in beOrDb ? beOrDb : new SqliteBackend(beOrDb);
  const sentences = be.hasSentences(filters), pool = sentences ? SENTENCE_POOL : POOL;
  const nearest = (f: Filters) => sentences ? be.sentenceKnn(qvec, SENTENCE_POOL * OVERFETCH, f) : be.denseKnn(qvec, POOL * OVERFETCH, f);
  const denseCids = nearest(filters), sparseCids = sparsePre ?? sparseChunks(be, query, filters);
  const inDays = { ...filters, ...days }, daysDense = days ? nearest(inDays) : [], daysSparse = days ? sparseChunks(be, query, inDays) : [];

  const docOf = be.chunkDocs([...new Set([...denseCids, ...sparseCids, ...daysDense, ...daysSparse])]);
  const seen0 = filters.gate?.visible([...new Set(docOf.values())]);
  if (seen0) for (const [cid, doc] of docOf) if (!seen0.has(doc)) docOf.delete(cid);
  const byHash = new Map<string, number[]>();
  for (const [doc, hash] of be.docHashes([...new Set(docOf.values())])) byHash.set(hash, [...(byHash.get(hash) ?? []), doc]);
  const copies = [...byHash.values()].filter((docs) => docs.length > 1);
  if (copies.length) {
    const own = be.ownDocs(copies.flat());
    const keep = new Map<number, number>();
    for (const docs of copies) {
      const kept = docs.find((d) => own.has(d)) ?? docs[0];
      for (const d of docs) keep.set(d, kept);
    }
    for (const [cid, doc] of docOf) {
      const kept = keep.get(doc);
      if (kept !== undefined) docOf.set(cid, kept);
    }
  }

  const bestChunk = new Map<number, number>();
  const collapse = (cids: number[]): number[] => {
    const seen = new Set<number>(); const docs: number[] = [];
    for (const cid of cids) {
      const doc = docOf.get(cid);
      if (doc === undefined || seen.has(doc)) continue;
      seen.add(doc); docs.push(doc);
      if (!bestChunk.has(doc)) bestChunk.set(doc, cid);
      if (docs.length >= pool) break;
    }
    return docs;
  };
  const dense = collapse(denseCids);
  const sparse = collapse(sparseCids);
  const around = { dense: collapse(daysDense), sparse: collapse(daysSparse) };
  const texts = be.chunkTexts([...bestChunk.values()]);
  const chunkText = new Map([...bestChunk].map(([doc, cid]) => [doc, texts.get(cid)!]));
  return { dense, sparse, around, chunkText, sentences };
}

export const sparseChunks = (be: Backend, query: string, filters: Filters = {}): number[] =>
  be.bm25(ftsQuery(query), (be.hasSentences(filters) ? SENTENCE_POOL : POOL) * OVERFETCH, filters);

export async function hybridSearch(
  beOrDb: Backend | Database.Database,
  query: string,
  n = DEFAULT_N,
  filters: Filters = {},
  sort: SortOrder = "relevance",
  doRerank = true,
  encoder: Encoder = searchEncoder,
): Promise<Hit[]> {
  const be: Backend = "denseKnn" in beOrDb ? beOrDb : new SqliteBackend(beOrDb);
  const timing = !!process.env.SEARCH_TIMING;
  const mark = timing ? [Date.now()] : null;

  const pending = encoder.embedQuery(query);
  pending.catch(() => {});
  const sparse0 = sparseChunks(be, query, filters);
  const qvec = await pending;
  mark?.push(Date.now());
  const days = sort === "relevance" && !filters.since && !filters.until ? namedDays(query, Date.now()) : null;
  const { dense, sparse, around, chunkText, sentences } = retrievePools(be, qvec, query, filters, sparse0, days);
  mark?.push(Date.now());

  const scores = new Map<number, { rrf: number; d: number | null; b: number | null }>();
  dense.forEach((id, i) => {
    const e = scores.get(id) ?? { rrf: 0, d: null, b: null };
    e.rrf += 1 / (RRF_K + i + 1); e.d = i + 1; scores.set(id, e);
  });
  sparse.forEach((id, i) => {
    const e = scores.get(id) ?? { rrf: 0, d: null, b: null };
    e.rrf += 1 / (RRF_K + i + 1); e.b = i + 1; scores.set(id, e);
  });
  for (const [list, arm] of [[around.dense, "d"], [around.sparse, "b"]] as const) {
    const known = new Set(scores.keys());
    list.forEach((id, i) => {
      const e = scores.get(id) ?? { rrf: 0, d: null, b: null };
      e.rrf += 1 / (RRF_K + i + 1); if (!known.has(id)) e[arm] = i + 1; scores.set(id, e);
    });
  }

  const rerankWidth = Math.max(sentences && sort === "relevance" ? SENTENCE_RERANK : RERANK_TOP, n);
  const fused = [...scores.entries()].sort((a, b) => b[1].rrf - a[1].rrf).slice(0, rerankWidth);
  if (fused.length === 0) return [];

  const ids = fused.map(([id]) => id);
  const byId = be.hydrateDocs(ids);
  const best = sentences ? be.bestSentences(fused.flatMap(([id, s]) => { const d = byId.get(id); return d ? [{ id, text: d.text, passage: chunkText.get(id), keyword: s.d === null }] : []; }), matchTerms(query), qvec) : undefined;
  const cands = fused
    .filter(([id]) => byId.has(id))
    .map(([id, s]) => ({ ...byId.get(id)!, rrf: s.rrf, dense_rank: s.d, bm25_rank: s.b, passage: best?.get(id)?.window ?? chunkText.get(id), sentences: best?.get(id)?.sentences })) as Hit[];
  if (cands.length === 0) return [];

  if (sort !== "relevance") return sortByTime(cands, sort).slice(0, n);
  if (!doRerank) return cands.slice(0, n);

  const order = await encoder.rerank(query, cands.map((c) => c.passage ?? c.text));
  if (order && sentences) order.forEach((i, place) => { cands[i].rrf += 1 / (RRF_K + place + 1); });
  const final = !order ? cands : sentences ? cands.sort((a, b) => b.rrf - a.rrf) : order.map((i) => cands[i]).filter(Boolean);

  if (mark) {
    mark.push(Date.now());
    const [t0, tEmb, tRet, tRr] = mark;
    console.error(`[timing] embed+bm25 ${tEmb - t0}ms  retrieve ${tRet - tEmb}ms  ` +
      `rerank(${cands.length}) ${tRr - tRet}ms  total ${tRr - t0}ms`);
  }
  return final.slice(0, n);
}

export async function rerankDocs(
  be: Backend,
  query: string,
  ids: number[],
  gate?: (ids: number[]) => Set<number>,
  encoder: Encoder = searchEncoder,
): Promise<{ docs: DocRow[]; passages: Map<number, string>; reranked: boolean }> {
  const unique = [...new Set(ids)];
  const seen = gate ? gate(unique) : new Set(unique);
  const byId = be.hydrateDocs(unique.filter((id) => seen.has(id)));
  const docs = unique.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
  if (docs.length === 0) return { docs, passages: new Map(), reranked: true };
  const qvec = await encoder.embedQuery(query);
  const stored = be.docPassages(docs.map((d) => d.id));
  const passages = new Map(docs.map((d) => [d.id, nearest(stored.get(d.id) ?? [], qvec) ?? d.text]));
  const order = await encoder.rerank(query, docs.map((d) => passages.get(d.id)!));
  return order ? { docs: order.map((i) => docs[i]), passages, reranked: true } : { docs, passages, reranked: false };
}

function nearest(passages: Passage[], q: Float32Array): string | null {
  let best: Passage | undefined, bestDot = -Infinity;
  for (const p of passages) {
    if (!p.vec) continue;
    let s = 0;
    for (let i = 0; i < q.length; i++) s += q[i] * p.vec[i];
    if (s > bestDot) { bestDot = s; best = p; }
  }
  return (best ?? passages[0])?.text ?? null;
}

export function sortByTime(cands: Hit[], sort: SortOrder): Hit[] {
  const dir = sort === "recent" ? -1 : 1;
  return [...cands].sort((a, b) => {
    if (!a.ts || !b.ts) return a.ts ? -1 : b.ts ? 1 : b.rrf - a.rrf;
    return dir * (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0);
  });
}

export type WindowTurn = {
  id: number; role: string | null; ts: string | null;
  text: string; truncated: boolean; target: boolean;
};

export function zoom(
  be: Backend,
  id: number,
  opts: { before?: number; after?: number; neighborCap?: number; gate?: (ids: number[]) => Set<number> } = {},
): { target: WindowTurn; window: WindowTurn[]; moreBefore: number; moreAfter: number } | null {
  const before = opts.before ?? 4, after = opts.after ?? 4, cap = opts.neighborCap ?? 4000;
  const row = be.getDoc(id);
  if (!row || (opts.gate && !opts.gate([id]).has(id))) return null;

  const target: WindowTurn = { id: row.id, role: row.role, ts: row.ts, text: row.text, truncated: false, target: true };
  if (!row.session_id || !row.ts) return { target, window: [target], moreBefore: 0, moreAfter: 0 };

  const all = be.sessionSeq(row.path, row.session_id, row.kind === "tool");
  const ok = opts.gate?.(all.map((r) => r.id));
  const seq = ok ? all.filter((r) => ok.has(r.id)) : all;
  const pos = seq.findIndex((r) => r.id === row.id);
  if (pos === -1) return { target, window: [target], moreBefore: 0, moreAfter: 0 };
  const start = Math.max(0, pos - before), end = Math.min(seq.length, pos + after + 1);
  const slice = seq.slice(start, end);

  const window = slice.map((s) => {
    if (s.id === row.id) return target;
    const r = be.hydrateTurn(s.id)!;
    const over = r.text.length > cap;
    return { id: r.id, role: r.role, ts: r.ts, text: over ? r.text.slice(0, cap) + "…" : r.text, truncated: over, target: false } as WindowTurn;
  });
  return { target, window, moreBefore: start, moreAfter: seq.length - end };
}

