import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { existsSync, rmSync, statSync, statfsSync } from "node:fs";
import { dirname } from "node:path";
import { tmpdir } from "node:os";
import { EMBED_DIM, SCHEMA_VERSION, assertSchema, hasAgentShape, hasDocs, type Database_ } from "../db.ts";

const count = (db: Database_, sql: string) => (db.prepare(sql).get() as { n: number }).n;
const mb = (b: number) => `${(b / 1048576).toFixed(0)} MB`;

export type AgentMigrationHooks = {
  beforeVerify?: (db: Database_) => void;
};

export async function migrateAgent(path: string, log: (s: string) => void, hooks: AgentMigrationHooks = {}): Promise<boolean> {
  const db = new Database(path);
  sqliteVec.load(db);
  db.pragma("temp_store = FILE");
  try {
    if (!hasDocs(db)) return false;
    assertSchema(db);
    if (hasAgentShape(db)) return false;

    const size = statSync(path).size + (existsSync(path + "-wal") ? statSync(path + "-wal").size : 0);
    const freeIn = (dir: string) => { const s = statfsSync(dir); return s.bavail * s.bsize; };
    const needs = new Map<number, { dirs: string[]; bytes: number }>();
    for (const [dir, bytes] of [[dirname(path), 2 * size], [tmpdir(), size]] as const) {
      const dev = statSync(dir).dev, need = needs.get(dev) ?? { dirs: [], bytes: 0 };
      needs.set(dev, { dirs: [...need.dirs, dir], bytes: need.bytes + bytes });
    }
    for (const { dirs, bytes } of needs.values()) {
      const free = freeIn(dirs[0]);
      if (free < bytes) throw new Error(`schema 5 needs about ${mb(bytes)} free on the drive holding ${dirs.join(" and ")}, and ${mb(free)} is free. Nothing changed.`);
    }

    const orphans = count(db, "SELECT COUNT(*) n FROM vec v LEFT JOIN chunks c ON c.id = v.rowid LEFT JOIN docs d ON d.id = c.doc_id WHERE d.id IS NULL");
    const drifted = count(db, `SELECT COUNT(*) n FROM vec v JOIN chunks c ON c.id = v.rowid JOIN docs d ON d.id = c.doc_id
                                WHERE v.project IS NOT d.project OR v.source IS NOT d.source`);

    const t0 = Date.now();
    const backup = `${path}.pre-agent.bak`;
    rmSync(backup, { force: true });
    log(`schema 5: backing up to ${backup}\n`);

    let tagged = 0;
    try {
      await db.backup(backup);
      db.transaction(() => {
        db.exec("ALTER TABLE docs ADD COLUMN agent TEXT NOT NULL DEFAULT 'claude'");
        db.exec("ALTER TABLE docs ADD COLUMN tool TEXT");
        db.exec("CREATE INDEX IF NOT EXISTS docs_agent ON docs(agent)");
        db.exec("CREATE INDEX IF NOT EXISTS docs_tool ON docs(tool)");

        db.exec("DROP TABLE IF EXISTS temp._vec_agent");
        db.exec("CREATE TEMP TABLE _vec_agent (id INTEGER PRIMARY KEY, embedding BLOB NOT NULL, project TEXT, source TEXT, agent TEXT)");
        db.exec(`INSERT INTO _vec_agent
                   SELECT v.rowid, v.embedding, d.project, d.source, d.agent
                     FROM vec v JOIN chunks c ON c.id = v.rowid JOIN docs d ON d.id = c.doc_id`);
        tagged = count(db, "SELECT COUNT(*) n FROM _vec_agent");

        db.exec("DROP TABLE vec");
        db.exec(`CREATE VIRTUAL TABLE vec USING vec0(embedding float[${EMBED_DIM}], project text, source text, agent text)`);
        db.exec("INSERT INTO vec(rowid, embedding, project, source, agent) SELECT id, embedding, project, source, agent FROM _vec_agent");
        db.exec("DROP TABLE _vec_agent");
        hooks.beforeVerify?.(db);

        const rebuilt = count(db, "SELECT COUNT(*) n FROM vec");
        const disagree = count(db, `SELECT COUNT(*) n FROM vec v JOIN chunks c ON c.id = v.rowid JOIN docs d ON d.id = c.doc_id
                                     WHERE v.project IS NOT d.project OR v.source IS NOT d.source OR v.agent IS NOT d.agent`);
        if (rebuilt !== tagged || disagree !== 0) {
          throw new Error(`rebuilt vec holds ${rebuilt} of ${tagged} staged vectors, and ${disagree} disagree with docs`);
        }
        db.pragma(`user_version = ${SCHEMA_VERSION}`);
      })();
    } catch (e) {
      rmSync(backup, { force: true });
      throw new Error(`schema 5 upgrade stopped, nothing changed: ${(e as Error).message}`);
    }

    log(`schema 5: ${tagged.toLocaleString()} vectors tagged in ${((Date.now() - t0) / 1000).toFixed(1)} s ` +
      `(${orphans} orphan vectors dropped, ${drifted} took project/source from docs); backup kept at ${backup}\n`);
    return true;
  } finally {
    db.close();
  }
}
