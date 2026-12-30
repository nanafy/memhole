import { constants, setPriority } from "node:os";
import { getConfig } from "../core/config.ts";
import { runIngest, IngestBusyError, releaseOnSignal } from "../core/ingest.ts";
import { RestoreHold } from "../core/restore-hold.ts";
import { scrubDue, scrubWaiting, settleClosed } from "../core/remove.ts";
import { forgetStep } from "../core/forget-sweep.ts";
import { cutStep } from "../core/forget-cut.ts";
import { adoptStep, syncStep } from "../integrations/sync/run.ts";
import { dirname } from "node:path";
import { BUSY, HELD, markFull, sweepPaths } from "../core/sweep-queue.mjs";
import { liveSessions } from "../core/live-sessions.ts";
import { liveDropDir, pruneLiveDrops } from "../core/live-drop.mjs";

try { setPriority(constants.priority.PRIORITY_LOW); } catch {  }

releaseOnSignal(getConfig().dbPath);

const chats = process.argv.flatMap((arg, i) => (process.argv[i - 1] === "--chat" ? [arg] : []));

try {
  const { full } = await runIngest({
    chats: chats.length ? chats : undefined,
    needsFull: (be) => scrubDue(be, getConfig().projectsDir),
    sentenceMs: process.argv.includes("--fill") ? Infinity : undefined,
    before: adoptStep,
    afterChats: syncStep,
    after: async (be, log) => {
      await settleClosed(be, getConfig().projectsDir);
      try { await forgetStep(be, log); await cutStep(be, log); await syncStep(be, log); } finally {
        await scrubWaiting(be, getConfig().projectsDir, Date.now(), log);
        pruneLiveDrops(liveDropDir(dirname(getConfig().dbPath)), liveSessions(getConfig().projectsDir));
      }
    },
  });
  if (full) markFull(sweepPaths(getConfig().dbPath));
} catch (e) {
  if (e instanceof RestoreHold) { console.log(e.message); process.exit(HELD); }
  console.error("\nINGEST FAILED:", (e as Error).message ?? e);
  process.exit(e instanceof IngestBusyError ? BUSY : 1);
}
