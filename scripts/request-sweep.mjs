import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { awaitSweep, backupFailed, requestSweep, sweepPaths } from '../core/sweep-queue.mjs';
import { liveDropDir, liveDropDue } from '../core/live-drop.mjs';

const args = process.argv.slice(2);
const option = name => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const made = option('--for');
const wait = args.includes('--wait') || made !== undefined, show = args.includes('--show');
const timeoutMs = option('--timeout') !== undefined ? Number(option('--timeout')) * 1000 : 30 * 60 * 1000;

const paths = sweepPaths();
const chat = option('--chat');
const request = made ?? requestSweep(paths, undefined, chat);
const say = held => {
  const said = { ...(chat && liveDropDue(liveDropDir(), chat) ? { drop: true } : {}), ...(held ? { held: true } : {}), ...(backupFailed(paths) ? { backupFailed: true } : {}) };
  if (Object.keys(said).length) process.stdout.write(JSON.stringify(said));
};
if (!wait) { say(false); process.exit(0); }

let offset = 0;
const printLog = () => {
  let size;
  try { size = statSync(paths.log).size; } catch { return; }
  if (size < offset) offset = 0;
  if (size === offset) return;
  const fd = openSync(paths.log, 'r');
  try {
    const buf = Buffer.alloc(size - offset);
    offset += readSync(fd, buf, 0, buf.length, offset);
    process.stdout.write(buf);
  } finally { closeSync(fd); }
};
const timer = show ? setInterval(printLog, 500) : undefined;
const result = await awaitSweep(request, paths, { timeoutMs });
if (timer) { clearInterval(timer); printLog(); }
if (result.status === 'failed') console.error(`\n[memhole] the sweep failed (exit code ${result.code}); its log is ${paths.log}`);
if (result.status === 'running') console.error(`\n[memhole] the sweep is still running; its log is ${paths.log}`);
if (result.status === 'done' || result.status === 'held') say(result.status === 'held');
process.exit(result.status === 'done' || result.status === 'held' ? 0 : result.status === 'failed' ? 1 : 75);
