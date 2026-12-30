import { formatMemoryStatus, tokenTimestamp } from "./mem-status.mjs";
import { sweepStatus } from "./sweep-queue.mjs";

export function readMemoryStatus(paths) {
  return formatMemoryStatus(sweepStatus(paths));
}

export function watchMemoryStatus(onChange, opts = {}) {
  const read = opts.read ?? (() => readMemoryStatus(opts.paths));
  const idleMs = opts.idleMs ?? 2000;
  const fastMs = opts.fastMs ?? 250;
  const defaultBurstMs = opts.burstMs ?? 20000;
  const now = opts.now ?? Date.now;
  const setInt = opts.setInterval ?? setInterval;
  const clearInt = opts.clearInterval ?? clearInterval;

  let stopped = false;
  let timer = null;
  let currentMs = 0;
  let burstUntil = 0;
  let burstStartedAt = 0;
  let burstStartToken = "";
  let burstSeenActive = false;
  let lastSnap = null;
  let lastKey;

  const emit = () => {
    if (stopped) return null;
    let snap = null;
    try { snap = read(); } catch {}
    lastSnap = snap;
    const key = snap ? `${snap.state}\0${snap.text}` : "";
    if (key !== lastKey) {
      try {
        onChange(snap);
        lastKey = key;
      } catch {}
    }
    return snap;
  };

  const schedule = (ms) => {
    if (stopped || currentMs === ms) return;
    if (timer != null) clearInt(timer);
    currentMs = ms;
    timer = setInt(tick, ms);
    timer?.unref?.();
  };

  const settledAfterBurst = (snap) => {
    if (!snap || (snap.state !== "done" && snap.state !== "failed" && snap.state !== "backup failed")) return false;
    if (snap.token && snap.token === burstStartToken && !burstSeenActive) return false;
    const ts = tokenTimestamp(snap.token);
    if (ts !== null) return ts >= burstStartedAt;
    if (burstSeenActive) return true;
    return !!snap.token && snap.token !== burstStartToken;
  };

  const tick = () => {
    const snap = emit();
    if (!burstUntil) return;
    if (snap && (snap.state === "indexing" || snap.state === "pending" || snap.state === "installing")) {
      burstSeenActive = true;
    }
    if (now() >= burstUntil || settledAfterBurst(snap)) {
      burstUntil = 0;
      burstSeenActive = false;
      schedule(idleMs);
    }
  };

  const refresh = () => {
    emit();
  };

  const burst = (ms = defaultBurstMs) => {
    if (stopped) return;
    burstStartedAt = now();
    burstUntil = burstStartedAt + ms;
    burstStartToken = lastSnap?.token ?? "";
    burstSeenActive = false;
    const snap = emit();
    if (snap && (snap.state === "indexing" || snap.state === "pending" || snap.state === "installing")) {
      burstSeenActive = true;
    }
    schedule(fastMs);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    burstUntil = 0;
    burstSeenActive = false;
    currentMs = 0;
    if (timer != null) {
      clearInt(timer);
      timer = null;
    }
  };

  emit();
  schedule(idleMs);
  return { refresh, burst, stop };
}
