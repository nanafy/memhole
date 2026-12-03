import { existsSync } from "node:fs";
import { basename, dirname } from "node:path";
import { label } from "./repeat-beam.ts";
import { editMarks, liveMarks, readMarks, type MarksFile } from "./repeat-marks.ts";
import { configHome } from "./user-config.mjs";

const DAY = 86_400_000;
export const CHECK_DAYS = 7;
export const WAIT_DAYS = [7, 7, 14, 28] as const;

export type Waiting = { key: string; kind: string; name: string; file: string; about: string; fix?: string };
export type Due = { setup?: string; checked?: string; streak: number; next?: string; saved: number; dismissed: number; waiting: Waiting[] };

export function offerState(file: MarksFile): Omit<Due, "waiting" | "setup" | "checked"> {
  const answers = Object.values(file.marks).filter((m) => m.via === "offer" && (m.verdict === "saved" || m.verdict === "dismissed")).sort((a, b) => a.at.localeCompare(b.at));
  let streak = 0;
  while (streak < answers.length && answers[answers.length - 1 - streak].verdict === "dismissed") streak++;
  const last = answers.at(-1);
  const next = last ? new Date(Date.parse(last.at) + WAIT_DAYS[Math.min(streak, WAIT_DAYS.length - 1)] * DAY).toISOString() : undefined;
  return { streak, ...(next ? { next } : {}), saved: answers.filter((m) => m.verdict === "saved").length, dismissed: answers.filter((m) => m.verdict === "dismissed").length };
}

export function waitingDrafts(file: MarksFile): Waiting[] {
  return [...liveMarks(file)].flatMap(([key, m]) => {
    const draft = m.fix ?? (m.verdict === "offered" ? m.target : undefined);
    if (!draft || !existsSync(draft)) return [];
    return [{ key, kind: basename(dirname(draft)), name: basename(draft, ".md"), file: draft, about: label(draft), ...(m.fix ? { fix: m.target } : {}) }];
  });
}

const dueOf = (f: MarksFile): Due => ({ ...(f.setup ? { setup: f.setup } : {}), ...(f.checked ? { checked: f.checked } : {}), ...offerState(f), waiting: waitingDrafts(f) });
const owed = (d: Due, now: number) => (!d.next || Date.parse(d.next) <= now) && (!d.checked || now - Date.parse(d.checked) >= CHECK_DAYS * DAY);

export function claimCheck(force = false, home = configHome(), now = Date.now()): Due & { claimed: boolean; before?: string } {
  const seen = readMarks(home), was = dueOf(seen);
  if (seen.setup && !force && !owed(was, now)) return { ...was, claimed: false };
  let claimed = false, before: string | undefined;
  const file = editMarks((f) => {
    f.setup ??= new Date(now).toISOString();
    if (force) { claimed = true; return; }
    if (!owed(dueOf(f), now)) return;
    before = f.checked;
    f.checked = new Date(now).toISOString();
    claimed = true;
  }, home);
  return { ...dueOf(file), claimed, ...(before ? { before } : {}) };
}
