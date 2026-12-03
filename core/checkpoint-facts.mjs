import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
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

export function indexCoverage(sessionId) {
  return readIndex((db) => {
    const r = db.prepare("SELECT COUNT(*) n, MAX(ts) m FROM docs WHERE session_id = ?").get(sessionId);
    return { n: r?.n || 0, through: r?.m || null };
  });
}
