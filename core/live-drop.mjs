import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { renameRetrying } from "./rename.mjs";
import { dirname, join } from "node:path";
import { indexPath } from "./user-config.mjs";
import { isSessionId } from "./forget-list.mjs";
import { runsOf, words } from "./runs.mjs";

export const LEAD = "The user sent a new message while you were working:\n";
const ALONE = 4;

export const liveDropDir = (dataDir = dirname(indexPath())) => join(dataDir, "live-drops");

const isFileOf = (chat, name) => new RegExp(`^${chat}(\\.[0-9a-f-]{36})?\\.json$`).test(name);

const filesOf = (dir, chat) => {
  if (!isSessionId(chat)) return [];
  try { return readdirSync(dir).filter((n) => isFileOf(chat, n)); } catch { return []; }
};

export const runHash = (run) => createHash("sha256").update(run).digest("hex");

const textHashes = (t) => (t.startsWith(LEAD) ? [...t.slice(LEAD.length).matchAll(/\n\n|$/g)].map((m) => t.slice(LEAD.length, LEAD.length + m.index)) : [t])
  .map((s) => words(s).join(" ")).filter(Boolean).map(runHash);

export function readLiveDrop(dir, chat) {
  const events = filesOf(dir, chat);
  if (!events.length) return null;
  const runs = new Set(), calls = new Set(), texts = new Set();
  for (const n of events) {
    try {
      const r = JSON.parse(readFileSync(join(dir, n), "utf8"));
      for (const x of Array.isArray(r?.runs) ? r.runs : []) runs.add(x);
      for (const x of Array.isArray(r?.calls) ? r.calls : []) calls.add(x);
      for (const x of Array.isArray(r?.texts) ? r.texts : []) texts.add(x);
    } catch {  }
  }
  return { runs: [...runs], calls: [...calls], texts: [...texts], events };
}

export const liveDropDue = (dir, chat) => filesOf(dir, chat).length > 0;

export function recordLiveDrops(dir, drops, live) {
  const wrote = [], failed = [];
  for (const [chat, d] of drops) {
    if (!isSessionId(chat) || !live.has(chat) || (!d.runs.length && !d.calls.length && !d.texts?.length)) continue;
    const name = join(dir, `${chat}.${randomUUID()}`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${name}.tmp`, JSON.stringify({ runs: [...new Set(d.runs.map(runHash))], calls: [...new Set(d.calls)], texts: [...new Set((d.texts ?? []).flatMap(textHashes))] }));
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

export function liveDropMatch(drop, texts, ids = []) {
  const runs = new Set(drop.runs), whole = new Set(drop.texts), calls = new Set(drop.calls);
  const called = texts.map((_, i) => (ids[i] ?? []).some((c) => calls.has(c)));
  const same = texts.map((t) => typeof t === "string" && whole.size > 0 && textHashes(t).some((h) => whole.has(h)));
  const gone = (i) => same[i] || called[i];
  const blank = [];
  texts.forEach((t, i) => {
    if (typeof t !== "string") return;
    const equal = same[i] && (words(t).length >= ALONE || gone(i - 1) || gone(i + 1));
    const thought = whole.size > 0 && !t && !ids[i]?.length && gone(i + 1);
    if (equal || thought || runsOf(t).some((r) => runs.has(runHash(r)))) blank.push(i);
  });
  return { texts: blank, calls: drop.calls };
}
