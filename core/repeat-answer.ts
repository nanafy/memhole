import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ruleText } from "./agent-places.ts";
import { draftsDir, dropDraft, keepDraft, readDraft, savePath, type Kind } from "./repeat-drafts.ts";
import { dropUnclaimedDraft, editMarks, liveMarks, marksPath, readMarks } from "./repeat-marks.ts";
import { configHome, withConfigLock } from "./user-config.mjs";

export const ANSWERS = ["save", "no", "open"] as const;
export type AnswerVerb = (typeof ANSWERS)[number];
export const isMarkKey = (key: string) => /^[\w-]{1,128}$/.test(key);
export type Answered = { key: string; verdict: "saved" | "dismissed" | "open"; file: string; marks: number; marks_file: string; beam_due: boolean } | { error: string };

export function answerOffer(key: string, verb: AnswerVerb, home = configHome(), via?: "offer"): Answered {
  if (!isMarkKey(key)) return { error: `a key is the hash a repeats list row carries, and ${JSON.stringify(key)} is not one` };
  try {
    if (verb === "open") {
      const m = liveMarks(readMarks(home)).get(key);
      const file = m?.fix ?? (m?.verdict === "offered" || m?.verdict === "saved" ? m.target : undefined);
      return file && existsSync(file) ? { key, verdict: "open", file, marks: 0, marks_file: marksPath(home), beam_due: false } : { error: "no draft and no saved file wait on this group" };
    }
    const at = new Date().toISOString(), from = (kind: Kind) => (via ? { via, kind } : {});
    const out: { done?: { verdict: "saved" | "dismissed"; file: string; drop: string; beam: boolean } } = {};
    const file = editMarks((f) => {
      const m = Object.hasOwn(f.marks, key) ? f.marks[key] : undefined;
      if (m?.verdict === "saved" && m.fix && m.target && existsSync(m.target)) {
        const fix = readDraft(m.fix, home);
        if (!fix) throw new Error("the fix drafted for this rule is gone");
        if (verb === "save") writeFileSync(m.target, fix.text);
        f.marks[key] = { verdict: "saved", at, target: m.target, ...from("rule") };
        out.done = { verdict: "saved", file: m.target, drop: m.fix, beam: true };
        return;
      }
      if (!m && verb === "no" && key !== "__proto__") {
        f.marks[key] = { verdict: "dismissed", at };
        out.done = { verdict: "dismissed", file: "", drop: "", beam: false };
        return;
      }
      if (m?.verdict !== "offered" || !m.target) throw new Error(m ? `the group is ${m.verdict} already, so no offer waits on it` : "no offer waits on this group");
      const draft = readDraft(m.target, home);
      if (!draft) throw new Error("the draft of this offer is gone");
      if (verb === "no") {
        f.marks[key] = { verdict: "dismissed", at, ...from(draft.kind) };
        out.done = { verdict: "dismissed", file: m.target, drop: m.target, beam: false };
        return;
      }
      const to = savePath(draft.kind, draft.name);
      mkdirSync(dirname(to), { recursive: true });
      try { writeFileSync(to, draft.kind === "rule" ? ruleText(draft.text) : draft.text, { flag: "wx" }); } catch (e) {
        throw new Error((e as NodeJS.ErrnoException).code === "EEXIST" ? `${to} already exists, and a save never writes over a file` : (e as Error).message);
      }
      f.marks[key] = { verdict: "saved", at, target: to, ...from(draft.kind) };
      out.done = { verdict: "saved", file: to, drop: m.target, beam: true };
    }, home);
    const d = out.done!;
    if (d.drop) dropUnclaimedDraft(d.drop, home);
    return { key, verdict: d.verdict, file: d.file, marks: liveMarks(file).size, marks_file: marksPath(home), beam_due: d.beam };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export const OFFER_KINDS = ["workflow", "rule", "note"] as const;
export type Drafted = { key: string; verdict: "offered" | "saved"; file: string; marks: number; marks_file: string } | { error: string };

export function draftOffer(key: string, kind: string, name: string, text: string, home = configHome(), unsure = false, newOnly = false): Drafted {
  if (!isMarkKey(key)) return { error: `a key is the hash a repeats list row carries, and ${JSON.stringify(key)} is not one` };
  if (!(OFFER_KINDS as readonly string[]).includes(kind)) return { error: `an offer drafts a workflow, a rule or a note, and ${JSON.stringify(kind)} is none of them` };
  let draft: string | undefined;
  try {
    return withConfigLock(() => {
      const marks = liveMarks(readMarks(home));
      const mark = marks.get(key);
      const over = mark?.verdict === "saved" && kind === "rule" && mark.target === savePath("rule", name) ? mark.target : undefined;
      if (mark && (newOnly || (!over && mark.verdict !== "offered"))) {
        throw new Error(`the group is ${mark.verdict} already, and an offer never replaces a verdict`);
      }
      const path = join(draftsDir(home), kind, `${name}.md`);
      if ([...marks].some(([other, m]) => other !== key && (m.target === path || m.fix === path))) {
        throw new Error(`another repeat already uses draft name ${name}; pick a different name`);
      }
      const at = new Date().toISOString();
      const file = editMarks((f) => {
        draft = keepDraft(kind, name, text, home, over);
        f.marks[key] = over ? { ...mark!, fix: draft } : { verdict: "offered", at, target: draft, ...(unsure ? { unsure: true as const } : {}) };
      }, home);
      const previous = over ? mark?.fix : mark?.target;
      if (previous && previous !== draft) dropDraft(previous, home);
      return { key, verdict: over ? "saved" : "offered", file: draft!, marks: liveMarks(file).size, marks_file: marksPath(home) };
    }, home);
  } catch (e) {
    if (draft) dropUnclaimedDraft(draft, home);
    return { error: (e as Error).message };
  }
}
