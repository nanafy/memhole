import { spawn } from "node:child_process";
import { basename } from "node:path";
import { getConfig } from "../core/config.ts";
import { stopOwnedServer } from "../core/embed-stop.mjs";
import { entryArgs } from "../core/entries.mjs";
import { IngestBusyError, acquireIngestLock } from "../core/ingest-lock.ts";

const cfg = getConfig();
process.chdir(cfg.repoRoot);

const run = (args) =>
  new Promise((res) => {
    const ch = spawn(process.execPath, args, { cwd: cfg.repoRoot, stdio: "inherit", windowsHide: true });
    ch.on("close", (code) => res(code ?? 1));
    ch.on("error", () => res(1));
  });

function lockIndex() {
  try { return acquireIngestLock(cfg.dbPath, () => {}); }
  catch (e) {
    if (!(e instanceof IngestBusyError)) console.log(`[sweep] could not check the index lock: ${e.message}`);
    return null;
  }
}

process.exitCode = await run([...entryArgs("ingest"), ...process.argv.slice(2)]);
const release = lockIndex();
if (!release) console.log("[sweep] another ingest active — leaving embed server up for it");
else try { stopOwnedServer(cfg.dbPath, basename(cfg.embedModelPath)); } finally { release(); }
