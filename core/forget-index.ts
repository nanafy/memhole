import { statSync } from "node:fs";
import type { Backend } from "./backend.ts";
import { chatText, findCascade, runCascade, type CascadeFound } from "./cascade.ts";
import { getConfig, readIndexSettings } from "./config.ts";
import { partCuts } from "./forget-list.mjs";
import { readUserConfig } from "./user-config.mjs";
import { READERS } from "./harnesses.ts";
import { planFiles } from "./ingest.ts";
import { dropRecallLog } from "./migrations/recall-log.ts";
import { forgetMarks } from "./repeat-marks.ts";

type Move = { id: number; session: string; path: string; project: string };
export type IndexedPlan = { purge: number[]; tomb: { hash: string; key: string | null }[]; move: Move[]; found: CascadeFound };

export async function holdersIn(agent: string, hashes: Set<string>, sessions: string[], variants?: Map<string, string>): Promise<Map<string, Omit<Move, "id">>> {
  const out = new Map<string, Omit<Move, "id">>();
  if (!hashes.size) return out;
  const settings = readIndexSettings();
  const plan = planFiles(getConfig(), settings, READERS.filter((r) => r.kind === "agent" && r.agent === agent), new Set());
  const unread = [...plan.unreadFiles, ...plan.unreadPaths];
  if (unread.length) throw new Error(`could not read ${unread.slice(0, 3).join(", ")}, which could hold a copy of the chat`);
  const own = new Set(sessions), cuts = partCuts(readUserConfig());
  const toolHashes = variants && ((a: string, b: string) => {
    if (a !== b && (hashes.has(a) || hashes.has(b))) { variants.set(a, b); variants.set(b, a); }
  });
  for (const { r, fp, root, unit } of plan.files) {
    if (!variants && unit && own.has(unit.id)) continue;
    let rows;
    try { rows = await r.rows(fp, { redactSecrets: settings.redactSecrets, root, toolHashes, mtime: statSync(fp).mtime, unit: unit?.id, mark: unit?.mark }); }
    catch (e) { throw new Error(`could not read ${fp}, which could hold a copy of the chat: ${(e as Error).message}`); }
    for (const row of rows) {
      if (!row.session_id || own.has(row.session_id) || (row.chat && own.has(row.chat)) || cuts.get(row.session_id)?.has(row.hash)) continue;
      for (const hash of [row.hash, variants?.get(row.hash)]) {
        if (hash && hashes.has(hash) && !out.has(hash)) out.set(hash, { session: row.session_id, path: row.path, project: row.project });
      }
    }
  }
  return out;
}

export async function planIndexed(be: Backend, projectsDir: string, dataDir: string, sessions: string[], agent: string, { holders: readFiles = true, ids, variants }: { holders?: boolean; ids?: Set<number>; variants?: Map<string, string> } = {}): Promise<IndexedPlan> {
  const rows = sessions.flatMap((s) => be.sessionDocs(s)).filter((r) => !ids || ids.has(r.id));
  const gone = [...new Set([...sessions, ...be.forgottenTable()])];
  const elsewhere = be.hashesElsewhere([...new Set(rows.map((r) => r.hash))], gone);
  const holders = readFiles ? await holdersIn(agent, new Set(rows.map((r) => r.hash).filter((h) => !elsewhere.has(h))), gone, variants) : new Map<string, Omit<Move, "id">>();
  const move: Move[] = [];
  const movedHashes = new Set<string>();
  for (const r of rows) {
    const to = holders.get(r.hash);
    if (to && !movedHashes.has(r.hash)) { movedHashes.add(r.hash); move.push({ id: r.id, ...to }); }
  }
  const moved = new Set(move.map((m) => m.id));
  const goes = new Set(rows.filter((r) => !elsewhere.has(r.hash) && !holders.has(r.hash)).map((r) => r.hash));
  const purge = rows.filter((r) => !moved.has(r.id)).map((r) => r.id);
  const keyOf = new Map(rows.map((r) => [r.hash, r.key ?? null]));
  const found = findCascade(be, projectsDir, dataDir, chatText(rows, (r) => goes.has(r.hash)), [...goes], new Set(purge), new Set(sessions));
  if (variants) for (const hash of [...goes]) {
    const other = variants.get(hash);
    if (other && !be.hashesElsewhere([other], gone).size) goes.add(other);
  }
  return { purge, tomb: [...goes].map((hash) => ({ hash, key: keyOf.get(hash) ?? null })), move, found };
}

export async function forgetIndexed(be: Backend, opts: { projectsDir: string; dataDir: string; redactSecrets: boolean }, sessions: string[], agent: string, log: (s: string) => void = () => {}): Promise<{ removed: number; found: CascadeFound }> {
  const plan = await planIndexed(be, opts.projectsDir, opts.dataDir, sessions, agent);
  return applyIndexed(be, opts, plan, log);
}

export async function applyIndexed(be: Backend, opts: { projectsDir: string; dataDir: string; redactSecrets: boolean }, plan: IndexedPlan, log: (s: string) => void = () => {}, recordCut?: () => void) {
  await runCascade(be, plan.found, opts, log);
  recordCut?.();
  be.forgetRows(plan.tomb, plan.purge, plan.move);
  if (plan.purge.length) {
    try { be.optimizeKeywords(); } catch (e) { log(`\nforget: the keyword tables were not rewritten: ${(e as Error).message}\n`); }
    if (!be.checkpointTruncate()) log("\nforget: a reader held the index, so its log still holds removed text until the next checkpoint\n");
  }
  if (plan.tomb.length) {
    dropRecallLog(opts.dataDir);
    const hashes = plan.tomb.map((t) => t.hash);
    for (const f of forgetMarks(hashes, (h) => be.idsOfHashes([h]).length > 0)) log(`\nforget: a removed turn led a repeats group saved to ${f}; that file is yours to delete\n`);
  }
  return { removed: plan.purge.length, found: plan.found };
}
