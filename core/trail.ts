import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getConfig } from "./config.ts";
import { thisChat } from "./this-chat.ts";
import { shownMessages } from "./whole-turns.mjs";

export const TRAIL_FILE = "trail.jsonl";

export const TRAIL_CHAT = "MEMHOLE_TRAIL_CHAT";

export type TrailLine = { chat: string; tool: string; ts: string; hashes: string[] };

type Obj = Record<string, unknown>;
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter((x): x is Obj => !!x && typeof x === "object") : []);
const idsOf = (rows: Obj[], key = "id") => rows.map((r) => r[key]).filter((id): id is number => Number.isInteger(id));

export function handedIds(tool: string, res: unknown): number[] {
  if (!res || typeof res !== "object" || "error" in res) return [];
  const r = res as Obj;
  switch (tool) {
    case "memory_search": return idsOf([...shownMessages(res), ...shownMessages(list((r.since_top as Obj | undefined)?.results).filter((h) => !h.in_results))]);
    case "memory_rerank": return idsOf(list(r.results));
    case "memory_timeline": return idsOf(list(r.lines));
    case "memory_zoom": return [r, ...list(r.opened)].flatMap((z) => idsOf(list(z.turns)));
    case "memory_about": return idsOf(list((r.index as Obj | undefined)?.rows));
    case "memory_repeats": return [
      ...idsOf(list(r.list)), ...list(r.full).flatMap((g) => idsOf(list(g.members))),
      ...idsOf(list(r.candidates), "text_id"), ...idsOf(list(r.waiting)),
    ];
    default: return [];
  }
}

export function callingChat(pid: string | undefined, projectsDir = getConfig().projectsDir): string | undefined {
  if (!pid) return undefined;
  const chat = thisChat(projectsDir, pid, false);
  return "session" in chat ? chat.session : undefined;
}

export function commandChat(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env[TRAIL_CHAT] !== undefined ? env[TRAIL_CHAT] || undefined : callingChat(env.CLAUDE_PID);
}

export function recordTrail(chat: string | undefined, tool: string, res: unknown, hashesOf: (ids: number[]) => Map<number, string>,
  dir = dirname(getConfig().dbPath), now = new Date()): void {
  const ids = chat ? [...new Set(handedIds(tool, res))] : [];
  if (!chat || !ids.length) return;
  try {
    const hashes = [...hashesOf(ids).values()];
    if (!hashes.length) return;
    const line: TrailLine = { chat, tool, ts: now.toISOString(), hashes };
    appendFileSync(join(dir, TRAIL_FILE), "\n" + JSON.stringify(line));
  } catch (e) { console.error(`[memhole] trail not written: ${(e as Error).message}`); }
}

export function readTrail(dir = dirname(getConfig().dbPath)): TrailLine[] {
  let text = "";
  try { text = readFileSync(join(dir, TRAIL_FILE), "utf8"); } catch { return []; }
  const out: TrailLine[] = [];
  for (const raw of text.split("\n")) {
    if (!raw) continue;
    try {
      const l = JSON.parse(raw);
      if (typeof l?.chat === "string" && typeof l.ts === "string" && Array.isArray(l.hashes)) out.push(l);
    } catch {  }
  }
  return out;
}
