import Database from "better-sqlite3";
import { closeSync, fsyncSync, linkSync, lstatSync, openSync, rmSync, statSync } from "node:fs";
import { dirname } from "node:path";
import { FIRST_INDEX, type Database_ } from "../../core/db.ts";
import { retryHeld } from "../../core/rename.mjs";
import { SIDES } from "../../core/restore-rows.ts";
import { SPACED_UP_TO } from "../../core/unspaced.ts";
import { BackupBusy } from "./commands.ts";
import { diskIo } from "./folder.ts";
import { BackupRefused } from "./store.ts";

const WAIT_MS = 10_000, ASK_MS = 250, PAGES = 4096;
const MOVE = "Move the file away, then restore again.";
const FRESH = ["embed_model", "embed_dim", FIRST_INDEX, SPACED_UP_TO, "sentences_ready"];
const REBUILT = "file_marks";
const code = (e: unknown) => String((e as { code?: string } | null)?.code);
const held = (e: unknown) => /^SQLITE_(BUSY|LOCKED)/.test(code(e));
const there = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const busy = (index: string, how = "The index is as it was.") => new BackupBusy(`A program holds ${index}. ${how} Run the restore again.`);
const taken = (index: string, no: string) => new BackupRefused(`${index} ${no}. A restore never replaces such an index. ${MOVE}`);
const pageOf = (db: Database_) => Number(db.pragma("page_size", { simple: true }));
const named = (...paths: string[]) => { for (const path of paths) if (!path || path !== path.trim() || path === ":memory:") throw new BackupRefused(`${JSON.stringify(path)} is no name for an index: it is empty, :memory:, or begins or ends with a space.`); };

function reading<T>(path: string, readonly: boolean, waitMs: number, read: (db: Database_) => T): T {
  const db = new Database(path, { fileMustExist: true, readonly, timeout: waitMs });
  try { if (!readonly) db.pragma("query_only = ON"); return read(db); } finally { db.close(); }
}

function why(db: Database_): string | null {
  const tables = db.prepare("SELECT name, type FROM pragma_table_list WHERE schema = 'main'").raw().all() as [string, string][];
  if (!["docs", "meta"].every((name) => tables.some((t) => t[0] === name))) throw new Error("it has no table of messages");
  const virtual = tables.filter((t) => t[1] === "virtual").map((t) => `${t[0]}_`);
  for (const [name, type] of tables.sort((a, b) => Number(b[0] === "docs") - Number(a[0] === "docs"))) {
    if (type !== "table" || name === "meta" || name === REBUILT || /^sqlite_(?!sequence$)/.test(name) || virtual.some((v) => name.startsWith(v))) continue;
    const rows = Number(db.prepare(`SELECT count(*) FROM main."${name.replaceAll('"', '""')}"`).pluck().get());
    if (rows) return `holds ${rows} row${rows === 1 ? "" : "s"} in its table ${name}`;
  }
  const key = (db.prepare("SELECT key FROM main.meta").pluck().all() as string[]).find((k) => !FRESH.includes(k));
  return key === undefined ? null : `holds ${key} in its table meta, which an index with no messages does not`;
}

export function judgeName(index: string, built?: string, waitMs = WAIT_MS): "free" | "empty" {
  named(index, built ?? index);
  if (!there(index)) {
    const sides = SIDES.map((side) => index + side).filter(there);
    if (sides.length) throw new BackupRefused(`There is no index at ${index}, but what an index that is gone left beside it: ${sides.join(", ")}. SQLite would play that into the restored index. Move it away, then restore again.`);
    return "free";
  }
  const page = built === undefined ? undefined : reading(built, false, waitMs, pageOf);
  try {
    if (statSync(index).size === 0) throw new Error("it has no bytes");
    return reading(index, true, waitMs, (db) => {
      const mode = db.pragma("journal_mode", { simple: true }), size = pageOf(db), no = why(db);
      if (no) throw taken(index, no);
      if (mode !== "wal" || (page !== undefined && size !== page)) throw new BackupRefused(`${index} holds no messages, but it is ${mode !== "wal" ? `in the journal mode ${mode}` : `of the page size ${size} and the backup's index of ${page}`}, so a restore cannot be copied into it. ${MOVE}`);
      return "empty";
    });
  } catch (e) {
    if (e instanceof BackupRefused) throw e;
    if (held(e)) throw busy(index);
    throw new BackupRefused(`${index} cannot be read as a memhole index of this version (${(e as Error).message}). A restore replaces no such file. ${MOVE}`);
  }
}

export type Placed = { copied: boolean; tries: number; flushed: boolean; log: number; left: string[] };
export type PlaceOpts = { waitMs?: number; at?: (moment: "link" | "copy" | "judge") => void };

function linked(built: string, index: string, at: PlaceOpts["at"]): boolean {
  const fd = openSync(built, "r+");
  try { fsyncSync(fd); } finally { closeSync(fd); }
  try { at?.("link"); linkSync(built, index); return true; } catch (e) {
    if (there(index)) return false;
    throw new BackupRefused(`${index} could not be linked to the restored index on this drive (${code(e)}); the drive may have no hard links. Nothing was placed. This version cannot restore onto such a drive.`);
  }
}

async function place(built: string, index: string, hold: (db: Database_) => unknown, waitMs: number, at: PlaceOpts["at"]) {
  named(index, built);
  const side = SIDES.find((s) => there(built + s));
  if (side) throw new Error(`the built index left ${built + side} behind, so its one file is not all of it`);
  const markOf = (path: string, readonly: boolean, how?: string) => {
    try { return reading(path, readonly, waitMs, (db) => JSON.stringify(hold(db) ?? null)); } catch (e) { throw held(e) ? busy(path, how) : e; }
  };
  const mine = markOf(built, false);
  if (mine === "null") throw new Error(`${built} carries no mark of its restore, and an index without one is never placed`);
  if (judgeName(index, built, waitMs) === "free") {
    if (linked(built, index, at)) {
      return { copied: false, tries: 0, flushed: await diskIo.flushDir(dirname(index)).then(() => true, () => false) };
    }
    if (judgeName(index, built, waitMs) === "free") throw new Error(`${index} came and went while the restore took its name. The index is as it was. Run the restore again.`);
  }
  const src = new Database(built, { fileMustExist: true });
  try {
    src.pragma("query_only = ON");
    for (let tries = 1, until = Date.now() + waitMs; ; tries++) {
      let judged = false;
      at?.("copy");
      const { totalPages } = await src.backup(index, { progress: () => {
        if (!judged) reading(index, true, waitMs, (db) => { at?.("judge"); const no = why(db); if (no) throw taken(index, no); });
        judged = true;
        return PAGES;
      } }).catch((e) => { throw held(e) ? busy(index) : e; });
      if (judged && totalPages > 0 && markOf(index, true, "What was copied into it could not be read back.") === mine) return { copied: true, tries, flushed: true };
      if (Date.now() >= until) throw busy(index);
      await new Promise((r) => setTimeout(r, ASK_MS));
    }
  } finally {
    src.close();
  }
}

export async function placeIndex(built: string, index: string, hold: (db: Database_) => unknown, opts: PlaceOpts = {}): Promise<Placed> {
  const waitMs = opts.waitMs ?? WAIT_MS;
  const remove = async () => {
    const left: string[] = [];
    for (const file of ["", ...SIDES].map((side) => built + side)) await retryHeld(() => rmSync(file, { force: true })).catch(() => left.push(file));
    return left;
  };
  let placed: Awaited<ReturnType<typeof place>>;
  try { placed = await place(built, index, hold, waitMs, opts.at); } catch (e) {
    const left = await remove();
    if (left.length && e instanceof Error) e.message += ` Not removed, as something holds it: ${left.join(", ")}.`;
    throw e;
  }
  const left = await remove();
  let log = 0;
  if (placed.copied) {
    let busy = true;
    try {
      const db = new Database(index, { fileMustExist: true, timeout: waitMs });
      try { busy = (db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[])[0].busy !== 0; } finally { db.close(); }
    } catch {  }
    if (busy) log = statSync(index + "-wal", { throwIfNoEntry: false })?.size ?? 0;
  }
  return { ...placed, log, left };
}
