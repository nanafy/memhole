import { renameSync } from "node:fs";

const HELD = ["EPERM", "EBUSY", "EACCES"];
const TRIES = 20;
const held = (e) => process.platform === "win32" && HELD.includes(e?.code);
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function renameRetrying(from, to, maxWaitMs = Infinity) {
  const deadline = Date.now() + maxWaitMs;
  for (let i = 0; ; i++) {
    try { renameSync(from, to); return; }
    catch (e) {
      if (i >= TRIES || !held(e) || Date.now() >= deadline) throw e;
      sleepSync(Math.min(25 * (i + 1), deadline - Date.now()));
    }
  }
}

export async function renameRetryingAsync(from, to) {
  for (let i = 0; ; i++) {
    try { renameSync(from, to); return; }
    catch (e) { if (i >= TRIES || !held(e)) throw e; await new Promise((r) => setTimeout(r, 50 * (i + 1))); }
  }
}
