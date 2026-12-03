import { existsSync, mkdirSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { expandHome } from "./config.ts";
import { renameRetrying } from "./rename.mjs";
import { beamPath } from "./repeat-beam.ts";
import type { Kind } from "./repeat-drafts.ts";
import type { RepeatMark } from "./repeat-marks.ts";
import { asksSince, type Group, type RepeatsList } from "./repeats.ts";
import { settingText } from "./settings.ts";
import { WORKSPACE } from "./setup.ts";

export type Place = { kind: Kind; scope: string; dir: string };
export type SavedRow = { kind: Kind; name: string; scope: string; path: string; saved?: string; group?: number; health?: string; disabled?: true; about?: string };
export type SavedReply = { rows: SavedRow[]; waiting: (RepeatsList["list"][number] & { about?: string; unsure?: true })[] } | { error: string };

export const EVERY = "every project";
const ORDER: readonly Kind[] = ["workflow", "rule", "note"];
export const samePath = (path: string) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));

export function savedPlaces(cwd: string): Place[] {
  const claude = settingText("claudeHome") ?? join(homedir(), ".claude"), here = join(cwd, ".claude");
  const every: Place[] = [
    { kind: "workflow", scope: EVERY, dir: join(claude, "skills") },
    { kind: "rule", scope: EVERY, dir: join(claude, "rules") },
    { kind: "note", scope: EVERY, dir: expandHome(WORKSPACE) },
  ];
  if (samePath(here) === samePath(claude)) return every;
  return [...every, { kind: "workflow", scope: resolve(cwd), dir: join(here, "skills") }, { kind: "rule", scope: resolve(cwd), dir: join(here, "rules") }];
}

export const OFF = "memhole-disabled";
export const offPlace = (p: Place): Place => ({ ...p, dir: join(dirname(p.dir), OFF, basename(p.dir)) });

function filesIn(p: Place): { name: string; path: string }[] {
  let names: string[];
  try { names = readdirSync(p.dir); } catch { return []; }
  if (p.kind === "workflow") return names.map((name) => ({ name, path: join(p.dir, name, "SKILL.md") })).filter((f) => existsSync(f.path));
  return names.filter((n) => n.endsWith(".md")).map((n) => ({ name: n.slice(0, -3), path: join(p.dir, n) })).filter((f) => samePath(f.path) !== samePath(beamPath()));
}

function elsewhere(path: string): SavedRow {
  const isSkill = basename(path) === "SKILL.md";
  const inClaude = /^(.*)[\\/]\.claude[\\/](?:skills[\\/][^\\/]+[\\/]SKILL\.md|rules[\\/][^\\/]+)$/.exec(path);
  return { kind: isSkill ? "workflow" : "rule", name: isSkill ? basename(dirname(path)) : basename(path).replace(/\.md$/, ""), scope: inClaude?.[1] ?? dirname(path), path };
}

export function savedRows(places: Place[], groups: Group[], marks: ReadonlyMap<string, RepeatMark>): SavedRow[] {
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const marked = new Map<string, { path: string; at: string; group?: Group }>();
  for (const [key, m] of marks) if (m.verdict === "saved" && m.target) marked.set(samePath(m.target), { path: m.target, at: m.at, group: byKey.get(key) });
  const rows: SavedRow[] = places.flatMap((p) => [
    ...filesIn(p).map((f) => ({ kind: p.kind, name: f.name, scope: p.scope, path: f.path })),
    ...filesIn(offPlace(p)).map((f) => ({ kind: p.kind, name: f.name, scope: p.scope, path: f.path, disabled: true as const })),
  ]);
  const listed = new Set(rows.map((r) => samePath(r.path)));
  for (const [at, m] of marked) if (!listed.has(at)) rows.push(elsewhere(m.path));
  const rank = (r: SavedRow) => [(r.disabled ? ORDER.length : 0) + ORDER.indexOf(r.kind), r.scope === EVERY ? 0 : 1, r.scope, r.name] as const;
  return rows.map((r) => {
    const m = marked.get(samePath(r.path));
    if (!m) return r;
    const since = m.group ? asksSince(m.group, m.at) : 0;
    return { ...r, saved: m.at.slice(0, 10), ...(m.group ? { group: m.group.lead, health: since ? `${since} ask(s) since, this does not stop it` : "no asks since" } : {}) };
  }).sort((a, b) => {
    const x = rank(a), y = rank(b);
    return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]) || x[3].localeCompare(y[3]);
  });
}

export function removeSaved(places: Place[], path: string): { removed: string } | { error: string } {
  const row = places.flatMap((p) => [...filesIn(p), ...filesIn(offPlace(p))].map((f) => ({ ...f, kind: p.kind }))).find((f) => samePath(f.path) === samePath(path));
  if (!row) return { error: `${path} is no file in a folder memhole lists, so it is left alone; delete it by hand` };
  rmSync(row.path);
  if (row.kind === "workflow") try { rmdirSync(dirname(row.path)); } catch {  }
  return { removed: row.path };
}

export function moveSaved(places: Place[], path: string, off: boolean): { moved: string; to: string } | { error: string } {
  const found = places.flatMap((p) => {
    const from = off ? p : offPlace(p), to = off ? offPlace(p) : p;
    return filesIn(from).map((f) => ({ f, kind: p.kind, to }));
  }).find((x) => samePath(x.f.path) === samePath(path));
  if (!found) return { error: `${path} is no ${off ? "active" : "disabled"} file in a folder memhole lists, so it is left alone` };
  const skill = found.kind === "workflow";
  const src = skill ? dirname(found.f.path) : found.f.path;
  const dst = join(found.to.dir, skill ? basename(src) : basename(found.f.path));
  if (existsSync(dst)) return { error: `${dst} exists already, so nothing was moved; remove one of the two first` };
  mkdirSync(found.to.dir, { recursive: true });
  renameRetrying(src, dst);
  return { moved: found.f.path, to: skill ? join(dst, "SKILL.md") : dst };
}

export function renderSaved(res: SavedReply): string {
  if ("error" in res) return `error: ${res.error}`;
  const off = res.rows.filter((r) => r.disabled).length;
  const out = [`# saved: ${res.rows.length - off} file(s) the agent uses, ${off ? `${off} disabled, ` : ""}${res.waiting.length} draft(s) waiting for your answer`];
  let head = "";
  for (const r of res.rows) {
    const h = `${r.kind} · ${r.scope}${r.disabled ? " · disabled, not read by the agent" : ""}`;
    if (h !== head) out.push("", (head = h));
    out.push(`- ${[r.name, r.saved ? `saved ${r.saved}${r.group === undefined ? "" : ` from repeats group ${r.group}`}` : "", r.health ?? "", r.path].filter(Boolean).join(" · ")}`);
  }
  if (res.waiting.length) out.push("", 'Waiting. "memhole repeats save <id>" is your yes, "repeats open <id>" shows the draft, and "repeats mark <id> dismissed" is your no:');
  for (const g of res.waiting) out.push(`- ${g.id} · asked in ${g.chats} chats · ${g.text} · ${g.file}`);
  if (res.rows.length) out.push("", '"memhole saved open <file>" shows one in your editor, "saved disable <file>" stops the agent reading it and "saved enable <file>" brings it back, and "memhole saved remove <file>" deletes it for good.');
  return out.join("\n");
}
