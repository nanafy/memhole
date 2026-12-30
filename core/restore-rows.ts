import Database from "better-sqlite3";
import { closeSync, lstatSync, openSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fold, q, rangeOf, readRun, rowidName, storedColumns, type IndexCopy, type Row, type SchemaRow, type TableCopy, type Value } from "./backup-rows.ts";
import { SCHEMA_VERSION } from "./db.ts";

export class RestoreRefused extends Error {}
export type Built = { path: string; tables: number; rows: number; virtual: SchemaRow[]; keyword: SchemaRow[]; statistics: string[] };
type Read = (hash: string) => Promise<Uint8Array>;

export const WORDS = ["_data", "_idx"], STORAGE = [...WORDS, "_content", "_docsize", "_config"];
export const SIDES = ["-journal", "-wal", "-shm"];
const STATISTICS = /^sqlite_stat[1-4]$/;
const UNNAMED = "The backup's list does not name a file it needs.";
const NOT_WRITTEN = "This list is not one a backup wrote";
const isVirtual = (m: SchemaRow) => m.type === "table" && /^\s*CREATE\s+VIRTUAL\s+TABLE\b/i.test(m.sql ?? "");

function judge(index: IndexCopy, held: Set<string>) {
  if (!index || !Array.isArray(index.schema) || !Array.isArray(index.tables)) throw new RestoreRefused("This backup holds no index.");
  if (index.userVersion > SCHEMA_VERSION) throw new RestoreRefused(`This backup was written by a newer memhole (index version ${index.userVersion}). Update memhole, then restore.`);
  if (index.userVersion !== SCHEMA_VERSION) throw new RestoreRefused(`This backup holds an index of the older version ${index.userVersion}, which no backup writes, so its list was made by hand.`);
  if (index.encoding !== "UTF-8") throw new RestoreRefused(`This backup's index is in ${index.encoding}, and this memhole writes UTF-8 only.`);
  const twice = (rows: SchemaRow[]) => rows.find((m, i) => rows.findIndex((o) => fold(o.name) === fold(m.name)) !== i);
  const same = twice(index.schema.filter((m) => m.type === "trigger")) ?? twice(index.schema.filter((m) => m.type !== "trigger"));
  const inSchema = new Set(index.schema.filter((m) => m.type === "table").map((m) => fold(m.name))), copied = new Set(index.tables.map((t) => fold(t.name)));
  const bare = index.tables.find((t) => !inSchema.has(fold(t.name)));
  if (same || bare || copied.size !== index.tables.length) throw new RestoreRefused(`${NOT_WRITTEN}: ${same ? `it names ${same.name} twice in its schema` : bare ? `its table ${bare.name} has no schema row` : "two of its tables have the same name"}.`);
  const miscounted = index.tables.find((t) => t.rows !== t.runs.reduce((n, r) => n + r[2], 0)), doubled = index.tables.find((t) => new Set(t.columns.map(fold)).size !== t.columns.length);
  if (miscounted || doubled) throw new RestoreRefused(`${NOT_WRITTEN}: ${miscounted ? `the runs of ${miscounted.name} do not add up to its rows` : `its table ${doubled!.name} names a column twice`}.`);
  const rerun = index.tables.find((t) => new Set(t.runs.map((r) => r[0])).size !== t.runs.length);
  if (rerun) throw new RestoreRefused(`${NOT_WRITTEN}: its table ${rerun.name} names a run twice.`);
  if (!Number.isInteger(index.applicationId)) throw new RestoreRefused(`${NOT_WRITTEN}: it has no application id.`);
  if (index.tables.some((t) => t.runs.some((r) => !held.has(r[1])))) throw new RestoreRefused(UNNAMED);
  const keyword = index.schema.filter(isVirtual).filter((v) => WORDS.every((part) => inSchema.has(fold(v.name + part)) && !copied.has(fold(v.name + part))));
  const words = new Set(keyword.flatMap((v) => WORDS.map((part) => fold(v.name + part)))), parts = new Set(keyword.flatMap((v) => STORAGE.map((part) => fold(v.name + part))));
  const absent = index.schema.find((m) => m.type === "table" && !isVirtual(m) && !words.has(fold(m.name)) && !copied.has(fold(m.name)));
  if (absent) throw new RestoreRefused(`${NOT_WRITTEN}: its table ${absent.name} has a schema row and no rows in the list.`);
  const own = index.schema.filter((m) => m.type === "table" && fold(m.name).startsWith("sqlite_")), unknown = own.find((m) => fold(m.name) !== "sqlite_sequence" && !STATISTICS.test(fold(m.name)));
  if (unknown) throw new RestoreRefused(`The backup holds a table named ${unknown.name}, which this memhole cannot make.`);
  const load = index.tables.filter((t) => !parts.has(fold(t.name)) && !STATISTICS.test(fold(t.name)));
  return {
    ordinary: index.schema.filter((m) => m.type === "table" && !isVirtual(m) && !own.includes(m) && !parts.has(fold(m.name))),
    load: load.sort((a, b) => Number(fold(a.name) === "sqlite_sequence") - Number(fold(b.name) === "sqlite_sequence")),
    virtual: index.schema.filter((m) => isVirtual(m) && !keyword.includes(m)),
    keyword,
    statistics: own.filter((m) => STATISTICS.test(fold(m.name))).map((m) => m.name),
  };
}

export function run(db: Database.Database, m: SchemaRow) {
  try { db.prepare(m.sql!).run(); } catch (e) { throw new Error(`the schema row of ${m.name} cannot be run: ${(e as Error).message}`, { cause: e }); }
}
const bytes = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);
function bound(v: Exclude<Value, { large: string }>): [number, unknown] {
  if (v === null) return [0, null];
  if (typeof v === "bigint") return [1, v];
  if (typeof v === "number") return [2, v];
  return "text" in v ? [3, bytes(v.text)] : [4, bytes(v.blob)];
}

export function shaped(t: TableCopy, id: string, row: Row) {
  if (row.values.length !== t.columns.length || (row.rowid === null) === t.rowids) throw new Error(`its run ${id} is of another table's shape`);
  if (row.rowid !== null && String(rangeOf(row.rowid)) !== id) throw new Error(`its run ${id} holds the row number ${row.rowid}, which belongs to the run ${rangeOf(row.rowid)}`);
}

async function fill(db: Database.Database, t: TableCopy, get: Read) {
  if (JSON.stringify(storedColumns(db, t.name)) !== JSON.stringify(t.columns)) throw new Error("its columns are not the ones its schema row makes");
  const inner = t.rowids ? rowidName(db, t.name) : undefined;
  if (t.rowids && !inner) throw new Error("its row numbers cannot be written");
  const numbered = inner !== undefined && !t.columns.some((c) => q(c) === inner);
  const names = [...(numbered ? [inner] : []), ...t.columns.map(q)], cast = (i: number) => `CASE @t${i} WHEN 3 THEN CAST(@v${i} AS TEXT) WHEN 2 THEN CAST(@v${i} AS REAL) ELSE @v${i} END`;
  const put = db.prepare(`INSERT INTO main.${q(t.name)} (${names.join(", ")}) VALUES (${[...(numbered ? ["@r"] : []), ...t.columns.map((_, i) => cast(i))].join(", ")})`);
  for (const [id, hash, count] of t.runs) {
    let got = 0;
    for (const row of readRun(await get(hash))) {
      shaped(t, id, row);
      const args: Record<string, unknown> = numbered ? { r: row.rowid } : {};
      for (const [i, v] of row.values.entries()) {
        if (v !== null && typeof v === "object" && "large" in v) {
          const whole = await get(v.large);
          if (whole.length !== v.length) throw new Error(`a large value of its run ${id} has ${whole.length} bytes and the run says ${v.length}`);
          [args[`t${i}`], args[`v${i}`]] = [v.text ? 3 : 4, whole];
        } else [args[`t${i}`], args[`v${i}`]] = bound(v);
      }
      got += put.run(args).changes;
    }
    if (got !== count) throw new Error(`its run ${id} stored ${got} rows and the list says ${count}`);
  }
  const rows = Number(db.prepare(`SELECT count(*) FROM main.${q(t.name)}`).pluck().get());
  if (rows !== t.rows) throw new Error(`it holds ${rows} rows and the list says ${t.rows}`);
  return rows;
}

export async function buildRows(index: IndexCopy, held: Iterable<string>, read: Read, path: string): Promise<Built> {
  const named = new Set(held), plan = judge(index, named), file = resolve(path);
  if (file !== file.trim()) throw new Error(`${JSON.stringify(path)} begins or ends with a space, and no index is built under such a name`);
  const there = ["", ...SIDES].find((side) => lstatSync(file + side, { throwIfNoEntry: false }));
  if (there !== undefined) throw new Error(`${file + there} is there already, and an index is only built where nothing is`);
  const get = async (hash: string) => { if (!named.has(hash)) throw new RestoreRefused(UNNAMED); return bytes(await read(hash)); };
  closeSync(openSync(file, "wx"));
  let db: Database.Database | undefined;
  try {
    db = new Database(file, { fileMustExist: true });
    db.defaultSafeIntegers(true);
    for (const [name, value, answer] of [["journal_mode", "MEMORY", "memory"], ["synchronous", "OFF", 0n], ["encoding", `'${index.encoding}'`, index.encoding], ["foreign_keys", "OFF", 0n], ["ignore_check_constraints", "ON", 1n]] as const) {
      db.pragma(`${name} = ${value}`);
      if (db.pragma(name, { simple: true }) !== answer) throw new Error(`the new file did not take ${name} = ${value}`);
    }
    db.exec("BEGIN");
    for (const m of plan.ordinary) run(db, m);
    let rows = 0;
    for (const t of plan.load) {
      if (fold(t.name) === "sqlite_sequence") {
        let spare = "memhole_restore_counts";
        while (index.schema.some((m) => fold(m.name) === spare)) spare += "_";
        if (!db.prepare("SELECT 1 FROM main.sqlite_master WHERE name = 'sqlite_sequence'").get()) db.exec(`CREATE TABLE main.${spare} (n INTEGER PRIMARY KEY AUTOINCREMENT); DROP TABLE main.${spare}`);
        db.exec("DELETE FROM main.sqlite_sequence");
      }
      try { rows += await fill(db, t, get); } catch (e) { throw e instanceof RestoreRefused ? e : new Error(`the table ${t.name} cannot be built: ${(e as Error).message}`, { cause: e }); }
    }
    for (const m of index.schema) if (m.type !== "table" && m.sql) run(db, m);
    db.exec("COMMIT");
    db.pragma(`user_version = ${index.userVersion}`);
    db.pragma(`application_id = ${index.applicationId}`);
    db.close();
    return { path: file, tables: plan.load.length, rows, virtual: plan.virtual, keyword: plan.keyword, statistics: plan.statistics };
  } catch (e) {
    db?.close();
    rmSync(file, { force: true });
    throw e;
  }
}
