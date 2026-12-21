import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync } from "node:fs";
import { join, dirname, isAbsolute } from "node:path";
import { tmpdir } from "node:os";
import { requestSweep } from "./sweep-queue.mjs";
import { resolveSetting } from "./user-config.mjs";

function intervalMs() {
  const raw = resolveSetting("sweepIntervalMinutes", "MEMHOLE_SWEEP_INTERVAL_MIN", 10).value;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 1440 ? n * 60 * 1000 : 10 * 60 * 1000;
}
const named = process.env.FRESH_INDEX_MARKS;
const MARK_FILE = join(named && isAbsolute(named) ? named : tmpdir(), "fresh-index", "sweeps.json");

try {
  const hook = JSON.parse(readFileSync(0, "utf8") || "{}");

  const tpath = hook.transcript_path;
  if (!tpath || !existsSync(tpath)) process.exit(0);

  const id = String(hook.session_id || tpath).replace(/[^\w.-]/g, "_").slice(-80);

  let mark = { at: 0, sizes: {} };
  try { mark = JSON.parse(readFileSync(MARK_FILE, "utf8")); } catch {  }
  if (!mark || typeof mark !== "object") mark = { at: 0, sizes: {} };
  if (!mark.sizes || typeof mark.sizes !== "object") mark.sizes = {};

  const size = statSync(tpath).size;
  if (Date.now() - (mark.at || 0) < intervalMs()) process.exit(0);
  if (size <= (mark.sizes[id] || 0)) process.exit(0);

  mark.at = Date.now();
  mark.sizes[id] = size;
  try {
    mkdirSync(dirname(MARK_FILE), { recursive: true });
    writeFileSync(MARK_FILE, JSON.stringify(mark));
  } catch {  }

  requestSweep();
} catch {
}
process.exit(0);
