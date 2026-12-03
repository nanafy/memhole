import { mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { indexPath } from "./user-config.mjs";
import { isSessionId } from "./forget-list.mjs";

export const SETTLE_MS = 2000;
const REOPENED_MS = 60_000;
const KEEP_MS = 3600_000;

export const closedDir = (dataDir = dirname(indexPath())) => join(dataDir, "closed-chats");

export function recordClosed(sid, dir = closedDir()) {
  if (!isSessionId(sid)) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, sid), "");
}

export function closedChats(dir = closedDir(), now = Date.now()) {
  const out = new Map();
  let names = [];
  try { names = readdirSync(dir).filter(isSessionId); } catch { return out; }
  for (const sid of names) {
    try {
      const at = statSync(join(dir, sid)).mtimeMs;
      if (now - at > KEEP_MS) rmSync(join(dir, sid), { force: true });
      else out.set(sid, at);
    } catch {  }
  }
  return out;
}

export function quietFor(closed, sid, written, usual) {
  const at = closed.get(sid);
  return at !== undefined && written < at + REOPENED_MS ? SETTLE_MS : usual;
}
