import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { createHash } from "node:crypto";
import { readdirSync, createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { KIND_SQL, LEGACY_SKILL_TITLES } from "../classify.ts";
import { messageText } from "../markers.mjs";
import { PROJECT_ALIASES } from "../projects.ts";
import { getConfig } from "../config.ts";
import { hasAgentShape } from "../db.ts";
import { ALL_LANES, LANES } from "../lanes.ts";

const PROJECTS = getConfig().projectsDir;
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const canon = (p: string) => (PROJECT_ALIASES[p] ? PROJECT_ALIASES[p][0] : p);

const path = resolve(process.argv.slice(2).find((a) => !a.startsWith("-")) ?? getConfig().dbPath);
const apply = process.argv.includes("--apply");

const db = new Database(path, { fileMustExist: true });
sqliteVec.load(db);

const hasKind = (db.prepare("PRAGMA table_info(docs)").all() as any[]).some((c) => c.name === "kind");
if (!hasKind) {
  if (!apply) console.log("would: ALTER TABLE docs ADD COLUMN kind");
  else {
    db.exec(`ALTER TABLE docs ADD COLUMN kind TEXT NOT NULL DEFAULT 'conversation';
             CREATE INDEX IF NOT EXISTS docs_kind ON docs(kind);`);
    console.log("added docs.kind + index");
  }
}

const PROTECTED = hasAgentShape(db) ? "(kind = 'tool' OR (agent = 'codex' AND kind = 'injected') OR source = 'document')" : "0";

function* walk(dir: string): Generator<string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name.endsWith(".jsonl")) yield p;
  }
}
async function metaHashes(): Promise<Set<string>> {
  const out = new Set<string>();
  for (const f of walk(PROJECTS)) {
    const rl = createInterface({ input: createReadStream(f, "utf8"), crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line || !line.includes('"isMeta":true')) continue;
      let ev: any; try { ev = JSON.parse(line); } catch { continue; }
      if (ev.isMeta !== true) continue;
      const text = messageText(ev.message).trim();
      if (text) out.add(sha("t:" + (ev.uuid ?? "") + text));
    }
  }
  return out;
}

function crossProjectIds(): number[] {
  const groups = new Map<string, { ids: number[]; canon: Set<string> }>();
  for (const r of db.prepare(`SELECT id, text, project FROM docs WHERE LENGTH(text) > 400 AND NOT ${PROTECTED}`).iterate() as any) {
    const k = createHash("sha1").update(r.text).digest("hex");
    if (!groups.has(k)) groups.set(k, { ids: [], canon: new Set() });
    const g = groups.get(k)!;
    g.ids.push(r.id); g.canon.add(canon(r.project));
  }
  const out: number[] = [];
  for (const g of groups.values()) if (g.canon.size > 1) out.push(...g.ids);
  return out;
}

console.log("\nscanning transcripts for isMeta…");
const metas = await metaHashes();
const cross = crossProjectIds();
console.log(`  isMeta hashes recoverable from disk : ${metas.size}`);
console.log(`  cross-project (alias-aware) doc ids  : ${cross.length}`);

const inList = (ids: number[]) => ids.length ? `(${ids.join(",")})` : "(-1)";
const wouldChange = (db.prepare(`
  SELECT COUNT(*) n FROM docs
   WHERE NOT ${PROTECTED} AND (${KIND_SQL} <> 'conversation'
      OR hash IN (${[...metas].map(() => "?").join(",") || "''"})
      OR id IN ${inList(cross)})`).get(...metas) as any).n;

const chunksAffected = (db.prepare(`
  SELECT COUNT(*) n FROM chunks WHERE doc_id IN (
    SELECT id FROM docs WHERE NOT ${PROTECTED} AND (${KIND_SQL} <> 'conversation'
       OR hash IN (${[...metas].map(() => "?").join(",") || "''"})
       OR id IN ${inList(cross)}))`).get(...metas) as any).n;
const allChunks = (db.prepare("SELECT COUNT(*) n FROM chunks").get() as any).n;

for (const r of db.prepare(`SELECT kind, agent, COUNT(*) n FROM docs WHERE ${PROTECTED} GROUP BY kind, agent`).all() as any[]) {
  console.log(`  kept as-is (${r.kind}, ${r.agent}): ${r.n.toLocaleString()} docs`);
}
console.log(`\nnon-conversation docs: ${wouldChange.toLocaleString()}`);
console.log(`chunks becoming unsearchable: ${chunksAffected.toLocaleString()} of ${allChunks.toLocaleString()} (${(chunksAffected / allChunks * 100).toFixed(1)}%)`);

if (!apply) { report(); console.log("\nDRY RUN — nothing changed. re-run with --apply"); process.exit(0); }

db.exec("BEGIN");
try {
  db.exec(`UPDATE docs SET kind = ${KIND_SQL} WHERE NOT ${PROTECTED}`);
  const p2 = db.prepare("UPDATE docs SET kind='injected' WHERE hash = ? AND kind='conversation'");
  let n2 = 0; for (const h of metas) n2 += p2.run(h).changes;
  const n3 = db.prepare(
    `UPDATE docs SET kind='injected' WHERE kind='conversation' AND id IN ${inList(cross)}`,
  ).run().changes;
  const p4 = db.prepare("UPDATE docs SET kind='injected' WHERE kind='conversation' AND instr(text, ?) = 1");
  let n4 = 0; for (const t of LEGACY_SKILL_TITLES) n4 += p4.run(t).changes;
  console.log(`\npass1 markers  -> ${(db.prepare(`SELECT COUNT(*) n FROM docs WHERE kind<>'conversation' AND NOT ${PROTECTED}`).get() as any).n - n2 - n3} docs`);
  console.log(`pass2 isMeta   -> ${n2} docs`);
  console.log(`pass3 x-project-> ${n3} docs`);
  console.log(`pass4 legacy   -> ${n4} docs`);

  db.exec(`CREATE TEMP TABLE doomed AS
             SELECT id FROM chunks WHERE doc_id IN (SELECT id FROM docs WHERE kind NOT IN ('conversation', 'tool'))`);
  const lanes = ALL_LANES.filter((l) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(l.vec));
  const v = { changes: lanes.reduce((s, l) => s + db.prepare(`DELETE FROM ${l.vec} WHERE rowid IN (SELECT id FROM doomed)`).run().changes, 0) };
  const f = { changes: lanes.reduce((s, l) => s + db.prepare(`DELETE FROM ${l.fts} WHERE rowid IN (SELECT id FROM doomed)`).run().changes, 0) };
  const c = db.prepare("DELETE FROM chunks WHERE id IN (SELECT id FROM doomed)").run();
  if ((db.pragma("user_version", { simple: true }) as number) < 3) db.pragma("user_version = 3");
  db.exec("COMMIT");
  console.log(`\napplied. deleted vec=${v.changes} fts=${f.changes} chunks=${c.changes}; schema version now ${db.pragma("user_version", { simple: true })}`);
} catch (e) {
  db.exec("ROLLBACK");
  throw e;
}

function report() {
  for (const r of db.prepare("SELECT kind, COUNT(*) n, SUM(LENGTH(text)) b FROM docs GROUP BY kind ORDER BY n DESC").all() as any[]) {
    console.log(`  ${String(r.kind).padEnd(13)} ${String(r.n).padStart(6)} docs  ${(r.b / 1e6).toFixed(1).padStart(6)} MB`);
  }
  const n = (sql: string) => (db.prepare(sql).get() as any).n;
  const own = Object.keys(LANES).map((s) => `'${s}'`).join(", ");
  const laneChunks = (source: string | null) =>
    n(`SELECT COUNT(*) n FROM chunks c JOIN docs d ON d.id = c.doc_id WHERE ${source ? `d.source = '${source}'` : `d.source NOT IN (${own})`}`);
  const lanes = [{ name: "conversation", chunks: laneChunks(null), vec: n("SELECT COUNT(*) n FROM vec"), fts: n("SELECT COUNT(*) n FROM fts") }];
  for (const [source, l] of Object.entries(LANES)) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(l.vec)) continue;
    lanes.push({ name: source, chunks: laneChunks(source), vec: n(`SELECT COUNT(*) n FROM ${l.vec}`), fts: n(`SELECT COUNT(*) n FROM ${l.fts}`) });
  }

  console.log(`
docs ${n("SELECT COUNT(*) n FROM docs").toLocaleString()} (unchanged) | chunks ${n("SELECT COUNT(*) n FROM chunks").toLocaleString()}`);
  for (const l of lanes) {
    console.log(`  ${l.name.padEnd(13)} chunks ${l.chunks.toLocaleString().padStart(8)} | vec ${l.vec.toLocaleString().padStart(8)} | fts ${l.fts.toLocaleString().padStart(8)}`);
  }
  const orphans = n("SELECT COUNT(*) n FROM chunks c WHERE NOT EXISTS (SELECT 1 FROM docs d WHERE d.id = c.doc_id)");
  if (orphans) console.log(`  orphan chunks (no parent doc): ${orphans.toLocaleString()}`);
  const consistent = orphans === 0 && lanes.every((l) => l.chunks === l.vec && l.vec === l.fts);
  console.log(consistent ? "indexes CONSISTENT" : "*** INDEXES DISAGREE ***");
}

report();
