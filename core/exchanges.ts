import type { Database_ } from "./db.ts";
import type { Filters } from "./backend.ts";
import { EMBED } from "./models.ts";
import { OPENS, PERSON, SAID, SHORTLIST, keptRows, nearest, passagesOf, scorer, type Block } from "./sentences.ts";
import { bareName, matchTerms, spaced } from "./unspaced.ts";

type Weights = { near: number; own: number; words: number; chat: number; chatWords: number; before: number; beforeWords: number };
const WORK: Weights = { near: 0.7, own: 0.18, words: 0.57, chat: 12, chatWords: 2.1, before: 0.71, beforeWords: 1.1 };
const MINE: Weights = { near: 0.32, own: 0.68, words: 0.38, chat: 9.6, chatWords: 0, before: 0, beforeWords: 0 };
const DAY = 2;
const EN = new Set("i me my mine myself".split(" "));
const ME = new Set("yo mi mis conmigo eu meu meus minha minhas comigo je moi mes ich mich mir mein meine meinem meinen meiner meines miei ik mij mijn я меня мне мой моя моё мое мои моего моей моих".split(" "));
const ME_UNSPACED = /我(?![们們])|私(?![たち達])|僕|俺|(?<!\p{L})(?:나|내|저|제)(?:는|가|를|의|에게)?(?!\p{L})/u;
const ASKS = new Set("show tell give remind help let get find send teach".split(" ")), NUMBERED = new Set("phase type part war class chapter volume act stage tier section".split(" "));
export const aboutMe = (query: string): boolean => ME_UNSPACED.test(query) || meIn(query).length > 0;
function meIn(query: string): string[] {
  const words = query.match(/[\p{L}\p{N}_]+(?:[/.-][\p{L}\p{N}_]+)*/gu) ?? [];
  return words.map((w) => w.toLowerCase()).filter((word, i, all) => {
    const w = words[i], before = all[i - 1] ?? "";
    return (EN.has(word) || (ME.has(word) && (i === 0 || w === word))) && (w.length === 1 || w !== w.toUpperCase() || word === "my") && !(word === "me" && ASKS.has(before)) && !(word === "i" && NUMBERED.has(before));
  });
}

const TOLD = /\b(?:you(?: had| have|['’]d|['’]ve)? (?:told|said|suggested|recommended|mentioned|gave|given|provided|listed|wrote|written|advised|explained)|(?:were you|you were) (?:telling|saying|suggesting|recommending|explaining)|our (?:previous|earlier|last|prior)|your (?:answer|response|advice|suggestion|recommendation)|did you|you say|remind me(?!.*\b(?:i|my|mine|myself)\b))\b/i;
export const answeredByMe = (query: string): boolean => { const me = meIn(query); return me.some((w) => w !== "me") && me.every((w) => EN.has(w)) && !ME_UNSPACED.test(query) && !TOLD.test(query); };

const POOL = 150, PLACES = 100;
const K1 = 1.2, B = 0.75;
const common = (n: number, all: number) => n > Math.max(all / 4, 5);
const NAME = /(?<![\p{L}\p{N}\p{M}_])[\p{L}\p{N}\p{M}_]+(?:[./:\\@#+-]+[\p{L}\p{N}\p{M}_]+)+/gu;
const PLAIN = /^(?:[\p{L}\p{M}]+(?:[-/][\p{L}\p{M}]+)+|\p{L}(?:\.\p{L})+)$/u, INNER_CAPITAL = /\p{Ll}\p{Lu}/u;
const namesIn = (query: string) => (query.match(NAME) ?? []).map((name) => bareName(name).match(NAME)?.[0] ?? name).filter((name) => !PLAIN.test(name) || INNER_CAPITAL.test(name));
const NAMED = 3, FEW = 6, FEW_OF = 400;
const UNIT = 1 / Math.sqrt(EMBED.dim);

type Threads = {
  blocks: Block[]; base: number[]; rows: number;
  rowOf: Int32Array;
  order: Int32Array; start: Int32Array;
  exchange: Int32Array; chat: Int32Array; doc: Int32Array; at: Float64Array; who: Uint8Array; sentences: Uint16Array;
  chatOf: Int32Array; chats: number;
  copies: number[][][];
};
const built = new WeakMap<object, Threads>();

function threadsOf(db: Database_): Threads {
  const held = passagesOf(db), done = built.get(held);
  if (done) return done;
  const blocks = [...held.blocks.values(), held.late], base: number[] = [], chats = held.chats.of.size;
  let rows = 0, top = 0;
  for (const b of blocks) { base.push(rows); rows += b.rows.length; for (const r of b.rows) if (r.chunk_id > top) top = r.chunk_id; }
  const rowOf = new Int32Array(top + 1).fill(-1), chat = new Int32Array(rows), doc = new Int32Array(rows), at = new Float64Array(rows), who = new Uint8Array(rows), sentences = new Uint16Array(rows);
  blocks.forEach((b, i) => {
    chat.set(b.chat, base[i]); doc.set(b.doc, base[i]); at.set(b.at, base[i]); who.set(b.who, base[i]);
    b.rows.forEach((r, j) => { rowOf[r.chunk_id] = base[i] + j; sentences[base[i] + j] = b.from[j + 1] - b.from[j]; });
  });
  const place = new Int32Array(chats + 1), order = new Int32Array(rows);
  for (let r = 0; r < rows; r++) place[chat[r] + 1]++;
  for (let c = 0; c < chats; c++) place[c + 1] += place[c];
  const next = place.slice();
  for (let r = 0; r < rows; r++) order[next[chat[r]]++] = r;
  const said = (x: number, y: number) => at[x] - at[y] || doc[x] - doc[y] || x - y;
  for (let c = 0; c < chats; c++) for (let i = place[c] + 1; i < place[c + 1]; i++) if (said(order[i - 1], order[i]) > 0) { order.subarray(place[c], place[c + 1]).sort(said); break; }
  const exchange = new Int32Array(rows), start = new Int32Array(rows + 1), chatOf = new Int32Array(rows);
  let e = -1;
  for (let i = 0; i < rows; i++) {
    const r = order[i], before = i ? order[i - 1] : -1;
    if (before < 0 || chat[before] !== chat[r] || (who[r] & OPENS && doc[before] !== doc[r])) { start[++e] = i; chatOf[e] = chat[r]; }
    exchange[r] = e;
  }
  const count = e + 1;
  start[count] = rows;
  const t: Threads = { blocks, base, rows, rowOf, order, start: start.slice(0, count + 1), exchange, chat, doc, at, who, sentences, chatOf: chatOf.slice(0, count), chats, copies: copiesIn(db, doc) };
  built.set(held, t);
  return t;
}

function copiesIn(db: Database_, doc: Int32Array): number[][][] {
  const byHash = new Map<string, number[]>();
  for (const [id, hash] of db.prepare("SELECT id, hash FROM docs WHERE source = 'memory'").raw().all() as [number, string][]) byHash.set(hash, [...(byHash.get(hash) ?? []), id]);
  const twice = [...byHash.values()].filter((ids) => ids.length > 1);
  if (!twice.length || !db.prepare("SELECT 1 FROM pragma_table_info('docs') WHERE name = 'machine'").get()) return [];
  const pulled = db.prepare("SELECT machine IS NOT NULL FROM docs WHERE id = ?").pluck(), rows = new Map(twice.flat().map((id) => [id, [] as number[]]));
  doc.forEach((id, r) => rows.get(id)?.push(r));
  return twice.map((ids) => ids.sort((a, b) => (pulled.get(a) as number) - (pulled.get(b) as number)).map((id) => rows.get(id)!));
}

function keptIn(t: Threads, f: Filters): Uint8Array {
  const keep = new Uint8Array(t.rows), hidden = new Set(f.gate?.hidden(true));
  keptRows(t.blocks, f).forEach((k, i) => keep.set(k, t.base[i]));
  if (hidden.size) for (let r = 0; r < t.rows; r++) if (hidden.has(t.doc[r])) keep[r] = 0;
  for (const copies of t.copies) {
    const shown = copies.find((rows) => rows.some((r) => keep[r]));
    for (const rows of copies) if (rows !== shown) for (const r of rows) keep[r] = 0;
  }
  return keep;
}

const skipped = new WeakMap<Block, { keep: Uint8Array; words: Map<string, number> }[]>();

type Lists = { words: Map<string, Int32Array>; names: Map<string, Int32Array> };
function wordLists(db: Database_, query: string, t: Threads, keep: Uint8Array): Lists {
  const counts = t.blocks.map((block, i) => {
    const rows = keep.subarray(t.base[i], t.base[i + 1]);
    const recent = skipped.get(block) ?? [], hit = recent.findIndex((s) => !Buffer.compare(s.keep, rows));
    const scope = hit < 0 ? { keep: rows.slice(), words: new Map<string, number>() } : recent.splice(hit, 1)[0];
    recent.unshift(scope);
    if (recent.length > 8) recent.pop();
    skipped.set(block, recent);
    if (scope.words.size > 5000) scope.words.clear();
    return scope.words;
  });
  const hold = db.prepare("SELECT rowid FROM fts WHERE fts MATCH ? AND rowid >= ?").pluck();
  let size = 0;
  for (const k of keep) size += k;
  const from = t.rowOf.findIndex((r) => r >= 0 && !!keep[r]);
  const read = (terms: string[]) => {
    const out = new Map<string, Int32Array>();
    for (const term of new Set(terms.map((w) => w.toLowerCase()))) {
      if (common(counts.reduce((sum, words) => sum + (words.get(term) ?? 0), 0), size)) continue;
      const rows = Int32Array.from(hold.all(term, from) as number[], (id) => t.rowOf[id] ?? -1).filter((r) => r >= 0 && keep[r]);
      if (!common(rows.length, size)) { out.set(term, rows); continue; }
      const matched = new Uint8Array(t.rows);
      for (const r of rows) matched[r] = 1;
      counts.forEach((words, i) => {
        let n = 0;
        for (const v of matched.subarray(t.base[i], t.base[i + 1])) n += v;
        if (n) words.set(term, n);
      });
    }
    return out;
  };
  return { words: read(matchTerms(query)), names: read(namesIn(query).map((name) => `"${spaced(name)}"`)) };
}

function bm25(lists: Map<string, Int32Array>, keep: Uint8Array, unitOf: Int32Array, count: number, sentences: Uint16Array): { score: Float32Array; weight: Map<string, number>; units: number } {
  const score = new Float32Array(count), times = new Uint16Array(count), weight = new Map<string, number>(), size = new Float32Array(count);
  let units = 0, all = 0, best = 0;
  for (let r = 0; r < keep.length; r++) if (keep[r]) { if (!size[unitOf[r]]) { units++; size[unitOf[r]] = 1; } size[unitOf[r]] += sentences[r]; all += sentences[r]; }
  all += units;
  for (const [term, rows] of lists) {
    const got: number[] = [];
    for (const r of rows) if (times[unitOf[r]]++ === 0) got.push(unitOf[r]);
    const w = got.length && !common(got.length, units) ? Math.log(1 + (units - got.length + 0.5) / (got.length + 0.5)) : 0;
    weight.set(term, w);
    for (const u of got) {
      if (w) best = Math.max(best, score[u] += (w * times[u] * (K1 + 1)) / (times[u] + K1 * (1 - B + (B * size[u] * units) / all)));
      times[u] = 0;
    }
  }
  if (best) for (let u = 0; u < score.length; u++) score[u] /= best;
  return { score, weight, units };
}

function top(values: Iterable<[number, number]>, n: number): number[] {
  const kept: [number, number][] = [];
  let bar = 0;
  for (const [id, v] of values) {
    if (v <= bar) continue;
    kept.push([id, v]);
    if (kept.length >= 4 * n) { kept.sort((a, b) => b[1] - a[1]); kept.length = n; bar = kept[n - 1][1]; }
  }
  return kept.sort((a, b) => b[1] - a[1]).slice(0, n).map(([id]) => id);
}

export type ExchangeMessage = { id: number; at: number; opens: boolean; said: boolean; own: boolean; near: number; words: number; passages: { chunk: number; near: number; sentences: number[] }[] };
export type RankedExchange = { exchange: number; chat: number; score: number; at: number; last: number; messages: () => ExchangeMessage[] };
export type Ranking = {
  exchanges: RankedExchange[];
  words: Map<string, number>;
  mine: boolean;
};

export function rankExchanges(db: Database_, query: string, f: Filters, day?: Day): (qvec: Float32Array, n: number) => Ranking {
  const t = threadsOf(db), keep = keptIn(t, f), lists = wordLists(db, query, t, keep), w = aboutMe(query) ? MINE : WORK, mine = answeredByMe(query);
  return (qvec, n) => ({ ...rank(t, keep, lists, w, qvec, n, day), mine });
}

type Day = { since: string; until: string } | null;

function rank(t: Threads, keep: Uint8Array, lists: Lists, w: Weights, qvec: Float32Array, n: number, day?: Day): Omit<Ranking, "mine"> {
  const { blocks, base, order, start, exchange, chatOf } = t, kept = blocks.map((b, i) => keep.subarray(base[i], base[i] + b.rows.length));
  const score = scorer(qvec), self = Uint32Array.from({ length: Math.max(0, ...blocks.map((b) => b.rows.length)) }, (_, i) => i);
  const flat = (parts: Map<number, number>[]) => new Map(parts.flatMap((m, i) => [...m].map(([row, s]) => [base[i] + row, s] as [number, number])));
  const said = flat(nearest(blocks.map((b, i) => ({ bits: b.bits, owner: b.owner, keep: kept[i] })), qvec, SHORTLIST));
  const about = flat(nearest(blocks.map((b, i) => ({ bits: b.own, owner: self.subarray(0, b.rows.length), keep: kept[i].map((k, j) => k & b.whole[j]) })), qvec, 4 * POOL));
  const blockOf = (row: number) => { let i = blocks.length - 1; while (base[i] > row) i--; return i; };
  const sentences = (row: number): number[] => { const i = blockOf(row), { bits, from } = blocks[i], j = row - base[i]; return Array.from({ length: from[j + 1] - from[j] }, (_, s) => score(bits, from[j] + s) * UNIT); };
  const spoken = new Map<number, number>(), whole = new Map<number, number>();
  const nearestSaid = (row: number) => { let v = spoken.get(row); if (v === undefined) spoken.set(row, v = Math.max(...sentences(row))); return v; };
  const nearestWhole = (row: number) => { let v = whole.get(row); if (v === undefined) { const i = blockOf(row); whole.set(row, v = blocks[i].whole[row - base[i]] ? score(blocks[i].own, row - base[i]) * UNIT : nearestSaid(row)); } return v; };
  const over = (e: number, value: (row: number) => number, who = 0): number => { let v = 0; for (let i = start[e]; i < start[e + 1]; i++) if (keep[order[i]] && (t.who[order[i]] & who) === who) v = Math.max(v, value(order[i])); return v; };
  const byUnit = (rows: Map<number, number>, unitOf: Int32Array) => { const out = new Map<number, number>(); for (const [r, s] of rows) if (keep[r] && s > (out.get(unitOf[r]) ?? 0)) out.set(unitOf[r], s); return out; };
  const onDay = new Uint8Array(chatOf.length);
  if (day) { const since = Date.parse(day.since), until = Date.parse(day.until); for (let r = 0; r < t.rows; r++) if (keep[r] && t.at[r] >= since && t.at[r] < until) onDay[exchange[r]] = 1; }

  const words = bm25(lists.words, keep, exchange, chatOf.length, t.sentences), chatWords = bm25(lists.words, keep, t.chat, t.chats, t.sentences).score, chatSaid = byUnit(said, t.chat);
  const named = new Map<number, number>();
  for (const [name, rows] of lists.names) {
    const holders = new Set(Array.from(rows, (r) => exchange[r])), few = Math.max(FEW, words.units / FEW_OF);
    if (!holders.size) continue;
    words.weight.set(name, Math.log(1 + words.units / holders.size));
    if (holders.size < few) for (const e of holders) named.set(e, (named.get(e) ?? 0) + NAMED * Math.log(few / holders.size));
  }
  const saidIn = byUnit(said, exchange), found = new Set([...top(saidIn, POOL), ...top(byUnit(about, exchange), POOL), ...top(words.score.entries(), POOL), ...top(named, POOL)]);
  if (day) for (const values of [saidIn, words.score.entries()]) for (const e of top([...values].filter(([e]) => onDay[e]), POOL)) found.add(e);
  const all = [...found], before = (e: number) => (e && chatOf[e - 1] === chatOf[e] ? e - 1 : -1);
  const signs = all.map((e) => ({ e, said: over(e, nearestSaid), near: over(e, nearestWhole), own: over(e, nearestSaid, PERSON), words: words.score[e] }));
  const chat = new Map([...chatSaid].map(([c, s]) => [c, s * UNIT]));
  for (const s of signs) chat.set(chatOf[s.e], Math.max(chat.get(chatOf[s.e]) ?? 0, s.said));
  const total = new Map(all.map((e) => {
    const p = before(e);
    return [e, w.chat * chat.get(chatOf[e])! + w.chatWords * chatWords[chatOf[e]] + (p < 0 ? 0 : (w.before && w.before * over(p, nearestWhole)) + w.beforeWords * words.score[p]) + (onDay[e] ? DAY : 0) + (named.get(e) ?? 0)];
  }));
  for (const k of ["near", "own", "words"] as const) {
    top(signs.map((s) => [s.e, s[k]]), PLACES).forEach((e, i) => total.set(e, total.get(e)! + w[k] * Math.log((PLACES + 1) / (i + 1))));
  }
  const terms = [...lists.words, ...lists.names].map(([term, rows]) => ({ rows, weight: words.weight.get(term)! })).filter((x) => x.weight), weighed = terms.reduce((sum, x) => sum + x.weight, 0);
  let holders: Set<number>[] | undefined;
  const holds = (rows: number[]) => { holders ??= terms.map((x) => new Set(x.rows)); return terms.reduce((sum, x, i) => sum + (rows.some((r) => holders![i].has(r)) ? x.weight : 0), 0) / (weighed || 1); };
  const messages = (e: number): ExchangeMessage[] => {
    const out = new Map<number, ExchangeMessage>(), rowsOf = new Map<number, number[]>();
    for (const r of order.subarray(start[e], start[e + 1])) {
      if (!keep[r]) continue;
      const i = blockOf(r), m = out.get(t.doc[r]) ?? { id: t.doc[r], at: t.at[r], opens: !!(t.who[r] & OPENS), said: !!(t.who[r] & SAID), own: !!(t.who[r] & PERSON), near: 0, words: 0, passages: [] };
      m.near = Math.max(m.near, nearestWhole(r));
      rowsOf.set(m.id, [...(rowsOf.get(m.id) ?? []), r]);
      m.passages.push({ chunk: blocks[i].rows[r - base[i]].chunk_id, near: nearestSaid(r), sentences: i === blocks.length - 1 ? [] : sentences(r) });
      out.set(m.id, m);
    }
    for (const m of out.values()) m.words = holds(rowsOf.get(m.id)!);
    return [...out.values()];
  };
  const first = [...total].sort((a, b) => b[1] - a[1] || b[0] - a[0]).slice(0, n);
  return { words: words.weight, exchanges: first.map(([e, s]) => {
    const rows = order.subarray(start[e], start[e + 1]).filter((r) => keep[r]);
    let read: ExchangeMessage[] | undefined;
    return { exchange: e, chat: chatOf[e], score: s, at: t.at[rows[0]], last: t.at[rows.at(-1)!], messages: () => read ??= messages(e) };
  }) };
}
