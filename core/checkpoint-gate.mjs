import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, statSync, rmSync, openSync, readSync, closeSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const FLOORS = { skim: 2, balanced: 5, heavy: 8 };
const MAX_NUDGES = 2;
const MARK_DIR = join(tmpdir(), "ckpt-gate");
const CHECKPOINT_MARK = "checkpoint</command-name>";
const CHECKPOINT_RE = /<command-name>\/(mem:|memhole:)?checkpoint<\/command-name>/;

const allow = () => process.exit(0);
const block = (reason) => { process.stdout.write(JSON.stringify({ decision: "block", reason })); process.exit(0); };

function fileIncludes(path, needle) {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(1 << 20);
    let carry = "";
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) return false;
      const piece = carry + buf.toString("utf8", 0, n);
      if (piece.includes(needle)) return true;
      carry = piece.slice(-needle.length);
    }
  } finally {
    closeSync(fd);
  }
}

try {
  const hook = JSON.parse(readFileSync(0, "utf8") || "{}");
  if (hook.stop_hook_active) allow();
  const tpath = hook.transcript_path;
  if (!tpath || !existsSync(tpath)) allow();

  if (!fileIncludes(tpath, CHECKPOINT_MARK)) allow();
  const raw = readFileSync(tpath, "utf8");

  const rows = [];
  for (const l of raw.split(/\r?\n/)) {
    if (l) { try { rows.push(JSON.parse(l)); } catch {  } }
  }

  const cmdRow =
    (hook.prompt_id && rows.find((r) => r.promptId === hook.prompt_id && typeof r.message?.content === "string")) ||
    [...rows].reverse().find((r) => r.type === "user" && typeof r.message?.content === "string");
  const cmd = cmdRow && typeof cmdRow.message?.content === "string" ? cmdRow.message.content : "";

  if (!CHECKPOINT_RE.test(cmd)) allow();

  const depthMatch = cmd.match(/<command-args>\s*([a-zA-Z]+)?\s*<\/command-args>/);
  const depth = depthMatch && depthMatch[1] ? depthMatch[1].toLowerCase() : "balanced";
  const floor = FLOORS[depth] ?? FLOORS.balanced;

  const pid = cmdRow.promptId;
  const turnRows = rows.slice(rows.indexOf(cmdRow));

  let searches = 0;
  for (const r of turnRows) {
    const c = r.message?.content;
    if (Array.isArray(c)) for (const b of c) {
      if (b?.type === "tool_use" && String(b.name || "").endsWith("memory_search")) searches++;
    }
  }

  const markId = String(pid || hook.prompt_id || "x").replace(/[^\w.-]/g, "_");
  try { mkdirSync(MARK_DIR, { recursive: true }); } catch {  }
  const markFile = join(MARK_DIR, markId + ".n");
  let nudges = 0;
  try { if (existsSync(markFile)) nudges = parseInt(readFileSync(markFile, "utf8"), 10) || 0; } catch {  }
  const effective = Math.max(1, floor - nudges);

  if (searches >= effective || nudges >= MAX_NUDGES) allow();

  try { writeFileSync(markFile, String(nudges + 1)); } catch {  }
  try {
    for (const fn of readdirSync(MARK_DIR)) {
      const p = join(MARK_DIR, fn);
      if (Date.now() - statSync(p).mtimeMs > 86_400_000) rmSync(p);
    }
  } catch {  }

  block(
    `Checkpoint gate (depth "${depth}"): this turn ran ${searches} memory_search call(s); it needs ~${effective}. ` +
    `Do not finish yet — run the rest of the battery: the open thread BOTH sort='recent' and sort='oldest', ` +
    `one loop-check search per next-action you'll propose, one drift-check search per load-bearing number, ` +
    `then memory_zoom the load-bearing hits. (The bar eases each round; ${MAX_NUDGES - nudges} nudge(s) left before it releases.)`,
  );
} catch {
  allow();
}
