import { closeSync, existsSync, openSync, readdirSync, readSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Backend } from "./backend.ts";
import { READERS } from "./harnesses.ts";
import { REMOVED, projectOf } from "./readers/shared.ts";
import { walkSources } from "./ingest.ts";
import { liveSessions } from "./live-sessions.ts";
import { forgetCuts } from "./forget-list.mjs";
import { dropHistory, historyLocked, historyPastes, namedEntries, tempEntries } from "./forget-clean.ts";
import { holdersOf } from "./forget-sweep.ts";
import { savedOutputs, scrubEvent } from "./remove.ts";
import { renameRetryingAsync } from "./rename.mjs";
import { chatFiles, chatText, findCascade, runCascade } from "./cascade.ts";
import type { Row } from "./readers/types.ts";
import { readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";
import { getConfig, readIndexSettings } from "./config.ts";
import { dropRecallLog } from "./migrations/recall-log.ts";
import { forgetMarks } from "./repeat-marks.ts";

const claude = READERS.find((r) => r.id === "claude")!;
const QUIET_MS = 5 * 60_000;
const PIECE = 16 * 1024 * 1024;
const COPY_LINE = /^\{"type":"(api-request-blob|queue-operation|last-prompt)"/;
const HEAD = 200;
const LEAD = "The user sent a new message while you were working:\n";
const SLUG = /"slug":"([^"]+)"/g;
const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/i;

type Cut = { sid: string; from: string; at: number };
type FilePlan = { fp: string; cutAt: number | null; stamp: string; keys: Set<string>; scrub: Set<string>; texts: Set<string>; slugs: Set<string> };
export type CutOutcome = { sessions: string[]; removed: number; hashes: string[] };

const stampOf = (fp: string) => { const st = statSync(fp); return `${st.size}:${st.mtimeMs}`; };
const isLineKey = (k: unknown): k is string => typeof k === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(k);
const fwd = (p: string) => p.replace(/\\/g, "/");

function eachLine(fp: string, each: (line: string, start: number) => boolean | void): void {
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
  if (!ev || typeof ev !== "object") return;
  if (!isLineKey(ev.uuid)) return;
  plan.keys.add(ev.uuid);
  plan.scrub.add(ev.uuid);
  const text = (t: unknown) => {
    if (typeof t !== "string" || !t.trim() || t === REMOVED) return;
    plan.texts.add(t);
    if (t.length >= HEAD) plan.texts.add(`\u0001${t.slice(0, HEAD)}`);
  };
  const blocks = (c: unknown) => {
    if (typeof c === "string") { text(c); return; }
    if (!Array.isArray(c)) return;
    for (const b of c) {
      if (b?.type === "tool_use" && isLineKey(b.id)) { plan.keys.add(b.id); plan.scrub.add(b.id); }
      if (b?.type === "tool_result" && isLineKey(b.tool_use_id)) plan.keys.add(b.tool_use_id);
      if (b?.type === "text") text(b.text);
      if (b?.type === "thinking") text(b.thinking);
    }
  };
  blocks(ev.message?.content);
  if (ev.attachment?.type === "queued_command") {
    blocks(ev.attachment.prompt);
    if (typeof ev.attachment.prompt === "string" && ev.attachment.prompt.trim()) plan.texts.add(`${LEAD}${ev.attachment.prompt}\n\n`);
  }
}

const isCopy = (t: unknown, texts: Set<string>) => typeof t === "string" &&
  (texts.has(t) || (t.length >= HEAD && texts.has(`\u0001${t.slice(0, HEAD)}`)) || (t.startsWith(LEAD) && [...texts].some((q) => q.startsWith(LEAD) && t.startsWith(q))));

function scrubCopy(ev: any, texts: Set<string>): boolean {
  const field = ev?.type === "queue-operation" ? "content" : ev?.type === "last-prompt" ? "lastPrompt" : null;
  if (field) { if (!isCopy(ev[field], texts)) return false; ev[field] = REMOVED; return true; }
  const m = ev?.type === "api-request-blob" ? ev.message : null;
  if (!m || typeof m !== "object") return false;
  if (typeof m.content === "string") { if (!isCopy(m.content, texts)) return false; m.content = REMOVED; return true; }
  if (!Array.isArray(m.content)) return false;
  let changed = false;
  m.content = m.content.map((b: any) => {
    const t = b?.type === "text" ? b.text : b?.type === "thinking" ? b.thinking : null;
    if (!isCopy(t, texts)) return b;
    changed = true;
    return { type: "text", text: REMOVED };
  });
  return changed;
}

function planFile(fp: string, at: number): FilePlan {
  const plan: FilePlan = { fp, cutAt: null, stamp: stampOf(fp), keys: new Set(), scrub: new Set(), texts: new Set(), slugs: new Set() };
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
          if (COPY_LINE.test(line)) changed = scrubCopy(ev, plan.texts) || changed;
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
  const claudeHome = dirname(projectsDir);
  for (const c of cuts) {
    try {
      const files = chatFiles(projectsDir, c.sid);
      const quiet = () => !files.some((fp) => existsSync(fp) && now - statSync(fp).mtimeMs < QUIET_MS);
      if (liveSessions(projectsDir).has(c.sid) || !quiet()) continue;
      const plans = files.map((fp) => planFile(fp, c.at));
      const keys = new Set(plans.flatMap((p) => [...p.keys]));
      const kept = new Set<string>(), cutRows = new Map<string, string | null>(), rows: Row[] = [];
      for (const p of plans) for (const r of [redactSecrets, !redactSecrets]) for (const row of await claude.rows(p.fp, { redactSecrets: r })) {
        const late = (row.key && keys.has(row.key)) || (row.ts !== null && Date.parse(row.ts) >= c.at);
        if (late) cutRows.set(row.hash, row.key ?? null); else kept.add(row.hash);
        if (r === redactSecrets) rows.push(row);
      }
      const indexed = be.sessionRows(c.sid).filter((r) => !kept.has(r.hash) && ((r.key && keys.has(r.key)) || r.ts === null || Date.parse(r.ts) >= c.at));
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
      be.forgetRows(gone.map((h) => ({ hash: h, key: cutRows.get(h) ?? keyOf.get(h) ?? null })), purge, move);
      out.hashes.push(...gone);
      out.removed += purge.length;
      if (liveSessions(projectsDir).has(c.sid)) { log(`\nforget: ${c.sid} was opened again; its files are cut at a later sweep\n`); continue; }
      for (const f of [...keys].flatMap((k) => savedOutputs(files, k))) rmSync(f, { force: true });
      for (const p of plans) await cutFile(p);
      const since = c.at;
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
