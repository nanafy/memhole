import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AGY_RULE_HEAD, places, ruleText } from "./agent-places.ts";
import { renameRetrying } from "./rename.mjs";
import type { RepeatMark } from "./repeat-marks.ts";
import { asksSince, cut, type Group } from "./repeats.ts";
import { settingFlag } from "./settings.ts";

export const BEAM_MARK = "<!-- memhole:repeats. memhole rewrites this file after each verdict on a repeats group, so edit the saved files and not this one. -->";
export const BEAM_LINES = 10;
const INTRO = "Each line is an ask that came back in three or more chats and was saved as a skill, a rule or a note. Use the saved file before the person has to ask again. Where a line says it was asked again, the saved file did not stop the ask. A file inside one project's folder applies in that project only.";

export const beamPath = (rules = places().rules) => join(rules, "repeats.md");

export function label(target: string): string {
  let text: string;
  try { text = readFileSync(target, "utf8").slice(0, 4000); } catch { return ""; }
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1];
  const said = (front && /^description:[ \t]*(.+)$/m.exec(front)?.[1]) || text.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find((l) => l && !/^(---|<!--)/.test(l)) || "";
  return cut(said.trim().replace(/^(['"])(.*)\1$/, "$2"), 120);
}

export function beamText(groups: Group[], marks: ReadonlyMap<string, RepeatMark>): string | null {
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const rows = [...marks].flatMap(([key, m]) => {
    if (m.verdict !== "saved" || !m.target || m.off) return [];
    const g = byKey.get(key);
    return [{ target: m.target, at: m.at, since: g ? asksSince(g, m.at) : 0, chats: g ? new Set(g.members.map((x) => x.chat)).size : 0 }];
  }).sort((a, b) => b.since - a.since || b.at.localeCompare(a.at)).slice(0, BEAM_LINES);
  if (!rows.length) return null;
  const lines = rows.map((r) => `- ${[
    label(r.target), r.target, r.chats ? `asked in ${r.chats} chats` : "",
    r.since ? `asked ${r.since} time(s) since it was saved on ${r.at.slice(0, 10)}` : `saved ${r.at.slice(0, 10)}`,
  ].filter(Boolean).join(" · ")}`);
  return [BEAM_MARK, "# What this person keeps asking", "", INTRO, "", ...lines, ""].join("\n");
}

export function writeBeam(groups: Group[], marks: ReadonlyMap<string, RepeatMark>, path = beamPath()): string {
  if (settingFlag("hermesProfileOnly")) return "";
  if (!existsSync(dirname(dirname(path)))) return "";
  const body = beamText(groups, marks), text = body === null ? null : ruleText(body);
  const had = existsSync(path) ? readFileSync(path, "utf8") : null;
  if (had !== null && !had.startsWith(BEAM_MARK) && !had.startsWith(AGY_RULE_HEAD + BEAM_MARK)) return `${path} is not memhole's file, so it was left as it is.`;
  if (text === null) {
    if (had !== null) rmSync(path);
    return had === null ? "" : `Removed ${path}: no saved repeat is left to list.`;
  }
  if (text !== had) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.${process.pid}.tmp`, text);
    renameRetrying(`${path}.${process.pid}.tmp`, path);
  }
  return `${path} lists the saved repeats for every ${places().agent === "antigravity" ? "agy chat" : "Claude Code session"}.`;
}
