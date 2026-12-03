import { readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { renameRetrying } from './rename.mjs';
import { configHome, indexPath } from './user-config.mjs';

const WEEK_MS = 7 * 86_400_000;
const state = () => join(dirname(indexPath()), 'codex-repeats-reminder');
export const reminderLock = () => state() + '.lock';
export const reminderChecked = () => {
  try { return Number(readFileSync(state() + '.checked', 'utf8')) || 0; }
  catch { return 0; }
};
export function reminderMarksVersion() {
  try { return statSync(join(configHome(), 'repeats.json'), { bigint: true }).mtimeNs.toString(); }
  catch { return ''; }
}
export function reminderDue(now = Date.now()) {
  if (now - reminderChecked() < WEEK_MS) return false;
  try {
    const [until, version] = JSON.parse(readFileSync(state() + '.deferred', 'utf8'));
    return !(until > now && version === reminderMarksVersion());
  } catch { return true; }
}

function writeState(path, data) {
  const temp = path + '.' + process.pid + '.tmp';
  writeFileSync(temp, String(data));
  renameRetrying(temp, path);
}

export function deferReminder(until, version) {
  writeState(state() + '.deferred', JSON.stringify([until, version]));
}

export function recordReminder(count, now = Date.now()) {
  if (count) writeState(state(), JSON.stringify([now, count]));
  writeState(state() + '.checked', now);
}

export function takeReminder() {
  const path = state(), taken = path + '.' + process.pid + '.taken';
  try { renameSync(path, taken); } catch { return 0; }
  try {
    const [at, count] = JSON.parse(readFileSync(taken, 'utf8'));
    return Number.isSafeInteger(count) && count > 0 && Date.now() - at < WEEK_MS ? count : 0;
  } catch { return 0; }
  finally { try { unlinkSync(taken); } catch {} }
}
