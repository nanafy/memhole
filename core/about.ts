import { readFileSync, existsSync } from "node:fs";
import { run } from "./exec-guard.ts";
import { repoRootFor, projectGroup, projectScope } from "./projects.ts";
import { getConfig } from "./config.ts";
import { settingNumber } from "./settings.ts";
import type { Backend } from "./backend.ts";
import type { Gate } from "./visibility.ts";

export type Identifier =
  | { kind: "file"; path: string; line?: number; endLine?: number }
  | { kind: "ticket"; id: string }
  | { kind: "pr"; num: number }
  | { kind: "url"; url: string };

const TICKET_PREFIXES = new Set(getConfig().ticketPrefixes);
const TICKET_SCAN = TICKET_PREFIXES.size
  ? new RegExp(`\\b(?:${[...TICKET_PREFIXES].join("|")})-\\d{1,5}\\b`, "g")
  : null;

const EXT = "tsx|jsonl|json|yaml|yml|mjs|cjs|sql|cmd|ts|js|md";

export function parseIdentifier(s: string): Identifier | null {
  const t = s.trim();
  if (/^https?:\/\//.test(t)) return { kind: "url", url: t };
  const pr = t.match(/^#(\d{1,5})$/);
  if (pr) return { kind: "pr", num: +pr[1] };
  const tk = t.match(/^([A-Z]{2,6})-(\d{1,5})$/);
  if (tk) return TICKET_PREFIXES.has(tk[1]) ? { kind: "ticket", id: t } : null;
  const f = t.match(new RegExp(`^([A-Za-z0-9_.\\-/]+\\.(?:${EXT}))(?::(\\d{1,6})(?:-(\\d{1,6}))?)?$`));
  if (f) return { kind: "file", path: f[1], line: f[2] ? +f[2] : undefined, endLine: f[3] ? +f[3] : undefined };
  return null;
}

export function scanIdentifiers(text: string, limit = 24): string[] {
  const found = new Set<string>();
  if (TICKET_SCAN) for (const m of text.matchAll(TICKET_SCAN)) found.add(m[0]);
  for (const m of text.matchAll(/(?:^|\s)(#\d{2,4})\b/g)) found.add(m[1]);
  for (const m of text.matchAll(new RegExp(`\\b[A-Za-z0-9_.\\-/]+\\.(?:${EXT})(?::\\d{1,5}(?:-\\d{1,5})?)?`, "g"))) found.add(m[0]);
  return [...found].slice(0, limit);
}

export type IndexRow = { id: number; ts: string | null; source: string; text: string };

export type AboutResult = {
  identifier: string;
  parsed: string | null;
  sources_answered: string[];
  sources_unavailable: string[];
  stale?: { path: string; requestedLine: number; fileLines: number; note: string };
  ambiguous?: { matched: number; candidates: string[] };
  file?: { path: string; from: number; to: number; lines: string };
  git?: { commits: { sha: string; date: string; subject: string }[]; truncated: boolean };
  state?: { kind: string; value: string };
  index?: { rows: IndexRow[]; total: number; projects: string[] };
};

const CAP = { fileLines: 60, commits: 10, indexRows: 12, candidates: 10, snippet: 400 };
const CTX = 15;

export function about(be: Backend, raw: string, project: string, gate?: Gate): AboutResult {
  const id = parseIdentifier(raw);
  const res: AboutResult = {
    identifier: raw,
    parsed: id?.kind ?? null,
    sources_answered: [],
    sources_unavailable: [],
  };

  const root = repoRootFor(project);

  if (id?.kind === "file") {
    if (!root) {
      res.sources_unavailable.push("file", "git");
    } else {
      const found = run(["git", "ls-files", "*" + id.path], root);
      const candidates = found.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
      const exact = candidates.find(path => path === id.path.replace(/^\.\//, ""));
      const matches = exact ? [exact] : candidates;

      if (matches.length > 1) {
        res.ambiguous = { matched: matches.length, candidates: matches.slice(0, CAP.candidates) };
        res.sources_unavailable.push("file", "git");
      } else if (matches.length === 1 && existsSync(`${root}/${matches[0]}`)) {
        resolveFile(res, root, matches[0], id);
      } else {
        res.sources_unavailable.push("file", "git");
      }
    }
  }

  if (id?.kind === "pr") {
    const r = root && run(["gh", "pr", "view", String(id.num), "--json", "state,title,mergedAt"], root);
    if (r && r.ok && r.out) { res.state = { kind: "pr", value: r.out }; res.sources_answered.push("gh"); }
    else res.sources_unavailable.push("gh");
  }
  if (id?.kind === "ticket") {
    const r = root && run(["git", "log", "--all", "--oneline", "--grep", id.id, "-n", "5"], root);
    if (r && r.ok && r.out) { res.state = { kind: "ticket", value: r.out }; res.sources_answered.push("git"); }
    else res.sources_unavailable.push("git");
  }
  if (id?.kind === "url") {
    res.sources_unavailable.push("cache");
  }

  resolveIndex(res, be, raw, project, gate);
  return res;
}

function resolveFile(res: AboutResult, root: string, rel: string, id: Identifier & { kind: "file" }): void {
  const all = readFileSync(`${root}/${rel}`, "utf8").split(/\r?\n/);
  if (all.length > 0 && all[all.length - 1] === "") all.pop();

  if (id.line && id.line > all.length) {
    res.stale = {
      path: rel, requestedLine: id.line, fileLines: all.length,
      note: `${rel} has only ${all.length} lines — ${id.path}:${id.line} no longer resolves. ` +
            `Anything citing it describes code that has moved or gone.`,
    };
    res.sources_unavailable.push("file", "git");
    return;
  }

  const centre = id.line ?? 1;
  const ctx = settingNumber("aboutLines", CTX);
  const from = Math.max(1, centre - ctx);
  const to = Math.min(all.length, id.endLine ?? centre + ctx, from + CAP.fileLines - 1);
  res.file = { path: rel, from, to, lines: all.slice(from - 1, to).join("\n") };
  res.sources_answered.push("file");

  const log = id.line
    ? run(["git", "log", "-L", `${id.line},${id.line}:${rel}`, "--no-patch",
           "--format=%h%x09%ad%x09%s", "--date=short", "-n", String(CAP.commits)], root)
    : run(["git", "log", "--format=%h%x09%ad%x09%s", "--date=short", "-n", String(CAP.commits), "--", rel], root);

  if (log.ok && log.out) {
    const commits = log.out.split(/\r?\n/).filter(Boolean).map((l) => {
      const [sha, date, ...rest] = l.split("\t");
      return { sha, date, subject: rest.join(" ") };
    });
    res.git = { commits: commits.slice(0, CAP.commits), truncated: commits.length > CAP.commits };
    res.sources_answered.push("git");
  } else {
    res.sources_unavailable.push("git");
  }
}

function resolveIndex(res: AboutResult, be: Backend, raw: string, project: string, gate?: Gate): void {
  const resolved = projectScope(be.distinctProjects(), project, gate?.excludeProjects).keys;
  const keys = (resolved.length ? resolved : projectGroup(project)).filter((k) => !gate?.excludeProjects.includes(k));
  if (!keys.length) { res.index = { rows: [], total: 0, projects: [] }; res.sources_unavailable.push("index"); return; }
  const like = `%${raw.replace(/[\\%_]/g, (c) => "\\" + c)}%`;

  const found = be.indexDiscussion(keys, like, CAP.indexRows, CAP.snippet);
  const ok = gate?.visible(found.rows.map((r) => r.id));
  const rows = ok ? found.rows.filter((r) => ok.has(r.id)) : found.rows;
  const total = found.total - (found.rows.length - rows.length);

  res.index = { rows, total, projects: keys };
  if (total > 0) res.sources_answered.push("index");
  else res.sources_unavailable.push("index");
}
