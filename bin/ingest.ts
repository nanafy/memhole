import { constants, setPriority } from "node:os";
import { getConfig } from "../core/config.ts";
import { runIngest, IngestBusyError, releaseOnSignal } from "../core/ingest.ts";
import { scrubWaiting, settleClosed } from "../core/remove.ts";
import { forgetStep } from "../core/forget-sweep.ts";
import { cutStep } from "../core/forget-cut.ts";
import { adoptStep, syncStep } from "../integrations/sync/run.ts";
import { dirname } from "node:path";
import { liveSessions } from "../core/live-sessions.ts";
import { liveDropDir, pruneLiveDrops } from "../core/live-drop.mjs";

try { setPriority(constants.priority.PRIORITY_LOW); } catch {  }

releaseOnSignal(getConfig().dbPath);

try {
  await runIngest({
    sentenceMs: process.argv.includes("--fill") ? Infinity : undefined,
    before: adoptStep,
    after: async (be, log) => {
      await settleClosed(be, getConfig().projectsDir);
      try { await forgetStep(be, log); await cutStep(be, log); await syncStep(be, log); } finally {
        await scrubWaiting(be, getConfig().projectsDir, Date.now(), log);
        pruneLiveDrops(liveDropDir(dirname(getConfig().dbPath)), liveSessions(getConfig().projectsDir));
      }
    },
  });
} catch (e) {
  console.error("\nINGEST FAILED:", (e as Error).message ?? e);
  process.exit(e instanceof IngestBusyError ? 75 : 1);
}
