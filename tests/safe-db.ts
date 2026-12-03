import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { getConfig } from "../core/config.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const LIVE_DB = getConfig().dbPath;
const SCRATCH_DIR = join(ROOT, "bench");

export function openLive(): Database.Database {
  const db = new Database(LIVE_DB, { readonly: true });
  sqliteVec.load(db);
  return db;
}

export function assertNotLive(path: string): void {
  if (resolve(path) === resolve(LIVE_DB)) {
    throw new Error(
      `REFUSING to open the live memory.db for writing (${path}). ` +
      `most of its rows exist nowhere else (see docs/SETUP.md). Use cloneLive() and mutate the copy.`,
    );
  }
}

export function cloneLive(name: string): string {
  mkdirSync(SCRATCH_DIR, { recursive: true });
  const dest = join(SCRATCH_DIR, name);
  assertNotLive(dest);
  for (const f of [dest, dest + "-wal", dest + "-shm"]) if (existsSync(f)) rmSync(f);

  const live = new Database(LIVE_DB, { readonly: true });
  try { live.pragma("wal_checkpoint(FULL)"); } catch {  }
  live.close();

  copyFileSync(LIVE_DB, dest);
  for (const ext of ["-wal", "-shm"]) if (existsSync(LIVE_DB + ext)) copyFileSync(LIVE_DB + ext, dest + ext);
  return dest;
}

export function openClone(path: string): Database.Database {
  assertNotLive(path);
  const db = new Database(path);
  sqliteVec.load(db);
  return db;
}
