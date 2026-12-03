import { closeSync, existsSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Backend } from "./backend.ts";
import { READERS } from "./harnesses.ts";
import { projectOf } from "./readers/shared.ts";
import { walkSources } from "./ingest.ts";
import { liveSessions } from "./live-sessions.ts";
import { closedChats, quietFor } from "./closed-chats.mjs";
import { forgetCuts } from "./forget-list.mjs";
import { dropHistory, historyLocked, historyPastes, namedEntries, tempEntries, typedSince } from "./forget-clean.ts";
import { holdersOf } from "./forget-sweep.ts";
import { dropOutput, isLineKey, savedOutputs, scrubEvent } from "./remove.ts";
import { COPY_LINE, newTraces, scrubCopy, traceLine, type Traces } from "./line-traces.ts";
import { renameRetryingAsync } from "./rename.mjs";
import { chatFiles, chatText, findCascade, runCascade } from "./cascade.ts";
import type { Row } from "./readers/types.ts";
import { readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";
import { getConfig, readIndexSettings } from "./config.ts";
import { dropRecallLog } from "./migrations/recall-log.ts";
import { forgetMarks } from "./repeat-marks.ts";
import { keepPrivate } from "./mark.ts";
import { MARKER_TOOL, spansOf } from "./visibility.ts";

const claude = READERS.find((r) => r.id === "claude")!;
const QUIET_MS = 5 * 60_000;
const PIECE = 16 * 1024 * 1024;
const SLUG = /"slug":"([^"]+)"/g;
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/i;

type Cut = { sid: string; from: string; at: number };
type FilePlan = { fp: string; cutAt: number | null; stamp: string; keys: Set<string>; scrub: Set<string>; traces: Traces; slugs: Set<string> };
export type CutOutcome = { sessions: string[]; removed: number; hashes: string[] };

const stampOf = (fp: string) => { const st = statSync(fp); return `${st.size}:${st.mtimeMs}`; };
const fwd = (p: string) => p.replace(/\\/g, "/");

export function eachLine(fp: string, each: (line: string, start: number) => boolean | void): void {
  const fd = openSync(fp, "r");
  try {
    const buf = Buffer.alloc(PIECE);
    let carry = Buffer.alloc(0), base = 0;
    for (let pos = 0; ;) {
      const n = readSync(fd, buf, 0, PIECE, pos);
      if (!n) break;
      pos += n;
      const chunk = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      let s = 0;
      for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, s)) {
        if (each(chunk.toString("utf8", s, i), base + s) === false) return;
        s = i + 1;
      }
      carry = Buffer.from(chunk.subarray(s));
      base += s;
    }
    if (carry.length) each(carry.toString("utf8"), base);
  } finally { closeSync(fd); }
}

const parse = (line: string): any => { try { return JSON.parse(line); } catch { return null; } };

function collect(ev: any, plan: FilePlan): void {
  if (!isLineKey(ev?.uuid)) return;
  plan.keys.add(ev.uuid);
  plan.scrub.add(ev.uuid);
  traceLine(ev, ev.uuid, plan.traces);
  const c = ev.message?.content;
  for (const b of Array.isArray(c) ? c : []) {
    if (b?.type === "tool_use" && isLineKey(b.id)) { plan.keys.add(b.id); plan.scrub.add(b.id); }
    if (b?.type === "tool_result" && isLineKey(b.tool_use_id)) { plan.keys.add(b.tool_use_id); traceLine(ev, b.tool_use_id, plan.traces); }
  }
}

function planFile(fp: string, at: number): FilePlan {
  const plan: FilePlan = { fp, cutAt: null, stamp: stampOf(fp), keys: new Set(), scrub: new Set(), traces: newTraces(), slugs: new Set() };
  eachLine(fp, (line, start) => {
    for (const m of line.matchAll(SLUG)) plan.slugs.add(m[1]);
    const ev = parse(line);
    if (plan.cutAt === null) {
      const t = typeof ev?.timestamp === "string" ? Date.parse(ev.timestamp) : NaN;
      if (!(t >= at)) return;
      plan.cutAt = start;
    }
    collect(ev, plan);
  });
  return plan;
}

async function cutFile(plan: FilePlan): Promise<void> {
  if (plan.cutAt === null) return;
  if (stampOf(plan.fp) !== plan.stamp) throw new Error(`${plan.fp} changed since it was read`);
  if (plan.cutAt === 0) { rmSync(plan.fp, { force: true }); return; }
  const tmp = `${plan.fp}.${process.pid}.cut-tmp`;
  const fd = openSync(tmp, "w");
  try {
    const keys = [...plan.scrub];
    eachLine(plan.fp, (line, start) => {
      if (start >= plan.cutAt!) return false;
      let out = line;
      const held = keys.filter((k) => line.includes(k));
      if (held.length || COPY_LINE.test(line)) {
        const ev = parse(line);
        if (ev) {
          let changed = false;
          for (const k of held) changed = scrubEvent(ev, k) || changed;
          if (COPY_LINE.test(line)) changed = scrubCopy(ev, plan.traces) || changed;
          if (changed) out = JSON.stringify(ev);
        }
      }
      writeSync(fd, out + "\n");
    });
    closeSync(fd);
    if (stampOf(plan.fp) !== plan.stamp) throw new Error(`${plan.fp} changed while it was cut`);
    await renameRetryingAsync(tmp, plan.fp);
  } catch (e) {
    try { closeSync(fd); } catch {  }
    rmSync(tmp, { force: true });
    throw e;
  }
}

function dropEntry(c: Cut): void {
  withConfigLock(() => {
    const cfg = readUserConfigOrNull();
    if (cfg === null || !Array.isArray(cfg.forget)) return;
    writeUserConfig({ forget: cfg.forget.filter((e: any) => !(e?.session === c.sid && e.from === c.from)) });
  });
}

export async function cutWaiting(be: Backend, projectsDir: string, redactSecrets: boolean, now = Date.now(), log: (s: string) => void = () => {}): Promise<CutOutcome> {
  const out: CutOutcome = { sessions: [], removed: 0, hashes: [] };
  const config = readUserConfigOrNull();
  if (config === null) return out;
  const cuts: Cut[] = [...forgetCuts(config)].filter(([, from]) => from).map(([sid, from]) => ({ sid, from, at: Date.parse(from) }));
  if (!cuts.length) return out;
  if (!existsSync(join(dirname(projectsDir), "sessions"))) {
    log(`\nforget: no sessions folder beside ${projectsDir}, so a running chat cannot be told apart; nothing is cut\n`);
    return out;
  }
  const claudeHome = dirname(projectsDir), closed = closedChats();
  for (const c of cuts) {
    try {
      const files = chatFiles(projectsDir, c.sid);
      const quiet = () => !files.some((fp) => { if (!existsSync(fp)) return false; const at = statSync(fp).mtimeMs; return now - at < quietFor(closed, c.sid, at, QUIET_MS); });
      if (liveSessions(projectsDir).has(c.sid) || !quiet()) continue;
      const plans = files.map((fp) => planFile(fp, c.at));
      const keys = new Set(plans.flatMap((p) => [...p.keys]));
      const kept = new Set<string>(), cutRows = new Map<string, string | null>(), rows: Row[] = [];
      for (const p of plans) for (const r of [redactSecrets, !redactSecrets]) for (const row of await claude.rows(p.fp, { redactSecrets: r })) {
        const late = (row.key && keys.has(row.key)) || (row.ts !== null && Date.parse(row.ts) >= c.at);
        if (late) cutRows.set(row.hash, row.key ?? null); else kept.add(row.hash);
        if (r === redactSecrets) rows.push(row);
      }
      const covers = spansOf(be).get(c.sid)?.some((s) => !(Date.parse(s.from) >= c.at) && (s.to === null || Date.parse(s.to) >= c.at));
      const rowsNow = be.sessionRows(c.sid);
      if (covers) for (const r of rowsNow) if (r.tool?.endsWith(MARKER_TOOL)) { kept.add(r.hash); cutRows.delete(r.hash); }
      const indexed = rowsNow.filter((r) => !kept.has(r.hash) && ((r.key && keys.has(r.key)) || r.ts === null || Date.parse(r.ts) >= c.at));
      const mine = new Set(files.map(fwd));
      const slugs = [...new Set(plans.flatMap((p) => [...p.slugs]))].filter((x) => SAFE_SLUG.test(x));
      const scanned = Date.now();
      const holders = holdersOf(projectsDir, new Set([...keys, ...slugs, ...indexed.map((r) => r.key).filter(isLineKey)]), (fp) => mine.has(fwd(fp)));
      const born = walkSources(projectsDir).find((fp) => fp.endsWith(".jsonl") && !mine.has(fwd(fp)) && statSync(fp).birthtimeMs >= scanned);
      if (born) { log(`\nforget: ${born} began during the read; the cut of ${c.sid} waits for the next sweep\n`); continue; }
      const shared = (k: string | null) => !!k && holders.has(k);
      const move = indexed.filter((r) => shared(r.key)).map((r) => { const fp = holders.get(r.key!)!; return { id: r.id, session: sessionOfFile(fp), path: fp, project: projectOf(fp) }; });
      const purge = indexed.filter((r) => !shared(r.key)).map((r) => r.id);
      const candidates = [...new Set([...cutRows].filter(([, k]) => !shared(k)).map(([h]) => h).concat(indexed.filter((r) => !shared(r.key)).map((r) => r.hash)))];
      const elsewhere = be.hashesElsewhere(candidates, c.sid);
      const gone = candidates.filter((h) => !elsewhere.has(h)), goneSet = new Set(gone);
      const found = findCascade(be, projectsDir, dirname(getConfig().dbPath), chatText(rows, (r) => goneSet.has(r.hash)), gone, new Set([...purge, ...move.map((m) => m.id)]), new Set([c.sid]));
      await runCascade(be, found, { projectsDir, redactSecrets, dataDir: dirname(getConfig().dbPath) }, log);
      const keyOf = new Map(indexed.map((r) => [r.hash, r.key]));
      keepPrivate(be, move.map((m) => m.id));
      be.forgetRows(gone.map((h) => ({ hash: h, key: cutRows.get(h) ?? keyOf.get(h) ?? null })), purge, move);
      out.hashes.push(...gone);
      out.removed += purge.length;
      if (liveSessions(projectsDir).has(c.sid)) { log(`\nforget: ${c.sid} was opened again; its files are cut at a later sweep\n`); continue; }
      savedOutputs(files, [...keys], new Set(plans.flatMap((p) => [...p.traces.saved]))).forEach(dropOutput);
      for (const p of plans) await cutFile(p);
      const since = typedSince(c.at);
      if (historyPastes(claudeHome, c.sid, since) !== null && historyLocked(claudeHome)) { log(`\nforget: history.jsonl is locked; ${c.sid}'s cut finishes at the next sweep\n`); continue; }
      const pastes = historyPastes(claudeHome, c.sid, since) ?? [];
      const projects = [...new Set(files.map((fp) => projectOf(fp)))];
      const plansLater = slugs.filter((x) => !holders.has(x)).map((x) => join(claudeHome, "plans", `${x}.md`)).filter((f) => existsSync(f) && statSync(f).mtimeMs >= c.at);
      const targets = [...pastes.map((h) => join(claudeHome, "paste-cache", `${h}.txt`)), ...laterEntries(claudeHome, c.sid, c.at), ...tempEntries(c.sid, projects), ...plansLater];
      const failed = targets.filter((t) => { try { rmSync(t, { recursive: true, force: true, maxRetries: 3 }); return false; } catch { return true; } });
      if (failed.length) { log(`\nforget: ${failed.length} file(s) of ${c.sid} go at the next sweep, such as ${failed[0]}\n`); continue; }
      if (dropHistory(claudeHome, c.sid, since) === null) { log(`\nforget: history.jsonl is locked; ${c.sid}'s cut finishes at the next sweep\n`); continue; }
      dropEntry(c);
      out.sessions.push(c.sid);
      log(`\nforget: cut chat ${c.sid} from ${c.from}: removed ${purge.length} row(s); ${move.length} turn(s) another chat also holds stay with that chat\n`);
    } catch (e) { log(`\nforget: the cut of ${c.sid} waits for the next sweep: ${(e as Error).message}\n`); }
  }
  return out;
}

function laterEntries(claudeHome: string, sid: string, at: number): string[] {
  const out: string[] = [];
  for (const e of namedEntries(claudeHome, sid)) {
    try {
      if (!statSync(e).isDirectory()) { if (statSync(e).mtimeMs >= at) out.push(e); continue; }
      for (const f of walkFiles(e)) if (statSync(f).mtimeMs >= at) out.push(f);
    } catch { out.push(e); }
  }
  return out;
}

const walkFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walkFiles(join(dir, d.name)) : [join(dir, d.name)]));

function sessionOfFile(fp: string): string {
  const parts = fwd(fp).split("/");
  const i = parts.lastIndexOf("subagents");
  return i > 0 ? parts[i - 1] : parts[parts.length - 1].replace(/\.jsonl$/, "");
}

export async function cutStep(be: Backend, log: (s: string) => void): Promise<void> {
  try {
    const cfg = getConfig();
    const done = await cutWaiting(be, cfg.projectsDir, readIndexSettings().redactSecrets, Date.now(), log);
    if (done.hashes.length) {
      dropRecallLog(dirname(cfg.dbPath));
      for (const f of forgetMarks(done.hashes, (h) => be.idsOfHashes([h]).length > 0)) log(`\nforget: a removed turn led a repeats group saved to ${f}; that file is yours to delete\n`);
    }
    if (done.removed) {
      try { be.optimizeKeywords(); } catch (e) { log(`\nforget: the keyword tables were not rewritten: ${(e as Error).message}\n`); }
      if (!be.checkpointTruncate()) log("\nforget: a reader held the index, so its log still holds removed text until the next checkpoint\n");
    }
  } catch (e) {
    log(`\nforget: the cut waits for the next sweep: ${(e as Error).message}\n`);
  }
}
