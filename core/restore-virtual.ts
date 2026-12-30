import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { lstatSync, rmSync } from "node:fs";
import { fold, q, readRun, type IndexCopy, type TableCopy, type Value } from "./backup-rows.ts";
import { assertSchema, openDb } from "./db.ts";
import { ALL_LANES } from "./lanes.ts";
import { RestoreRefused, run, shaped, SIDES, STORAGE, type Built } from "./restore-rows.ts";
import { markSpaced, SPACED_UP_TO, storeSpaced } from "./unspaced.ts";

type Read = (hash: string) => Promise<Uint8Array>;
export type Whole = Built & { stored: number; lost: number; changed: { name: string; held: string | number | null; now: string | number | null }[] };

const UPDATE = "Update memhole, then restore.";
const tableOf = (index: IndexCopy, name: string) => index.tables.find((t) => fold(t.name) === fold(name));
const textOf = (v: Value | undefined) => (v !== null && typeof v === "object" && !("large" in v) && "text" in v ? Buffer.from(v.text).toString() : JSON.stringify(v, (_, x) => (typeof x === "bigint" ? String(x) : x)));
const quiet = (db: Database.Database) => { if (db.pragma("journal_mode = MEMORY", { simple: true }) !== "memory") throw new Error("the new file did not take journal_mode = MEMORY"); };
async function rowsOf(t: TableCopy, [id, hash, count]: TableCopy["runs"][number], read: Read) {
  try {
    const rows = [...readRun(await read(hash))];
    for (const row of rows) shaped(t, id, row);
    if (rows.length !== count) throw new Error(`its run ${id} holds ${rows.length} rows and the list says ${count}`);
    return rows;
  } catch (e) { throw new Error(`the table ${t.name} cannot be built: ${(e as Error).message}`, { cause: e }); }
}

export async function buildVirtual(index: IndexCopy, built: Built, read: Read): Promise<Whole> {
  const file = built.path;
  let db: Database.Database | undefined;
  try {
    if (!index.schema.some((m) => m.type === "table" && fold(m.name) === "docs")) throw new RestoreRefused("This backup's index has no table of messages, so it is no memhole index.");
    const lanes = new Set(ALL_LANES.map((l) => l.fts)), other = built.keyword.find((m) => !lanes.has(fold(m.name)));
    if (other) throw new RestoreRefused(`The backup holds a keyword table named ${other.name}, and this memhole does not know where its text comes from. ${UPDATE}`);
    for (const m of built.keyword) {
      const config = tableOf(index, `${m.name}_config`), at = config?.columns.findIndex((c) => fold(c) === "k") ?? -1;
      for (const one of config?.runs ?? []) for (const row of await rowsOf(config!, one, read)) {
        const key = textOf(row.values[at]);
        if (key !== "version") throw new RestoreRefused(`The backup's keyword table ${m.name} has the setting ${key}, which a table made anew would lose.`);
      }
    }
    db = new Database(file, { fileMustExist: true });
    db.unsafeMode(true);
    quiet(db);
    db.pragma("writable_schema = ON");
    const add = db.prepare("INSERT INTO main.sqlite_master (type, name, tbl_name, rootpage, sql) VALUES (?, ?, ?, 0, ?)");
    db.transaction(() => { for (const m of built.virtual) add.run(m.type, m.name, m.tbl_name, m.sql); })();
    db.pragma("writable_schema = OFF");
    db.close();
    db = new Database(file, { fileMustExist: true });
    db.defaultSafeIntegers(true);
    sqliteVec.load(db);
    quiet(db);
    db.pragma("synchronous = OFF");
    db.exec("BEGIN");
    for (const m of built.keyword) run(db, m);
    for (const m of [...built.virtual, ...built.keyword]) {
      try { db.prepare(`SELECT 1 FROM main.${q(m.name)} LIMIT 1`).get(); } catch (e) {
        const said = (e as Error).message;
        throw /no such module/.test(said) ? new RestoreRefused(`The backup holds the table ${m.name}, of a kind this memhole lacks (${said}). ${UPDATE}`) : new Error(`the virtual table ${m.name} cannot be read: ${said}`, { cause: e });
      }
    }
    let stored = 0, lost = 0;
    const sizes = new Map<string, number>(), wrote: Whole["changed"] = [];
    for (const m of built.keyword) {
      const t = tableOf(index, `${m.name}_docsize`);
      if (!t?.rowids) throw new RestoreRefused(`The backup does not say which passages its keyword table ${m.name} held.`);
      let kept = 0;
      for (const one of t.runs) {
        const ids = (await rowsOf(t, one, read)).map((row) => row.rowid!), found = storeSpaced(db, q(m.name), ids);
        kept += found;
        lost += ids.length - found;
      }
      sizes.set(fold(t.name), kept);
      stored += kept;
    }
    const metaOf = (of: Database.Database) => new Map(of.prepare("SELECT key, value FROM main.meta").raw().all() as [string, string][]);
    const total = (of: Database.Database) => Number(of.prepare("SELECT total_changes()").pluck().get());
    const held = metaOf(db), top = built.keyword.length ? String(db.prepare("SELECT ifnull(max(id), 0) FROM main.chunks").pluck().get()) : undefined;
    const mark = (of: Database.Database, which: string) => {
      const before = total(of);
      markSpaced(of, BigInt(top!));
      if (total(of) - before !== 1) wrote.push({ name: `rows that the ${which} write of the mark wrote`, held: 1, now: total(of) - before });
    };
    db.exec("COMMIT");
    if (top !== undefined) {
      mark(db, "first");
      held.set(SPACED_UP_TO, top);
    }
    db.close();
    db = openDb(file);
    if (total(db)) wrote.push({ name: "rows that the open wrote", held: 0, now: total(db) });
    db.close();
    db = new Database(file, { fileMustExist: true });
    if (top !== undefined && metaOf(db).get(SPACED_UP_TO) !== top) mark(db, "second");
    db.pragma("query_only = ON");
    assertSchema(db);
    const now = metaOf(db), parts = new Set(built.keyword.flatMap((m) => STORAGE.map((part) => fold(m.name + part)))), changed: Whole["changed"] = [];
    for (const key of new Set([...held.keys(), ...now.keys()])) if (held.get(key) !== now.get(key)) changed.push({ name: `meta ${key}`, held: held.get(key) ?? null, now: now.get(key) ?? null });
    for (const t of index.tables) {
      const name = fold(t.name), want = sizes.get(name) ?? t.rows;
      if ((parts.has(name) && !sizes.has(name)) || built.statistics.includes(t.name) || name === "meta") continue;
      const rows = Number(db.prepare(`SELECT count(*) FROM main.${q(t.name)}`).pluck().get());
      if (rows !== want) changed.push({ name: t.name, held: want, now: rows });
    }
    changed.push(...wrote);
    db.close();
    const left = SIDES.find((side) => lstatSync(file + side, { throwIfNoEntry: false }));
    if (left) throw new Error(`the built index left ${file + left} behind`);
    return { ...built, stored, lost, changed };
  } catch (e) {
    if (db?.open) db.close();
    const held = ["", ...SIDES].filter((side) => { try { rmSync(file + side, { force: true }); return false; } catch { return true; } });
    if (held.length && e instanceof Error) e.message += ` Not removed, as something holds it: ${held.map((side) => file + side).join(", ")}.`;
    throw e;
  }
}
