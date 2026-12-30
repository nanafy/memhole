import { placeRevision } from "./index-values.mjs";
import Database from "better-sqlite3";
import { ftsTable, type Database_ } from "./db.ts";
import { SPACED_UP_TO, spaced } from "./unspaced.ts";
import type { Filters } from "./backend.ts";
import { STRIDE as BYTES, differing } from "./bit-scan.ts";
import { chatKey, isHelperFile } from "./chat-key.ts";
import { EMBED } from "./models.ts";
import { LANES } from "./lanes.ts";
import { IN_CALL } from "./markers.mjs";
import { startedChats } from "./started.mjs";

const WORDS = BYTES / 4;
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

export const wordsOf = (bits: Uint8Array): Uint32Array => new Uint32Array(new Uint8Array(bits).buffer);

const TABLE = `
  CREATE TABLE IF NOT EXISTS sentences (
    rev      INTEGER PRIMARY KEY AUTOINCREMENT, -- never reused, so a reader's cache sees a replaced row
    chunk_id INTEGER NOT NULL UNIQUE,           -- the passage (chunks.id)
    bits     BLOB NOT NULL,                     -- ${BYTES} bytes a sentence, in sentenceSpans order
    own      BLOB                               -- the passage's own vector the same way, null while it waits or when one sentence is all of it
  );
  -- Whoever deletes a passage, an older memhole included, deletes its sentences with it.
  CREATE TRIGGER IF NOT EXISTS chunks_sentences AFTER DELETE ON chunks BEGIN DELETE FROM sentences WHERE chunk_id = OLD.id; END;
`;

const READY = "sentences_ready";
const NO_OWN = `own IS NULL AND length(bits) > ${BYTES}`;
const hasOwn = (db: Database_): boolean => db.prepare("SELECT 1 FROM pragma_table_info('sentences') WHERE name = 'own'").get() !== undefined;

export const sentencesReady = (db: Database_): boolean => db.prepare("SELECT 1 FROM meta WHERE key = ?").get(READY) !== undefined;

export function dropSentences(db: Database_): void {
  db.exec("DROP TRIGGER IF EXISTS chunks_sentences; DROP TABLE IF EXISTS sentences;");
  db.prepare("DELETE FROM meta WHERE key IN (?, ?)").run(READY, SPACED_UP_TO);
}

export function openSentences(db: Database_): void {
  db.transaction(() => {
    const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").pluck();
    if (has.get("sentences") && !has.get("chunks_sentences")) dropSentences(db);
    db.exec(TABLE);
    if (!hasOwn(db)) db.exec("ALTER TABLE sentences ADD COLUMN own BLOB");
    db.exec(`CREATE INDEX IF NOT EXISTS sentences_own ON sentences(chunk_id) WHERE ${NO_OWN}`);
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
  const put = db.prepare("INSERT OR REPLACE INTO sentences(chunk_id, bits, own) VALUES (?, ?, ?)");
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
        const whole = parts.length > 1 ? vec.get(r.id) as Buffer | undefined : undefined;
        put.run(r.id, Buffer.concat(parts), whole ? signsOf(whole) : null);
      }
    }).immediate();
    done += rows.length;
    log(`\r  embedded the sentences of ${done.toLocaleString()} of ${waiting.length.toLocaleString()} passages   `);
  }
  if (done === waiting.length && !sentencesReady(db)) db.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(READY);
  fillOwn(db, end);
  return done;
}

function fillOwn(db: Database_, end: number): void {
  const waiting = db.prepare(`SELECT chunk_id FROM sentences INDEXED BY sentences_own WHERE ${NO_OWN} ORDER BY chunk_id DESC LIMIT 1000`).pluck(), vec = db.prepare("SELECT embedding FROM vec WHERE rowid = ?").pluck();
  const put = db.prepare("INSERT OR REPLACE INTO sentences(chunk_id, bits, own) SELECT chunk_id, bits, ? FROM sentences WHERE chunk_id = ?");
  for (let ids = waiting.all() as number[]; ids.length && Date.now() < end; ids = waiting.all() as number[]) db.transaction(() => {
    for (const id of ids) { const v = vec.get(id) as Buffer | undefined; put.run(v ? signsOf(v) : Buffer.alloc(0), id); }
  }).immediate();
}

const BLOCK = 4096;
type Owner = { folder: number | null; chunk_id: number; project: string; source: string; agent: string };
type Said = { doc_id: number; session_id: string | null; path: string; role: string | null; ts: string | null; tool: string | null };
type Stored = Owner & Said & { bits: Uint8Array; own: Uint8Array | null };
export const OPENS = 1, PERSON = 2, SAID = 4;
export type Block = {
  mark: string; bits: Uint32Array; owner: Uint32Array; rows: Owner[];
  from: Uint32Array; own: Uint32Array; whole: Uint8Array; doc: Int32Array; chat: Int32Array; at: Float64Array; who: Uint8Array;
};
type Chats = { of: Map<string, number>; in: Map<string, number[]> };
type Cache = { places?: string; version: string; blocks: Map<number, Block>; late: Block; signs: Map<string, Uint8Array>; chats: Chats };
const caches = new WeakMap<Database_, Cache>();
const dateOf = (ts: string | null | undefined): number => (ts ? Date.parse(ts) : NaN);

function block(mark: string, rows: Stored[], chats: Chats): Block {
  const n = rows.length, bytes = new Uint8Array(rows.reduce((sum, r) => sum + r.bits.length, 0)), owner = new Uint32Array(bytes.length / BYTES), whole = new Uint8Array(n * BYTES), started = startedChats();
  const b: Block = { mark, bits: new Uint32Array(bytes.buffer), owner, rows: rows.map(({ chunk_id, project, source, agent, folder }) => ({ chunk_id, project, source, agent, folder })),
    from: new Uint32Array(n + 1), own: new Uint32Array(whole.buffer), whole: new Uint8Array(n), doc: new Int32Array(n), chat: new Int32Array(n), at: new Float64Array(n), who: new Uint8Array(n) };
  let at = 0;
  rows.forEach((r, i) => {
    bytes.set(r.bits, at); owner.fill(i, at / BYTES, (at += r.bits.length) / BYTES); b.from[i + 1] = at / BYTES;
    const own = r.own?.length === BYTES ? r.own : r.bits.length === BYTES ? r.bits : null;
    if (own) { whole.set(own, i * BYTES); b.whole[i] = 1; }
    const key = r.session_id ? chatKey(r.path, r.session_id) : `${r.doc_id}`;
    if (!chats.of.has(key)) { chats.of.set(key, chats.of.size); if (r.session_id) chats.in.set(r.session_id, [...(chats.in.get(r.session_id) ?? []), chats.of.get(key)!]); }
    b.doc[i] = r.doc_id; b.chat[i] = chats.of.get(key)!; b.at[i] = dateOf(r.ts);
    if (r.role === "user") b.who[i] = SAID | (r.tool === IN_CALL ? 0 : OPENS) | (isHelperFile(r.path) || started.has(r.session_id ?? "") ? 0 : PERSON);
  });
  return b;
}

export function passagesOf(db: Database_): Cache {
  const version = `${db.pragma("data_version", { simple: true })}:${db.prepare("SELECT total_changes()").pluck().get()}`;
  const held = caches.get(db);
  if (held?.version === version) return held;
  const cache = db.transaction(() => readCache(db, version, held))();
  caches.set(db, cache);
  return cache;
}

function readCache(db: Database_, version: string, held: Cache | undefined): Cache {
  const places = placeRevision(db);
  if (held?.places !== places) held = undefined;
  const folder = db.prepare("SELECT 1 FROM pragma_table_info('docs') WHERE name='folder'").get() ? "d.folder" : "NULL AS folder";
  const blocks = new Map<number, Block>(), chats = held?.chats ?? { of: new Map(), in: new Map() }, said = "c.doc_id, d.session_id, d.path, d.role, d.ts, d.tool, d.project, d.source, d.agent, " + folder;
  const marks = db.prepare(`SELECT chunk_id / ${BLOCK} AS b, count(*) || ':' || sum(rev) AS mark FROM sentences GROUP BY b`).all() as { b: number; mark: string }[];
  const load = db.prepare(`SELECT s.chunk_id, s.bits, ${hasOwn(db) ? "s.own" : "NULL AS own"}, ${said} FROM sentences s JOIN chunks c ON c.id = s.chunk_id JOIN docs d ON d.id = c.doc_id
    WHERE s.chunk_id >= ? AND s.chunk_id < ? ORDER BY s.chunk_id`);
  for (const { b, mark } of marks) {
    const old = held?.blocks.get(b);
    blocks.set(b, old?.mark === mark ? old : block(mark, load.all(b * BLOCK, (b + 1) * BLOCK) as Stored[], chats));
  }
  const notes = new Map(db.prepare("SELECT id, ts FROM docs WHERE source = 'memory'").raw().all() as [number, string | null][]);
  for (const b of blocks.values()) b.rows.forEach((r, i) => { if (r.source === "memory") b.at[i] = dateOf(notes.get(b.doc[i])); });
  const vec = db.prepare("SELECT embedding FROM vec WHERE rowid = ?").pluck(), signs = new Map<string, Uint8Array>();
  const waiting = db.prepare(`SELECT c.id AS chunk_id, ${said} ${WAITING}`).all() as (Owner & Said)[];
  const late = waiting.flatMap((r) => {
    const key = `${r.doc_id}:${r.chunk_id}`, stored = held?.signs.get(key) ?? vec.get(r.chunk_id) as Uint8Array | undefined;
    if (!stored) return [];
    const bits = stored.length === BYTES ? stored : signsOf(stored as Buffer);
    signs.set(key, bits);
    return [{ ...r, bits, own: null }];
  });
  return { places, version, blocks, late: block("", late, chats), signs, chats };
}

export function docsOf(db: Database_, sessions: Map<string, [from: number, to: number][] | null>): number[] {
  if (!sessions.size) return [];
  const { blocks, late, chats } = passagesOf(db), times: ([number, number][] | null | undefined)[] = new Array(chats.of.size), out = new Set<number>();
  for (const [s, t] of sessions) for (const c of chats.in.get(s) ?? []) times[c] = t;
  for (const { chat, at, doc } of [...blocks.values(), late]) for (let i = 0; i < chat.length; i++) {
    const t = times[chat[i]];
    if (t === null || t?.some(([from, to]) => !(at[i] < from || at[i] > to))) out.add(doc[i]);
  }
  return [...out];
}

export function scorer(qvec: Float32Array): (bits: Uint32Array, row: number) => number {
  const table = new Float32Array(BYTES * 256);
  for (let b = 0; b < BYTES; b++) for (let v = 0; v < 256; v++) {
    let s = 0;
    for (let i = 0; i < 8; i++) { const x = qvec[b * 8 + i] ?? 0; s += v & (1 << i) ? x : -x; }
    table[b * 256 + v] = s;
  }
  return (bits, row) => {
    let s = 0;
    for (let w = 0, b = 0, o = row * WORDS; w < WORDS; w++, b += 1024) {
      const x = bits[o + w];
      s += table[b + (x & 255)] + table[b + 256 + ((x >>> 8) & 255)] + table[b + 512 + ((x >>> 16) & 255)] + table[b + 768 + (x >>> 24)];
    }
    return s;
  };
}

export function keptRows(blocks: Block[], f: Filters): Uint8Array[] {
  const places = f.gate?.folders;
  const projects = f.projectKeys?.length ? new Set(f.projectKeys) : null, excluded = f.excludeProjects?.length ? new Set(f.excludeProjects) : null;
  const dated = !!(f.since || f.until), since = f.since ? Date.parse(f.since) : -Infinity, until = f.until ? Date.parse(f.until) : Infinity, all = !(places || projects || excluded || f.source || f.agent || dated);
  return blocks.map(({ rows, at }) => {
    const keep = new Uint8Array(rows.length).fill(1);
    if (!all) rows.forEach((r, i) => { keep[i] = +((!places || places.admits(r.project, r.folder)) && (!dated || (at[i] >= since && at[i] < until)) && (!projects || projects.has(r.project)) && !excluded?.has(r.project) && (!f.source || r.source === f.source) && (!f.agent || r.agent === f.agent)); });
    return keep;
  });
}

export function nearest(parts: { bits: Uint32Array; owner: Uint32Array; keep: Uint8Array }[], qvec: Float32Array, want: number): Map<number, number>[] {
  const q = signBits(qvec), seen = new Uint32Array(EMBED.dim + 1);
  const far = parts.map(({ bits, owner, keep }) => {
    if (!keep.includes(1)) return null;
    const out = differing(bits, q);
    for (let r = 0; r < out.length; r++) if (keep[owner[r]]) seen[out[r]]++; else out[r] = 0xffff;
    return out;
  });
  let bar = 0;
  for (let n = 0; bar <= EMBED.dim && n < want; bar++) n += seen[bar];
  const score = scorer(qvec);
  return parts.map(({ bits, owner }, i) => {
    const best = new Map<number, number>(), apart = far[i];
    if (apart) for (let r = 0; r < owner.length; r++) {
      if (apart[r] >= bar) continue;
      const s = score(bits, r);
      if (s > (best.get(owner[r]) ?? -Infinity)) best.set(owner[r], s);
    }
    return best;
  });
}

export const SHORTLIST = 4000;

export function sentenceKnn(db: Database_, qvec: Float32Array, k: number, f: Filters): number[] {
  const { blocks, late } = passagesOf(db), all = [...blocks.values(), late], keep = keptRows(all, f);
  const best = nearest(all.map((b, i) => ({ bits: b.bits, owner: b.owner, keep: keep[i] })), qvec, SHORTLIST);
  return best.flatMap((m, i) => [...m].map(([row, s]) => [all[i].rows[row].chunk_id, s])).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, k).map(([cid]) => cid);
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

export function bestSentences(db: Database_, messages: Found[], terms: string[], qvec: Float32Array): Best {
  const read = db.prepare("SELECT c.text, s.bits FROM chunks c JOIN sentences s ON s.chunk_id = c.id WHERE c.doc_id = ?"), score = scorer(qvec);
  type Sentence = { words: number; near: number; passage: string; span: [number, number]; at: number };
  const found = new Map<number, Sentence[]>(), said: Sentence[] = [];
  for (const m of messages) {
    const rows = read.all(m.id) as { text: string; bits: Buffer }[], all: Sentence[] = [];
    if (!rows.some((r) => r.text === m.passage)) continue;
    for (const { text, bits } of rows) {
      const at = m.text.indexOf(text);
      if (at < 0) continue;
      const all32 = wordsOf(bits), here = sentenceSpans(text).map((span, i) => ({ words: 0, near: score(all32, i), passage: text, span, at }));
      all.push(...here);
      if (m.keyword && text === m.passage) said.push(...here);
    }
    if (all.length) found.set(m.id, all);
  }
  if (said.length) {
    const mem = new Database(":memory:");
    mem.exec(ftsTable("said"));
    const add = mem.prepare("INSERT INTO said(rowid, text) VALUES (?, ?)");
    mem.transaction(() => said.forEach((s, i) => add.run(BigInt(i), spaced(s.passage.slice(...s.span)))))();
    const holds = mem.prepare("SELECT rowid FROM said WHERE said MATCH ?").pluck(), all = db.prepare("SELECT max(id) FROM chunks").pluck().get() as number;
    const passages = db.prepare("SELECT count(*) FROM fts WHERE fts MATCH ?").pluck();
    for (const w of new Set(terms.map((x) => x.toLowerCase()))) {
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
