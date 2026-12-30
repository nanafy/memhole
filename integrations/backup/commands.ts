import { randomBytes } from "node:crypto";
import { dayAt, dayOf, firstDay } from "../../core/backup-days.ts";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import Database from "better-sqlite3";
import { beginCopy, type SchemaRow } from "../../core/backup-rows.ts";
import type { BackupCli } from "../../core/cli.ts";
import { SCHEMA_VERSION } from "../../core/db.ts";
import { tryLock } from "../../core/file-lock.mjs";
import { IngestBusyError, acquireIngestLock } from "../../core/ingest-lock.ts";
import { holdAt } from "../../core/restore-hold.ts";
import { run } from "../../core/restore-rows.ts";
import { configHome, configPath, homePath, indexPath, readUserConfigOrNull } from "../../core/user-config.mjs";
import { folderPlace } from "./folder.ts";
import { validName, type Place } from "./place.ts";
import { keyFile, storeIn, type Unlock } from "./seal.ts";
import { BackupRefused } from "./store.ts";

type Out = (line: string) => void;
type Ask = (sql: string) => unknown[][];
export class BackupBusy extends Error {}

const NEEDS: Record<string, string[]> = {
  docs: ["id", "source", "project", "session_id", "role", "ts", "path", "hash", "text", "kind", "agent", "tool"],
  chunks: ["id", "doc_id", "text"],
};
const VEC = /^CREATE\s+VIRTUAL\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?\S+\s+USING\s+vec0\s*\(/i;
export const held = (e: unknown) => /^SQLITE_(BUSY|LOCKED)/.test(String((e as { code?: string } | null)?.code));
export const inUse = (index: string, job = "backup") => new BackupBusy(`Another program holds ${index}. Nothing was changed. Try the ${job} again later.`);
const SWEEP_WAIT_MS = 30 * 60_000, ASK_MS = 250, CONFIG_WAIT_MS = 5000;
const README = `This folder is a backup that memhole wrote.

blobs/  rows of the index, large values and the config file, each a gzip file named by the SHA-256 of what it holds
lists/  one file a backup: the files it needs, and how the index is put together from them

Do not edit, rename or sort the files. "memhole restore from <this folder>" brings the index of a backup back.
`;
const SEALED_README = `This folder is an encrypted backup that memhole wrote.

blobs/  rows of the index, large values and the config file
lists/  one file a backup: the files it needs, and how the index is put together from them

Every file in both is encrypted with the backup's key. Without a copy of that key file nobody can read them, memhole included.
Do not edit, rename or sort the files. "memhole restore from <this folder>" brings the index of a backup back, on a machine that has a copy of the key file.
`;

const SEALED = "backup_sealed";
function saysSealed(index: string): boolean {
  const db = new Database(index, { readonly: true, fileMustExist: true });
  try { return db.prepare("SELECT 1 FROM meta WHERE key = ?").get(SEALED) !== undefined; } catch (e) { throw held(e) ? inUse(index) : e; } finally { db.close(); }
}
function saySealed(index: string): void {
  const db = new Database(index, { fileMustExist: true, timeout: CONFIG_WAIT_MS });
  try { db.prepare("INSERT INTO meta (key, value) VALUES (?, '1') ON CONFLICT (key) DO NOTHING").run(SEALED); } catch (e) { throw held(e) ? inUse(index) : e; } finally { db.close(); }
}

function kept(path: string, make: () => string): string {
  if (!existsSync(path)) {
    try { writeFileSync(path, make(), { flag: "wx" }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  }
  return readFileSync(path, "utf8").trim();
}

const real = (path: string): string => { try { return realpathSync.native(path); } catch { const up = dirname(path); return up === path ? path : join(real(up), basename(path)); } };
const within = (inner: string, outer: string) => { const way = relative(outer, inner); return way === "" || (way !== ".." && !way.startsWith(".." + sep) && !isAbsolute(way)); };

const label = () => hostname().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "pc";

export function unfit(index: string, ask: Ask): string | null {
  let version = 0, docs: string[] = [], shape = false;
  try {
    const one = (sql: string) => ask(sql)[0]?.[0], made = (name: string) => String(one(`SELECT sql FROM main.sqlite_master WHERE type = 'table' AND name = '${name}'`) ?? "");
    version = Number(one("PRAGMA main.user_version"));
    const kinds = new Map(ask("PRAGMA main.table_list").map((row) => [String(row[1]), String(row[2])]));
    const columns = (name: string) => (kinds.get(name) === "table" ? ask(`PRAGMA main.table_info('${name}')`).map((row) => String(row[1])) : []);
    docs = columns("docs");
    const vec = made("vec");
    shape = Object.entries(NEEDS).every(([name, needs]) => { const has = columns(name); return needs.every((c) => has.includes(c)); }) && VEC.test(vec) &&
      [/\bproject\s+text\b/i, /\bsource\s+text\b/i, /\bagent\s+text\b/i].every((column) => column.test(vec)) &&
      String(one("SELECT value FROM main.meta WHERE key = 'embed_model'") ?? "") !== "";
  } catch (e) {
    if (held(e)) throw inUse(index);
  }
  if (version > SCHEMA_VERSION) return `${index} was written by a newer memhole. Nothing was changed. Update memhole, then back up again.`;
  if (docs.length && version < SCHEMA_VERSION) return `${index} is an index of an older version. Nothing was changed. Run memhole index once, then back up again.`;
  return shape ? null : `${index} is not a memhole index. Nothing was changed.`;
}

function unbuilt(index: string, ask: Ask): string | null {
  const skip = new Set(ask("PRAGMA main.table_list").filter((t) => t[2] === "virtual" || t[2] === "shadow" || String(t[1]).startsWith("sqlite_")).map((t) => String(t[1])));
  const rows = ask("SELECT type, name, tbl_name, sql FROM main.sqlite_master ORDER BY type <> 'table', rowid").map(([type, name, tbl_name, sql]) => ({ type, name, tbl_name, sql }) as SchemaRow);
  const db = new Database(":memory:");
  try {
    for (const m of rows) if (m.sql && !skip.has(m.tbl_name)) run(db, m);
    return null;
  } catch (e) {
    return `${index} could not be restored from a backup: ${(e as Error).message}. Nothing was changed. Change or drop that part of its schema, then back up again.`;
  } finally {
    db.close();
  }
}
const unkept = (index: string, ask: Ask) => unfit(index, ask) ?? unbuilt(index, ask);

function checkSource(index: string): void {
  let db: InstanceType<typeof Database>;
  try { db = new Database(index, { readonly: true, fileMustExist: true }); }
  catch { throw new BackupRefused(`There is no index at ${index}. Nothing was changed.`); }
  try {
    const no = unkept(index, (sql) => db.prepare(sql).raw().all() as unknown[][]);
    if (no) throw new BackupRefused(no);
  } finally {
    db.close();
  }
}

export async function indexLock(index: string, waitMs: number, job = "backup"): Promise<() => void> {
  for (const until = Date.now() + waitMs; ; ) {
    try { return acquireIngestLock(index, () => {}); }
    catch (e) {
      if (!(e instanceof IngestBusyError)) throw e;
      if (Date.now() >= until) throw new BackupBusy(`memhole is still indexing ${index}. Nothing was changed. Try the ${job} again later.`);
    }
    await new Promise((r) => setTimeout(r, ASK_MS));
  }
}

const begun = (index: string) => beginCopy(index, (ask) => {
  const no = unkept(index, ask);
  if (no) throw new BackupRefused(no);
  const [[top]] = ask("SELECT max(id) FROM main.docs"), [last] = ask("SELECT CAST(value AS INTEGER) FROM main.meta WHERE key = 'last_doc_id'");
  return Number([top, last?.[0]].reduce<bigint>((n, v) => (typeof v === "bigint" && v > n ? v : n), 0n));
});

export const lastPath = (index: string) => index + ".backup-last";
export const folderPath = (index: string) => index + ".backup-folder";
export function keptFolder(index = resolve(indexPath())): string | null {
  try { const folder: unknown = JSON.parse(readFileSync(folderPath(index), "utf8")); return typeof folder === "string" && folder ? folder : null; } catch { return null; }
}

export function homeIn(folder: string, index = resolve(indexPath())): string | null {
  try { return join(resolve(homePath(folder)), "memhole-backup", readFileSync(index + ".backup-id", "utf8").trim()); } catch { return null; }
}

export async function backupTo(folder: string, opts: { verify?: boolean; replace?: boolean; takeOver?: boolean; waitMs?: number; atCopy?: () => void; now?: number } & Pick<Unlock, "encrypt"> = {}, out: Out = () => {}): Promise<void> {
  if (readUserConfigOrNull() === null) throw new BackupRefused(`${configPath()} does not parse, and the hide and forget rules are in it. Nothing was changed. Repair it, then back up again.`);
  const index = resolve(indexPath());
  checkSource(index);
  const named = resolve(homePath(folder));
  const there = () => { if (!statSync(named, { throwIfNoEntry: false })?.isDirectory()) throw new BackupRefused(`There is no folder ${named}. Nothing was changed.`); };
  there();
  const apart = () => {
    const own = [dirname(index), configHome(), dirname(configPath())].find((path) => within(resolve(path), named) || within(real(path), real(named)));
    if (own) throw new BackupRefused(`${named} holds memhole's own files, in ${own}. Nothing was changed. Name a folder that holds none of them.`);
  };
  apart();
  const unheld = () => {
    let hold;
    try { hold = holdAt(index); } catch (e) { throw held(e) ? inUse(index) : e; }
    if (hold) throw new BackupRefused(`${index} is on hold after a restore. Nothing was changed. End the hold with memhole restore finish --without-files, then back up.`);
  };
  const unlock = tryLock(index + ".backup-lock");
  if (!unlock) throw new BackupBusy(`A backup of ${index} is running.`);
  let copy: ReturnType<typeof begun> | undefined;
  try {
    unheld();
    const machine = kept(index + ".backup-id", () => `${label()}-${randomBytes(4).toString("hex")}`);
    if (!validName(machine) || machine.includes("/")) throw new Error(`${index}.backup-id does not hold the name of a backup folder. Delete it for a new folder, or put the old name back.`);
    mkdirSync(configHome(), { recursive: true });
    const writer = { id: kept(join(configHome(), "backup-writer-id"), () => randomBytes(16).toString("hex")), host: hostname() || "pc" };
    const home = join(named, "memhole-backup"), root = join(home, machine), disk = folderPlace(root);
    let written = 0;
    const counted: Place = { ...disk, write: async (name, bytes) => { await disk.write(name, bytes); if (name.startsWith("blobs/")) written++; } };
    const { store, sealed } = await storeIn(counted, { ...opts, encrypt: opts.encrypt || saysSealed(index) });

    let config: Buffer | null = null;
    const free = await indexLock(index, opts.waitMs ?? SWEEP_WAIT_MS);
    try {
      apart();
      const settled = tryLock(configPath() + ".lock", CONFIG_WAIT_MS);
      if (!settled) throw new BackupBusy(`Another memhole is changing ${configPath()}. Nothing was changed. Try the backup again in a moment.`);
      try {
        if (readUserConfigOrNull() === null) throw new BackupRefused(`${configPath()} does not parse, and the hide and forget rules are in it. Nothing was changed. Repair it, then back up again.`);
        if (resolve(indexPath()) !== index) throw new BackupRefused(`The config file now names another index than ${index}. Nothing was changed. Run the backup again.`);
        unheld();
        config = existsSync(configPath()) ? readFileSync(configPath()) : null;
        if (sealed) saySealed(index);
        copy = begun(index);
      } finally {
        settled();
      }
    } finally {
      free();
    }

    opts.atCopy?.();
    try { mkdirSync(home); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") { there(); throw e; } }
    const run = await store.begin({ writer, highestId: copy.first }, opts);
    await disk.tidy();
    const readme = sealed ? SEALED_README : README;
    if ((await disk.read("readme.txt"))?.toString() !== readme) await disk.write("readme.txt", Buffer.from(readme));
    const settings = config ? (await run.put(config)).hash : null;
    const rows = await copy.rows(run.put);
    const now = opts.now ?? Date.now();
    const done = await run.finish({ covers: ["index"], paths: { index, config: configPath() }, config: settings, index: rows, day: dayAt(now) }, { day: dayOf, from: firstDay(now), to: dayAt(now) });

    writeFileSync(lastPath(index), JSON.stringify({ ok: true, at: Date.now(), folder: named, list: done.list }) + "\n");
    out(`Backed up ${rows.tables.reduce((n, t) => n + t.rows, 0)} rows of ${index} to ${root}`);
    out(`${done.list}: ${written} new file${written === 1 ? "" : "s"}, ${done.dropped.length} dropped`);
    if (sealed) out(`Every file of it but the readme is encrypted with the key in ${keyFile()}. Keep a copy of that file where neither this machine nor the backup folder is, such as a phone or a USB stick: without one nobody can open the backup`);
    for (const name of done.repaired) out(`was damaged and is written again: ${name}`);
    for (const name of done.refused) out(`could not be deleted now, the next backup tries again: ${name}`);
  } finally {
    copy?.end();
    if (copy) try { const db = new Database(index, { fileMustExist: true, timeout: 0 }); try { db.pragma("wal_checkpoint(TRUNCATE)"); } finally { db.close(); } } catch {  }
    unlock();
  }
}

export async function runBackupCommand(cli: BackupCli, out: Out = (line) => process.stdout.write(line + "\n"), err: Out = (line) => process.stderr.write(line + "\n")): Promise<number> {
  try {
    const index = resolve(indexPath());
    if (cli.off) {
      rmSync(folderPath(index), { force: true });
      try { if (JSON.parse(readFileSync(lastPath(index), "utf8")).ok === false) rmSync(lastPath(index), { force: true }); } catch {  }
      out("memhole no longer backs up by itself. The backups that were written stay where they are");
      return 0;
    }
    const folder = cli.folder || keptFolder(index);
    if (!folder) throw new BackupRefused('No folder is remembered for this index. Nothing was changed. Name the folder once, e.g. memhole backup to "~/Google Drive"; after that memhole backs up there by itself.');
    await backupTo(folder, { verify: cli.verify, replace: cli.replace, takeOver: cli.takeOver, encrypt: cli.encrypt }, out);
    const named = resolve(homePath(folder));
    if (cli.folder && keptFolder(index) !== named) { writeFileSync(folderPath(index), JSON.stringify(named) + "\n"); out(`From now on memhole backs up to ${named} by itself, after indexing and at most once an hour. memhole backup off stops that`); }
    return 0;
  } catch (e) {
    err(`memhole: ${(e as Error).message}`);
    return e instanceof BackupBusy ? 75 : 1;
  }
}
