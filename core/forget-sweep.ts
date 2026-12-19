import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, renameSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Backend } from "./backend.ts";
import { READERS } from "./harnesses.ts";
import { projectOf } from "./readers/shared.ts";
import { walkSources } from "./ingest.ts";
import { liveSessions } from "./live-sessions.ts";
import { closedChats, quietFor } from "./closed-chats.mjs";
import { STAGING, forgottenChats, isSessionId } from "./forget-list.mjs";
import { cleanForgotten, notePlans } from "./forget-clean.ts";
import { chatsHolding, pendingCodes, settlePending } from "./forget.ts";
import { readUserConfigOrNull } from "./user-config.mjs";
import { getConfig, readIndexSettings } from "./config.ts";
import { dropRecallLog } from "./migrations/recall-log.ts";
import { forgetMarks } from "./repeat-marks.ts";
import { keepPrivate } from "./mark.ts";
import { chatText, findCascade, runCascade } from "./cascade.ts";
import type { Row } from "./readers/types.ts";

const claude = READERS.find((r) => r.id === "claude")!;
const QUIET_MS = 5 * 60_000;
export { STAGING };
const PIECE = 16 * 1024 * 1024;
const SLUG = /"slug":"([^"]+)"/g;

const sessionOf = (fp: string) => (basename(dirname(fp)) === "subagents" ? basename(dirname(dirname(fp))) : basename(fp, ".jsonl"));
const fwd = (p: string) => p.replace(/\\/g, "/");

function ownEntries(projectsDir: string, projects: string[], staged: string, sid: string): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const p of projects) {
    for (const name of [`${sid}.jsonl`, sid]) {
      const from = join(projectsDir, p, name);
      if (existsSync(from)) out.push({ from, to: join(staged, p, name) });
    }
  }
  return out;
}

function layout(projectsDir: string): { root: string; projects: string[] } {
  let root = projectsDir;
  try { root = realpathSync(projectsDir); } catch {  }
  let projects: string[] = [];
  try { projects = readdirSync(projectsDir); } catch {  }
  return { root, projects };
}

const logsUnder = (dir: string): string[] =>
  !existsSync(dir) ? [] : statSync(dir).isDirectory() ? walkSources(dir).filter((f) => f.endsWith(".jsonl")) : dir.endsWith(".jsonl") ? [dir] : [];

function eachPiece(fp: string, each: (text: string) => void): void {
  const fd = openSync(fp, "r");
  try {
    const buf = Buffer.alloc(PIECE);
    let carry = "";
    for (let pos = 0; ;) {
      const n = readSync(fd, buf, 0, PIECE, pos);
      if (!n) break;
      pos += n;
      const text = carry + buf.toString("utf8", 0, n);
      const cut = text.lastIndexOf("\n");
      if (cut < 0) { carry = text; continue; }
      each(text.slice(0, cut));
      carry = text.slice(cut + 1);
    }
    if (carry) each(carry);
  } finally { closeSync(fd); }
}

export function holdersOf(projectsDir: string, keys: Set<string>, own: (fp: string) => boolean): Map<string, string> {
  const out = new Map<string, string>();
  if (!keys.size) return out;
  const unread: string[] = [];
  const ids = /"(?:uuid|tool_use_id|slug)":"([^"]+)"/g;
  for (const fp of walkSources(projectsDir, false, unread)) {
    if (!fp.endsWith(".jsonl") || own(fp)) continue;
    try { eachPiece(fp, (text) => { for (const m of text.matchAll(ids)) if (keys.has(m[1]) && !out.has(m[1])) out.set(m[1], fp); }); }
    catch { unread.push(fp); }
  }
  if (unread.length) throw new Error(`could not read ${unread.slice(0, 3).join(", ")}, which could hold a copy of the chat`);
  return out;
}

function stage(moves: { from: string; to: string }[], log: (s: string) => void): boolean {
  const done: { from: string; to: string }[] = [];
  for (const m of moves) {
    try { mkdirSync(dirname(m.to), { recursive: true }); renameSync(m.from, m.to); done.push(m); }
    catch (e) {
      const why = (e as NodeJS.ErrnoException).code === "EXDEV" ? "it is on another drive than the staging folder" : (e as Error).message;
      log(`\nforget: ${m.from} cannot move yet (${why}); nothing is removed this sweep\n`);
      for (const d of done.reverse()) { try { renameSync(d.to, d.from); } catch (e2) { log(`\nforget: ${d.to} could not move back: ${(e2 as Error).message}\n`); } }
      return false;
    }
  }
  return true;
}

export type ForgetOutcome = { sessions: string[]; removed: number; kept: number; hashes: string[] };
type Job = { sid: string; moves: { from: string; to: string }[]; staged: string; logs: string[]; indexed: { id: number; hash: string; key: string | null }[]; own: Map<string, string | null>; slugs: Set<string>; rows: Row[] };

export async function forgetWaiting(be: Backend, projectsDir: string, redactSecrets: boolean, now = Date.now(), log: (s: string) => void = () => {}): Promise<ForgetOutcome> {
  const out: ForgetOutcome = { sessions: [], removed: 0, kept: 0, hashes: [] };
  const config = readUserConfigOrNull();
  if (config === null) return out;
  const sids = forgottenChats(config).filter((c) => !c.agent || c.agent === "claude").map((c) => c.session).filter(isSessionId);
  if (!sids.length) return out;
  if (!existsSync(join(dirname(projectsDir), "sessions"))) {
    log(`\nforget: no sessions folder beside ${projectsDir}, so a running chat cannot be told apart; nothing is removed\n`);
    return out;
  }
  const live = liveSessions(projectsDir), closed = closedChats();
  const { root, projects } = layout(projectsDir);
  const quiet = (sid: string, logs: string[], at: number) => !logs.some((fp) => { const written = statSync(fp).mtimeMs; return at - written < quietFor(closed, sid, written, QUIET_MS); });

  const jobs: Job[] = [];
  for (const sid of sids) {
    if (live.has(sid)) continue;
    try {
      const staged = join(dirname(root), STAGING, sid);
      const moves = ownEntries(projectsDir, projects, staged, sid);
      const indexed = be.sessionRows(sid);
      if (!moves.length && !indexed.length) {
        if (existsSync(staged)) {
          try { rmSync(staged, { recursive: true, force: true, maxRetries: 3 }); }
          catch (e) { log(`\nforget: ${staged} is deleted at a later sweep: ${(e as Error).message}\n`); }
        }
        continue;
      }
      const logs = [...moves.flatMap((m) => logsUnder(m.from)), ...logsUnder(staged)];
      if (!quiet(sid, logs, now)) continue;
      const own = new Map<string, string | null>(), rows: Row[] = [];
      for (const fp of logs) for (const r of [redactSecrets, !redactSecrets]) for (const row of await claude.rows(fp, { redactSecrets: r })) {
        own.set(row.hash, row.key ?? null);
        if (r === redactSecrets) rows.push(row);
      }
      const slugs = new Set<string>();
      for (const fp of logs) eachPiece(fp, (text) => { for (const m of text.matchAll(SLUG)) slugs.add(m[1]); });
      jobs.push({ sid, moves, staged, logs, indexed, own, slugs, rows });
    } catch (e) { log(`\nforget: ${sid} waits for the next sweep: ${(e as Error).message}\n`); }
  }
  if (!jobs.length) return out;

  const keys = new Set(jobs.flatMap((j) => [...j.own.values(), ...j.indexed.map((r) => r.key), ...j.slugs]).filter((k): k is string => !!k));
  const mine = new Set(jobs.flatMap((j) => j.logs.map(fwd)));
  const scanned = Date.now();
  let holders: Map<string, string>;
  try { holders = holdersOf(projectsDir, keys, (fp) => mine.has(fwd(fp))); }
  catch (e) { log(`\nforget: waits for the next sweep: ${(e as Error).message}\n`); return out; }
  const born = walkSources(projectsDir).find((fp) => fp.endsWith(".jsonl") && !mine.has(fwd(fp)) && statSync(fp).birthtimeMs >= scanned);
  if (born) { log(`\nforget: ${born} began during the read; every forget waits for the next sweep\n`); return out; }
  const shared = (key: string | null) => !!key && holders.has(key);

  for (const j of jobs) {
    try {
      if (liveSessions(projectsDir).has(j.sid) || !quiet(j.sid, j.logs.filter((fp) => existsSync(fp)), Date.now())) continue;
      notePlans(j.sid, [...j.slugs].filter((s) => !holders.has(s)));
      if (!stage(j.moves, log)) continue;
      const keyOf = (r: { hash: string; key: string | null }) => r.key ?? j.own.get(r.hash) ?? null;
      const move = j.indexed.filter((r) => shared(keyOf(r))).map((r) => {
        const fp = holders.get(keyOf(r)!)!;
        return { id: r.id, session: sessionOf(fp), path: fp, project: projectOf(fp) };
      });
      const purge = j.indexed.filter((r) => !shared(keyOf(r))).map((r) => r.id);
      const candidates = [...new Set([...[...j.own].filter(([, k]) => !shared(k)).map(([h]) => h), ...j.indexed.filter((r) => !shared(keyOf(r))).map((r) => r.hash)])];
      const elsewhere = be.hashesElsewhere(candidates, j.sid);
      const gone = candidates.filter((h) => !elsewhere.has(h)), goneSet = new Set(gone);
      const found = findCascade(be, projectsDir, dirname(getConfig().dbPath), chatText(j.rows, (r) => goneSet.has(r.hash)), gone, new Set([...purge, ...move.map((m) => m.id)]), new Set([j.sid]));
      await runCascade(be, found, { projectsDir, redactSecrets, dataDir: dirname(getConfig().dbPath) }, log);
      const indexedKey = new Map(j.indexed.map((r) => [r.hash, r.key]));
      keepPrivate(be, move.map((m) => m.id));
      be.forgetRows(gone.map((h) => ({ hash: h, key: j.own.get(h) ?? indexedKey.get(h) ?? null })), purge, move);
      out.sessions.push(j.sid);
      out.removed += purge.length;
      out.kept += move.length;
      out.hashes.push(...gone);
      try { rmSync(j.staged, { recursive: true, force: true, maxRetries: 3 }); }
      catch (e) { log(`\nforget: ${j.staged} is deleted at the next sweep: ${(e as Error).message}\n`); }
      log(`\nforgot chat ${j.sid}: removed ${purge.length} row(s), its transcript and the folder beside it; ${move.length} turn(s) another chat also holds stay with that chat\n`);
    } catch (e) { log(`\nforget: ${j.sid} waits for the next sweep: ${(e as Error).message}\n`); }
  }
  if (out.removed) {
    try { be.optimizeKeywords(); } catch (e) { log(`\nforget: the keyword tables were not rewritten: ${(e as Error).message}\n`); }
    if (!be.checkpointTruncate()) log("\nforget: a reader held the index, so its log still holds removed text until the next checkpoint\n");
  }
  return out;
}

const PENDING_MS = 24 * 3600_000;

export function resolvePending(projectsDir: string, now = Date.now(), log: (s: string) => void = () => {}): void {
  const codes = pendingCodes(readUserConfigOrNull());
  if (!codes.length) return;
  const unread: string[] = [];
  const files = walkSources(projectsDir, false, unread).filter((f) => f.endsWith(".jsonl"));
  for (const { code, at } of codes) {
    try {
      const missed = [...unread];
      const found = chatsHolding(files, code, at, missed);
      if (found.length === 1 && !missed.length) { settlePending(code, found[0]); log(`\nforget: chat ${found[0].session} holds ${code}, so it is forgotten\n`); continue; }
      const old = now - at > PENDING_MS;
      if (missed.length) log(`\nforget: could not read ${missed.slice(0, 3).join(", ")}, which could hold ${code}, so no chat is forgotten for it${old ? "; the code is dropped" : " this sweep"}\n`);
      else if (found.length > 1) log(`\nforget: ${found.length} chats hold ${code} (${found.map((h) => h.session).join(", ")}), so neither is forgotten${old ? "; the code is dropped" : ""}. Call memory_forget again in the chat to forget\n`);
      else if (old) log(`\nforget: no chat holds ${code} a day after the call; the code is dropped\n`);
      if (old) settlePending(code, null);
    } catch (e) { log(`\nforget: ${code} waits for the next sweep: ${(e as Error).message}\n`); }
  }
}

export function jobDone(be: Backend, projectsDir: string, sid: string): boolean {
  if (!existsSync(join(dirname(projectsDir), "sessions")) || liveSessions(projectsDir).has(sid)) return false;
  const { root, projects } = layout(projectsDir);
  return !ownEntries(projectsDir, projects, "", sid).length && !existsSync(join(dirname(root), STAGING, sid)) && !be.sessionRows(sid).length;
}

export async function forgetOthers(be: Backend, log: (s: string) => void): Promise<void> {
  const chats = forgottenChats(readUserConfigOrNull());
  be.tombChats(chats);
  const cfg = getConfig();
  const opts = { projectsDir: cfg.projectsDir, dataDir: dirname(cfg.dbPath), redactSecrets: readIndexSettings().redactSecrets };
  const { forgetIndexed } = await import("./forget-index.ts");
  const { codexContextFiles } = await import("./codex-context.mjs");
  for (const c of chats) if (c.agent === "codex") {
    const [, fp] = codexContextFiles(c.session);
    try { rmSync(fp, { force: true }); } catch (e) { log(`\nforget: ${fp} is deleted at a later sweep: ${(e as Error).message}\n`); }
  }
  const byAgent = new Map<string, string[]>();
  for (const c of chats) {
    if (!c.agent || c.agent === "claude" || !be.sessionRows(c.session).length) continue;
    byAgent.set(c.agent, [...(byAgent.get(c.agent) ?? []), c.session]);
  }
  for (const [agent, sessions] of byAgent) {
    try {
      const { removed } = await forgetIndexed(be, opts, sessions, agent, log);
      log(`\nforgot ${sessions.length} ${agent} session(s): removed ${removed} row(s)\n`);
    } catch (e) { log(`\nforget: ${sessions.length} ${agent} session(s) wait for the next sweep: ${(e as Error).message}\n`); }
  }
}

export async function forgetStep(be: Backend, log: (s: string) => void): Promise<void> {
  try {
    const cfg = getConfig();
    resolvePending(cfg.projectsDir, Date.now(), log);
    const done = await forgetWaiting(be, cfg.projectsDir, readIndexSettings().redactSecrets, Date.now(), log);
    if (done.hashes.length) {
      dropRecallLog(dirname(cfg.dbPath));
      for (const f of forgetMarks(done.hashes, (h) => be.idsOfHashes([h]).length > 0)) log(`\nforget: a removed turn led a repeats group saved to ${f}; that file is yours to delete\n`);
    }
    cleanForgotten(cfg.projectsDir, (sid) => jobDone(be, cfg.projectsDir, sid), log);
    await forgetOthers(be, log);
    const { deleteClosedCodex } = await import("./codex-delete.ts");
    await deleteClosedCodex(be, log);
    const { forgetAgyFiles } = await import("./agy-forget.ts");
    const agy = forgottenChats(readUserConfigOrNull()).filter((c) => c.agent === "agy" || !c.agent).map((c) => c.session);
    forgetAgyFiles(cfg.antigravityHome, join(cfg.antigravityHome, "plugin_data", "memhole"), agy, Date.now(), log);
  } catch (e) {
    log(`\nforget: waits for the next sweep: ${(e as Error).message}\n`);
  }
}
