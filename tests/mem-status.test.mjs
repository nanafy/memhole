import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MEMORY_TONES,
  formatClock,
  formatMemoryStatus,
  memoryLabel,
  memoryTone,
  tokenTimestamp,
} from "../core/mem-status.mjs";
import { readMemoryStatus, watchMemoryStatus } from "../core/mem-status-live.mjs";
import { sweepPaths } from "../core/sweep-queue.mjs";

const sample = new Date(2026, 11, 17, 9, 5, 0);
const sweepId = (v) => v;
assert.equal(formatClock(sample), "09:05");
assert.equal(formatClock(sample.getTime()), "09:05");
assert.equal(formatClock("14:22"), "14:22");
assert.equal(formatClock(null), "");
assert.equal(formatClock(new Date("not-a-date")), "");

assert.equal(memoryLabel("done", sample), "mem \u2713 09:05");
assert.equal(memoryLabel("done", "14:22"), "mem \u2713 14:22");
assert.equal(memoryLabel("indexing"), "mem: indexing");
assert.equal(memoryLabel("pending"), "mem: pending");
assert.equal(memoryLabel("installing"), "mem: installing");
assert.equal(memoryLabel("failed"), "mem: index failed");

assert.deepEqual(memoryTone("done"), MEMORY_TONES.done);
assert.deepEqual(memoryTone("failed"), MEMORY_TONES.failed);
assert.deepEqual(memoryTone("pending"), MEMORY_TONES.pending);
assert.deepEqual(memoryTone("unknown"), MEMORY_TONES.indexing);

assert.equal(tokenTimestamp("1766000000123:abc"), 1766000000123);
assert.equal(tokenTimestamp("legacy-token"), null);
assert.equal(tokenTimestamp(undefined), null);

assert.equal(formatMemoryStatus(null), null);
const formatted = formatMemoryStatus({ state: "done", at: sample, token: sweepId("1766000000123:abc") });
assert.deepEqual(formatted, {
  state: "done",
  text: "mem \u2713 09:05",
  tone: "green",
  semantic: "success",
  hex: "#55d990",
  token: sweepId("1766000000123:abc"),
  atMs: sample.getTime(),
});

const dir = mkdtempSync(join(tmpdir(), "mem-status-"));
const paths = sweepPaths(join(dir, "memory.db"));
try {
  assert.equal(readMemoryStatus(paths), null);
  writeFileSync(paths.request, "1000:one\n2000:two\n");
  writeFileSync(paths.done, "1000:one");
  assert.equal(readMemoryStatus(paths)?.state, "pending");
  assert.equal(readMemoryStatus(paths)?.token, "2000:two");
  assert.equal(readMemoryStatus(paths)?.text, "mem: pending");
  assert.equal(readMemoryStatus(paths)?.semantic, "warning");

  writeFileSync(paths.worker, String(process.pid));
  assert.equal(readMemoryStatus(paths)?.state, "indexing");
  assert.equal(readMemoryStatus(paths)?.text, "mem: indexing");

  writeFileSync(paths.failed, "2000:two 1");
  assert.equal(readMemoryStatus(paths)?.state, "failed");
  assert.equal(readMemoryStatus(paths)?.text, "mem: index failed");
  assert.equal(readMemoryStatus(paths)?.semantic, "error");

  writeFileSync(paths.done, "2000:two");
  const doneSnap = readMemoryStatus(paths);
  assert.equal(doneSnap?.state, "done");
  assert.equal(doneSnap?.token, "2000:two");
  assert.match(doneSnap?.text ?? "", /^mem \u2713 \d{2}:\d{2}$/);
  assert.equal(doneSnap?.semantic, "success");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function makeClock(start = 10000) {
  let t = start;
  let nextId = 1;
  let active = null;
  let unrefCalls = 0;
  return {
    now: () => t,
    advance: (ms) => { t += ms; },
    activeMs: () => active?.ms ?? null,
    unrefCalls: () => unrefCalls,
    fire: () => { if (active) active.fn(); },
    setInterval: (fn, ms) => {
      const id = nextId++;
      active = { id, fn, ms };
      return {
        id,
        unref() { unrefCalls++; return this; },
      };
    },
    clearInterval: (handle) => {
      if (active && handle && active.id === handle.id) active = null;
    },
  };
}

{
  const clock = makeClock(10000);
  let snap = formatMemoryStatus({ state: "done", at: sample, token: sweepId("9000:prev") });
  const seen = [];
  const w = watchMemoryStatus((s) => seen.push(s?.text ?? null), {
    read: () => snap,
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    idleMs: 2000,
    fastMs: 250,
    burstMs: 5000,
  });
  assert.deepEqual(seen, ["mem \u2713 09:05"]);
  assert.equal(clock.activeMs(), 2000);
  assert.equal(clock.unrefCalls(), 1);

  w.burst();
  assert.equal(clock.activeMs(), 250);
  clock.advance(250);
  clock.fire();
  assert.equal(clock.activeMs(), 250, "must stay in fast burst while only pre-burst done token exists");

  snap = formatMemoryStatus({ state: "done", at: sample, token: sweepId("9500:other") });
  clock.advance(250);
  clock.fire();
  assert.equal(clock.activeMs(), 250, "must not settle on an older chat token stamped before burstStartedAt");
  assert.equal(seen.length, 1, "deduplicates identical displayed text");

  snap = formatMemoryStatus({ state: "indexing", token: sweepId("10600:ours") });
  clock.advance(250);
  clock.fire();
  assert.deepEqual(seen, ["mem \u2713 09:05", "mem: indexing"]);
  assert.equal(clock.activeMs(), 250);

  snap = formatMemoryStatus({ state: "done", at: new Date(2026, 11, 17, 9, 6, 0), token: sweepId("10600:ours") });
  clock.advance(250);
  clock.fire();
  assert.deepEqual(seen, ["mem \u2713 09:05", "mem: indexing", "mem \u2713 09:06"]);
  assert.equal(clock.activeMs(), 2000, "returns to idle poll once post-burst token completes");

  w.stop();
  assert.equal(clock.activeMs(), null, "stop clears active timer");
  w.burst();
  assert.equal(clock.activeMs(), null, "burst after stop stays stopped");
}

{
  const clock = makeClock(20000);
  let snap = formatMemoryStatus({ state: "pending", token: sweepId("20100:stuck") });
  const w = watchMemoryStatus(() => {}, {
    read: () => snap,
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    idleMs: 2000,
    fastMs: 250,
    burstMs: 1000,
  });
  w.burst();
  assert.equal(clock.activeMs(), 250);
  clock.advance(500);
  clock.fire();
  assert.equal(clock.activeMs(), 250);
  clock.advance(500);
  clock.fire();
  assert.equal(clock.activeMs(), 2000, "burst cap bounds fast polling when worker stalls");
  w.stop();
}

{
  const clock = makeClock(30000);
  let snap = formatMemoryStatus({ state: "done", at: sample, token: sweepId("30000:before") });
  const w = watchMemoryStatus(() => {}, {
    read: () => snap,
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    idleMs: 2000,
    fastMs: 250,
    burstMs: 5000,
  });
  w.burst();
  clock.fire();
  assert.equal(clock.activeMs(), 250, "identical token from same ms before burst must not cancel burst");
  snap = formatMemoryStatus({ state: "done", at: sample, token: sweepId("30000:after") });
  clock.fire();
  assert.equal(clock.activeMs(), 2000, "new fast sweep finishing immediately settles burst");
  w.stop();
}

{
  const clock = makeClock(40000);
  const snap = formatMemoryStatus({ state: "indexing", token: sweepId("40000:retry") });
  let attempts = 0;
  let delivered = "";
  const w = watchMemoryStatus((s) => {
    attempts++;
    if (attempts === 1) throw new Error("transient render failure");
    delivered = s?.text ?? "";
  }, {
    read: () => snap,
    now: clock.now,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    idleMs: 2000,
    fastMs: 250,
    burstMs: 5000,
  });
  assert.equal(attempts, 1);
  assert.equal(delivered, "");
  clock.advance(2000);
  clock.fire();
  assert.equal(attempts, 2, "failed render retries on the next tick");
  assert.equal(delivered, "mem: indexing");
  clock.advance(2000);
  clock.fire();
  assert.equal(attempts, 2, "once delivered, identical status stays deduplicated");
  w.stop();
}

console.log("mem-status tests passed");
