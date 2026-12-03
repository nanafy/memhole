import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dropDraft, type Kind } from "./repeat-drafts.ts";
import { renameRetrying } from "./rename.mjs";
import { configHome, withConfigLock } from "./user-config.mjs";

export const VERDICTS = ["saved", "dismissed", "seen"] as const;
export type Verdict = (typeof VERDICTS)[number] | "offered";
export type RepeatMark = { verdict: Verdict; at: string; target?: string; fix?: string; via?: "offer"; kind?: Kind; off?: true; unsure?: true };
export type MarksFile = { v: 1; setup?: string; checked?: string; marks: Record<string, RepeatMark> };

export const marksPath = (home = configHome()) => join(home, "repeats.json");

export function readMarks(home = configHome()): MarksFile {
  const path = marksPath(home);
  if (!existsSync(path)) return { v: 1, marks: {} };
  let file: MarksFile;
  try { file = JSON.parse(readFileSync(path, "utf8")); }
  catch (e) { throw new Error(`${path} does not parse (${(e as Error).message}); fix it, or delete it to start with no verdicts`); }
  if (!file || typeof file !== "object" || !file.marks || typeof file.marks !== "object" || Array.isArray(file.marks)) {
    throw new Error(`${path} holds no list of marks; fix it, or delete it to start with no verdicts`);
  }
  return file;
}

export function liveMarks(file: MarksFile): Map<string, RepeatMark> {
  const kept = (m: RepeatMark) => (m.verdict === "saved" || m.verdict === "offered" ? !!m.target && existsSync(m.target) : true);
  return new Map(Object.entries(file.marks).filter(([, m]) => kept(m)));
}

export function dropUnclaimedDraft(path: string, home = configHome()): void {
  try {
    withConfigLock(() => {
      if (![...liveMarks(readMarks(home)).values()].some((mark) => mark.target === path || mark.fix === path)) dropDraft(path, home);
    }, home);
  } catch {  }
}

export function forgetMarks(hashes: string[], holds: (hash: string) => boolean, home = configHome()): string[] {
  let file: MarksFile;
  try { file = readMarks(home); } catch { return []; }
  const gone = hashes.filter((h) => file.marks[h] && !holds(h));
  if (!gone.length) return [];
  editMarks((f) => { for (const h of gone) delete f.marks[h]; }, home);
  const left = gone.map((h) => file.marks[h]).filter((m) => m.target && existsSync(m.target));
  for (const m of left) if (m.verdict === "offered") dropDraft(m.target!, home);
  return left.flatMap((m) => (m.verdict === "offered" ? [] : m.target!));
}

export function startLive(home = configHome()): string {
  return editMarks((f) => { f.setup ??= new Date().toISOString(); }, home).setup!;
}

export function editMarks(edit: (file: MarksFile) => void, home = configHome()): MarksFile {
  return withConfigLock(() => {
    const file = readMarks(home);
    edit(file);
    const path = marksPath(home), tmp = `${path}.${process.pid}.tmp`;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, JSON.stringify(file, null, 2) + "\n");
    renameRetrying(tmp, path);
    return file;
  }, home);
}
