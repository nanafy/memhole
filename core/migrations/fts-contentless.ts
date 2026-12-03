import Database from "better-sqlite3";
import { ftsTable, type Database_ } from "../db.ts";
import { ALL_LANES } from "../lanes.ts";

const LANES = ALL_LANES.map((l) => l.fts);

const contentful = (db: Database_, name: string): boolean => {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql: string } | undefined;
  return !!row && !/content\s*=\s*''/.test(row.sql);
};

export function migrateFtsContentless(path: string, log: (s: string) => void): string[] {
  const db = new Database(path);
  try {
    const todo = LANES.filter((name) => contentful(db, name));
    for (const name of todo) {
      const t0 = Date.now();
      const tmp = `${name}_contentless`;
      db.transaction(() => {
        db.exec(`DROP TABLE IF EXISTS ${tmp}`);
        db.exec(ftsTable(tmp));
        const moved = db.prepare(`INSERT INTO ${tmp}(rowid, text) SELECT rowid, text FROM ${name}`).run().changes;
        const had = (db.prepare(`SELECT COUNT(*) n FROM ${name}`).get() as { n: number }).n;
        if (moved !== had) throw new Error(`${name}: copied ${moved} of ${had} rows; nothing changed`);
        db.exec(`DROP TABLE ${name}`);
        db.exec(`ALTER TABLE ${tmp} RENAME TO ${name}`);
      })();
      log(`${name}: dropped the stored copy of the text in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
    }
    return todo;
  } finally {
    db.close();
  }
}
