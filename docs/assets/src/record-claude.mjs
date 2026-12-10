import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const pty = require(process.env.NODE_PTY || "node-pty");
const [out, cwd, asked, ...args] = process.argv.slice(2);
if (!asked) throw new Error("usage: node record-claude.mjs <out.cast> <folder> <questions> [claude args...]");
const questions = asked.split(" || ");

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE_CODE_|^CLAUDECODE$|^CLAUDE_PID$|^CLAUDE_EFFORT$/.test(k)));

const until = process.env.REC_UNTIL ? new RegExp(process.env.REC_UNTIL) : null;
const after = process.env.REC_AFTER ? new RegExp(process.env.REC_AFTER, "g") : null;
const plain = (s) => s.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "");
const fresh = (from) => {
  const t = plain(seen.slice(from));
  if (!after) return t;
  const m = [...t.matchAll(after)].at(-1);
  return m ? t.slice(m.index + m[0].length) : "";
};

const COLS = Number(process.env.REC_COLS || 96), ROWS = Number(process.env.REC_ROWS || 30);
const t0 = Date.now();
const events = [], marks = [];
let last = Date.now(), seen = "", exited = false;
let armed = null;
const term = pty.spawn(process.env.CLAUDE_BIN || "claude", args, { name: "xterm-256color", cols: COLS, rows: ROWS, cwd, env });
term.onData((d) => {
  const shown = d.replace(/\x1b\][^\x07]*\x07/g, "");
  if (shown) events.push([(Date.now() - t0) / 1000, "o", shown]);
  last = Date.now();
  seen += shown;
  if (until && armed) {
    const ok = until.test(fresh(armed.from));
    if (ok && !armed.ok) armed.at = (Date.now() - t0) / 1000;
    armed.ok = ok;
  }
});
term.onExit(() => { exited = true; });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = async (ms, cap) => { const s = Date.now(); while (!exited && Date.now() - last < ms && Date.now() - s < cap) await sleep(200); };

await idle(4000, 60000);
if (/trust/i.test(seen) && /folder|files/i.test(seen)) { term.kill(); throw new Error("Claude Code asked whether to trust this folder; run it from a trusted one"); }
for (const q of questions) {
  if (exited) break;
  const from = seen.length;
  armed = { from, ok: false, at: null };
  marks.push({ question: q, typed: (Date.now() - t0) / 1000 });
  for (const ch of q) { term.write(ch); await sleep(45); }
  await sleep(400);
  term.write("\r");
  marks[marks.length - 1].sent = (Date.now() - t0) / 1000;
  await sleep(3000);
  await idle(12000, 300000);
  marks[marks.length - 1].done = (Date.now() - last > 0 ? (last - t0) / 1000 : 0);
  if (until) {
    const s = Date.now();
    while (!exited && !until.test(fresh(from)) && Date.now() - s < 600000) await sleep(500);
    marks[marks.length - 1].until = until.test(fresh(from)) ? armed.at : null;
    await sleep(2500);
  }
}
await sleep(1500);
const early = exited;
term.kill();
writeFileSync(out, [JSON.stringify({ version: 2, width: COLS, height: ROWS }), ...events.map((e) => JSON.stringify(e))].join("\n") + "\n");
writeFileSync(out.replace(/\.cast$/, "") + ".marks.json", JSON.stringify(marks, null, 1));
console.log(out, events.length, "events", ((Date.now() - t0) / 1000).toFixed(1), "s", JSON.stringify(marks));
if (until && marks.some((m) => m.until === null)) { console.error("REC_UNTIL never showed after a question"); process.exitCode = 1; }
if (marks.length < questions.length || early) { console.error(`Claude Code exited after ${marks.length} of ${questions.length} questions`); process.exitCode = 1; }
