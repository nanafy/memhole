import { readdirSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import Database from "better-sqlite3";
import { classify } from "../classify.ts";
import { projectKey, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row, Unit } from "./types.ts";

const openHermes = (fp: string) => new Database(fp, { readonly: true, fileMustExist: true });

const columnsOf = (db: Database.Database, table: string): Set<string> =>
  new Set((db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name));

function isRegularFile(p: string): boolean {
  try { return statSync(p, { throwIfNoEntry: false })?.isFile() === true; } catch { return false; }
}

function hermesDbPaths(home: string, profileOnly = false): string[] {
  if (!home) return [];
  if (profileOnly) {
    const main = join(home, "state.db");
    try {
      return statSync(main, { throwIfNoEntry: false })?.isDirectory() ? [] : [main];
    } catch { return [main]; }
  }
  if (basename(dirname(home)) === "profiles") home = dirname(dirname(home));
  const out: string[] = [];
  const main = join(home, "state.db");
  try {
    if (!statSync(main, { throwIfNoEntry: false })?.isDirectory()) out.push(main);
  } catch { out.push(main); }
  const profilesDir = join(home, "profiles");
  try {
    for (const entry of readdirSync(profilesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const db = join(profilesDir, entry.name, "state.db");
      if (isRegularFile(db)) out.push(db);
    }
  } catch {  }
  return out;
}

type Inherited = "chat" | "start";
const RESET_END_REASONS = new Set(["session_reset", "session_switch", "idle", "daily", "suspended", "resume_pending_expired"]);

type Session = { id: string; parent: string | null; started: number; end_reason: string | null; key: string | null;
  source: string | null; reset_from: string | null; branched_from: string | null; delegate_from: string | null; ended: number | null; last: number | null };

function edgeOf(s: Session, parent: Session): "compression" | "reset" | "fork" {
  const named = s.reset_from === parent.id || s.branched_from === parent.id || s.delegate_from === parent.id;
  if (parent.end_reason === "compression" && !named && s.source !== "tool" && s.started >= (parent.last ?? -Infinity)) return "compression";
  if (s.reset_from === parent.id || (RESET_END_REASONS.has(parent.end_reason ?? "") && !!s.key && s.key === parent.key)) return "reset";
  return "fork";
}

const belongs = (child: Session, parent: Session | undefined): parent is Session =>
  !!parent && (edgeOf(child, parent) === "compression" || child.delegate_from === parent.id);

function firstOf(sessions: Map<string, Session>, id: string): Session | undefined {
  let first = sessions.get(id);
  const seen = new Set(first ? [first.id] : []);
  for (let p = first?.parent ? sessions.get(first.parent) : undefined; first && belongs(first, p) && !seen.has(p.id); p = first.parent ? sessions.get(first.parent) : undefined) { seen.add(p.id); first = p; }
  return first;
}

function sessionsOf(db: Database.Database, sCols: Set<string>, active: string): Map<string, Session> {
  const pick = (col: string, sql: string) => (sCols.has(col) ? sql : "NULL");
  const marker = (name: string) => pick("model_config", `CASE WHEN json_valid(model_config) THEN json_extract(model_config, '$.${name}') END`);
  const sessions = new Map((db.prepare(`SELECT id, ${pick("parent_session_id", "parent_session_id")} AS parent, ${pick("started_at", "started_at")} AS started,
      ${pick("end_reason", "end_reason")} AS end_reason, ${pick("session_key", "session_key")} AS key, ${pick("source", "source")} AS source,
      ${marker("_reset_from")} AS reset_from, ${marker("_branched_from")} AS branched_from, ${marker("_delegate_from")} AS delegate_from,
      ${pick("ended_at", "ended_at")} AS ended, NULL AS last FROM sessions`).all() as Session[]).map((r) => [r.id, r]));
  for (const m of db.prepare(`SELECT session_id AS id, max(timestamp) AS last FROM messages WHERE 1 = 1 ${active} GROUP BY session_id`).all() as { id: string; last: number }[]) {
    const s = sessions.get(m.id);
    if (s) s.last = m.last;
  }
  return sessions;
}

function inheritedPrivate(db: Database.Database): Map<string, Inherited> {
  const mCols = columnsOf(db, "messages"), sCols = columnsOf(db, "sessions");
  const out = new Map<string, Inherited>();
  if (!sCols.has("parent_session_id") || !mCols.has("tool_calls")) return out;
  const active = mCols.has("active") ? "AND coalesce(active, 1) = 1" : "";
  const calls = new Map<string, { ts: number; action: string }[]>();
  for (const m of db.prepare(`SELECT session_id, tool_calls, timestamp FROM messages
      WHERE role = 'assistant' AND tool_calls LIKE '%memory_private%' ${active} ORDER BY timestamp, id`).all() as { session_id: string; tool_calls: string; timestamp: number }[]) {
    const found = new Map<string, ToolCallMeta>();
    collectToolCalls(m.tool_calls, found);
    for (const { name, args } of found.values()) {
      if (!name.endsWith("memory_private")) continue;
      let action: unknown;
      try { action = JSON.parse(args).action; } catch { continue; }
      if (typeof action !== "string") continue;
      const list = calls.get(m.session_id);
      if (list) list.push({ ts: m.timestamp, action }); else calls.set(m.session_id, [{ ts: m.timestamp, action }]);
    }
  }
  if (!calls.size) return out;
  const sessions = sessionsOf(db, sCols, active);
  const parentOf = (s: Session) => (s.parent ? sessions.get(s.parent) : undefined);

  const ownChat = new Set([...calls].filter(([, list]) => list.some((c) => c.action === "chat")).map(([id]) => id));
  const wholeChat = new Set<string>();
  for (const id of ownChat) {
    for (let s = sessions.get(id), p = s && parentOf(s); s && p && edgeOf(s, p) === "compression" && !wholeChat.has(p.id); s = p, p = parentOf(p))
      wholeChat.add(p.id);
  }

  const start = new Map<string, Inherited | null>();
  for (const first of sessions.values()) {
    const chain: Session[] = [];
    const inChain = new Set<string>();
    for (let s: Session | undefined = first; s && !start.has(s.id) && !inChain.has(s.id); s = parentOf(s)) {
      chain.push(s); inChain.add(s.id);
      const p = parentOf(s);
      if (!p || edgeOf(s, p) === "reset") break;
    }
    for (const s of chain.reverse()) {
      const p = parentOf(s);
      let state: Inherited | null = null;
      if (p && edgeOf(s, p) !== "reset") {
        state = start.get(p.id) ?? null;
        for (const c of calls.get(p.id) ?? []) {
          if (c.ts > s.started || state === "chat") break;
          state = c.action === "chat" ? "chat" : c.action === "start" ? "start" : c.action === "end" ? null : state;
        }
      }
      start.set(s.id, state);
    }
  }
  for (const [id, state] of start) {
    const final = wholeChat.has(id) ? "chat" : state;
    if (final) out.set(id, final);
  }
  return out;
}

export function hermesStartState(home: string, session: string, profileOnly = false): Inherited | null | undefined {
  for (const fp of hermesDbPaths(home, profileOnly)) {
    let db: Database.Database;
    try { db = openHermes(fp); } catch { continue; }
    try {
      if (!columnsOf(db, "sessions").size || !db.prepare("SELECT 1 FROM sessions WHERE id = ?").get(session)) continue;
      return inheritedPrivate(db).get(session) ?? null;
    } catch { continue; } finally { db.close(); }
  }
  return undefined;
}

export function hermesChat(home: string, session: string, profileOnly = false): { sessions: string[]; open: boolean } | undefined {
  let failure: unknown;
  for (const fp of hermesDbPaths(home, profileOnly)) {
    let db: Database.Database;
    try { db = openHermes(fp); } catch (e) { failure ??= e; continue; }
    try {
      const sCols = columnsOf(db, "sessions"), mCols = columnsOf(db, "messages");
      if (!sCols.size || !mCols.size || !db.prepare("SELECT 1 FROM sessions WHERE id = ?").get(session)) continue;
      const sessions = sessionsOf(db, sCols, mCols.has("active") ? "AND coalesce(active, 1) = 1" : "");
      const continues = (child: Session, parent: Session | undefined) => !!parent && edgeOf(child, parent) === "compression";
      const first = firstOf(sessions, session)!;
      const chat = [first];
      for (let i = 0; i < chat.length; i++) {
        for (const c of sessions.values()) if (c.parent === chat[i].id && !chat.includes(c) && belongs(c, chat[i])) chat.push(c);
      }
      let newest = first;
      for (let next; (next = chat.find((c) => c.parent === newest.id && continues(c, newest))); ) newest = next;
      return { sessions: chat.map((s) => s.id), open: !newest.end_reason && !newest.ended };
    } catch (e) { failure ??= e; continue; } finally { db.close(); }
  }
  if (failure) throw failure;
  return undefined;
}

function hermesSessions(fp: string): Unit[] {
  const db = openHermes(fp);
  try {
    const mCols = columnsOf(db, "messages"), sCols = columnsOf(db, "sessions");
    if (!mCols.size || !sCols.size) return [];
    const active = mCols.has("active") ? "WHERE coalesce(m.active, 1) = 1" : "";
    const rev = sCols.has("transcript_revision") ? "coalesce(s.transcript_revision, 0)" : "0";
    const all = db.prepare(`SELECT m.session_id AS id, count(*) AS n, max(m.id) AS last_id, ${rev} AS rev
      FROM messages m JOIN sessions s ON s.id = m.session_id ${active}
      GROUP BY m.session_id ORDER BY min(s.started_at), m.session_id`).all() as { id: string; n: number; last_id: number; rev: number }[];
    const inherited = inheritedPrivate(db);
    const sessions = sessionsOf(db, sCols, mCols.has("active") ? "AND coalesce(active, 1) = 1" : "");
    const chatOf = (id: string) => { const first = firstOf(sessions, id); return first && first.id !== id ? `:c${first.id}` : ""; };
    return all.map((s) => ({ id: s.id, mark: `${s.n}:${s.last_id}:${s.rev}${chatOf(s.id)}${inherited.has(s.id) ? `:p${inherited.get(s.id)}` : ""}` }));
  } finally { db.close(); }
}

type ToolCallMeta = { name: string; args: string };

function normalizeArgs(raw: unknown): string {
  if (typeof raw === "string") {
    try { return JSON.stringify(JSON.parse(raw)); } catch { return raw.replace(/\r?\n/g, " "); }
  }
  return raw === undefined || raw === null ? "" : JSON.stringify(raw);
}

function collectToolCalls(raw: string | null, into: Map<string, ToolCallMeta>): void {
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    for (const call of parsed) {
      const id = typeof call?.id === "string" ? call.id : "";
      if (!id) continue;
      const name = String(call?.function?.name ?? call?.name ?? "").trim();
      const args = normalizeArgs(call?.function?.arguments ?? call?.arguments);
      into.set(id, { name, args });
    }
  } catch {  }
}

async function rowsForHermes(fp: string, opts: ReadOpts): Promise<Row[]> {
  type Found = { id: number; session: string; role: string; content: string | null; tool_call_id: string | null; tool_calls: string | null; tool_name: string | null; ts: number | null; compressed: number; cwd: string | null; repo: string | null };
  if (opts.unit === undefined) throw new Error("the hermes reader reads one session at a time");
  const db = openHermes(fp);
  let found: Found[];
  let inherited: { state: Inherited; started: number } | null = null;
  let chat: string | null = null;
  try {
    const mCols = columnsOf(db, "messages"), sCols = columnsOf(db, "sessions");
    if (!mCols.size || !sCols.size) return [];
    const active = mCols.has("active") ? "AND coalesce(m.active, 1) = 1" : "";
    const comp = mCols.has("_compressed_summary") ? "coalesce(m._compressed_summary, 0)" : "0";
    const cwd = sCols.has("cwd") ? "s.cwd" : "NULL";
    const repo = sCols.has("git_repo_root") ? "s.git_repo_root" : "NULL";
    found = db.prepare(`SELECT m.id, m.session_id AS session, m.role, m.content, m.tool_call_id, m.tool_calls, m.tool_name, m.timestamp AS ts, ${comp} AS compressed, ${cwd} AS cwd, ${repo} AS repo
      FROM messages m JOIN sessions s ON s.id = m.session_id
      WHERE m.session_id = ? ${active}
      ORDER BY m.timestamp, m.id`).all(opts.unit) as Found[];
    const state = opts.mark === undefined ? inheritedPrivate(db).get(opts.unit) : (/:p(chat|start)$/.exec(opts.mark)?.[1] as Inherited | undefined);
    const first = opts.mark === undefined ? firstOf(sessionsOf(db, sCols, active.replace(/m\./g, "")), opts.unit)?.id : /:c([^:]+)/.exec(opts.mark)?.[1];
    if (first && first !== opts.unit) chat = first;
    if (state) inherited = { state, started: (db.prepare("SELECT started_at FROM sessions WHERE id = ?").get(opts.unit) as { started_at: number }).started_at };
  } finally { db.close(); }

  const toolCalls = new Map<string, ToolCallMeta>();
  for (const f of found) if (f.role === "assistant") collectToolCalls(f.tool_calls, toolCalls);

  const rows: Row[] = [];
  const location = (f: Found) => {
    const dir = f.repo || f.cwd;
    return { folder: [f.cwd, f.repo].filter((p): p is string => !!p), project: dir ? projectKey(dir) : "?", session_id: f.session, path: fp, agent: "hermes" };
  };
  if (inherited && found.length) {
    const first = found[0];
    const ts = new Date(Math.min(inherited.started, first.ts ?? inherited.started) * 1000).toISOString();
    const place = { ...location(first), ts };
    rows.push(toolRow(place, opts, `hermes:inherit:${first.session}:${inherited.state}`, "memory_private",
      JSON.stringify({ action: inherited.state }), "Private, carried over from the session this one continues."));
  }
  for (const f of found) {
    const ts = typeof f.ts === "number" && Number.isFinite(f.ts) ? new Date(f.ts * 1000).toISOString() : null;
    const place = { ...location(f), ts };
    if (f.role === "tool") {
      const meta = f.tool_call_id ? toolCalls.get(f.tool_call_id) : undefined;
      const name = (f.tool_name ?? "").trim() || meta?.name || "";
      const output = typeof f.content === "string" ? f.content : "";
      if (!name && !output.trim()) continue;
      rows.push(toolRow(place, opts, `hermes:${f.ts ?? f.id}:tool:${f.tool_call_id ?? f.id}`, name || "tool", meta?.args ?? "", output));
      continue;
    }
    if (f.role !== "user" && f.role !== "assistant") continue;
    const text = typeof f.content === "string" ? f.content.trim() : "";
    if (!text) continue;
    const kind = f.compressed === 1 ? "injected" : classify(text);
    rows.push({ source: "transcript", ...place, role: f.role, text, hash: sha(`hermes:${f.ts ?? f.id}:${f.role}\n${text}`), kind, tool: null });
  }
  if (chat) for (const row of rows) row.chat = chat;
  return rows;
}

export const hermes: Reader = {
  id: "hermes", kind: "agent", agent: "hermes", keep: "append",
  roots: (cfg) => hermesDbPaths(cfg.hermesHome, cfg.hermesProfileOnly),
  match: () => true, units: hermesSessions, rows: rowsForHermes,
};
