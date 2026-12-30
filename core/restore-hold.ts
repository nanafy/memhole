import Database from "better-sqlite3";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import type { Database_ } from "./db.ts";
import { requestSweep, sweepPaths } from "./sweep-queue.mjs";

const KEY = "restore_hold";

export type Hold = { folder: string; list: number; host: string; hash: string; rules?: Record<string, unknown> };

export const HELD_SWEEP = "This index was restored from a backup and its chat files are not back. Nothing is indexed until they are, or until memhole restore finish --without-files";
export const HELD_DELETE = "This index is on hold after a restore: files are not deleted and copies in other chats stay until memhole restore finish --without-files or the chat files are restored.";
export const HELD_SCRUB = "This index is on hold after a restore: the text stays in the file of a chat that is still open until memhole restore finish --without-files or the chat files are restored.";
export const HELD_SYNC = "This index is on hold after a restore: nothing is synced and its login stays as it is until memhole restore finish --without-files or the chat files are restored.";

export class RestoreHold extends Error {
  constructor() { super(HELD_SWEEP); }
}

export function readHold(db: Database_): Hold | null {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get()) return null;
  const value = db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(KEY);
  if (value === undefined) return null;
  try {
    const { folder, list, host, hash, rules } = JSON.parse(String(value));
    const held = rules && typeof rules === "object" && !Array.isArray(rules) ? { rules: rules as Record<string, unknown> } : {};
    return { folder: String(folder ?? ""), list: Number(list) || 0, host: String(host ?? ""), hash: String(hash ?? ""), ...held };
  } catch { return { folder: "", list: 0, host: "", hash: "" }; }
}

export function setHold(db: Database_, hold: Hold): void {
  db.prepare("INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, JSON.stringify(hold));
}

export function clearHold(db: Database_): boolean {
  return db.prepare("DELETE FROM meta WHERE key = ?").run(KEY).changes > 0;
}

export function markHold(dbPath: string, held: boolean): void {
  const mark = sweepPaths(dbPath).held;
  try {
    if (!held) rmSync(mark, { force: true });
    else if (!existsSync(mark)) writeFileSync(mark, "held");
  } catch {  }
}

export function endHold(dbPath: string, launch?: () => unknown): string {
  markHold(dbPath, false);
  return requestSweep(sweepPaths(dbPath), launch);
}

export function holdAt(dbPath: string): Hold | null {
  let hold: Hold | null = null;
  if (existsSync(dbPath)) {
    const db = new Database(dbPath, { readonly: true, fileMustExist: true });
    try { hold = readHold(db); } finally { db.close(); }
  }
  markHold(dbPath, hold !== null);
  return hold;
}

export function onHold(dbPath: string): boolean {
  try { return holdAt(dbPath) !== null; } catch { return false; }
}

