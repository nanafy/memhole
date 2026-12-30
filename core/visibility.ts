import { folderRule, strings, validPairs } from "./index-values.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { forgetCuts, forgottenSessions, inCut, partCuts } from "./forget-list.mjs";
import type { Backend, MarkerRow } from "./backend.ts";

export type PrivateRules = { folders: string[]; turns: string[]; sessions: string[]; projects: string[] };
export type Rules = { aliasPairs?: [string, string][]; hidden: string[]; private: PrivateRules; forget: string[]; cuts?: Map<string, string>; parts?: Map<string, Set<string>> };

export const UNREADABLE = "config.json does not parse, so mem cannot tell which turns are private; it shows nothing until the file parses";

export function readRules(home?: string): Rules | null {
  const c = readUserConfigOrNull(home);
  if (c === null) return null;
  const p = c.private && typeof c.private === "object" ? c.private : {};
  return { aliasPairs: validPairs(c.aliasPairs), hidden: strings(c.hidden), private: { folders: strings(p.folders), turns: strings(p.turns), sessions: strings(p.sessions), projects: strings(p.projects) }, forget: forgottenSessions(c), cuts: forgetCuts(c), parts: partCuts(c) };
}

export function privateMode(rules: Rules, asked = false, dir = process.env.CLAUDE_PROJECT_DIR || process.cwd()): boolean {
  return asked || folderRule(rules.private, rules.aliasPairs).closed(dir);
}

export const MARKER_TOOL = "memory_private";
export type PrivateAction = "start" | "end" | "chat";
export type Span = { from: string; to: string | null };
const START = "0";

const actionOf = (m: MarkerRow): PrivateAction | null => {
  try { const a = JSON.parse(m.text.split("\n")[1] ?? "{}").action; return a === "start" || a === "end" || a === "chat" ? a : null; }
  catch { return null; }
};

export function spansFrom(markers: MarkerRow[], lastUserTs: (path: string, session: string, ts: string) => string | null): Map<string, Span[]> {
  const out = new Map<string, Span[]>();
  for (const m of markers) {
    const action = actionOf(m);
    if (!m.session_id || !m.ts || !action) continue;
    const spans = out.get(m.session_id) ?? [];
    out.set(m.session_id, spans);
    const open = spans.find((s) => s.to === null);
    if (action === "chat") spans.push({ from: "", to: null });
    else if (action === "start" && !open) spans.push({ from: lastUserTs(m.path, m.session_id, m.ts) ?? START, to: null });
    else if (action === "end" && open && open.from !== "") open.to = m.ts;
  }
  return out;
}

const spanCache = new WeakMap<Backend, { key: number; spans: Map<string, Span[]> }>();
export function spansOf(be: Backend): Map<string, Span[]> {
  const key = be.maxDocId();
  const hit = spanCache.get(be);
  if (hit?.key === key) return hit.spans;
  const spans = spansFrom(be.markerRows(MARKER_TOOL), (p, s, t) => be.lastUserTs(p, s, t));
  spanCache.set(be, { key, spans });
  return spans;
}

const inSpan = (spans: Span[] | undefined, ts: string | null) =>
  !!spans?.some((s) => s.from === "" || (ts !== null && ts >= s.from && (s.to === null || ts <= s.to)));

export type Gate = { aliasPairs?: Rules["aliasPairs"]; folders?: ReturnType<Backend["folderGate"]>; closed?: Iterable<string>; cacheKey?: string; visible: (ids: number[]) => Set<number> };
export type SearchGate = Gate & { hidden: (foldersAlreadyChecked?: boolean) => number[] };

export function makeGate(be: Backend, rules: Rules, privateOn: boolean): SearchGate {
  const hidden = new Set(rules.hidden);
  const forgotten = new Set(rules.forget);
  const cuts: Map<string, string> = rules.cuts ?? new Map();
  const turns = new Set(privateOn ? [] : rules.private.turns);
  const sessions = new Set(privateOn ? [] : rules.private.sessions);
  const aliasPairs = rules.aliasPairs;
  const folders = be.folderGate(folderRule(privateOn ? {} : rules.private, aliasPairs));
  const cacheKey = JSON.stringify([privateOn, rules, folders?.args, [...cuts], [...(rules.parts ?? [])].map(([id, set]) => [id, [...set]])]);
  const spans = privateOn ? new Map<string, Span[]>() : spansOf(be);
  if (!hidden.size && !forgotten.size && !cuts.size && !rules.parts?.size && !turns.size && !sessions.size && !folders && !spans.size) return { aliasPairs, cacheKey, visible: (ids) => new Set(ids), hidden: () => [] };
  const twins = be.twinsOfHashes([...hidden, ...turns]);
  const closed = new Set([...forgotten, ...sessions, ...[...spans].flatMap(([s, list]) => list.some((x) => x.from === "") ? [s] : [])]);
  const visible = (ids: number[]) => {
    const out = new Set<number>();
    for (const m of be.docMeta(ids, folders)) {
      if (hidden.has(m.hash) || turns.has(m.hash) || twins.has(m.id)) continue;
      if (m.session_id && (forgotten.has(m.session_id) || rules.parts?.get(m.session_id)?.has(m.hash) || inCut(cuts, m.session_id, m.ts) || sessions.has(m.session_id) || inSpan(spans.get(m.session_id), m.ts))) continue;
      out.add(m.id);
    }
    return out;
  };
  return {
    aliasPairs, folders, closed, cacheKey, visible,
    hidden: (foldersAlreadyChecked) => {
      const whole = new Map([...closed].map((s) => [s, null])), some = new Map<string, [number, number][]>();
      const look = (s: string, from: string, to: string | null) => some.set(s, [...(some.get(s) ?? []), [from === START ? -Infinity : Date.parse(from) - 1000, to ? Date.parse(to) + 1000 : Infinity]]);
      for (const [s, from] of cuts) look(s, from, null);
      for (const [s, list] of spans) for (const { from, to } of list) if (from) look(s, from, to);
      const named = [...twins, ...be.docsWithHash([...hidden, ...turns, ...[...(rules.parts?.values() ?? [])].flatMap((p) => [...p])]), ...be.docsOf(some)], seen = visible(named);
      return [...(foldersAlreadyChecked ? [] : folders?.hidden() ?? []), ...be.docsOf(whole), ...named.filter((id) => !seen.has(id))];
    },
  };
}

export function currentGate(be: Backend, asked = false, dir?: string, publicOnly = false): SearchGate | null {
  const rules = readRules();
  return rules ? makeGate(be, rules, !publicOnly && privateMode(rules, asked, dir)) : null;
}
