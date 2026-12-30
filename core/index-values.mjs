import { posix, resolve, win32 } from "node:path";

function values(db, column) {
  const next = db.prepare(`SELECT MIN(${column}) FROM docs WHERE ${column} > ?`).pluck(), out = [];
  for (let v = db.prepare(`SELECT MIN(${column}) FROM docs`).pluck().get(); v !== null; v = next.get(v)) out.push(v);
  return out;
}

/** @param {"agent" | "tool"} column */
export const valuesOf = (db, column) => values(db, column);

const list = (v) => Array.isArray(v) ? v : [];
const named = (s) => typeof s === "string" && s.trim().length > 0;
export const strings = (v) => list(v).filter(named);
/** @returns {[string,string][]} */
export const validPairs = (v) => list(v).filter((p) => Array.isArray(p) && p.length === 2 && p.every(named));
const relative = (path) => !win32.isAbsolute(path) || /^\\(?!\\)/.test(path);
export function folderPath(path) {
  if (relative(path)) path = resolve(path);
  if (path.startsWith("/") && !path.startsWith("//")) return posix.normalize(path).replace(/\/$/, "") || "/";
  const plain = path.replace(/\\/g, "/").replace(/^\/\/\?\/UNC\//i, "//").replace(/^\/\/\?\//, "");
  return win32.normalize(plain).replace(/\\/g, "/").replace(/([^:])\/$/, "$1");
}
const windows = (p) => !p.startsWith("/") || p.startsWith("//");
const norm = (path) => {
  const p = folderPath(path);
  return windows(p) ? p.toLowerCase() : p;
};
const keyOf = (dir) => dir.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();

/** @typedef {{ path: string, key: string, parent: Dir | null }} Dir */
/** @type {Map<string, Dir>} */
const dirs = new Map();
/** @returns {Dir} */
function dirOf(path) {
  let dir = dirs.get(path);
  if (dir) return dir;
  const p = norm(path);
  if (p !== path) dir = dirOf(p);
  else {
    const above = norm((windows(p) ? win32 : posix).dirname(p));
    dir = { path: p, key: keyOf(p), parent: above === p ? null : dirOf(above) };
  }
  if (!relative(path)) dirs.set(path, dir);
  return dir;
}

export function aliasNames(keys, pairs) {
  const names = new Set(keys.map((k) => String(k).toLowerCase()));
  let size;
  do {
    size = names.size;
    for (const pair of validPairs(pairs)) if (pair.some((k) => names.has(k.toLowerCase())))
      for (const k of pair) names.add(String(k).toLowerCase());
  } while (names.size !== size);
  return names;
}

/**
 * @param {any} priv
 * @param {string[][]} [pairs]
 */
export function folderRule(priv, pairs = []) {
  const roots = new Set(strings(priv?.folders).map(norm)), local = new Set([...roots].map(keyOf));
  const keys = aliasNames([...local, ...strings(priv?.projects)], pairs);
  const away = new Set([...keys].filter((k) => !local.has(k)));
  const prefixes = [...keys].map((k) => /^(?:[a-z]--|-)$/.test(k) ? k : k + "-");
  const unknown = (key) => key === "?" || keys.has(key) || prefixes.some((p) => key.startsWith(p));
  const place = (project, paths) => {
    if (!keys.size) return false;
    const k = project.toLowerCase();
    if (away.has(k)) return true;
    let needsMatch = k !== "?" && unknown(k);
    for (const path of paths) for (let dir = dirOf(path); dir; dir = dir.parent) {
      if (roots.has(dir.path) || away.has(dir.key)) return true;
      if (dir.key === k) needsMatch = false;
    }
    return needsMatch;
  };
  const marked = new Set(strings(priv?.projects).map((k) => k.toLowerCase()).filter((k) => !local.has(k)));
  const closed = (path) => {
    for (let dir = dirOf(path); dir; dir = dir.parent) if (roots.has(dir.path) || marked.has(dir.key)) return true;
    return false;
  };
  const raw = (project, dirs) => keys.size > 0 && (dirs.length ? place(project, dirs) : unknown(project.toLowerCase()));
  return { active: !!keys.size, closed, place, unknown, raw };
}

export const placeRevision = (db) => db.prepare("SELECT value FROM meta WHERE key='place_revision'").pluck().get();

export function folderFilter(db, rule) {
  if (!rule.active) return;
  const known = values(db, "project"), fallback = known.filter((k) => !rule.unknown(k.toLowerCase()));
  const byKey = "d.project IN (SELECT value FROM json_each(?))", keys = new Set(fallback);
  const args = [JSON.stringify(fallback)];
  const hasFolder = db.prepare("SELECT 1 FROM pragma_table_info('docs') WHERE name='folder'").get();
  const folders = hasFolder ? db.prepare("SELECT id, project, paths FROM folders ORDER BY id").all() : [];
  const open = Buffer.alloc((folders.at(-1)?.id ?? 0) + 1);
  const candidates = new Set(fallback);
  for (const { id, project, paths } of folders) if (!rule.place(project, JSON.parse(paths))) {
    open[id] = 1;
    candidates.add(project);
  }
  const sql = hasFolder ? `CASE WHEN d.folder IS NULL THEN ${byKey} ELSE substr(?, d.folder + 1, 1) = x'01' END` : byKey;
  const column = hasFolder ? "folder" : "NULL AS folder";
  const admits = (project, folder) => folder ? open[folder] === 1 : keys.has(project);
  return { sql, args: hasFolder ? [...args, open] : args, column, admits, open, keys, candidates };
}

/** @param {Set<string>} [wanted] */
export function visibleProjects(db, gate, wanted) {
  const f = gate.folders, closed = new Set(gate.closed);
  const rows = db.prepare(`SELECT id, session_id, ${f?.column ?? "NULL"} FROM docs WHERE project=?`).raw();
  return values(db, "project").filter((key) => {
    if ((wanted && !wanted.has(key.toLowerCase())) || (f && !f.candidates.has(key))) return false;
    const ids = [];
    for (const [id, chat, folder] of rows.iterate(key)) {
      if ((chat && closed.has(chat)) || (f && !f.admits(key, folder))) continue;
      ids.push(id);
      if (ids.length === 1 || ids.length === 128) {
        if (gate.visible(ids).size) return true;
        if (ids.length === 128) ids.length = 0;
      }
    }
    return ids.length > 1 && gate.visible(ids).size > 0;
  });
}
