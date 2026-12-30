import { scanIdentifiers } from "./about.ts";
import { chatKey, isHelperFile } from "./backend.ts";

import type { HitExchange } from "./exchange-hits.ts";
import { nearestTurn } from "./whole-turns.mjs";

const SHARED_KEYS = ["source", "agent", "project", "machine"] as const;

type Hit = Record<string, unknown>;

const CHATS = new Set(["transcript", "tool"]);
const SECONDS = /^(\d{4}-\d\d-\d\dT\d\d:\d\d):[\d.]+Z$/;

function thin(hit: Hit, chatOf: Map<string, number>): Hit {
  const { score: _, path, session, identifiers, exchanges, ...rest } = hit;
  const out: Hit = { ...rest }, minute = (ts: unknown) => typeof ts === "string" ? ts.replace(SECONDS, "$1Z") : ts;
  if (typeof hit.ts === "string") out.ts = minute(hit.ts);
  if (typeof path === "string" && CHATS.has(String(hit.source))) {
    const key = chatKey(path, session as string | undefined);
    if (!chatOf.has(key)) chatOf.set(key, chatOf.size + 1);
    out.chat ??= chatOf.get(key);
    if (hit.role === "user" && (hit.subagent || isHelperFile(path))) out.role = "agent-prompt";
  } else if (path !== undefined && hit.source !== "history") out.path = path;
  if (exchanges) return { ...out, exchanges: (exchanges as HitExchange[]).map((x) => ({ ...x, ts: minute(x.ts), turns: x.turns.map(([id, role, text, ts]) => (ts ? [id, role, text, minute(ts)] : [id, role, text])) })) };
  if (!Array.isArray(identifiers) || !identifiers.length) return out;
  const seen = new Set(scanIdentifiers(String(hit.text), Infinity)), unseen = identifiers.filter((i) => !seen.has(i));
  if (unseen.length) out.identifiers = unseen;
  return out;
}

function sharedFolder(paths: string[]): string {
  let prefix = paths[0];
  for (const p of paths) while (!p.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix.slice(0, Math.max(prefix.lastIndexOf("/"), prefix.lastIndexOf("\\")) + 1);
}

function hoist(hits: Hit[]): { same: Hit; hits: Hit[] } | null {
  if (hits.length < 2) return null;
  const same: Hit = {};
  for (const k of SHARED_KEYS) {
    const v = hits[0][k];
    if (v !== undefined && hits.every((h) => h[k] === v)) same[k] = v;
  }
  const paths = hits.map((h) => h.path).filter((p): p is string => typeof p === "string");
  const folder = paths.length > 1 ? sharedFolder(paths) : "";
  if (folder) same.folder = folder;
  if (Object.keys(same).length === 0) return null;
  return {
    same,
    hits: hits.map((h) => {
      const out: Hit = {};
      for (const [k, v] of Object.entries(h)) {
        if (k in same && k !== "path") continue;
        out[k] = k === "path" && folder ? (v as string).slice(folder.length) : v;
      }
      return out;
    }),
  };
}

function conversations(hits: Hit[]) {
  const groups = new Map<string, Hit & { turns: unknown[][] }>();
  for (const { id, role, text, ...meta } of hits) {
    const key = JSON.stringify([meta.chat, meta.ts]);
    const group = groups.get(key) ?? { ...meta, turns: [] as unknown[][] };
    group.turns.push([id, role, text]);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export const REPLY_MAX = 48_000;

function cutTexts(value: unknown, width: number): unknown {
  const short = (text: string) => text.length > width ? `${text.slice(0, width)}…` : text;
  const cut = (hits: Hit[]) => hits.map((h) => typeof h.text === "string" ? { ...h, text: short(h.text) }
    : h.exchanges ? { ...h, exchanges: (h.exchanges as HitExchange[]).map((x) => ({ ...x, match: nearestTurn(x), turns: x.turns.map(([id, role, text, ...ts]) => [id, role, short(text), ...ts]) })) } : h);
  if (Array.isArray(value)) return cut(value);
  const reply = value as { results?: Hit[]; since_top?: { results: Hit[] } };
  if (!reply || typeof reply !== "object" || !Array.isArray(reply.results)) return value;
  return { ...reply, results: cut(reply.results), ...(reply.since_top ? { since_top: { ...reply.since_top, results: cut(reply.since_top.results) } } : {}) };
}

export function fittedReply(value: unknown, max = REPLY_MAX): string {
  const whole = leanReply(value);
  if (whole.length <= max) return whole;
  let fits = 0, over = max;
  while (over - fits > 1) {
    const width = (fits + over) >> 1;
    if (leanReply(cutTexts(value, width)).length <= max) fits = width; else over = width;
  }
  return leanReply(cutTexts(value, fits));
}

export function leanReply(value: unknown): string {
  let shaped = value;
  const chatOf = new Map<string, number>();
  const thinned = (hits: Hit[]) => hits.map((h) => thin(h, chatOf));
  if (Array.isArray(value)) shaped = thinned(value);
  else if (value && typeof value === "object" && Array.isArray((value as { results?: unknown }).results)) {
    const { results, ...rest } = value as { results: Hit[]; whole?: boolean; since_top?: { results: Hit[] } };
    const hits = thinned(results), rows = rest.whole ? conversations(hits) : hits;
    if (rest.since_top) rest.since_top = { ...rest.since_top, results: thinned(rest.since_top.results) };
    const h = hoist(rows);
    shaped = { same_for_every_hit: h?.same, [rest.whole ? "conversations" : "results"]: h?.hits ?? rows, ...rest };
  }
  return JSON.stringify(shaped);
}
