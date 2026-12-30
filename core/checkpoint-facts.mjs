import { execFileSync } from "node:child_process";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { createRequire } from "node:module";
import { aliasNames, folderFilter, folderRule, visibleProjects } from "./index-values.mjs";
import { indexPath } from "./user-config.mjs";

function git(cwd, args) {
  return execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

export function gitState(cwd) {
  if (!cwd) return null;
  try {
    git(cwd, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    return null;
  }
  const safe = (args) => {
    try {
      return git(cwd, args);
    } catch {
      return null;
    }
  };
  const status = safe(["status", "--short"]);
  const unpushed = safe(["log", "@{u}..HEAD", "--oneline"]);
  return {
    branch: safe(["branch", "--show-current"]) || "(detached)",
    head: safe(["log", "-1", "--oneline"]) || "(no commits)",
    dirty: status ? status.split("\n").filter(Boolean).length : 0,
    unpushed: unpushed === null ? null : unpushed.split("\n").filter(Boolean),
  };
}

export function gitLines(g, compact) {
  if (!g) return [];
  const out = ["**Git (this repo, live now):**", `- ${g.branch} — ${g.head}`];
  if (g.unpushed === null) out.push(`- ⚠️ no upstream set — commits may be local-only`);
  else if (g.unpushed.length) {
    if (compact) out.push(`- ⚠️ ${g.unpushed.length} UNPUSHED commit(s) — only on disk`);
    else out.push(`- ⚠️ ${g.unpushed.length} UNPUSHED commit(s) — exist only on disk:\n    ${g.unpushed.slice(0, 8).join("\n    ")}`);
  } else out.push(`- pushed up to date`);
  out.push(`- ${g.dirty} uncommitted file(s)`);
  return out;
}

export function readIndex(query) {
  try {
    const require = createRequire(import.meta.url);
    const Database = require("better-sqlite3");
    const db = new Database(indexPath(), { readonly: true, fileMustExist: true });
    try { return query(db); } finally { db.close(); }
  } catch {
    return null;
  }
}

export const removedKeys = () => (existsSync(indexPath()) ? readIndex((db) => new Set(db.prepare("SELECT DISTINCT key FROM sync_scrub").pluck().all())) : new Set());

const list = (v) => (Array.isArray(v) ? v : []);

export function privateMarks(config) {
  const priv = config.private ?? {};
  return { turns: new Set(list(priv.turns)), sessions: new Set(list(priv.sessions)),
    rule: folderRule(priv, config.aliasPairs) };
}

function codexHelper({ agent, path, chat }) {
  if (agent !== "codex") return false;
  let fd;
  try {
    fd = openSync(path, "r");
    const head = Buffer.alloc(1 << 16), size = readSync(fd, head, 0, head.length, 0);
    const root = JSON.parse(head.toString("utf8", 0, size).split("\n", 1)[0]).payload?.session_id;
    return typeof root === "string" && root !== chat;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export const otherChats = (config, project, after, shown, marks, most) => readIndex((db) => {
  const wanted = aliasNames([project], config.aliasPairs), folds = process.platform === "win32" || process.platform === "darwin";
  const { rule, sessions: closed } = privateMarks(marks ? config : {}), folders = folderFilter(db, rule);
  const meta = db.prepare("SELECT session_id chat, hash, ts FROM docs WHERE id=?");
  const visible = (ids) => new Set(ids.filter((id) => shown(meta.get(id))));
  const keys = visibleProjects(db, { folders, closed, visible }, wanted).filter((k) => folds || k === project || k.toLowerCase() !== project.toLowerCase());
  const rows = db.prepare(`SELECT session_id chat, agent, ts, id, hash, path, project FROM docs d WHERE project IN (SELECT value FROM json_each(?)) AND +ts > ?
    AND +source = 'transcript' AND +kind = 'conversation' AND +agent <> 'claude' AND +session_id IS NOT NULL ${folders ? "AND " + folders.sql : ""} ORDER BY ts DESC, id DESC`).all(JSON.stringify(keys), after, ...(folders?.args ?? []));
  const typed = db.prepare("SELECT 1 FROM docs WHERE session_id = ? AND role = 'user' AND kind = 'conversation' LIMIT 1");
  const marked = db.prepare("SELECT 1 FROM docs WHERE session_id = ? AND tool LIKE '%memory_private' LIMIT 1");
  const seen = new Set(), found = [];
  for (const r of rows) {
    if (found.length === most) break;
    if (seen.has(r.chat) || !shown(r)) continue;
    seen.add(r.chat);
    const own = r.agent === "codex" ? !codexHelper(r) : typed.get(r.chat);
    if (own && !(marks && marked.get(r.chat))) found.push(r);
  }
  return found;
}) ?? [];

export function indexCoverage(sessionId) {
  return readIndex((db) => {
    const r = db.prepare("SELECT COUNT(*) n, MAX(ts) m FROM docs WHERE session_id = ?").get(sessionId);
    return { n: r?.n || 0, through: r?.m || null };
  });
}
