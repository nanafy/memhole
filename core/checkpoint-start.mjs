import { readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";
import { homedir, tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { configPath, readUserConfigOrNull, resolveSetting, wantsRecap } from "./user-config.mjs";
import { forgetCuts, forgottenSessions, inCut, partCuts } from "./forget-list.mjs";
import { chatFolders } from "./lines.mjs";
import { startedChats } from "./started.mjs";
import { isHarnessText, messageText } from "./markers.mjs";
import { gitLines, gitState, indexCoverage, otherChats, privateMarks, removedKeys } from "./checkpoint-facts.mjs";


const REMOVED = "[removed]";
const DUMP_TURN_CLIP = 700;

const LEVELS = {
  skim: { mode: "asks", maxAsks: 5, askClip: 120, turnClip: 0, maxTurns: 0, cap: 1100 },
  balanced: { mode: "asks", maxAsks: 30, askClip: 160, turnClip: 0, maxTurns: 0, cap: 3500 },
  heavy: { mode: "chrono", maxAsks: 0, askClip: 0, turnClip: 420, maxTurns: 70, cap: 9000 },
};
const DEFAULT_LEVEL = "balanced";

const textOf = (msg) => messageText(msg).trim();

function toolsOf(msg) {
  const c = msg?.content;
  if (!Array.isArray(c)) return [];
  const counts = {};
  for (const b of c) {
    if (b && b.type === "tool_use" && b.name) counts[b.name] = (counts[b.name] || 0) + 1;
  }
  return Object.entries(counts).map(([n, k]) => (k > 1 ? `${n}×${k}` : n));
}

const NOISE = ["[Request interrupted by user]", "[Request interrupted by user for tool use]"];

const isInjected = isHarnessText;

function cleanUser(t) {
  return t
    .replace(/^Called [\w -]+? \d+ times?\s*/i, "")
    .replace(/^❯\s*/, "")
    .trim();
}

function clip(s, n) {
  s = s.replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n).replace(/\s+\S*$/, "") + " …" : s;
}

const hhmm = (ts) => (ts ? new Date(ts).toISOString().slice(11, 16) : "--:--");
const ymd = (ts) => (ts ? new Date(ts).toISOString().slice(0, 10) : null);

const turnHash = (uuid, text) => createHash("sha256").update("t:" + (uuid ?? "") + text).digest("hex").slice(0, 16);

function privateAction(msg) {
  const c = msg?.content;
  if (!Array.isArray(c)) return null;
  const b = c.find((x) => x?.type === "tool_use" && /memory_private$/.test(x.name ?? ""));
  return b ? b.input?.action ?? null : null;
}

function parseTurns(file, drop, spans, cutFrom, rule) {
  const project = basename(dirname(file)), track = chatFolders();
  const out = [];
  let inPrivate = false;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const ln = line.trim();
    if (!ln) continue;
    let d;
    try {
      d = JSON.parse(ln);
    } catch {
      continue;
    }
    const dirs = track(d?.cwd);
    if (d.type !== "user" && d.type !== "assistant") continue;
    if (d.isApiErrorMessage === true || d.message?.stop_reason === "refusal" || d.message?.model === "<synthetic>") continue;
    if (cutFrom !== undefined && (!d.timestamp || d.timestamp >= cutFrom)) break;
    const action = spans && d.type === "assistant" ? privateAction(d.message) : null;
    if (action === "chat") return [];
    if (action === "start" && !inPrivate) {
      const lastUser = out.map((t) => t.role).lastIndexOf("user");
      if (lastUser !== -1) out.length = lastUser;
      inPrivate = true;
    }
    if (action === "end") { inPrivate = false; continue; }
    if (inPrivate || (spans && rule.raw(project, dirs))) continue;
    let text = textOf(d.message);
    if (text === REMOVED || drop.has(d.uuid) || (text && drop.has(turnHash(d.uuid, text)))) continue;
    if (d.type === "assistant" && (text.startsWith("API Error:") || /safeguards flagged this message|appears to violate our usage policy|stopped by a safety classifier|\[general_harms\]/i.test(text))) continue;
    const tools = d.type === "assistant" ? toolsOf(d.message) : [];
    if (d.type === "user" && text) {
      if (NOISE.some((m) => text.startsWith(m))) continue;
      text = cleanUser(text);
    }
    if (!text && !tools.length) continue;
    if (text && isInjected(text)) continue;
    out.push({ role: d.type, ts: d.timestamp || null, text, tools });
  }
  return out;
}

function fmtGap(ms) {
  const m = Math.round(ms / 60000);
  return m >= 90 ? `${Math.round(m / 60)}h later` : `${m}m later`;
}

function renderDump(turns) {
  const first = turns.find((t) => t.ts)?.ts;
  const last = [...turns].reverse().find((t) => t.ts)?.ts;
  const span = first
    ? ymd(first) === ymd(last)
      ? `${ymd(first)} ${hhmm(first)}–${hhmm(last)}`
      : `${ymd(first)} ${hhmm(first)} → ${ymd(last)} ${hhmm(last)}`
    : "prior session";
  const head = [
    `# Last session — ${span} · ${turns.length} turns`,
    `_Raw chronology, oldest→newest, every turn timestamped. Read this for what ACTUALLY happened — don't trust a summary (one was wrong once). Date dividers and ⏳ gaps mark where work paused/resumed; returning to an earlier topic after a gap is what a circle looks like._`,
    "",
  ];
  const body = [];
  let prevDay = null;
  let prevTs = null;
  for (const t of turns) {
    const day = ymd(t.ts);
    if (day && day !== prevDay) {
      body.push(`\n### ─── ${day} ───`);
      prevDay = day;
    } else if (prevTs && t.ts) {
      const gap = new Date(t.ts) - new Date(prevTs);
      if (gap >= 45 * 60000) body.push(`_(⏳ ${fmtGap(gap)})_`);
    }
    if (t.ts) prevTs = t.ts;
    const who = t.role === "user" ? "you" : "me";
    const tag = t.tools.length ? `  _(ran: ${t.tools.join(", ")})_` : "";
    const txt = t.text ? clip(t.text, DUMP_TURN_CLIP) : "(no text — tool actions only)";
    body.push(`**[${hhmm(t.ts)}] ${who}:** ${txt}${tag}`);
  }
  return head.concat(body).join("\n") + "\n";
}

function freshnessLines(prev, turns) {
  const diskNewest = [...turns].reverse().find((t) => t.ts)?.ts;
  if (!diskNewest) return [];
  const cov = indexCoverage(basename(prev.p, ".jsonl"));
  if (!cov) return [];
  const caughtUp = cov.through && new Date(cov.through).getTime() >= new Date(diskNewest).getTime() - 3000;
  if (caughtUp) return [`**Memory index:** ✓ up to date — last session indexed through ${hhmm(cov.through)}.`, ""];
  const state = cov.n === 0 ? "not yet indexed" : `indexed only through ${hhmm(cov.through)} (session ran to ${hhmm(diskNewest)})`;
  return [`**Memory index:** ⚠️ last session ${state}. It indexes at the next session close — run \`memory_refresh\` to index it now.`, ""];
}

function renderBeam(turns, g, dumpPath, level, prev) {
  const L = LEVELS[level] || LEVELS[DEFAULT_LEVEL];
  const first = turns.find((t) => t.ts)?.ts;
  const last = [...turns].reverse().find((t) => t.ts)?.ts;
  const span = first ? (ymd(first) === ymd(last) ? `${ymd(first)} ${hhmm(first)}–${hhmm(last)}` : `${ymd(first)}→${ymd(last)}`) : "last session";
  const lines = [
    `🧠 Beamed from your last session in this project (${span}, ${turns.length} turns) · level=${level}. This is the RAW chronology, not a summary — outcomes are the actual turns, oldest→newest, so reversals show in order. Don't trust a recap; read.`,
    "",
  ];
  const gl = gitLines(g, level === "skim");
  if (gl.length) lines.push(...gl, "");

  lines.push(...freshnessLines(prev, turns));

  if (L.mode === "chrono") {
    const chosen = [];
    let budget = L.cap - lines.join("\n").length - 260;
    for (let i = turns.length - 1; i >= 0 && chosen.length < L.maxTurns; i--) {
      const t = turns[i];
      const who = t.role === "user" ? "you" : "me";
      const tag = t.tools.length ? `  _(ran: ${t.tools.join(", ")})_` : "";
      const txt = t.text ? clip(t.text, L.turnClip) : "(tool actions only)";
      const line = `- [${hhmm(t.ts)}] ${who}: ${txt}${tag}`;
      if (budget - line.length < 0) break;
      budget -= line.length;
      chosen.push(line);
    }
    lines.push("**Recent chronology (verbatim tail, oldest→newest):**");
    if (chosen.length < turns.length)
      lines.push(`_(last ${chosen.length} of ${turns.length} turns only — earlier turns, incl. any mid-session reversal, are in the dump; open it if the arc matters)_`);
    chosen.reverse();
    lines.push(...chosen);
  } else {
    const asks = turns.filter((t) => t.role === "user" && t.text);
    const shown = asks.slice(-L.maxAsks);
    lines.push("**What you asked, in order:**");
    if (asks.length > shown.length) lines.push(`_(+${asks.length - shown.length} earlier — in the dump)_`);
    for (const a of shown) lines.push(`- [${hhmm(a.ts)}] ${clip(a.text, L.askClip)}`);
  }

  const footer = ["", `**Full chronological dump:** ${dumpPath}`, "Read it for what actually happened. Before proposing a NEW direction, check its history with `memory_timeline` — don't re-derive a past conclusion. `/checkpoint` for a verified deep pass."].join("\n");
  let body = lines.join("\n");
  if (body.length + footer.length + 1 > L.cap) {
    body = body.slice(0, Math.max(0, L.cap - footer.length - 30)) + "\n… (truncated — see full dump)";
  }
  return body + "\n" + footer;
}

function setupLine() {
  try {
    const path = configPath();
    const cfg = readUserConfigOrNull();
    if (!cfg || cfg.index !== undefined) return "";
    return `**memhole setup:** not done yet. Offer the user \`/memhole:setup\`: which agents to index, whether tool output is searchable, whether secrets are blanked, and how long tool output is kept. The answers are saved as the \`index\` block of ${path}, which can also be edited by hand.`;
  } catch {
    return "";
  }
}

const OLD_TOOLS = "mcp__plugin_mem_";

function toolNameFiles(dir) {
  const files = [join(dir, "settings.json"), join(dir, "settings.local.json")];
  const markdown = (sub) => {
    try { for (const f of readdirSync(join(dir, sub), { recursive: true })) if (String(f).endsWith(".md")) files.push(join(dir, sub, String(f))); } catch {}
  };
  markdown("agents");
  markdown("commands");
  try { for (const name of readdirSync(join(dir, "skills"))) files.push(join(dir, "skills", name, "SKILL.md")); } catch {}
  return files;
}

function oldToolsLine(cwd) {
  try {
    const home = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
    const dirs = new Set([home]);
    if (cwd) dirs.add(join(cwd, ".claude"));
    const found = [];
    for (const file of new Set([...dirs].flatMap(toolNameFiles))) {
      let text;
      try { text = readFileSync(file, "utf8"); } catch { continue; }
      const lines = text.split("\n").flatMap((l, i) => (l.includes(OLD_TOOLS) ? [i + 1] : []));
      if (lines.length) found.push(`${file} (line${lines.length > 1 ? "s" : ""} ${lines.join(", ")})`);
    }
    if (!found.length) return "";
    return `**memhole renamed its tools:** ${found.join("; ")} still names them as \`mcp__plugin_mem_memory-search__…\`, the name before 1.7.0, and a rule, hook or tool list there no longer matches. Tell the user once, and offer to change each one to \`mcp__plugin_memhole_memhole__…\`.`;
  } catch {
    return "";
  }
}

function main() {
  const raw = readFileSync(0, "utf8");
  if (!raw.trim()) return;
  const j = JSON.parse(raw);

  const source = j.source || "startup";
  if (source === "resume" || source === "compact") return;

  const context = [oldToolsLine(j.cwd), setupLine(), beamFor(j)].filter(Boolean).join("\n\n");
  if (!context) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
}

const AGENTS = { codex: "Codex", antigravity: "Antigravity", hermes: "Hermes" };
const OTHERS_MAX = 3;

function othersLine(project, after, user, privateMode, passed) {
  const priv = privateMarks(privateMode ? {} : user), hidden = new Set(Array.isArray(user.hidden) ? user.hidden : []);
  const cuts = forgetCuts(user), parts = partCuts(user);
  const open = (r) => !priv.sessions.has(r.chat) && !priv.turns.has(r.hash);
  const shown = (r) => open(r) && !passed.has(r.chat) && !hidden.has(r.hash) && !parts.get(r.chat)?.has(r.hash) && !inCut(cuts, r.chat, r.ts);
  const chats = otherChats(user, project, after, shown, !privateMode, OTHERS_MAX + 1);
  if (!chats.length) return "";
  return [
    `**Another agent worked in this project${after ? " after your last Claude Code chat" : ""}:**`,
    ...chats.slice(0, OTHERS_MAX).map((r) => `- ${AGENTS[r.agent] ?? r.agent}, last message ${ymd(r.ts)} ${hhmm(r.ts)} UTC: \`memory_timeline\` with \`chat: ${r.id}\``),
    ...(chats.length > OTHERS_MAX ? ["- and more before these"] : []),
    "Read them before you say where the work stands or go on with it.",
  ].join("\n");
}

function beamFor(j) {
  let level = String(process.argv[2] || resolveSetting("checkpointLevel", "CHECKPOINT_LEVEL", DEFAULT_LEVEL).value).toLowerCase();
  if (!LEVELS[level]) level = DEFAULT_LEVEL;

  const transcriptPath = j.transcript_path;
  if (!transcriptPath) return;
  const cwd = j.cwd || null;

  const projDir = dirname(transcriptPath);
  const curId = basename(transcriptPath, ".jsonl");

  const user = readUserConfigOrNull();
  if (user === null) return;
  const passed = new Set([...forgottenSessions(user), ...startedChats().keys()]);
  let chats = [];
  try {
    chats = readdirSync(projDir)
      .filter((f) => f.endsWith(".jsonl") && basename(f, ".jsonl") !== curId && !passed.has(basename(f, ".jsonl")))
      .flatMap((f) => {
        const p = join(projDir, f);
        try { return [{ p, m: statSync(p).mtimeMs }]; } catch { return []; }
      })
      .sort((a, b) => b.m - a.m);
  } catch (e) {
    if (e.code !== "ENOENT") return;
  }

  const priv = user.private ?? {};
  const list = (v) => (Array.isArray(v) ? v : []);
  const { rule } = privateMarks(user);
  const privateMode = !!cwd && rule.closed(cwd);
  const removed = removedKeys();
  if (removed === null) return;
  const drop = new Set([...removed, ...list(user.hidden), ...(privateMode ? [] : list(priv.turns))]), cuts = forgetCuts(user);
  let prev, turns = [];
  for (const chat of chats) {
    const id = basename(chat.p, ".jsonl");
    if (!privateMode && list(priv.sessions).includes(id)) continue;
    turns = parseTurns(chat.p, drop, !privateMode, cuts.get(id), rule);
    if (turns.length) { prev = chat; break; }
  }
  const until = [...turns].reverse().find((t) => t.ts)?.ts ?? "";
  const others = wantsRecap() ? othersLine(basename(projDir), until, user, privateMode, passed) : "";
  if (!turns.length) return others;

  let dumpPath = "";
  try {
    const dir = join(tmpdir(), "claude-last-session");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    dumpPath = join(dir, basename(projDir) + ".md");
    writeFileSync(dumpPath, renderDump(turns), { mode: 0o600 });
  } catch {
    dumpPath = prev.p;
  }

  return wantsRecap() ? [others, renderBeam(turns, gitState(cwd), dumpPath, level, prev)].filter(Boolean).join("\n\n") : undefined;
}

try {
  main();
} catch {
}
