import { existsSync, readFileSync } from "node:fs";
import usearch from "usearch";
import type { Backend } from "./backend.ts";
import { EMBED_DIM } from "./db.ts";
import { EMBED } from "./models.ts";
import type { RepeatMark } from "./repeat-marks.ts";
import type { Gate } from "./visibility.ts";

export const MIN_WORDS = 4;
export const MIN_CHATS = 3;
const HARNESS = /^(API Error|No response requested|You've hit your|ok$|OK$|Interrupted|\[Request interrupted|Reply with|Call |Run the ")/i;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
export const words = (s: string) => s.trim().split(/\s+/).length;
export const isHarness = (s: string) => HARNESS.test(flat(s).slice(0, 160).trim());
export const cut = (s: string, n: number) => { const f = flat(s); return f.length <= n ? f : f.slice(0, n - 1) + "…"; };

export type Member = { id: number; ts: string; chat: string; key: string };
export type Group = { lead: number; key: string; members: Member[] };
type Counted = { cut: number | null; typed: number; months: Record<string, number>; ms: number };
export type Pairs = Counted & { rows: Member[]; near: number[][] };
export type Repeats = Counted & { groups: Group[] };

const NEIGHBOURS = 128;
const BLOCK = 1024;
const SLACK = 1e-3;

const byTime = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const lastTs = (g: Group) => g.members.at(-1)!.ts;

const dot = (v: Float32Array, D: number, a: number, b: number) => {
  let s = 0;
  for (let k = 0, oa = a * D, ob = b * D; k < D; k++) s += v[oa + k] * v[ob + k];
  return s;
};

export async function neighbours(vecs: Float32Array, D: number, chats: string[], min: number): Promise<number[][]> {
  const n = chats.length, K = Math.min(n, NEIGHBOURS + 1);
  const near: Set<number>[] = Array.from({ length: n }, () => new Set());
  const link = (a: number, b: number) => { if (a !== b && chats[a] !== chats[b] && dot(vecs, D, a, b) >= min) { near[a].add(b); near[b].add(a); } };
  const data = vecs.byteOffset === 0 ? vecs : new Float32Array(vecs);
  for (let from = 0; from < n; from += BLOCK) {
    const to = Math.min(n, from + BLOCK);
    const r = usearch.exactSearch(data, data.slice(from * D, to * D), D, K, usearch.MetricKind.IP, 0);
    const keys = r.keys as BigUint64Array, dists = r.distances as Float32Array;
    for (let q = from; q < to; q++) {
      const base = (q - from) * K;
      if (dists[base + K - 1] <= 1 - min + SLACK) for (let b = 0; b < n; b++) link(q, b);
      else for (let j = 0; j < K && dists[base + j] <= 1 - min + SLACK; j++) link(q, Number(keys[base + j]));
    }
    await new Promise((done) => setImmediate(done));
  }
  return near.map((s) => [...s].sort((a, b) => a - b));
}

export function formGroups(rows: Member[], near: number[][], decided: ReadonlySet<string> = new Set()): Group[] {
  const chatsOf = (xs: number[]) => new Set(xs.map((x) => rows[x].chat)).size;
  const span = near.map(chatsOf);
  const first = (i: number) => Number(decided.has(rows[i].key));
  const order = rows.map((_, i) => i).sort((x, y) => first(y) - first(x) || span[y] - span[x]);
  const used = new Uint8Array(rows.length), groups: Group[] = [];
  for (const lead of order) {
    if (used[lead]) continue;
    const mem = [lead, ...near[lead].filter((x) => !used[x])];
    if (chatsOf(mem) < MIN_CHATS) continue;
    for (const m of mem) used[m] = 1;
    groups.push({ lead: rows[lead].id, key: rows[lead].key, members: mem.map((m) => rows[m]).sort((a, b) => byTime(a.ts, b.ts) || a.id - b.id) });
  }
  return groups.sort((a, b) => byTime(lastTs(b), lastTs(a)) || b.lead - a.lead);
}

export async function findPairs(be: Backend, gate: Gate, min: number | null = EMBED.repeatCut ?? null): Promise<Pairs> {
  const t0 = performance.now();
  if (min === null) return { cut: null, typed: 0, months: {}, ms: 0, rows: [], near: [] };
  const clean = be.typed(gate.excludeProjects).filter((r) => words(r.text) >= MIN_WORDS && !isHarness(r.text));
  const seen = gate.visible(clean.map((r) => r.id));
  const rows = clean.filter((r) => seen.has(r.id));
  const months: Record<string, number> = {};
  for (const r of rows) months[r.ts.slice(0, 7)] = (months[r.ts.slice(0, 7)] ?? 0) + 1;
  const near = await neighbours(be.passageVectors(rows.map((r) => r.cid)), EMBED_DIM, rows.map((r) => r.chat), min);
  return { cut: min, typed: rows.length, months, ms: Math.round(performance.now() - t0), rows: rows.map(({ id, ts, chat, hash }) => ({ id, ts, chat, key: hash })), near };
}

export const groupsOf = ({ rows, near, ...counted }: Pairs, decided?: ReadonlySet<string>): Repeats => ({ ...counted, groups: formGroups(rows, near, decided) });

export const findRepeats = async (be: Backend, gate: Gate, min?: number | null, decided?: ReadonlySet<string>): Promise<Repeats> => groupsOf(await findPairs(be, gate, min), decided);

const kept = new WeakMap<Backend, { key: string; res: Promise<Pairs> }>();
export function keptPairs(be: Backend, gate: Gate, key: string): Promise<Pairs> {
  const hit = kept.get(be);
  if (hit?.key === key) return hit.res;
  const res = findPairs(be, gate);
  kept.set(be, { key, res });
  res.catch(() => { if (kept.get(be)?.res === res) kept.delete(be); });
  return res;
}

export type Limits = { page: number; line: number; chars: number; member: number };
export const LIMITS: Limits = { page: 150, line: 90, chars: 40_000, member: 500 };
const LINE_COST = 40;

export type View = { marks?: ReadonlyMap<string, RepeatMark>; all?: boolean; lim?: Limits; note?: string; marksFile?: string; setup?: string; offers?: Offers };
export type Offers = { saved: number; dismissed: number; next?: string };
type Head = { groups: number; typed: number; months: Record<string, number>; cut: number; seconds: number; note?: string; marks?: number; marks_file?: string; setup?: string; offers?: Offers };
export type RepeatFacts = { id: number; key: string; chats: number; chats_at_setup?: number; days: number; first: string; last: string; last_at: string; asks: number; mark?: string; file?: string; fix?: string };
export type RepeatsList = Head & { settled: number; list: (RepeatFacts & { text: string })[]; left: number; after?: string };
export type RepeatsFull = Head & {
  full: (RepeatFacts & { members: { id: number; ts: string; chat: number; text: string }[]; more: number[]; saved_text?: string })[];
  left_out: number[]; not_found: number[];
};
export type RepeatsReply = RepeatsList | RepeatsFull | { error: string };

const day = (ts: string) => ts.slice(0, 10);
export const asksSince = (g: Group, at: string) => g.members.filter((x) => Date.parse(x.ts) > Date.parse(at)).length;
function standing(g: Group, v: View): { mark?: string; file?: string; fix?: string; settled: boolean } {
  const m = v.marks?.get(g.key);
  if (!m) return { settled: false };
  if (m.verdict === "offered") return { mark: `offered ${day(m.at)}`, file: m.target, settled: false };
  if (m.verdict !== "saved") return { mark: `${m.verdict} ${day(m.at)}`, settled: true };
  const since = asksSince(g, m.at);
  return { mark: `saved ${day(m.at)}, ${since} ask(s) since${m.fix ? ", fix offered" : ""}`, file: m.target, fix: m.fix, settled: since === 0 };
}
const facts = (g: Group, v: View): RepeatFacts => {
  const { mark, file, fix } = standing(g, v);
  const before = v.setup === undefined ? undefined : new Set(g.members.filter((m) => Date.parse(m.ts) <= Date.parse(v.setup!)).map((m) => m.chat)).size;
  return { id: g.lead, key: g.key, chats: new Set(g.members.map((m) => m.chat)).size, ...(before === undefined ? {} : { chats_at_setup: before }), days: new Set(g.members.map((m) => day(m.ts))).size,
    first: day(g.members[0].ts), last: day(lastTs(g)), last_at: lastTs(g), asks: g.members.length, mark, file, ...(fix ? { fix } : {}) };
};
const head = (r: Repeats, v: View): Head => ({
  groups: r.groups.length, typed: r.typed, months: r.months, cut: r.cut!, seconds: Number((r.ms / 1000).toFixed(1)),
  note: v.note, ...(v.marksFile ? { marks: v.marks?.size ?? 0, marks_file: v.marksFile, setup: v.setup, offers: v.offers } : {}) });

function texts(be: Backend, gate: Gate, ids: number[]): Map<number, string> {
  const out = new Map<number, string>();
  for (let i = 0; i < ids.length; i += 900) {
    const part = ids.slice(i, i + 900), seen = gate.visible(part);
    for (const [id, d] of be.hydrateDocs(part)) if (seen.has(id)) out.set(id, d.text);
  }
  return out;
}

export function listReply(be: Backend, gate: Gate, r: Repeats, after?: string, v: View = {}): RepeatsReply {
  const lim = v.lim ?? LIMITS;
  const open = v.all ? r.groups : r.groups.filter((g) => !standing(g, v).settled);
  let rest = open;
  if (after !== undefined) {
    const at = /^(.+)_(\d+)$/.exec(after);
    if (!at) return { error: `after takes the value an earlier page gave, and ${JSON.stringify(after)} is not one` };
    rest = rest.filter((g) => lastTs(g) < at[1] || (lastTs(g) === at[1] && g.lead < Number(at[2])));
  }
  const page = rest.slice(0, lim.page), left = rest.length - page.length;
  const text = texts(be, gate, page.map((g) => g.lead));
  const list = page.filter((g) => text.has(g.lead)).map((g) => ({ ...facts(g, v), text: cut(text.get(g.lead)!, lim.line) }));
  return { ...head(r, v), settled: r.groups.length - open.length, list, left, ...(left ? { after: `${lastTs(page.at(-1)!)}_${page.at(-1)!.lead}` } : {}) };
}

export function fullReply(be: Backend, gate: Gate, r: Repeats, ids: number[], v: View = {}): RepeatsFull {
  const lim = v.lim ?? LIMITS;
  const groupOf = new Map<number, Group>();
  for (const g of r.groups) for (const m of g.members) groupOf.set(m.id, g);
  const full: RepeatsFull["full"] = [], left_out: number[] = [];
  let used = 0;
  for (const g of new Set(ids.flatMap((id) => groupOf.get(id) ?? []))) {
    if (left_out.length) { left_out.push(g.lead); continue; }
    const text = texts(be, gate, g.members.map((m) => m.id)), chatNo = new Map<string, number>();
    const members = g.members.filter((m) => text.has(m.id)).map((m) => {
      if (!chatNo.has(m.chat)) chatNo.set(m.chat, chatNo.size + 1);
      return { id: m.id, ts: m.ts, chat: chatNo.get(m.chat)!, text: cut(text.get(m.id)!, lim.member) };
    });
    let size = 0, fit = 0;
    while (fit < members.length && used + size + members[fit].text.length + LINE_COST <= lim.chars) size += members[fit++].text.length + LINE_COST;
    if (fit < members.length && full.length) { left_out.push(g.lead); continue; }
    used += size;
    const f = facts(g, v), saved = f.mark?.startsWith("saved") && f.file && existsSync(f.file) ? readFileSync(f.file, "utf8").slice(0, 20_000) : undefined;
    full.push({ ...f, members: members.slice(0, fit), more: members.slice(fit).map((m) => m.id), ...(saved ? { saved_text: saved } : {}) });
  }
  return { ...head(r, v), full, left_out, not_found: ids.filter((id) => !groupOf.has(id)) };
}

export const OFFER_CHATS = 10;
export const POOL = { chats: OFFER_CHATS, days: 30, groups: 50, asks: 12, chars: 200 };
export type PoolGroup = { id: number; key: string; chats: number; asks: number; last_at: string; said: { id: number; ts: string; text: string }[] };

export function offerPool(be: Backend, gate: Gate, r: Repeats, marks: ReadonlyMap<string, RepeatMark>, lim = POOL, now = Date.now()): PoolGroup[] {
  const v: View = { marks };
  const since = now - lim.days * 86_400_000;
  const fresh = r.groups.filter((g) => !marks.has(g.key)).map((g) => ({ g, f: facts(g, v) }))
    .filter(({ f }) => f.chats >= lim.chats && Date.parse(f.last_at) >= since).slice(0, lim.groups);
  return fresh.flatMap(({ g, f }) => {
    const newest = g.members.slice(-lim.asks), text = texts(be, gate, newest.map((m) => m.id));
    const said = newest.filter((m) => text.has(m.id)).map((m) => ({ id: m.id, ts: m.ts, text: cut(text.get(m.id)!, lim.chars) }));
    return said.length ? [{ id: g.lead, key: g.key, chats: f.chats, asks: f.asks, last_at: f.last_at, said }] : [];
  });
}

export type Marked = { marked: number[]; verdict: string; marks: number; marks_file: string; beam?: string; file?: string } | { error: string };
export const renderMarked = (res: Marked): string => "error" in res ? `error: ${res.error}`
  : `${res.verdict === "clear" ? "Cleared the mark of" : `Marked ${res.verdict}:`} ${res.marked.length} group(s)${res.marked.length && res.marked.length <= 20 ? ` (${res.marked.join(", ")})` : ""}. ${res.marks} mark(s) in ${res.marks_file}${res.file ? `\n${res.verdict === "offered" ? "Draft kept in" : "Written to"} ${res.file}` : ""}${res.beam ? `\n${res.beam}` : ""}`;

export function renderRepeats(res: RepeatsReply): string {
  if ("error" in res) return `error: ${res.error}`;
  const numbers = (g: RepeatFacts) => `${g.chats} chats · ${g.days} days · ${g.first} to ${g.last} · ${g.asks} asks${g.mark ? ` · ${g.mark}` : ""}`;
  const out = [
    `# repeats: ${res.groups} group(s) among ${res.typed} typed messages (similarity ${res.cut} or more, in ${MIN_CHATS} or more chats; grouped in ${res.seconds} s)`,
    `typed per month: ${Object.entries(res.months).sort(([a], [b]) => byTime(a, b)).map(([m, n]) => `${m} ${n}`).join(", ") || "none"}`,
    ...(res.marks_file ? [`${res.marks} mark(s) in ${res.marks_file}${res.setup ? `, new repeats offered since ${day(res.setup)}` : ""}`] : []),
    ...(res.offers ? [`offers answered: ${res.offers.saved} saved, ${res.offers.dismissed} dismissed${res.offers.next ? ` · next offer from ${day(res.offers.next)}` : ""}`] : []),
    ...(res.note ? [res.note] : []), "",
  ];
  if ("list" in res) {
    if (res.settled) out.push(`${res.settled} group(s) with a verdict are not listed: saved with no ask since, dismissed, or seen. all lists them too.`);
    out.push("id · chats · days · first to last ask · asks · the mark, if any · the message the group formed around. Newest last ask first, which is no ranking.", "");
    for (const g of res.list) out.push(`${g.id} · ${numbers(g)} · ${g.text}`);
    out.push("", res.left ? `${res.left} more group(s). Next page: after ${res.after}` : "End of the list.");
    return out.join("\n");
  }
  for (const g of res.full) {
    out.push(`## ${g.id} · ${numbers(g)}`);
    for (const m of g.members) out.push(`- ${m.id} · ${m.ts.slice(0, 16).replace("T", " ")} · chat ${m.chat}: ${m.text}`);
    if (g.more.length) out.push(`${g.more.length} more ask(s) cut for length; zoom reads one: ${g.more.join(", ")}`);
    out.push("");
  }
  if (res.left_out.length) out.push(`Left out for length, ask for them again: ${res.left_out.join(", ")}`);
  if (res.not_found.length) out.push(`In no group: ${res.not_found.join(", ")}`);
  return out.join("\n").trimEnd();
}
