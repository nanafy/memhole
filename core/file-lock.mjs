import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const held = new Map();

export function tryLock(path, waitMs = 0) {
  if (held.has(path)) return null;
  mkdirSync(dirname(path), { recursive: true });
  const Database = require("better-sqlite3");
  const db = new Database(path, { timeout: waitMs });
  try { db.exec("BEGIN IMMEDIATE"); }
  catch (e) {
    db.close();
    if (e.code === "SQLITE_BUSY") return null;
    throw e;
  }
  held.set(path, db);
  return () => {
    if (held.get(path) !== db) return;
    held.delete(path);
    try { db.exec("ROLLBACK"); } finally { db.close(); }
  };
}
