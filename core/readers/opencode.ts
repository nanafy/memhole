import { statSync } from "node:fs";
import Database from "better-sqlite3";
import { classify } from "../classify.ts";
import { projectKey, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row, Unit } from "./types.ts";

const openOpencode = (fp: string) => new Database(fp, { readonly: true, fileMustExist: true });

export function opencodeChat(fp: string, session: string): string[] | undefined {
  let db: Database.Database;
  try { db = openOpencode(fp); } catch { return undefined; }
  try {
    return db.transaction(() => {
      const root = rootOf(db, session);
      if (!root) return undefined;
      const children = db.prepare("SELECT id FROM session WHERE parent_id = ? ORDER BY id").pluck();
      const ids = [root];
      for (const id of ids) ids.push(...children.all(id) as string[]);
      return ids;
    })();
  } catch { return undefined; } finally { db.close(); }
}

function rootOf(db: Database.Database, session: string): string | undefined {
  const parent = db.prepare("SELECT parent_id FROM session WHERE id = ?").pluck();
  const seen = new Set<string>();
  for (let id: string | undefined = session; id && !seen.has(id); ) {
    seen.add(id);
    const next = parent.get(id) as string | null | undefined;
    if (next === null) return id;
    id = next;
  }
  return undefined;
}

function opencodeSessions(fp: string): Unit[] {
  const db = openOpencode(fp);
  try {
    const all = db.prepare(`SELECT p.session_id AS id, count(*) AS n, max(p.time_updated) AS t FROM part p JOIN session s ON s.id = p.session_id
      GROUP BY p.session_id ORDER BY min(s.time_created), p.session_id`).all() as { id: string; n: number; t: number }[];
    return all.map((s) => ({ id: s.id, mark: `${s.n}:${s.t}` }));
  } finally { db.close(); }
}

async function rowsForOpencode(fp: string, opts: ReadOpts): Promise<Row[]> {
  type Found = { session: string; at: number; part: string; message: string; created: number; dir: string | null };
  if (opts.unit === undefined) throw new Error("the opencode reader reads one session at a time");
  const db = openOpencode(fp);
  let found: Found[];
  let chat: string | null = null;
  try {
    const top = rootOf(db, opts.unit);
    if (top && top !== opts.unit) chat = top;
    found = db.prepare(`SELECT p.session_id AS session, p.time_created AS at, p.data AS part, m.data AS message, m.time_created AS created, s.directory AS dir
      FROM part p JOIN message m ON m.id = p.message_id JOIN session s ON s.id = p.session_id
      WHERE p.session_id = ? AND CASE WHEN json_valid(p.data) THEN json_extract(p.data, '$.type') END IN ('text', 'tool')
      ORDER BY m.time_created, m.id, p.id`).all(opts.unit) as Found[];
  } finally { db.close(); }
  const rows: Row[] = [];
  for (const f of found) {
    let p: any, m: any;
    try { p = JSON.parse(f.part); m = JSON.parse(f.message); } catch { continue; }
    if (m?.role !== "user" && m?.role !== "assistant") continue;
    const place = { folder: f.dir || [], project: f.dir ? projectKey(f.dir) : "?", session_id: f.session, ts: new Date(f.at).toISOString(), path: fp, agent: "opencode" };
    const id = `opencode:${f.created}:${m.role}:${p.callID ?? ""}`;
    if (p.type === "tool") {
      const s = p.state;
      if (s?.status === "completed" || s?.status === "error") {
        rows.push(toolRow(place, opts, id, String(p.tool), JSON.stringify(s.input ?? {}), String((s.status === "completed" ? s.output : s.error) ?? "")));
      }
      continue;
    }
    const text = typeof p.text === "string" ? p.text.trim() : "";
    if (!text || (m.role === "assistant" && p.time && typeof p.time.end !== "number")) continue;
    const kind = p.synthetic === true || p.ignored === true || m.summary === true ? "injected" : classify(text);
    rows.push({ source: "transcript", ...place, role: m.role, text, hash: sha(id + "\n" + text), kind, tool: null });
  }
  if (chat) for (const row of rows) row.chat = chat;
  return rows;
}

export const opencode: Reader = {
  id: "opencode", kind: "agent", agent: "opencode", keep: "append",
  roots: (cfg) => {
    if (!cfg.opencodeDb) return [];
    try { if (statSync(cfg.opencodeDb, { throwIfNoEntry: false })?.isDirectory()) return []; } catch {  }
    return [cfg.opencodeDb];
  },
  match: () => true, units: opencodeSessions, rows: rowsForOpencode,
};
