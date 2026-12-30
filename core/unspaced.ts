import type { Database_ } from "./db.ts";
import { laneOf } from "./lanes.ts";

const LETTER = "(?=[\\p{L}\\p{N}])[\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}]\\p{M}*";
const LETTERS = new RegExp(LETTER, "gu"), RUNS = new RegExp(`(?:${LETTER})+`, "gu"), ANY = new RegExp(LETTER, "u");

export const spaced = (text: string): string => ANY.test(text) ? text.replace(LETTERS, " $& ") : text;

const EDGES = new RegExp(`^(?:${LETTER})+|(?:${LETTER})+$`, "gu");
export const bareName = (name: string): string => name.replace(EDGES, "");

export function matchTerms(query: string): string[] {
  return (query.match(/[\p{L}\p{N}\p{M}_]+/gu) ?? []).flatMap((word) => {
    if (!ANY.test(word)) return [`"${word}"`];
    const out: string[] = [];
    let at = 0;
    const plain = (to: number) => { if (to > at) out.push(`"${word.slice(at, to)}"`); };
    for (const run of word.matchAll(RUNS)) {
      plain(run.index);
      const letters = run[0].match(LETTERS)!;
      if (letters.length === 1) out.push(`"${letters[0]}"`);
      for (let i = 1; i < letters.length; i++) out.push(`"${letters[i - 1]} ${letters[i]}"`);
      at = run.index + run[0].length;
    }
    plain(word.length);
    return out;
  });
}

export const SPACED_UP_TO = "keywords_spaced";
const FOLLOW = `CREATE TRIGGER IF NOT EXISTS chunks_spaced AFTER DELETE ON chunks BEGIN
  UPDATE meta SET value = min(CAST(value AS INTEGER), ifnull((SELECT max(id) FROM chunks), 0)) WHERE key = '${SPACED_UP_TO}'; END`;

export function markSpaced(db: Database_, top: number | bigint = (db.prepare("SELECT max(id) FROM chunks").pluck().get() as number | bigint | null) ?? 0): void {
  db.exec(FOLLOW);
  db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)").run(SPACED_UP_TO, String(top));
}

export function storeSpaced(db: Database_, fts: string, ids: Iterable<number | bigint>): number {
  const text = db.prepare("SELECT text FROM chunks WHERE id = ?").pluck(), put = db.prepare(`INSERT INTO ${fts}(rowid, text) VALUES (?, ?)`);
  let stored = 0;
  for (const id of ids) {
    const passage = text.get(id) as string | undefined;
    if (passage !== undefined) stored += put.run(BigInt(id), spaced(passage)).changes;
  }
  return stored;
}

export function respaceKeywords(db: Database_, log: (s: string) => void): number {
  const from = db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(SPACED_UP_TO) as string | undefined;
  const top = db.prepare("SELECT max(id) FROM chunks").pluck().get() as number ?? 0, t0 = Date.now(), ids: number[] = [];
  if (Number(from) === top) return 0;
  const since = db.prepare("SELECT id, text FROM chunks WHERE id > ? AND id <= ?").iterate(Number(from ?? 0), top) as Iterable<{ id: number; text: string }>;
  for (const r of since) if (ANY.test(r.text)) ids.push(r.id);
  const read = db.prepare("SELECT c.text, d.source FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE c.id = ?");
  db.transaction(() => {
    for (const id of ids) {
      const r = read.get(id) as { text: string; source: string } | undefined;
      if (!r) continue;
      const { fts } = laneOf(r.source);
      db.prepare(`DELETE FROM ${fts} WHERE rowid = ?`).run(id);
      db.prepare(`INSERT INTO ${fts}(rowid, text) VALUES (?, ?)`).run(BigInt(id), spaced(r.text));
    }
    markSpaced(db, top);
  }).immediate();
  if (ids.length && !from) log(`keyword search: ${ids.length.toLocaleString("en-US")} passages in scripts without spaces stored again in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
  return ids.length;
}
