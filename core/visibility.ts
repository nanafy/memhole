import { resolve } from "node:path";
import { readUserConfigOrNull } from "./user-config.mjs";
import { forgetCuts, forgottenSessions, inCut, partCuts } from "./forget-list.mjs";
import { projectKey } from "./harnesses.ts";
import { resolveProjectKeys } from "./projects.ts";
import type { Backend, MarkerRow } from "./backend.ts";

export type PrivateRules = { folders: string[]; turns: string[]; sessions: string[]; projects: string[] };
export type Rules = { hidden: string[]; private: PrivateRules; forget: string[]; cuts?: Map<string, string>; parts?: Map<string, Set<string>> };

export const UNREADABLE = "config.json does not parse, so mem cannot tell which turns are private; it shows nothing until the file parses";

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

export function readRules(home?: string): Rules | null {
  const c = readUserConfigOrNull(home);
  if (c === null) return null;
  const p = c.private && typeof c.private === "object" ? c.private : {};
  return { hidden: strings(c.hidden), private: { folders: strings(p.folders), turns: strings(p.turns), sessions: strings(p.sessions), projects: strings(p.projects) }, forget: forgottenSessions(c), cuts: forgetCuts(c), parts: partCuts(c) };
}

const norm = (p: string) => {
  const r = resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? r.toLowerCase() : r;
};

export function inFolder(dir: string, folders: string[]): boolean {
  const d = norm(dir);
  return folders.some((f) => { const n = norm(f); return d === n || d.startsWith(n + "/"); });
}

export function privateMode(rules: Rules, asked = false, dir = process.env.CLAUDE_PROJECT_DIR || process.cwd()): boolean {
  const key = projectKey(resolve(dir)).toLowerCase();
  return asked || inFolder(dir, rules.private.folders) || rules.private.projects.some((p) => p.toLowerCase() === key);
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

export type Gate = { excludeProjects: string[]; visible: (ids: number[]) => Set<number> };

export function makeGate(be: Backend, rules: Rules, privateOn: boolean): Gate {
  const hidden = new Set(rules.hidden);
  const forgotten = new Set(rules.forget);
  const cuts: Map<string, string> = rules.cuts ?? new Map();
  const turns = new Set(privateOn ? [] : rules.private.turns);
  const sessions = new Set(privateOn ? [] : rules.private.sessions);
  const keys = privateOn ? [] : [...rules.private.folders.map((f) => projectKey(resolve(f))), ...rules.private.projects];
  const known = keys.length ? be.distinctProjects() : [];
  const excludeProjects = [...new Set(keys.flatMap((k) => [k, ...resolveProjectKeys(known, k).keys]))];
  const projects = new Set(excludeProjects);
  const spans = privateOn ? new Map<string, Span[]>() : spansOf(be);
  if (!hidden.size && !forgotten.size && !cuts.size && !rules.parts?.size && !turns.size && !sessions.size && !projects.size && !spans.size) return { excludeProjects, visible: (ids) => new Set(ids) };
  return {
    excludeProjects,
    visible: (ids) => {
      const out = new Set<number>();
      for (const m of be.docMeta(ids)) {
        if (hidden.has(m.hash) || turns.has(m.hash) || projects.has(m.project)) continue;
        if (m.session_id && (forgotten.has(m.session_id) || rules.parts?.get(m.session_id)?.has(m.hash) || inCut(cuts, m.session_id, m.ts) || sessions.has(m.session_id) || inSpan(spans.get(m.session_id), m.ts))) continue;
        out.add(m.id);
      }
      return out;
    },
  };
}

export function currentGate(be: Backend, asked = false, dir?: string, publicOnly = false): Gate | null {
  const rules = readRules();
  return rules ? makeGate(be, rules, !publicOnly && privateMode(rules, asked, dir)) : null;
}
