import type Database from "better-sqlite3";

export { embedQuery } from "../core/search.ts";

export const NEEDLE_CHARS = 220;
export const PER_BUCKET = 25;
export const NEEDLE_SEED = 20260731;

export const BUCKETS: { name: string; from: number; to: number }[] = [
  { name: "0-4k    (inside embed window)", from: 400, to: 4000 },
  { name: "4-8k    (past window)", from: 4000, to: 8000 },
  { name: "8-16k   (past window)", from: 8000, to: 16000 },
  { name: "16k+    (past window)", from: 16000, to: 60000 },
];

export function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function usableSpan(s: string): boolean {
  const words = s.match(/[\p{L}][\p{L}'-]{2,}/gu) ?? [];
  if (words.length < 15) return false;
  const alpha = (s.match(/[\p{L}]/gu) ?? []).length;
  return alpha / s.length > 0.55 && new Set(words.map((w) => w.toLowerCase())).size >= 12;
}

export type Needle = { docId: number; span: string };

export function bucketNeedles(
  db: Database.Database,
  bucket: { from: number; to: number },
  rand: () => number,
): Needle[] {
  const hasKind = (db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).some((c) => c.name === "kind");
  const cands = db
    .prepare(`SELECT id, text FROM docs WHERE LENGTH(text) >= ?${hasKind ? " AND kind = 'conversation'" : ""} ORDER BY id LIMIT 400`)
    .all(bucket.to + NEEDLE_CHARS) as { id: number; text: string }[];
  const shuffled = cands.map((c) => ({ c, r: rand() })).sort((x, y) => x.r - y.r).map((x) => x.c);

  const out: Needle[] = [];
  for (const doc of shuffled) {
    if (out.length >= PER_BUCKET) break;
    const off = Math.floor(bucket.from + rand() * Math.max(1, bucket.to - bucket.from - NEEDLE_CHARS));
    const span = doc.text.slice(off, off + NEEDLE_CHARS).replace(/\s+/g, " ").trim();
    if (!usableSpan(span)) continue;
    out.push({ docId: doc.id, span });
  }
  return out;
}
