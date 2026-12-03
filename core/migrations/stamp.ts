import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { resolve } from "node:path";
import { SCHEMA_VERSION, hasAgentShape, schemaVersion, vecHasMetadata, vecIsChunked, writeMeta } from "../db.ts";
import { getConfig } from "../config.ts";

const path = resolve(process.argv[2] ?? getConfig().dbPath);
const db = new Database(path);
sqliteVec.load(db);

const before = schemaVersion(db);
console.log(`${path}: schema version ${before} (code needs ${SCHEMA_VERSION})`);
if (before >= SCHEMA_VERSION) { console.log("already current — nothing to do."); db.close(); process.exit(0); }

const hasKind = (db.prepare("PRAGMA table_info(docs)").all() as { name: string }[]).some((c) => c.name === "kind");
const probes: [string, boolean, string][] = [
  ["vec carries project/source metadata", vecHasMetadata(db), "npm run migrate:vec-meta"],
  ["index is chunk-level (chunks table)", vecIsChunked(db), "npm run migrate:chunks"],
  ["docs has the kind column", hasKind, "npm run migrate:kind"],
  ["docs and vec carry the agent columns", hasAgentShape(db), "npm run migrate:agent"],
];
let missing = "";
for (const [what, ok, fix] of probes) {
  console.log(`  [${ok ? "ok  " : "MISS"}] ${what}${ok ? "" : `  -> run ${fix}`}`);
  if (!ok && !missing) missing = fix;
}
if (missing) {
  console.error(`\nnot stamped: run ${missing} first (each migration stamps its own version).`);
  db.close();
  process.exit(1);
}
writeMeta(db);
db.pragma(`user_version = ${SCHEMA_VERSION}`);
console.log(`\nstamped user_version = ${schemaVersion(db)}, meta.embed_model written`);
db.close();
