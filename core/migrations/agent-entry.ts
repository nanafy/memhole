import { resolve } from "node:path";
import { getConfig } from "../config.ts";
import { acquireIngestLock } from "../ingest.ts";
import { migrateAgent } from "./agent.ts";

async function main() {
  const path = resolve(process.argv[2] ?? getConfig().dbPath);
  const release = acquireIngestLock(path);
  try {
    const changed = await migrateAgent(path, (s) => process.stdout.write(s));
    if (!changed) console.log(`${path} already has schema 5; nothing to do.`);
  } finally {
    release();
  }
}

main().catch((e) => { console.error("\nMIGRATE AGENT FAILED:", e.message ?? e); process.exit(1); });
