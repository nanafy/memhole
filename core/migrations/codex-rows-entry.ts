import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { getConfig } from "../config.ts";
import { openDb } from "../db.ts";
import { acquireIngestLock, embedInSlices, embedderPicker, releaseOnSignal, stopIndexServer } from "../ingest.ts";
import { codexReplyCandidates, renamedToolCopies, repairCodexRows } from "./codex-rows.ts";

async function main() {
  const path = resolve(process.argv.slice(2).find((a) => !a.startsWith("-")) ?? getConfig().dbPath);
  if (!existsSync(path)) throw new Error(`index does not exist: ${path}`);
  process.env.MEMHOLE_DB = path;
  releaseOnSignal(path);
  const release = acquireIngestLock(path);
  try {
    if (!process.argv.includes("--apply")) {
      const db = openDb(path);
      try { console.log(JSON.stringify({ path, replies: codexReplyCandidates(db).length, tools: renamedToolCopies(db).length, apply: false })); }
      finally { db.close(); }
      return;
    }
    const log = (s: string) => process.stdout.write(s);
    const pick = embedderPicker(log);
    console.log(JSON.stringify(await repairCodexRows(path, async (t, job) => embedInSlices(await pick(job), t), log)));
  } finally {
    try { stopIndexServer(path); } catch {  }
    release();
  }
}

main().catch((e) => { console.error("\nCODEX REPAIR FAILED:", e.message ?? e); process.exit(1); });
