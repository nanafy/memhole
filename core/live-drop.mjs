import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { renameRetrying } from "./rename.mjs";
import { dirname, join } from "node:path";
import { indexPath } from "./user-config.mjs";
import { isSessionId } from "./forget-list.mjs";
import { runsOf } from "./runs.mjs";

export const liveDropDir = (dataDir = dirname(indexPath())) => join(dataDir, "live-drops");

const isFileOf = (chat, name) => new RegExp(`^${chat}(\\.[0-9a-f-]{36})?\\.json$`).test(name);

const filesOf = (dir, chat) => {
  if (!isSessionId(chat)) return [];
  try { return readdirSync(dir).filter((n) => isFileOf(chat, n)); } catch { return []; }
};

export const runHash = (run) => createHash("sha256").update(run).digest("hex");

export function readLiveDrop(dir, chat) {
  const events = filesOf(dir, chat);
  if (!events.length) return null;
  const runs = new Set(), calls = new Set();
  for (const n of events) {
    try {
      const r = JSON.parse(readFileSync(join(dir, n), "utf8"));
      for (const x of Array.isArray(r?.runs) ? r.runs : []) runs.add(x);
      for (const x of Array.isArray(r?.calls) ? r.calls : []) calls.add(x);
    } catch {  }
  }
  return { runs: [...runs], calls: [...calls], events };
}

export const liveDropDue = (dir, chat) => filesOf(dir, chat).length > 0;

export function recordLiveDrops(dir, drops, live) {
  const wrote = [], failed = [];
  for (const [chat, d] of drops) {
    if (!isSessionId(chat) || !live.has(chat) || (!d.runs.length && !d.calls.length)) continue;
    const name = join(dir, `${chat}.${randomUUID()}`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${name}.tmp`, JSON.stringify({ runs: [...new Set(d.runs.map(runHash))], calls: [...new Set(d.calls)] }));
      renameRetrying(`${name}.tmp`, `${name}.json`);
      wrote.push(chat);
    } catch (err) { failed.push(`${chat}: ${err?.message ?? err}`); }
  }
  if (failed.length) throw new Error(`could not keep a record for ${failed.join("; ")}`);
  return wrote;
}

export function liveDropDone(dir, chat, events) {
  if (!isSessionId(chat) || !Array.isArray(events)) return;
  for (const n of events) if (typeof n === "string" && isFileOf(chat, n)) rmSync(join(dir, n), { force: true });
}

export function pruneLiveDrops(dir, live) {
  let names = [];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    const chat = n.slice(0, 36);
    if (/\.(json|tmp)$/.test(n) && isSessionId(chat) && !live.has(chat)) rmSync(join(dir, n), { force: true });
  }
}

export function liveDropMatch(drop, texts) {
  const runs = new Set(drop.runs);
  const blank = [];
  texts.forEach((t, i) => { if (typeof t === "string" && runsOf(t).some((r) => runs.has(runHash(r)))) blank.push(i); });
  return { texts: blank, calls: drop.calls };
}
