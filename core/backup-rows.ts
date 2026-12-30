import { createHash } from "node:crypto";
import Database from "better-sqlite3";

export const RUN_FORMAT = 1;
export const RUN_ROWS = 1000n;
export const LARGE = 256 * 1024;
const HELD = 32 * 1024 * 1024;

export type Put = (bytes: Uint8Array) => Promise<{ hash: string }>;
export type Value = null | bigint | number | { text: Uint8Array } | { blob: Uint8Array } | { large: string; length: number; text: boolean };
export type Row = { rowid: bigint | null; values: Value[] };
export type SchemaRow = { type: string; name: string; tbl_name: string; sql: string | null };
export type TableCopy = { name: string; columns: string[]; rowids: boolean; rows: number; runs: [id: string, hash: string, rows: number][] };
export type IndexCopy = { userVersion: number; applicationId: number; encoding: string; pageSize: number; schema: SchemaRow[]; tables: TableCopy[] };

const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();
export const q = (name: string) => `"${name.replaceAll('"', '""')}"`;
export const fold = (name: string) => name.replace(/[A-Z]/g, (c) => c.toLowerCase());
const joined = (parts: string[]): string => (parts.length === 1 ? parts[0] : `(${joined(parts.slice(0, parts.length >> 1))} || ${joined(parts.slice(parts.length >> 1))})`);
const TYPES: Record<string, string> = { n: "null", i: "integer", r: "real", t: "text", b: "blob" };

function value(type: string, v: unknown, out: Buffer[], big?: Uint8Array[]): number {
  if (type === "null") return out.push(Buffer.from([0])), 1;
  if (type === "integer" || type === "real") {
    const b = Buffer.alloc(9);
    if (type === "integer") b.writeBigInt64BE(v as bigint, 1), (b[0] = 1);
    else b.writeDoubleBE(v as number, 1), (b[0] = 2);
    return out.push(b), 9;
  }
  if (type !== "text" && type !== "blob") throw new Error(`a value of the type ${type}, which this memhole does not know`);
  const bytes = v as Buffer, text = type === "text";
  if (big && bytes.length > LARGE) {
    const b = Buffer.alloc(37);
    b[0] = text ? 5 : 6;
    sha(bytes).copy(b, 1);
    b.writeUInt32BE(bytes.length, 33);
    big.push(bytes);
    return out.push(b), 37;
  }
  const head = Buffer.alloc(5);
  head[0] = text ? 3 : 4;
  head.writeUInt32BE(bytes.length, 1);
  return out.push(head, bytes), 5 + bytes.length;
}
function values(row: unknown[], from: number, out: Buffer[], big?: Uint8Array[]) {
  let n = 0;
  for (let i = from + 1; i < row.length; i++) n += value(TYPES[(row[from] as string)[i - from - 1]], row[i], out, big);
  return n;
}
const header = (rowids: boolean, columns: number) => { const b = Buffer.alloc(6); b[0] = RUN_FORMAT; b[1] = rowids ? 1 : 0; b.writeUInt32BE(columns, 2); return b; };
export const rangeOf = (rowid: bigint) => rowid / RUN_ROWS - (rowid % RUN_ROWS < 0n ? 1n : 0n);

export function* readRun(run: Uint8Array): Generator<Row> {
  const b = Buffer.from(run.buffer, run.byteOffset, run.byteLength);
  if (b.length < 6 || b[0] !== RUN_FORMAT || b[1] > 1) throw new Error("a run of a format this memhole does not know");
  const rowids = b[1] === 1, columns = b.readUInt32BE(2);
  if (!columns) throw new Error("a run of rows without columns");
  let last: bigint | null = null;
  for (let at = 6; at < b.length; ) {
    const row: Row = { rowid: null, values: [] };
    if (rowids) {
      const rowid = b.readBigInt64BE(at);
      if (last !== null && (rowid <= last || rangeOf(rowid) !== rangeOf(last))) throw new Error("a run whose row numbers are not rising within one range");
      row.rowid = last = rowid;
      at += 8;
    }
    for (let i = 0; i < columns; i++) {
      const tag = b[at++];
      if (tag === 0) row.values.push(null);
      else if (tag === 1) row.values.push(b.readBigInt64BE(at)), (at += 8);
      else if (tag === 2) {
        const real = b.readDoubleBE(at);
        if (Number.isNaN(real)) throw new Error("a run with a real that SQLite does not keep");
        row.values.push(real), (at += 8);
      }
      else if (tag === 3 || tag === 4) {
        const end = at + 4 + b.readUInt32BE(at);
        if (end > b.length) throw new Error("a run that ends inside a value");
        if (end - at - 4 > LARGE) throw new Error("a run that holds a large value in itself");
        row.values.push(tag === 3 ? { text: b.subarray(at + 4, end) } : { blob: b.subarray(at + 4, end) });
        at = end;
      } else if (tag === 5 || tag === 6) {
        const length = b.readUInt32BE(at + 32);
        if (length <= LARGE) throw new Error("a run that names a small value as a large one");
        row.values.push({ large: b.toString("hex", at, at + 32), length, text: tag === 5 }), (at += 36);
      }
      else throw new Error(`a run with a value of the unknown type ${tag}`);
    }
    yield row;
  }
}

type Keep = (bytes: Uint8Array) => Promise<string>;
type Info = { name: string; pk: number; hidden: number };
const xinfo = (db: Database.Database, name: string) => db.prepare(`PRAGMA main.table_xinfo(${q(name)})`).all() as Info[];

export const storedColumns = (db: Database.Database, name: string) => xinfo(db, name).filter((c) => Number(c.hidden) === 0).map((c) => c.name);
export function rowidName(db: Database.Database, name: string): string | undefined {
  const info = xinfo(db, name), key = info.filter((c) => Number(c.pk) > 0);
  const free = ["rowid", "_rowid_", "oid"].find((n) => !info.some((c) => fold(c.name) === n));
  if (free || key.length !== 1 || (db.prepare(`PRAGMA main.index_list(${q(name)})`).all() as { origin: string }[]).some((i) => i.origin === "pk")) return free;
  return q(key[0].name);
}

function reader(db: Database.Database, name: string) {
  const info = xinfo(db, name), columns = storedColumns(db, name);
  const key = info.filter((c) => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk));
  const read = [joined(columns.map((c) => `substr(typeof(${q(c)}), 1, 1)`)), ...columns.map((c) => `CASE typeof(${q(c)}) WHEN 'text' THEN CAST(${q(c)} AS BLOB) ELSE ${q(c)} END`)].join(", ");
  return {
    columns,
    rowid: rowidName(db, name),
    keys: key.map((c) => columns.indexOf(c.name)),
    rows: (numbered?: string) => db.prepare(`SELECT ${numbered ? `${numbered}, ` : ""}${read} FROM main.${q(name)}${numbered ? ` ORDER BY ${numbered}` : ""}`).raw().safeIntegers(true).iterate() as Iterable<unknown[]>,
  };
}

async function numbered(db: Database.Database, name: string, keep: Keep): Promise<TableCopy> {
  const r = reader(db, name), head = header(true, r.columns.length), runs: TableCopy["runs"] = [], big: Uint8Array[] = [];
  if (!r.rowid) throw new Error(`the table ${name} has columns named rowid, _rowid_ and oid, so its row numbers cannot be read`);
  let id: bigint | null = null, parts: Buffer[] = [], n = 0, rows = 0;
  const close = async () => { if (n) runs.push([String(id), await keep(Buffer.concat([head, ...parts])), n]); parts = []; n = 0; };
  for (const row of r.rows(r.rowid)) {
    const rowid = row[0] as bigint, run = rangeOf(rowid);
    if (run !== id) await close(), (id = run);
    const b = Buffer.alloc(8);
    b.writeBigInt64BE(rowid);
    parts.push(b);
    values(row, 1, parts, big);
    n++, rows++;
    for (const bytes of big.splice(0)) await keep(bytes);
  }
  await close();
  return { name, columns: r.columns, rowids: true, rows, runs };
}

async function keyed(db: Database.Database, name: string, keep: Keep, room: number): Promise<TableCopy> {
  const r = reader(db, name), head = header(false, r.columns.length), runs: TableCopy["runs"] = [], sizes = new Array<number>(256).fill(0);
  const keyOf = (row: unknown[]) => { const key: Buffer[] = []; for (const i of r.keys) value(TYPES[(row[0] as string)[i]], row[1 + i], key); return Buffer.concat(key); };
  for (const row of r.rows()) { const key = keyOf(row); sizes[sha(key)[0]] += key.length + values(row, 0, [], []); }
  let rows = 0;
  for (let from = 0, to = 0; from < 256; from = to) {
    let held = 0;
    do held += sizes[to++]; while (to < 256 && held + sizes[to] <= room);
    if (!held) continue;
    const parts = new Map<number, { key: Buffer; out: Buffer[] }[]>(), big: Uint8Array[] = [];
    for (const row of r.rows()) {
      const key = keyOf(row), at = sha(key)[0], out: Buffer[] = [];
      if (at < from || at >= to) continue;
      values(row, 0, out, big);
      (parts.get(at) ?? parts.set(at, []).get(at)!).push({ key, out });
      rows++;
      for (const bytes of big.splice(0)) await keep(bytes);
    }
    for (const [at, part] of [...parts].sort((a, b) => a[0] - b[0])) {
      part.sort((a, b) => Buffer.compare(a.key, b.key));
      runs.push([at.toString(16).padStart(2, "0"), await keep(Buffer.concat([head, ...part.flatMap((p) => p.out)])), part.length]);
    }
  }
  return { name, columns: r.columns, rowids: false, rows, runs };
}

export const openSource = (path: string) => new Database(path, { readonly: true, fileMustExist: true });

export function beginCopy<T>(path: string, first: (ask: (sql: string) => unknown[][]) => T, room = HELD, open = openSource) {
  const db = open(path);
  let ended = false, reading = false;
  try {
    db.exec("BEGIN");
    const answer = first((sql) => db.prepare(sql).raw().safeIntegers(true).all() as unknown[][]);
    const schema = (db.prepare("SELECT type, name, tbl_name, sql FROM main.sqlite_master ORDER BY rowid").raw().all() as (string | null)[][]).map(([type, name, tbl_name, sql]) => ({ type, name, tbl_name, sql }) as SchemaRow);
    return {
      first: answer,
      end: () => { ended = true; if (!reading) db.close(); },
      async rows(put: Put): Promise<IndexCopy> {
        const live = () => { if (ended) throw new Error("the copy was ended while it still read"); };
        const keep: Keep = async (bytes) => { live(); const hash = sha(bytes).toString("hex"), ref = await put(bytes); if (ref.hash !== hash) throw new Error(`a blob was kept as ${ref.hash} and is ${hash}`); return hash; };
        live();
        reading = true;
        try {
          const list = (db.prepare("PRAGMA table_list").all() as { schema: string; name: string; type: string; wr: number }[]).filter((t) => t.schema === "main");
          const kinds = new Map(list.map((t) => [t.name, t])), shadows = new Set(list.filter((t) => t.type === "shadow").map((t) => fold(t.name)));
          const words = new Set(list.filter((t) => t.type === "virtual").flatMap((v) => ["_data", "_idx"].map((part) => fold(v.name + part))).filter((n) => shadows.has(n)));
          const tables: TableCopy[] = [];
          for (const m of schema) {
            live();
            const kind = kinds.get(m.name);
            if (m.type !== "table" || kind?.type === "virtual" || words.has(fold(m.name))) continue;
            if (!kind) throw new Error(`the table ${m.name} is in the schema and SQLite does not list it`);
            tables.push(await (Number(kind.wr) === 1 ? keyed(db, m.name, keep, room) : numbered(db, m.name, keep)));
          }
          const pragma = (name: string) => db.pragma(name, { simple: true });
          live();
          return { userVersion: Number(pragma("user_version")), applicationId: Number(pragma("application_id")), encoding: String(pragma("encoding")), pageSize: Number(pragma("page_size")), schema, tables };
        } finally {
          reading = false;
          if (ended) db.close();
        }
      },
    };
  } catch (e) {
    db.close();
    throw e;
  }
}
