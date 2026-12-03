import Database from "better-sqlite3";
import { createHash, randomBytes, randomUUID } from "node:crypto";

export type Machine = { id: string; person: string; name: string };
export type MachineAuth = { ok: true; machine: Machine; next?: string } | { ok: false; reason: string };

export class NameTaken extends Error {
  constructor(name: string) {
    super(`a machine named ${name} syncs with this vault already; log in with another --name, or with --replace if that machine is this one`);
  }
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const mint = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;

const UNKNOWN = "unknown or retired machine token; run memhole sync login";
const TWO_PLACES =
  "this machine's token was used from two places, so both copies were stopped; run memhole sync login on the copy that should keep syncing, and give any other copy its own --name";

export class Accounts {
  private db: Database.Database;

  constructor(path: string) {
    this.db = new Database(path);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = FULL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL UNIQUE, created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS vaults (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (vault TEXT NOT NULL, person TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (vault, person));
      CREATE TABLE IF NOT EXISTS machines (
        id           TEXT PRIMARY KEY,
        person       TEXT NOT NULL,
        name         TEXT NOT NULL,
        token_hash   TEXT UNIQUE,
        prev_hash    TEXT UNIQUE,
        current_used INTEGER NOT NULL DEFAULT 0,
        last_seen    TEXT,
        retired      INTEGER NOT NULL DEFAULT 0,
        UNIQUE (person, name)
      );
      -- Every token a turnover dropped, so an older copy of a machine's token is still recognised later.
      CREATE TABLE IF NOT EXISTS spent (hash TEXT PRIMARY KEY, machine TEXT NOT NULL) WITHOUT ROWID;
    `);
  }

  addPerson(name: string): { person: string; vault: string; accountToken: string } {
    const person = randomUUID(), vault = randomUUID(), accountToken = mint("msa");
    this.db.transaction(() => {
      this.db.prepare("INSERT INTO people(id, name, token_hash, created) VALUES (?, ?, ?, ?)").run(person, name, hash(accountToken), new Date().toISOString());
      this.db.prepare("INSERT INTO vaults(id, name, kind) VALUES (?, ?, 'personal')").run(vault, name);
      this.db.prepare("INSERT INTO members(vault, person, role) VALUES (?, ?, 'owner')").run(vault, person);
    })();
    return { person, vault, accountToken };
  }

  resetAccountToken(name: string): string | null {
    const accountToken = mint("msa");
    return this.db.prepare("UPDATE people SET token_hash = ? WHERE name = ?").run(hash(accountToken), name).changes ? accountToken : null;
  }

  person(accountToken: string): string | null {
    if (typeof accountToken !== "string") return null;
    return (this.db.prepare("SELECT id FROM people WHERE token_hash = ?").pluck().get(hash(accountToken)) as string | undefined) ?? null;
  }

  personalVault(person: string): string {
    return this.db.prepare("SELECT v.id FROM vaults v JOIN members m ON m.vault = v.id WHERE m.person = ? AND v.kind = 'personal'").pluck().get(person) as string;
  }

  isMember(person: string, vault: string): boolean {
    return this.db.prepare("SELECT 1 FROM members WHERE person = ? AND vault = ?").get(person, vault) !== undefined;
  }

  login(accountToken: string, name: string, previous: string | null = null, replace = false): { machine: string; token: string; vault: string } | null {
    const person = this.person(accountToken);
    if (!person) return null;
    const token = mint("msm");
    return this.db.transaction(() => {
      const held = this.db.prepare("SELECT id, retired FROM machines WHERE person = ? AND name = ?").get(person, name) as { id: string; retired: number } | undefined;
      if (held && !held.retired && held.id !== previous && !replace) throw new NameTaken(name);
      const id = held?.id ?? randomUUID();
      this.db
        .prepare(`INSERT INTO machines(id, person, name, token_hash, prev_hash, current_used, retired) VALUES (?, ?, ?, ?, NULL, 0, 0)
                  ON CONFLICT(id) DO UPDATE SET token_hash = excluded.token_hash, prev_hash = NULL, current_used = 0, retired = 0`)
        .run(id, person, name, hash(token));
      this.db.prepare("DELETE FROM spent WHERE machine = ?").run(id);
      return { machine: id, token, vault: this.personalVault(person) };
    }).immediate();
  }

  machine(token: string, rotate: boolean): MachineAuth {
    if (typeof token !== "string") return { ok: false, reason: UNKNOWN };
    const h = hash(token);
    return this.db.transaction((): MachineAuth => {
      type Row = Machine & { token_hash: string | null; prev_hash: string | null; current_used: number; retired: number };
      const row = this.db.prepare("SELECT * FROM machines WHERE token_hash = ? OR prev_hash = ?").get(h, h) as Row | undefined;
      const stop = (id: string): MachineAuth => {
        this.db.prepare("UPDATE machines SET token_hash = NULL, prev_hash = NULL WHERE id = ?").run(id);
        return { ok: false, reason: TWO_PLACES };
      };
      if (!row) {
        const spentBy = this.db.prepare("SELECT s.machine FROM spent s JOIN machines m ON m.id = s.machine WHERE s.hash = ? AND m.retired = 0").pluck().get(h) as string | undefined;
        return spentBy ? stop(spentBy) : { ok: false, reason: UNKNOWN };
      }
      if (row.retired) return { ok: false, reason: UNKNOWN };
      const current = row.token_hash === h;
      if (!current && row.current_used) return stop(row.id);
      const seen = new Date().toISOString();
      const machine: Machine = { id: row.id, person: row.person, name: row.name };
      if (!rotate) {
        this.db.prepare("UPDATE machines SET current_used = current_used OR ?, last_seen = ? WHERE id = ?").run(current ? 1 : 0, seen, row.id);
        return { ok: true, machine };
      }
      const next = mint("msm");
      const dropped = current ? row.prev_hash : row.token_hash;
      if (dropped) this.db.prepare("INSERT OR IGNORE INTO spent(hash, machine) VALUES (?, ?)").run(dropped, row.id);
      this.db.prepare("UPDATE machines SET prev_hash = ?, token_hash = ?, current_used = 0, last_seen = ? WHERE id = ?").run(current ? h : row.prev_hash, hash(next), seen, row.id);
      return { ok: true, machine, next };
    }).immediate();
  }

  retire(person: string, machine: string): boolean {
    return this.db.prepare("UPDATE machines SET retired = 1, token_hash = NULL, prev_hash = NULL WHERE id = ? AND person = ?").run(machine, person).changes > 0;
  }

  machines(person: string): { id: string; name: string; last_seen: string | null; retired: boolean; active: boolean }[] {
    return (this.db.prepare("SELECT id, name, last_seen, retired, token_hash IS NOT NULL AND retired = 0 AS active FROM machines WHERE person = ? ORDER BY name").all(person) as { id: string; name: string; last_seen: string | null; retired: number; active: number }[])
      .map((m) => ({ ...m, retired: !!m.retired, active: !!m.active }));
  }

  close(): void {
    this.db.close();
  }
}
