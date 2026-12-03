import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { renameRetrying } from "../core/rename.mjs";
import { isMirror, type LogEntry, type SyncRecord } from "../integrations/sync/wire.ts";

export type Outcome = { status: "stored"; seq: number } | { status: "known" } | { status: "tombed" } | { status: "refused"; reason: string };

type LogRow = { seq: number; machine: string; op: string; hash: string | null; body: Buffer | null; at: string; mirror?: number };

const SCHEMA = 1;
const SLICE = 5000;

export class Vault {
  private db: Database.Database;
  private walPending = false;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.pragma("secure_delete = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS log (
        seq     INTEGER PRIMARY KEY AUTOINCREMENT,
        person  TEXT NOT NULL,
        machine TEXT NOT NULL,
        opid    TEXT,
        op      TEXT NOT NULL,
        hash    TEXT,
        mirror  INTEGER NOT NULL DEFAULT 0,
        why     TEXT,
        body    BLOB NOT NULL,
        at      TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS log_opid ON log(opid) WHERE opid IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS log_chat ON log(hash) WHERE op = 'put' AND mirror = 0;
      CREATE UNIQUE INDEX IF NOT EXISTS log_note ON log(machine, hash) WHERE op = 'put' AND mirror = 1;
      CREATE INDEX IF NOT EXISTS log_hash ON log(hash);
      CREATE INDEX IF NOT EXISTS log_rm ON log(machine, at) WHERE why = 'rm';
      CREATE TABLE IF NOT EXISTS tomb (hash TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    if (!this.meta("log_id")) this.db.prepare("INSERT INTO meta(key, value) VALUES ('log_id', ?)").run(randomUUID());
    if (this.db.pragma("user_version", { simple: true }) === 0) this.db.pragma(`user_version = ${SCHEMA}`);
  }

  private meta(key: string): string | undefined {
    return this.db.prepare("SELECT value FROM meta WHERE key = ?").pluck().get(key) as string | undefined;
  }

  logId(): string {
    return this.meta("log_id")!;
  }

  highestSeq(): number {
    return (this.db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'log'").pluck().get() as number | undefined) ?? 0;
  }

  private tombed(hash: string): boolean {
    return this.db.prepare("SELECT 1 FROM tomb WHERE hash = ?").get(hash) !== undefined;
  }

  private insert(person: string, machine: string, r: SyncRecord, at: string, extra: { mirror?: number; why?: string } = {}): number {
    const hash = r.op === "put" || r.op === "del" ? r.hash : null;
    const opid = r.op === "rule" ? r.opid : null;
    const res = this.db
      .prepare("INSERT INTO log(person, machine, opid, op, hash, mirror, why, body, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(person, machine, opid, r.op, hash, extra.mirror ?? 0, extra.why ?? null, gzipSync(JSON.stringify(r)), at);
    return Number(res.lastInsertRowid);
  }

  private truncateWal(): void {
    const wait = this.db.pragma("busy_timeout", { simple: true }) as number;
    this.db.pragma("busy_timeout = 0");
    try {
      const [r] = this.db.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[];
      this.walPending = r.busy !== 0;
    } finally {
      this.db.pragma(`busy_timeout = ${wait}`);
    }
  }

  apply(person: string, machine: string, records: SyncRecord[], rmPerDay: number): Outcome[] {
    const at = new Date().toISOString();
    const out: Outcome[] = [];
    let deleted = false;
    this.db.transaction(() => {
      let rmLeft = rmPerDay - this.rmToday(machine);
      for (const r of records) {
        const o = this.applyOne(person, machine, r, at, () => rmLeft-- > 0);
        if (o.status === "stored" && r.op === "del") deleted = true;
        out.push(o);
      }
    })();
    if (deleted || this.walPending) this.truncateWal();
    return out;
  }

  private applyOne(person: string, machine: string, r: SyncRecord, at: string, mayRm: () => boolean): Outcome {
    switch (r.op) {
      case "put": {
        if (this.tombed(r.hash)) return { status: "tombed" };
        const mirror = isMirror(r.row.source);
        const live = mirror
          ? this.db.prepare("SELECT 1 FROM log WHERE op = 'put' AND mirror = 1 AND machine = ? AND hash = ?").get(machine, r.hash)
          : this.db.prepare("SELECT 1 FROM log WHERE op = 'put' AND mirror = 0 AND hash = ?").get(r.hash);
        if (live) return { status: "known" };
        const seq = this.insert(person, machine, r, at, { mirror: mirror ? 1 : 0 });
        if (mirror) this.db.prepare("DELETE FROM log WHERE op = 'del' AND why = 'replace' AND machine = ? AND hash = ?").run(machine, r.hash);
        return { status: "stored", seq };
      }
      case "del": {
        if (r.why === "replace") {
          const gone = this.db.prepare("DELETE FROM log WHERE op = 'put' AND mirror = 1 AND machine = ? AND hash = ?").run(machine, r.hash).changes;
          return gone ? { status: "stored", seq: this.insert(person, machine, r, at, { why: "replace" }) } : { status: "known" };
        }
        if (this.tombed(r.hash)) return { status: "known" };
        if (!mayRm()) return { status: "refused", reason: "over the daily limit on deletes for one machine; memhole sync --account-token sends it" };
        this.db.prepare("DELETE FROM log WHERE op = 'put' AND hash = ?").run(r.hash);
        this.db.prepare("INSERT INTO tomb(hash) VALUES (?)").run(r.hash);
        return { status: "stored", seq: this.insert(person, machine, r, at, { why: "rm" }) };
      }
      case "rule":
        if (this.db.prepare("SELECT 1 FROM log WHERE opid = ?").get(r.opid)) return { status: "known" };
        return { status: "stored", seq: this.insert(person, machine, r, at) };
      case "retire":
        return { status: "refused", reason: "a machine is retired with the account token, not by a push" };
    }
  }

  retire(person: string, by: string, retired: string): number {
    let seq = 0;
    this.db.transaction(() => {
      this.db.prepare("DELETE FROM log WHERE op = 'put' AND mirror = 1 AND machine = ?").run(retired);
      seq = this.insert(person, by, { v: 1, op: "retire", retired }, new Date().toISOString());
    })();
    this.truncateWal();
    return seq;
  }

  rmToday(machine: string): number {
    const midnight = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
    return this.db.prepare("SELECT COUNT(*) FROM log WHERE why = 'rm' AND machine = ? AND at >= ?").pluck().get(machine, midnight) as number;
  }

  private entry(r: LogRow): LogEntry {
    return { ...JSON.parse(gunzipSync(r.body!).toString("utf8")), seq: r.seq, machine: r.machine, at: r.at };
  }

  pull(after: number, caller: string, maxChars: number, ops?: string[]): { entries: LogEntry[]; more: boolean } {
    const only = ops?.length ? ` AND op IN (${ops.map(() => "?").join(", ")})` : "";
    const rows = this.db
      .prepare(`SELECT seq, machine, op, hash, mirror, CASE WHEN op = 'put' AND machine = ? THEN NULL ELSE body END AS body, at FROM log WHERE seq > ?${only} ORDER BY seq`)
      .iterate(caller, after, ...(ops ?? [])) as IterableIterator<LogRow>;
    const entries: LogEntry[] = [];
    let chars = 0;
    for (const r of rows) {
      const e: LogEntry = r.body === null ? { seq: r.seq, machine: r.machine, at: r.at, v: 1, op: "put", hash: r.hash!, header: true, ...(r.mirror ? { mirror: true } : {}) } : this.entry(r);
      const size = JSON.stringify(e).length;
      if (entries.length && chars + size > maxChars) break;
      entries.push(e);
      chars += size;
    }
    const last = entries.at(-1)?.seq ?? after;
    const more = this.db.prepare(`SELECT 1 FROM log WHERE seq > ?${only} LIMIT 1`).get(last, ...(ops ?? [])) !== undefined;
    return { entries, more };
  }

  fetch(seqs: number[], maxChars: number): { entries: LogEntry[]; more: boolean } {
    const wanted = [...new Set(seqs)].sort((a, b) => a - b);
    const entries: LogEntry[] = [];
    let chars = 0;
    for (let i = 0; i < wanted.length; i += SLICE) {
      const part = wanted.slice(i, i + SLICE);
      const rows = this.db.prepare(`SELECT seq, machine, op, hash, body, at FROM log WHERE op = 'put' AND seq IN (${part.map(() => "?").join(", ")}) ORDER BY seq`).iterate(...part) as IterableIterator<LogRow>;
      for (const r of rows) {
        const e = this.entry(r);
        const size = JSON.stringify(e).length;
        if (entries.length && chars + size > maxChars) return { entries, more: true };
        entries.push(e);
        chars += size;
      }
    }
    return { entries, more: false };
  }

  missing(machine: string, offers: { hash: string; mirror: boolean }[]): string[] {
    const tomb = this.db.prepare("SELECT 1 FROM tomb WHERE hash = ?");
    const chat = this.db.prepare("SELECT 1 FROM log WHERE op = 'put' AND mirror = 0 AND hash = ?");
    const note = this.db.prepare("SELECT 1 FROM log WHERE op = 'put' AND mirror = 1 AND machine = ? AND hash = ?");
    return offers.filter((o) => !tomb.get(o.hash) && !(o.mirror ? note.get(machine, o.hash) : chat.get(o.hash))).map((o) => o.hash);
  }

  async backupTo(file: string): Promise<void> {
    const tmp = `${file}.tmp`;
    await this.db.backup(tmp, { progress: () => 0x7fffffff });
    const copy = new Database(tmp);
    try { copy.prepare("DELETE FROM meta WHERE key = 'log_id'").run(); } finally { copy.close(); }
    renameRetrying(tmp, file);
  }

  close(): void {
    this.db.close();
  }
}
