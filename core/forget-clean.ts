import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { renameRetrying } from "./rename.mjs";
import { STAGING, isSessionId } from "./forget-list.mjs";
import { readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";

const STALE_MS = 10_000;
const SKIP = new Set(["projects", "sessions", STAGING]);
const PASTE = /"contentHash":"([0-9a-f]+)"/g;

function historyPath(claudeHome: string): string {
  const path = join(claudeHome, "history.jsonl");
  try { return realpathSync(path); } catch { return path; }
}

type Which = (line: any) => boolean;
const every: Which = () => true;
export const typedSince = (since: number): Which => (h) => !(typeof h.timestamp === "number" && h.timestamp < since);

function splitHistory(text: string, sid: string, pick: Which): { kept: string[]; pastes: string[] } | null {
  const needle = `"sessionId":"${sid}"`;
  if (!text.includes(needle)) return null;
  const kept: string[] = [], pastes: string[] = [];
  let any = false;
  for (const line of text.split("\n")) {
    let mine = false;
    if (line.includes(needle)) {
      try { const h = JSON.parse(line); mine = h.sessionId === sid && pick(h); }
      catch {  }
    }
    if (!mine) { kept.push(line); continue; }
    any = true;
    for (const m of line.matchAll(PASTE)) pastes.push(m[1]);
  }
  if (!any) return null;
  const left = kept.join("\n");
  return { kept, pastes: [...new Set(pastes)].filter((h) => !left.includes(`"contentHash":"${h}"`)) };
}

export function historyPastes(claudeHome: string, sid: string, pick = every): string[] | null {
  const path = historyPath(claudeHome);
  if (!existsSync(path)) return null;
  return splitHistory(readFileSync(path, "utf8"), sid, pick)?.pastes ?? null;
}

export function historyLocked(claudeHome: string): boolean {
  try { return Date.now() - statSync(`${historyPath(claudeHome)}.lock`).mtimeMs < STALE_MS; } catch { return false; }
}

export function dropHistory(claudeHome: string, sid: string, pick = every): string[] | null {
  const path = historyPath(claudeHome);
  if (!existsSync(path) || !splitHistory(readFileSync(path, "utf8"), sid, pick)) return [];
  const lock = `${path}.lock`;
  try { mkdirSync(lock); }
  catch {
    try { if (Date.now() - statSync(lock).mtimeMs < STALE_MS) return null; rmdirSync(lock); mkdirSync(lock); } catch { return null; }
  }
  const tmp = `${path}.${process.pid}.forget-tmp`;
  try {
    const split = splitHistory(readFileSync(path, "utf8"), sid, pick);
    if (!split) return [];
    writeFileSync(tmp, split.kept.join("\n"));
    renameRetrying(tmp, path, 200);
    return split.pastes;
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  } finally {
    try { rmdirSync(lock); } catch {  }
  }
}

export function dropTyped(claudeHome: string, sid: string, pick: Which): boolean {
  const pastes = historyPastes(claudeHome, sid, pick);
  if (pastes === null) return true;
  if (historyLocked(claudeHome)) return false;
  for (const h of pastes) rmSync(join(claudeHome, "paste-cache", `${h}.txt`), { force: true });
  return dropHistory(claudeHome, sid, pick) !== null;
}

export function namedEntries(claudeHome: string, sid: string): string[] {
  const out: string[] = [];
  let dirs: string[] = [];
  try { dirs = readdirSync(claudeHome); } catch { return out; }
  for (const d of dirs) {
    if (SKIP.has(d)) continue;
    const dir = join(claudeHome, d);
    let names: string[] = [];
    try { if (!statSync(dir).isDirectory()) continue; names = readdirSync(dir); } catch { continue; }
    for (const n of names) if (n.includes(sid)) out.push(join(dir, n));
  }
  return out;
}

export const projectOfTranscript = (fp: string) => basename(basename(dirname(fp)) === "subagents" ? dirname(dirname(dirname(fp))) : dirname(fp));

export const dumpsOf = (projects: string[]): string[] =>
  projects.flatMap((p) => ["claude-last-session", "codex-last-session"].map((d) => join(tmpdir(), d, `${p}.md`))).filter((f) => existsSync(f));

export function tempEntries(sid: string, projects: string[]): string[] {
  const out: string[] = [];
  const root = join(tmpdir(), "claude");
  let hashes: string[] = [];
  try { hashes = readdirSync(root); } catch {  }
  for (const h of hashes) if (existsSync(join(root, h, sid))) out.push(join(root, h, sid));
  return [...out, ...dumpsOf(projects)];
}

type Entry = { session?: unknown; transcript?: unknown; cleaned?: unknown; plans?: unknown; from?: unknown };

const SAFE_SLUG = /^[a-z0-9][a-z0-9-]*$/i;

export function notePlans(sid: string, slugs: string[]): void {
  if (!slugs.length) return;
  withConfigLock(() => {
    const c = readUserConfigOrNull();
    if (c === null || !Array.isArray(c.forget)) throw new Error("config.json does not parse, so the chat's plan files cannot be recorded");
    writeUserConfig({ forget: (c.forget as Entry[]).map((x) => (x?.session === sid
      ? { ...x, plans: [...new Set([...(Array.isArray(x.plans) ? x.plans : []), ...slugs])] } : x)) });
  });
}

export function cleanForgotten(projectsDir: string, done: (sid: string) => boolean, log: (s: string) => void = () => {}): string[] {
  const config = readUserConfigOrNull();
  if (config === null || !Array.isArray(config.forget)) return [];
  const claudeHome = dirname(projectsDir);
  const cleaned: string[] = [];
  for (const e of config.forget as Entry[]) {
    const sid = e?.session;
    if (!isSessionId(sid) || e.cleaned || e.from !== undefined || !done(sid as string)) continue;
    const s = (sid as string).toLowerCase();
    try {
      const pastes = historyPastes(claudeHome, s);
      if (pastes !== null && historyLocked(claudeHome)) { log(`\nforget: history.jsonl is locked; ${s}'s files go at the next sweep\n`); continue; }
      const projects = typeof e.transcript === "string" ? [projectOfTranscript(e.transcript)] : [];
      const plans = (Array.isArray(e.plans) ? e.plans : []).filter((p): p is string => typeof p === "string" && SAFE_SLUG.test(p));
      const targets = [...(pastes ?? []).map((h) => join(claudeHome, "paste-cache", `${h}.txt`)), ...plans.map((p) => join(claudeHome, "plans", `${p}.md`)),
        ...namedEntries(claudeHome, s), ...tempEntries(s, projects)];
      const failed = targets.filter((t) => { try { rmSync(t, { recursive: true, force: true, maxRetries: 3 }); return false; } catch { return true; } });
      if (failed.length) { log(`\nforget: ${failed.length} file(s) of ${s} go at the next sweep, such as ${failed[0]}\n`); continue; }
      if (dropHistory(claudeHome, s) === null) { log(`\nforget: history.jsonl is locked; ${s}'s lines go at the next sweep\n`); continue; }
      cleaned.push(sid as string);
      log(`\nforget: removed ${s}'s prompt history and ${targets.length} other file(s) and folder(s)\n`);
    } catch (err) { log(`\nforget: ${s}'s files wait for the next sweep: ${(err as Error).message}\n`); }
  }
  if (cleaned.length) {
    withConfigLock(() => {
      const c = readUserConfigOrNull();
      if (c === null || !Array.isArray(c.forget)) return;
      const at = new Date().toISOString();
      writeUserConfig({ forget: (c.forget as Entry[]).map((x) => (cleaned.includes(x?.session as string) ? { ...x, cleaned: at } : x)) });
    });
  }
  return cleaned;
}
