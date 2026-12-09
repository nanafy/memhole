import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const pty = require(process.env.NODE_PTY || "node-pty");
const [out, cwd, asked, ...args] = process.argv.slice(2);
if (!asked) throw new Error("usage: node record-claude.mjs <out.cast> <folder> <questions> [claude args...]");
const questions = asked.split(" || ");

const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE_CODE_|^CLAUDECODE$|^CLAUDE_PID$|^CLAUDE_EFFORT$/.test(k)));

const COLS = Number(process.env.REC_COLS || 96), ROWS = Number(process.env.REC_ROWS || 30);
const t0 = Date.now();
const events = [], marks = [];
let last = Date.now(), seen = "";
const term = pty.spawn(process.env.CLAUDE_BIN || "claude", args, { name: "xterm-256color", cols: COLS, rows: ROWS, cwd, env });
term.onData((d) => {
  const shown = d.replace(/\x1b\][^\x07]*\x07/g, "");
  if (shown) events.push([(Date.now() - t0) / 1000, "o", shown]);
  last = Date.now();
  seen += shown;
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const idle = async (ms, cap) => { const s = Date.now(); while (Date.now() - last < ms && Date.now() - s < cap) await sleep(200); };

await idle(4000, 60000);
if (/trust/i.test(seen) && /folder|files/i.test(seen)) { term.kill(); throw new Error("Claude Code asked whether to trust this folder; run it from a trusted one"); }
for (const q of questions) {
  marks.push({ question: q, typed: (Date.now() - t0) / 1000 });
  for (const ch of q) { term.write(ch); await sleep(45); }
  await sleep(400);
  term.write("\r");
  marks[marks.length - 1].sent = (Date.now() - t0) / 1000;
  await sleep(3000);
  await idle(12000, 300000);
  marks[marks.length - 1].done = (Date.now() - last > 0 ? (last - t0) / 1000 : 0);
}
await sleep(1500);
term.kill();
writeFileSync(out, [JSON.stringify({ version: 2, width: COLS, height: ROWS }), ...events.map((e) => JSON.stringify(e))].join("\n") + "\n");
writeFileSync(out.replace(/\.cast$/, "") + ".marks.json", JSON.stringify(marks, null, 1));
console.log(out, events.length, "events", ((Date.now() - t0) / 1000).toFixed(1), "s", JSON.stringify(marks));
