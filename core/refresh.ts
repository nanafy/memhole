import { readFileSync } from "node:fs";
import { awaitSweep, requestSweep, sweepPaths } from "./sweep-queue.mjs";
import { HELD_SWEEP, onHold } from "./restore-hold.ts";

type Status = "done" | "running" | "failed" | "held";

export async function refresh(total: () => number, options: { db?: string; timeoutMs?: number } = {}): Promise<string> {
  const { db, timeoutMs = 150_000 } = options;
  const paths = sweepPaths(db);
  if (onHold(paths.db)) return JSON.stringify({ status: "held", exit_code: null, new_rows: 0, elapsed_ms: 0, note: HELD_SWEEP, sweep_output_tail: "" }, null, 2);
  const before = total(), started = Date.now();
  const request = requestSweep(paths);
  const outcome = await awaitSweep(request, paths, { timeoutMs }) as { status: Status; code?: number };
  let log = "";
  try { log = readFileSync(paths.log, "utf8"); } catch {  }
  const notes: Record<Status, string> = {
    done: "Sweep completed. Successfully embedded turns from this pass can be searched.",
    failed: "The sweep failed three times. Recent turns are not confirmed searchable; inspect the output before retrying.",
    running: "The sweep is still running in the background. Recent turns are not confirmed searchable yet.",
    held: HELD_SWEEP,
  };
  return JSON.stringify({ status: outcome.status, exit_code: outcome.status === "done" ? 0 : outcome.code ?? null,
    new_rows: total() - before, elapsed_ms: Date.now() - started, note: notes[outcome.status],
    sweep_output_tail: log.trim().split("\n").slice(-8).join("\n"),
  }, null, 2);
}
