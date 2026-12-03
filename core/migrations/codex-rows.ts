import { existsSync } from "node:fs";
import { openDb, EMBED_DIM, type Database_ } from "../db.ts";
import { SqliteBackend } from "../backend.ts";
import { classify } from "../classify.ts";
import { chunkText } from "../chunk.ts";
import { renameRetrying } from "../rename.mjs";

type Embed = (texts: string[], job: number) => Promise<ArrayLike<number>[]>;
type Reply = { id: number; text: string; project: string; source: string; agent: string };

const BATCH = 200;

export function codexReplyCandidates(db: Database_): Reply[] {
  return (db.prepare(`SELECT id, text, project, source, agent FROM docs d
    WHERE agent='codex' AND role='assistant' AND source='transcript' AND kind='injected'
    AND NOT EXISTS (SELECT 1 FROM chunks c WHERE c.doc_id=d.id)
    AND NOT EXISTS (SELECT 1 FROM sync_tomb t WHERE t.hash=d.hash) ORDER BY id`).all() as Reply[])
    .filter(r => classify(r.text) === "conversation");
}

export function renamedToolCopies(db: Database_): number[] {
  const names = new Set(db.prepare("SELECT DISTINCT tool FROM docs WHERE tool IS NOT NULL").pluck().all() as string[]);
  const pair = db.prepare(`SELECT old.id FROM docs old INDEXED BY docs_ts JOIN docs new INDEXED BY docs_tool
    ON new.tool = ? AND new.session_id = old.session_id AND new.path = old.path AND new.ts = old.ts
    WHERE old.tool = ? AND old.agent = 'codex' AND old.kind = 'tool' AND new.agent = 'codex' AND new.kind = 'tool'
    AND substr(old.text, length(old.tool) + 1) = substr(new.text, length(new.tool) + 1)`).pluck();
  const ids: number[] = [];
  for (const name of names) {
    for (let i = name.indexOf("__"); i > 0; i = name.indexOf("__", i + 1)) {
      const old = name.slice(0, i) + name.slice(i + 2);
      if (names.has(old)) ids.push(...(pair.all(name, old) as number[]));
    }
  }
  return [...new Set(ids)].sort((a, b) => a - b);
}

export async function recoverCodexReplies(db: Database_, embed: Embed, log: (s: string) => void = () => {}): Promise<number> {
  const backend = new SqliteBackend(db);
  const replies = codexReplyCandidates(db), perRow = replies.map(r => chunkText(r.text));
  const job = perRow.reduce((n, p) => n + p.length, 0);
  const reclassify = db.prepare("UPDATE docs SET kind='conversation' WHERE id=? AND kind='injected'");
  let recovered = 0;
  for (let i = 0; i < replies.length; i += BATCH) {
    const rows = replies.slice(i, i + BATCH), passages = perRow.slice(i, i + BATCH);
    const vecs = (await embed(passages.flat(), job)).map(v => Array.from(v));
    if (vecs.length !== passages.flat().length || vecs.some(v => v.length !== EMBED_DIM || v.some(n => !Number.isFinite(n)))) throw new Error("invalid recovery embeddings");
    db.transaction(() => {
      backend.addChunks(rows, passages, vecs);
      for (const row of rows) reclassify.run(row.id);
    })();
    recovered += rows.length;
    log(`\r  Codex repair: ${recovered.toLocaleString()} of ${replies.length.toLocaleString()} replies made searchable   `);
  }
  return recovered;
}

export async function repairCodexRows(path: string, embed: Embed, log: (s: string) => void): Promise<{ replies: number; tools: number }> {
  const db = openDb(path);
  try {
    const replies = codexReplyCandidates(db).length, copies = renamedToolCopies(db);
    if (!replies && !copies.length) return { replies: 0, tools: 0 };
    const backup = `${path}.pre-codex-rows.bak`;
    if (!existsSync(backup)) {
      log(`\nCodex repair: backing up to ${backup}\n`);
      await db.backup(backup + ".tmp");
      renameRetrying(backup + ".tmp", backup);
    }
    if (copies.length) new SqliteBackend(db).purgeDocs(copies, "local");
    const repaired = replies ? await recoverCodexReplies(db, embed, log) : 0;
    log(`\nCodex repair: ${repaired} reply(s) made searchable, ${copies.length} old-name tool row(s) removed\n`);
    return { replies: repaired, tools: copies.length };
  } finally {
    db.close();
  }
}

