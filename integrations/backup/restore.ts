import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { SqliteBackend } from "../../core/backend.ts";
import type { IndexCopy } from "../../core/backup-rows.ts";
import type { RestoreCli } from "../../core/cli.ts";
import { readIndexSettings } from "../../core/config.ts";
import { OtherModel, openDb, type Database_ } from "../../core/db.ts";
import { tryLock } from "../../core/file-lock.mjs";
import { agedOut } from "../../core/ingest.ts";
import { clearHold, endHold, holdAt, markHold, readHold, setHold, type Hold } from "../../core/restore-hold.ts";
import { RestoreRefused, SIDES, buildRows } from "../../core/restore-rows.ts";
import { backupRules, joinInto, joinRules, ruleLines, rulePart, type Joined } from "../../core/restore-rules.ts";
import { buildVirtual, type Whole } from "../../core/restore-virtual.ts";
import { readWaits, waitLines } from "../../core/restore-waits.ts";
import { ConfigBusy, configHome, configPath, indexPath, readUserConfigOrNull, withConfigLock } from "../../core/user-config.mjs";
import { BackupDays, chooseBackup, type Chosen } from "./choose.ts";
import type { Place } from "./place.ts";
import { storeIn } from "./seal.ts";
import { BackupBusy, held, inUse, indexLock } from "./commands.ts";
import { judgeName, placeIndex } from "./place-index.ts";
import { validName } from "./place.ts";
import { BackupRefused, listHash } from "./store.ts";

type Out = (line: string) => void;
type Content = { covers?: unknown; config?: unknown; index: IndexCopy };
export type Ready = { built: string; mark: Hold; whole: Whole; synced: boolean };

export type RestoreOpts = { previous?: boolean; day?: string; waitMs?: number; placeMs?: number; at?: (moment: "built" | "checked" | "link" | "copy" | "judge" | "placed" | "joined") => unknown };
export type FinishOpts = { withoutFiles?: boolean; waitMs?: number; launch?: () => unknown };
const UNCHANGED = "Nothing was changed.";
const INDEX_WAIT_MS = 30 * 60_000;
const JOIN_TRIES = 3, JOIN_WAIT_MS = 500;
const unjoined = (index: string) => `The index is in place at ${index} and on hold, and the backup's hide and private rules are not joined into ${configPath()}. Until they are, the hidden and private messages of the backup can come up in a search on this machine. Run the restore again or memhole restore finish --without-files: either joins them.`;
const HOLD_LINE = "Chat files are not restored by this version. Until they are, memhole indexes nothing into this index. To index without them: memhole restore finish --without-files";
const count = (n: number) => n.toLocaleString("en-US");
const size = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(1)} MB`);
const folderName = (name: string | null): name is string => !!name && validName(name) && !name.includes("/");
const unparsed = (then = "restore again") => new RestoreRefused(`${configPath()} does not parse, and the hide and forget rules are in it. ${UNCHANGED} Repair it, then ${then}.`);
const locked = (index: string) => { const unlock = tryLock(index + ".backup-lock"); if (!unlock) throw new BackupBusy(`A backup or a restore of ${index} is running. ${UNCHANGED}`); return unlock; };
const LEFT = ".restore-", UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const syncedIn = (db: Database_) => db.prepare("SELECT 1 FROM meta WHERE key = 'sync_machine'").get() !== undefined;
const drop = (file: string) => ["", ...SIDES].filter((side) => { try { rmSync(file + side, { force: true }); return false; } catch { return true; } }).map((side) => file + side);

export function holdOf(index: string): Hold | null {
  try { return holdIn(index); } catch { return null; }
}
const holdIn = (index: string) => (statSync(index, { throwIfNoEntry: false })?.size ? holdAt(index) : null);

export function clearLeft(index: string): string[] {
  const dir = dirname(index), own = basename(index) + LEFT;
  let names: string[] = [];
  try { names = readdirSync(dir); } catch {  }
  const made = (name: string) => name.startsWith(own) && UUID.test(name.slice(own.length, own.length + 36)) && ["", ...SIDES].includes(name.slice(own.length + 36));
  return names.filter(made).filter((name) => { try { rmSync(join(dir, name), { force: true }); return false; } catch { return true; } });
}

export async function buildBackup(chosen: Chosen, index: string, out: Out = () => {}): Promise<Ready> {
  const { list, store } = chosen, content = (list.content ?? {}) as Content, named = new Set(list.blobs.map((b) => b.hash));
  if (!Array.isArray(content.covers) || !content.covers.includes("index")) throw new RestoreRefused(`This backup holds no index. ${UNCHANGED}`);
  if (content.config != null && !named.has(String(content.config))) throw new RestoreRefused(`The backup's list does not name a file it needs. ${UNCHANGED}`);
  const rules = backupRules(content.config == null ? null : await store.read(String(content.config)));
  const folder = chosen.machine ?? basename(chosen.root), rows = (Array.isArray(content.index?.tables) ? content.index.tables : []).reduce((sum, t) => sum + t.rows, 0);
  out(`Restoring backup ${list.number} of ${folder}, written from ${list.writer.host}: ${count(rows)} rows, messages up to ${count(list.highestId)}`);
  const built = `${index}${LEFT}${randomUUID()}`;
  const mark: Hold = { folder: chosen.machine ?? "", list: list.number, host: list.writer.host, hash: listHash(list) };
  let whole: Whole;
  try { whole = await buildVirtual(content.index, await buildRows(content.index, named, store.read, built), store.read); } catch (e) {
    if (e instanceof OtherModel) throw new RestoreRefused(`This backup's index was embedded with "${e.model}" (${e.dim}-d), which this memhole does not run, so a search of it would return noise. ${UNCHANGED} Restore it with the memhole version that wrote the backup.`);
    throw e;
  }
  let synced = false;
  try {
    const db = openDb(built);
    try {
      mark.rules = rulePart(rules);
      setHold(db, mark);
      synced = syncedIn(db);
    } finally { db.close(); }
    const waits = waitLines(readWaits(built, mark.rules));
    if (waits.length) throw new RestoreRefused(waits.join("\n"));
  } catch (e) {
    drop(built);
    throw e;
  }
  out(`Built ${count(whole.tables)} tables. Stored ${count(whole.stored)} keyword rows again from their passages`);
  if (whole.statistics.length) out("Left out the statistics of ANALYZE");
  if (whole.lost) out(`Left out ${count(whole.lost)} keyword rows that had no passage`);
  for (const c of whole.changed) out(`The build changed ${c.name}: the backup held ${c.held} and the index holds ${c.now}`);
  return { built, mark, whole, synced };
}

function ownerLine(chosen: Chosen): string {
  const { root, list, givenUp, past } = chosen, home = dirname(root);
  if (!folderName(chosen.machine) || basename(home).toLowerCase() !== "memhole-backup") return `This index was restored from ${root}, which no backup writes into again: ${chosen.machine ? "it is not in a folder named memhole-backup" : "its name is not one a backup gives"}. A backup from this machine starts a folder of its own.`;
  const over = givenUp ?? past, last = over?.state === "reads" ? over.list : list, host = last.writer.host;
  const writerFile = join(configHome(), "backup-writer-id"), mine = existsSync(writerFile) && readFileSync(writerFile, "utf8").trim() === last.writer.id;
  const up = givenUp ? ` Backup ${givenUp.number} had not fully arrived and is given up${givenUp.state === "reads" ? `: this index ends at message ${list.highestId} and backup ${givenUp.number} at ${last.highestId}` : ""}.` : "";
  const newer = past ? ` Backup ${past.number} is newer, and this restore left it in the folder.` : "";
  const command = `memhole backup to "${dirname(home)}"${mine ? "" : " --take-over"}${list.highestId < last.highestId ? " --replace" : ""}`;
  return mine ? `This index belongs to the backup in ${root}, which this copy of memhole wrote. To go on backing up once the hold has ended: ${command}.${up}${newer}`
    : `This index belongs to the backup in ${root}, which ${host} wrote. To go on backing up from this machine once the hold has ended: ${command}. ${host}'s backups into it then stop. Until then a backup from here is refused.${up}${newer}`;
}

const stillNames = (index: string) => { if (resolve(indexPath()) !== index) throw new RestoreRefused(`The config file now names another index than ${index}. ${UNCHANGED} Run the restore again.`); };

function check(ready: Ready, index: string): void {
  withConfigLock(() => {
    const here = readUserConfigOrNull();
    if (here === null) throw unparsed();
    stillNames(index);
    const waits = waitLines(readWaits(ready.built, joinRules(here, ready.mark.rules ?? {}).config), configPath());
    if (waits.length) throw new RestoreRefused(waits.join("\n"));
  });
}

async function joinPlaced(rules: Record<string, unknown>, index: string): Promise<Joined> {
  for (let tries = 1; ; tries++) {
    try { return joinInto(rules, () => stillNames(index)); } catch (e) { if (!(e instanceof ConfigBusy) || tries >= JOIN_TRIES) throw e; }
    await new Promise((r) => setTimeout(r, JOIN_WAIT_MS));
  }
}

export async function restoreFrom(folder: string, opts: RestoreOpts = {}, out: Out = () => {}): Promise<void> {
  if (readUserConfigOrNull() === null) throw unparsed();
  const open = async (place: Place) => (await storeIn(place, { reading: true })).store;
  const index = resolve(indexPath()), chosen = await chooseBackup(folder, { previous: opts.previous, at: opts.day, open }), { list } = chosen, hash = listHash(list);
  const own = (h: Hold | null) => h !== null && h.hash === hash && h.folder === (chosen.machine ?? "") && h.list === list.number && h.host === list.writer.host;
  let unlock: (() => void) | null = null, changed: string | null = UNCHANGED;
  try {
    if (!own(holdOf(index))) judgeName(index);
    unlock = locked(index);
    clearLeft(index);
    let rules: Record<string, unknown> = {}, synced = false;
    const hold = holdOf(index);
    if (hold && own(hold)) {
      out(`${index} already holds this restore of backup ${list.number}: nothing is built or copied`);
      rules = hold.rules ?? {};
      const db = new Database(index, { readonly: true, fileMustExist: true });
      try { synced = syncedIn(db); } finally { db.close(); }
    } else {
      const ready = await buildBackup(chosen, index, out);
      await opts.at?.("built");
      const free = await indexLock(index, opts.waitMs ?? INDEX_WAIT_MS, "restore");
      try {
        judgeName(index, ready.built);
        check(ready, index);
        await opts.at?.("checked");
        changed = null;
        const placed = await placeIndex(ready.built, index, readHold, { waitMs: opts.placeMs, at: (moment) => { opts.at?.(moment); } });
        changed = unjoined(index);
        markHold(index, true);
        if (placed.copied) out("Copied into an index that held no messages");
        if (placed.log) out(`The log beside the index holds ${size(placed.log)} until a reader lets go. The next backup or memhole rm empties it`);
        if (placed.left.length) out(`Not removed, as something holds it: ${placed.left.join(", ")}. The next restore removes it`);
        if (!placed.flushed) out("The index's folder could not be flushed to the disk, so a power cut in the next seconds can lose the index's name");
        rules = ready.mark.rules ?? {};
        synced = ready.synced;
        await opts.at?.("placed");
      } finally { free(); }
    }
    changed = unjoined(index);
    const joined = await joinPlaced(rulePart(rules, "atRestore"), index);
    for (const line of ruleLines(joined, configPath(), joinRules(joined.config, rulePart(rules, "atHoldEnd")))) out(line);
    changed = `The index is restored at ${index} and its hide and private rules are joined. Run the restore again for what is left.`;
    await opts.at?.("joined");
    out(`The index is at ${index}`);
    if (folderName(chosen.machine)) writeFileSync(index + ".backup-id", chosen.machine);
    else rmSync(index + ".backup-id", { force: true });
    out(ownerLine(chosen));
    if (synced) out(`This index was synced. Once the hold has ended, log in again with memhole sync login <server> --name ${list.writer.host} --replace to go on as that machine. Until then a login is refused and nothing syncs`);
    out(HOLD_LINE);
  } catch (e) {
    if (unlock) clearLeft(index);
    const line = changed ?? (e instanceof BackupRefused ? UNCHANGED : "");
    if (e instanceof Error) {
      if (line !== UNCHANGED) e.message = e.message.replace(` ${UNCHANGED}`, "");
      if (line && !e.message.includes(line)) e.message += ` ${line}`;
    }
    throw e;
  } finally {
    unlock?.();
  }
}

function givenUp(index: string, rules: Record<string, unknown>): string[] {
  const settings = readIndexSettings(), cutoff = settings.keepToolDays ? new Date(Date.now() - settings.keepToolDays * 86_400_000).toISOString() : null;
  const db = new Database(index, { readonly: true, fileMustExist: true });
  try {
    const notes = new SqliteBackend(db).allMemRows().length;
    const tools = cutoff ? (db.prepare("SELECT kind, tool, ts FROM docs WHERE kind = 'tool' AND ts < ?").all(cutoff) as { kind: string; tool: string | null; ts: string }[]).filter((row) => agedOut(row, settings.tools, cutoff)).length : 0;
    const files = joinRules({}, joinRules(readUserConfigOrNull() ?? {}, rules).config).holds.files;
    return [
      `${count(notes)} rows of notes and their documents leave the index at the next sweep, unless their file is under a notes folder of this machine`,
      `${count(tools)} tool rows are older than this machine's keepToolDays and leave at the next sweep`,
      `The next sweep deletes the files of ${files.length} forgotten chats on this machine, where it finds them${files.length ? `: ${files.join(", ")}` : ""}`,
      "Copies of a forgotten chat's text in other chats and in notes on this machine are removed too, as with any forget, and a note that holds such a copy is deleted",
      "The paths in the index's scrub entries and file marks and in the joined private folders are the old machine's and are not mapped: a scrub entry for a file that is not here closes at the next sweep, and a private folder rule goes on matching the old path's text",
    ];
  } finally { db.close(); }
}

export async function finishRestore(opts: FinishOpts = {}, out: Out = () => {}): Promise<void> {
  if (readUserConfigOrNull() === null) throw unparsed("run memhole restore finish again");
  const index = resolve(indexPath()), unlock = locked(index);
  try {
    const free = await indexLock(index, opts.waitMs ?? INDEX_WAIT_MS, "restore finish");
    try {
      const hold = holdIn(index);
      if (!hold) return out(`${index} is not on hold after a restore: nothing to finish`);
      const rules = hold.rules ?? {}, lines = givenUp(index, rules);
      if (!opts.withoutFiles) throw new RestoreRefused([`memhole restore finish needs --without-files, which ends the hold on ${index} with no chat file restored. ${UNCHANGED} With it:`, ...lines].join("\n"));
      for (const line of lines) out(line);
      const db = openDb(index);
      try {
        db.exec("BEGIN IMMEDIATE");
        const joined = await joinPlaced(rules, index).catch((e) => { if (e instanceof Error) e.message = `${e.message.replace(` ${UNCHANGED}`, "")} No rule was joined and the hold stays. Run memhole restore finish again.`; throw e; });
        for (const line of ruleLines(joined)) out(line);
        if (folderName(hold.folder)) writeFileSync(index + ".backup-id", hold.folder);
        else rmSync(index + ".backup-id", { force: true });
        clearHold(db);
        db.exec("COMMIT");
      } finally { db.close(); }
      endHold(index, opts.launch);
      out("The hold is over: memhole indexes this machine's chats again, from the sweep that starts now");
    } catch (e) {
      throw held(e) ? inUse(index, "restore finish") : e;
    } finally { free(); }
  } finally {
    unlock();
  }
}

export async function runRestoreCommand(cli: RestoreCli, out: Out = (line) => process.stdout.write(line + "\n"), err: Out = (line) => process.stderr.write(line + "\n"), opts: RestoreOpts & FinishOpts = {}): Promise<number> {
  try {
    if (cli.verb === "finish") await finishRestore({ ...opts, withoutFiles: cli.withoutFiles }, out);
    else await restoreFrom(cli.folder, { ...opts, previous: cli.previous, ...(cli.at === null ? {} : { day: cli.at }) }, out);
    return 0;
  } catch (e) {
    if (e instanceof BackupDays) { out(e.message); return 0; }
    err(`memhole: ${(e as Error).message}`);
    return e instanceof BackupBusy || e instanceof ConfigBusy ? 75 : 1;
  }
}
