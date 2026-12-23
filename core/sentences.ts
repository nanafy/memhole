import Database from "better-sqlite3";
import { ftsTable, type Database_ } from "./db.ts";
import type { Filters } from "./backend.ts";
import { chunksInWindow } from "./dense-fast.ts";
import { EMBED } from "./models.ts";
import { LANES } from "./lanes.ts";

const WORDS = Math.ceil(EMBED.dim / 96) * 3, BYTES = WORDS * 4;
const MIN = 25, MAX = 400;
const END = /(?<=[.!?])\s+|(?<=[。！？])|\n+/g;

export function sentenceSpans(text: string): [number, number][] {
  const out: [number, number][] = [];
  let start = 0;
  const close = (end: number, next: number) => {
    while (end - start > MAX) {
      const space = text.lastIndexOf(" ", start + MAX - 1), cut = space > start + MAX / 2 ? space : start + MAX;
      out.push([start, cut]); start = cut;
    }
    if (text.slice(start, end).trim()) out.push([start, end]);
    start = next;
  };
  for (const m of text.matchAll(END)) if (m.index - start >= MIN) close(m.index, m.index + m[0].length);
  close(text.length, text.length);
  return out;
}

export function signBits(vec: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(BYTES);
  for (let i = 0; i < EMBED.dim; i++) if (vec[i] > 0) out[i >> 3] |= 1 << (i & 7);
  return out;
}

const TABLE = `
  CREATE TABLE IF NOT EXISTS sentences (
    rev      INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused, so a reader's cache sees a replaced row
    chunk_id INTEGER NOT NULL UNIQUE,           -- the passage (chunks.id)
    bits     BLOB NOT NULL                      -- ${BYTES} bytes a sentence, in sentenceSpans order
  );
  -- Whoever deletes a passage, an older memhole included, deletes its sentences with it.
  CREATE TRIGGER IF NOT EXISTS chunks_sentences AFTER DELETE ON chunks BEGIN DELETE FROM sentences WHERE chunk_id = OLD.id; END;
`;

const READY = "sentences_ready";

export const sentencesReady = (db: Database_): boolean => db.prepare("SELECT 1 FROM meta WHERE key = ?").get(READY) !== undefined;

export function dropSentences(db: Database_): void {
  db.exec("DROP TRIGGER IF EXISTS chunks_sentences; DROP TABLE IF EXISTS sentences;");
  db.prepare("DELETE FROM meta WHERE key = ?").run(READY);
}

export function openSentences(db: Database_): void {
  db.transaction(() => {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").pluck();
    if (has.get("sentences") && !has.get("chunks_sentences")) dropSentences(db);
    db.exec(TABLE);
  }).immediate();
}

const OTHER_LANES = Object.keys(LANES).map((s) => `'${s}'`).join(", ");
const WAITING = `FROM chunks c INDEXED BY chunks_doc LEFT JOIN sentences s ON s.chunk_id = c.id JOIN docs d ON d.id = c.doc_id
  WHERE s.chunk_id IS NULL AND d.source NOT IN (${OTHER_LANES})`;
const BATCH = 25;
const PER_PASSAGE = 8;

const signsOf = (stored: Buffer): Uint8Array => signBits(new Float32Array(new Uint8Array(stored).buffer));

export async function fillSentences(db: Database_, embed: (texts: string[], job: number) => Promise<number[][]>, budgetMs: number, log: (s: string) => void): Promise<number> {
  const waiting = db.prepare(`SELECT c.id ${WAITING} ORDER BY c.id DESC`).pluck().all() as number[];
  const read = db.prepare("SELECT text FROM chunks WHERE id = ?").pluck(), vec = db.prepare("SELECT embedding FROM vec WHERE rowid = ?").pluck();
  const put = db.prepare("INSERT OR REPLACE INTO sentences(chunk_id, bits) VALUES (?, ?)");
  const end = Date.now() + budgetMs;
  let done = 0;
  for (let i = 0; i < waiting.length && (i === 0 || Date.now() < end); i += BATCH) {
    const rows = waiting.slice(i, i + BATCH).map((id) => {
      const text = read.get(id) as string, spans = sentenceSpans(text);
      const own = spans.length === 1 && spans[0][0] === 0 && spans[0][1] === text.length ? vec.get(id) as Buffer | undefined : undefined;
      return { id, own, texts: spans.map(([a, b]) => text.slice(a, b)) };
    });
    const place = new Map<string, number>();
    for (const r of rows) if (!r.own) for (const t of r.texts) if (!place.has(t)) place.set(t, place.size);
    const vecs = place.size ? (await embed([...place.keys()], (waiting.length - i) * PER_PASSAGE)).map(signBits) : [];
    db.transaction(() => {
      for (const r of rows) {
        const parts = r.own ? [signsOf(r.own)] : r.texts.map((t) => vecs[place.get(t)!]);
        put.run(r.id, Buffer.concat(parts));
      }
    }).immediate();
    done += rows.length;
    log(`\r  embedded the sentences of ${done.toLocaleString()} of ${waiting.length.toLocaleString()} passages   `);
  }
  if (done === waiting.length && !sentencesReady(db)) db.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(READY);
  return done;
}

const BLOCK = 4096;
type Owner = { chunk_id: number; project: string; source: string; agent: string };
type Block = { mark: string; bits: Uint32Array; owner: Uint32Array; rows: Owner[] };
type Cache = { version: string; blocks: Map<number, Block>; late: Block; signs: Map<string, Uint8Array> };
const caches = new WeakMap<Database_, Cache>();

function block(mark: string, rows: (Owner & { bits: Uint8Array })[]): Block {
  const bytes = new Uint8Array(rows.reduce((n, r) => n + r.bits.length, 0)), owner = new Uint32Array(bytes.length / BYTES);
  let at = 0;
  rows.forEach((r, i) => { bytes.set(r.bits, at); owner.fill(i, at / BYTES, (at += r.bits.length) / BYTES); });
  return { mark, bits: new Uint32Array(bytes.buffer), owner, rows: rows.map(({ chunk_id, project, source, agent }) => ({ chunk_id, project, source, agent })) };
}

function blocksOf(db: Database_): Block[] {
  const version = `${db.pragma("data_version", { simple: true })}:${db.prepare("SELECT total_changes()").pluck().get()}`;
  const held = caches.get(db);
  if (held?.version === version) return [...held.blocks.values(), held.late];
  const cache = db.transaction(() => readCache(db, version, held))();
  caches.set(db, cache);
  return [...cache.blocks.values(), cache.late];
}

function readCache(db: Database_, version: string, held: Cache | undefined): Cache {
  const blocks = new Map<number, Block>();
  const marks = db.prepare(`SELECT chunk_id / ${BLOCK} AS b, count(*) || ':' || sum(rev) AS mark FROM sentences GROUP BY b`).all() as { b: number; mark: string }[];
  const load = db.prepare(`SELECT s.chunk_id, s.bits, d.project, d.source, d.agent FROM sentences s JOIN chunks c ON c.id = s.chunk_id JOIN docs d ON d.id = c.doc_id
    WHERE s.chunk_id >= ? AND s.chunk_id < ? ORDER BY s.chunk_id`);
  for (const { b, mark } of marks) {
    const old = held?.blocks.get(b);
    blocks.set(b, old?.mark === mark ? old : block(mark, load.all(b * BLOCK, (b + 1) * BLOCK) as (Owner & { bits: Buffer })[]));
  }
  const vec = db.prepare("SELECT embedding FROM vec WHERE rowid = ?").pluck(), signs = new Map<string, Uint8Array>();
  const waiting = db.prepare(`SELECT c.id AS chunk_id, c.doc_id, d.project, d.source, d.agent ${WAITING}`).all() as (Owner & { doc_id: number })[];
  const late = waiting.flatMap((r) => {
    const key = `${r.doc_id}:${r.chunk_id}`, stored = held?.signs.get(key) ?? vec.get(r.chunk_id) as Uint8Array | undefined;
    if (!stored) return [];
    const bits = stored.length === BYTES ? stored : signsOf(stored as Buffer);
    signs.set(key, bits);
    return [{ ...r, bits }];
  });
  return { version, blocks, late: block("", late), signs };
}

function scorer(qvec: Float32Array): (bytes: Uint8Array, at: number) => number {
  const table = new Float32Array(BYTES * 256);
  for (let b = 0; b < BYTES; b++) for (let v = 0; v < 256; v++) {
    let s = 0;
    for (let i = 0; i < 8; i++) { const x = qvec[b * 8 + i] ?? 0; s += v & (1 << i) ? x : -x; }
    table[b * 256 + v] = s;
  }
  return (bytes, at) => { let s = 0; for (let b = 0; b < BYTES; b++) s += table[b * 256 + bytes[at + b]]; return s; };
}

const SHORTLIST = 4000;

export function sentenceKnn(db: Database_, qvec: Float32Array, k: number, f: Filters): number[] {
  const q = new Uint32Array(signBits(qvec).buffer), blocks = blocksOf(db);
  const projects = f.projectKeys?.length ? new Set(f.projectKeys) : null, excluded = f.excludeProjects?.length ? new Set(f.excludeProjects) : null;
  const inWindow = f.since || f.until ? chunksInWindow(db, f) : null;
  const seen = new Uint32Array(EMBED.dim + 1);
  const far = blocks.map((e) => {
    const keep = e.rows.map((r) => (!projects || projects.has(r.project)) && !excluded?.has(r.project) && (!f.source || r.source === f.source)
      && (!f.agent || r.agent === f.agent) && (!inWindow || inWindow.has(r.chunk_id)));
    const { bits, owner } = e, out = new Uint16Array(owner.length).fill(0xffff);
    for (let r = 0, o = 0; r < owner.length; r++, o += WORDS) {
      if (!keep[owner[r]]) continue;
      let d = 0;
      for (let w = 0; w < WORDS; w += 3) {
        let a = bits[o + w] ^ q[w], b = bits[o + w + 1] ^ q[w + 1], c = bits[o + w + 2] ^ q[w + 2];
        a -= (a >>> 1) & 0x55555555; b -= (b >>> 1) & 0x55555555; c -= (c >>> 1) & 0x55555555;
        a = (a & 0x33333333) + ((a >>> 2) & 0x33333333); b = (b & 0x33333333) + ((b >>> 2) & 0x33333333); c = (c & 0x33333333) + ((c >>> 2) & 0x33333333);
        d += Math.imul(((a + (a >>> 4)) & 0x0f0f0f0f) + ((b + (b >>> 4)) & 0x0f0f0f0f) + ((c + (c >>> 4)) & 0x0f0f0f0f), 0x01010101) >>> 24;
      }
      out[r] = d; seen[d]++;
    }
    return out;
  });
  let bar = 0;
  for (let n = 0; bar <= EMBED.dim && n < SHORTLIST; bar++) n += seen[bar];
  const score = scorer(qvec), best = new Map<number, number>();
  blocks.forEach((e, i) => {
    const bytes = new Uint8Array(e.bits.buffer);
    for (let r = 0; r < e.owner.length; r++) {
      if (far[i][r] >= bar) continue;
      const cid = e.rows[e.owner[r]].chunk_id, s = score(bytes, r * BYTES);
      if (s > (best.get(cid) ?? -Infinity)) best.set(cid, s);
    }
  });
  return [...best].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k).map(([cid]) => cid);
}

export const WINDOW = 400;
export function around(text: string, [a, b]: [number, number]): string {
  const size = Math.max(WINDOW, b - a);
  let from = Math.max(0, Math.min(a - ((size - (b - a)) >> 1), text.length - size)), to = Math.min(text.length, from + size);
  while (from > 0 && from < a && !/\s/.test(text[from - 1])) from++;
  while (to < text.length && to > b && !/\s/.test(text[to])) to--;
  return text.slice(from, to);
}

type Found = { id: number; text: string; passage: string | undefined; keyword: boolean };
type Best = Map<number, { window: string; sentences: [number, number][] }>;

export function bestSentences(db: Database_, messages: Found[], words: string[], qvec: Float32Array): Best {
  const read = db.prepare("SELECT c.text, s.bits FROM chunks c JOIN sentences s ON s.chunk_id = c.id WHERE c.doc_id = ?"), score = scorer(qvec);
  type Sentence = { words: number; near: number; passage: string; span: [number, number]; at: number };
  const found = new Map<number, Sentence[]>(), said: Sentence[] = [];
  for (const m of messages) {
    const rows = read.all(m.id) as { text: string; bits: Buffer }[], all: Sentence[] = [];
    if (!rows.some((r) => r.text === m.passage)) continue;
    for (const { text, bits } of rows) {
      const at = m.text.indexOf(text);
      if (at < 0) continue;
      const here = sentenceSpans(text).map((span, i) => ({ words: 0, near: score(bits, i * BYTES), passage: text, span, at }));
      all.push(...here);
      if (m.keyword && text === m.passage) said.push(...here);
    }
    if (all.length) found.set(m.id, all);
  }
  if (said.length) {
    const mem = new Database(":memory:");
    mem.exec(ftsTable("said"));
    const add = mem.prepare("INSERT INTO said(rowid, text) VALUES (?, ?)");
    mem.transaction(() => said.forEach((s, i) => add.run(BigInt(i), s.passage.slice(...s.span))))();
    const holds = mem.prepare("SELECT rowid FROM said WHERE said MATCH ?").pluck(), all = db.prepare("SELECT max(id) FROM chunks").pluck().get() as number;
    const passages = db.prepare("SELECT count(*) FROM fts WHERE fts MATCH ?").pluck();
    for (const w of new Set(words.map((x) => `"${x.toLowerCase()}"`))) {
      const weight = Math.log(1 + all / Math.max(1, passages.get(w) as number));
      for (const i of holds.all(w) as number[]) said[i].words += weight;
    }
    mem.close();
  }
  return new Map([...found].map(([id, all]) => {
    all.sort((a, b) => b.words - a.words || b.near - a.near);
    return [id, { window: around(all[0].passage, all[0].span), sentences: all.map(({ span: [a, b], at }) => [at + a, at + b] as [number, number]) }];
  }));
}
