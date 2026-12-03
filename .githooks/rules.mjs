import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const LEVELS = ["low", "medium", "high", "xhigh", "max"];

export const THRESHOLDS = [
  { max: 50, level: "low" },
  { max: 150, level: "medium" },
  { max: 400, level: "high" },
  { max: 800, level: "xhigh" },
  { max: Infinity, level: "max" },
];

export const SOFT_CAP = 400;
export const HARD_CAP = 800;

export const SENSITIVE = [
  /(^|\/)(auth|authz|authentication|permissions?)(\/|\.|$)/i,
  /(^|\/)migrations?(\/|$)/i,
  /(^|\/)schema(\/|\.|$)/i,
  /(^|\/)(billing|payments?|checkout|stripe)(\/|\.|$)/i,
  /(^|\/)(secrets?|credentials?|\.env)/i,
  /(^|\/)(middleware)(\/|$)/i,
];

export const TICKET = /\(([A-Z][A-Z0-9]*-\d+|#\d+|chore)\)/;
export const AI_FOOTER = /Generated with \[?Claude Code|Co-Authored-By:[^\n<]*<[^>]*noreply@anthropic\.com>/i;
export const TRUNK = /^(main|master)$/;

const norm = (p) => String(p).split("\\").join("/");
const bump = (l) => LEVELS[Math.min(LEVELS.indexOf(l) + 1, LEVELS.length - 1)];
const atLeast = (a, b) => (LEVELS.indexOf(a) >= LEVELS.indexOf(b) ? a : b);

export function loadConfig(repoRoot) {
  const base = {
    enabled: true,
    thresholds: THRESHOLDS,
    softCap: SOFT_CAP,
    hardCap: HARD_CAP,
    maxInFlight: 3,
    sensitive: SENSITIVE,
  };
  if (!repoRoot) return base;

  let raw;
  try {
    raw = JSON.parse(readFileSync(join(repoRoot, "rules.config.json"), "utf8"));
  } catch {
    return base;
  }

  const out = { ...base };
  if (raw.enabled === false) out.enabled = false;
  if (Number.isFinite(raw.softCap)) out.softCap = raw.softCap;
  if (Number.isFinite(raw.hardCap)) out.hardCap = raw.hardCap;
  if (Number.isFinite(raw.maxInFlight)) out.maxInFlight = raw.maxInFlight;

  if (Array.isArray(raw.sensitive)) {
    out.sensitive = raw.sensitive.map(
      (s) => new RegExp(`(^|/)${String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(/|\\.|$)`, "i"),
    );
  }

  if (raw.thresholds && typeof raw.thresholds === "object") {
    const next = ["low", "medium", "high", "xhigh"].map((level) => {
      const cur = THRESHOLDS.find((x) => x.level === level).max;
      return { max: Number.isFinite(raw.thresholds[level]) ? raw.thresholds[level] : cur, level };
    });
    next.push({ max: Infinity, level: "max" });
    out.thresholds = next;
  }

  return out;
}

export function levelFor({ lines, paths = [], config }) {
  const cfg = config ?? loadConfig(null);
  const n = Number.isFinite(lines) && lines > 0 ? Math.floor(lines) : 0;

  const base = cfg.thresholds.find((t) => n <= t.max).level;
  const sensitive = paths.filter((p) => cfg.sensitive.some((re) => re.test(norm(p))));

  const level = sensitive.length ? atLeast(bump(base), "high") : base;

  return {
    level,
    lines: n,
    sensitive,
    overSoftCap: n > cfg.softCap,
    overHardCap: n > cfg.hardCap,
    command: `/code-review ${level}`,
    reason: sensitive.length
      ? `${n} changed lines (${base}), raised for ${sensitive.length} sensitive path(s)`
      : `${n} changed lines`,
  };
}

export function parseNumstat(text) {
  let lines = 0;
  const paths = [];
  for (const row of String(text).split(/\r?\n/)) {
    if (!row.trim()) continue;
    const [add, del, ...rest] = row.split("\t");
    const path = rest.join("\t");
    if (add !== "-") lines += (parseInt(add, 10) || 0) + (parseInt(del, 10) || 0);
    if (path) paths.push(path);
  }
  return { lines, paths };
}

export function checkMessage(message) {
  const msg = String(message ?? "");
  const subject = msg.split("\n")[0].trim();

  if (/^(Merge |Revert |fixup!|squash!)/.test(subject)) return { ok: true };

  if (AI_FOOTER.test(msg)) {
    return {
      ok: false,
      reason:
        "The commit message carries an AI footer.\n" +
        "Remove the 'Generated with Claude Code' and 'Co-Authored-By: Claude' lines.",
    };
  }

  if (!TICKET.test(msg)) {
    return {
      ok: false,
      reason:
        "The commit message has no item reference.\n" +
        "End the subject with one of:\n" +
        "  (#7)       an item in TODO.md, or a GitHub issue\n" +
        "  (chore)    repository hygiene only: hooks, CI, formatting, docs. Never code.\n" +
        "  (SHA-17)   an external tracker id\n" +
        `Got: ${JSON.stringify(subject)}`,
    };
  }

  if (subject.length > 72) {
    return {
      ok: false,
      reason:
        `The subject is ${subject.length} characters. The limit is 72, and 50 is the target.\n` +
        "Eleven real projects hold a median of 50. Put the detail in the body, which answers WHY.",
    };
  }

  return { ok: true };
}

export function checkTrunkCommit(branch, gitDir) {
  if (!TRUNK.test(branch)) return { ok: true };

  if (gitDir && existsSync(join(gitDir, "SQUASH_MSG"))) return { ok: true };

  return {
    ok: false,
    reason:
      `You are on '${branch}', which is the protected trunk.\n` +
      "Branch first, then commit:\n" +
      `  git checkout -b <n>-<short-description> ${branch}`,
  };
}

export function checkSize({ lines, paths, config }) {
  const d = levelFor({ lines, paths, config });
  if (d.overHardCap) {
    return {
      ok: false,
      level: d.level,
      reason:
        `This change is ${d.lines} lines, over the ${(config ?? loadConfig(null)).hardCap}-line hard cap.\n` +
        "A change this size does not get reviewed, it gets skimmed. Split it.",
    };
  }
  return { ok: true, level: d.level, delta: d };
}

export function invocations(cmd) {
  const src = String(cmd ?? "");
  const segments = [];
  let cur = "";
  let quote = null;

  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        cur += ch + (src[++i] ?? "");
        continue;
      }
      if (ch === quote) quote = null;
      cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "&" || ch === "|") {
      segments.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  segments.push(cur);

  return segments
    .map((s) => s.trim().replace(/^(?:\w+=\S*\s+)*/, ""))
    .filter((s) => /^(git|gh)\s/.test(s));
}

export function commandCwd(cmd, fallback) {
  const src = String(cmd ?? "");

  const dashC = src.match(/\bgit\s+(?:--\w[\w-]*(?:=\S+)?\s+)*-C\s+("([^"]+)"|'([^']+)'|(\S+))/);
  if (dashC) return dashC[2] ?? dashC[3] ?? dashC[4];

  let dir = null;
  for (const seg of src.split(/(?:&&|\|\||;|\n)/)) {
    const cd = seg.trim().match(/^cd\s+("([^"]+)"|'([^']+)'|(\S+))\s*$/);
    if (cd) dir = cd[2] ?? cd[3] ?? cd[4];
    else if (/^(git|gh)\s/.test(seg.trim())) break;
  }
  return dir ?? fallback;
}

export function checkCommand({ cmd, branch, gitDir, message }) {
  const c = invocations(cmd).join("\n");
  if (!c) return { ok: true };

  if (/\bgit\b[^&|;]*--no-verify/.test(c)) {
    return {
      ok: false,
      reason:
        "--no-verify skips the commit-msg and pre-push checks.\n" +
        "Those checks are the rules. If one of them is wrong, fix the rule in RULES.md. " +
        "Do not bypass it for a single commit.",
    };
  }

  if (/\bgit\s+commit\b/.test(c)) {
    const trunk = checkTrunkCommit(branch, gitDir);
    if (!trunk.ok) return trunk;
    if (message !== null && message !== undefined) {
      const m = checkMessage(message);
      if (!m.ok) return m;
    }
  }

  const absorbing = c.match(/\bgit\s+merge\s+(?:origin\/)?(main|master)\b/);
  if (absorbing && !TRUNK.test(branch)) {
    return {
      ok: false,
      reason:
        `Merging ${absorbing[1]} into '${branch}' makes the squash re-apply work already on ` +
        `the trunk.\nRebase instead:\n  git fetch origin && git rebase origin/${absorbing[1]}`,
    };
  }

  if (TRUNK.test(branch) && /\bgit\s+merge\b/.test(c) && !/--squash\b/.test(c) && !absorbing) {
    return {
      ok: false,
      reason:
        `Merging onto '${branch}' without --squash writes a merge commit and every commit ` +
        'from the branch.\nThe trunk keeps one commit per unit of work:\n' +
        '  git merge --squash <branch> && git commit -m "<what changed> (#7)"',
    };
  }

  if (/\bgh\s+pr\s+merge\b/.test(c) && !/--squash\b/.test(c)) {
    return {
      ok: false,
      reason:
        "Squash-merge only, so the trunk keeps one commit per unit of work.\n" +
        "  gh pr merge --squash --delete-branch",
    };
  }

  return { ok: true };
}

export function inlineMessage(cmd) {
  const m = String(cmd ?? "").match(/(?:^|\s)-m\s+(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/);
  return m ? (m[1] !== undefined ? m[1] : m[2]) : null;
}

export const git = (args, cwd, timeout = 5000) => {
  try {
    return execFileSync("git", args, {
      cwd,
      timeout,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
};

export function openPrCount(cwd) {
  try {
    const out = execFileSync(
      "gh",
      ["pr", "list", "--author", "@me", "--state", "open", "--json", "number"],
      { cwd, timeout: 15000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    return JSON.parse(out).length;
  } catch {
    return 0;
  }
}

export const repoRoot = (cwd) => git(["rev-parse", "--show-toplevel"], cwd);
export const gitDir = (cwd) => git(["rev-parse", "--absolute-git-dir"], cwd);
export const branchOf = (cwd) => git(["rev-parse", "--abbrev-ref", "HEAD"], cwd) || "";

export function trunkOf(cwd, remote = "origin") {
  const head = git(["symbolic-ref", "--short", `refs/remotes/${remote}/HEAD`], cwd);
  if (head) return head.replace(new RegExp(`^${remote}/`), "");
  return git(["rev-parse", "--verify", "--quiet", "main"], cwd) ? "main" : "master";
}

function fail(reason, source) {
  process.stderr.write(`\n  BLOCKED by ${source}\n\n${reason.replace(/^/gm, "  ")}\n\n`);
  process.exit(1);
}

function cli(argv) {
  const [command, arg] = argv;
  const cwd = process.cwd();
  const cfg = loadConfig(repoRoot(cwd));
  if (!cfg.enabled) process.exit(0);

  if (command === "commit-msg") {
    if (!arg || !existsSync(arg)) process.exit(0);
    const msg = readFileSync(arg, "utf8")
      .split("\n")
      .filter((l) => !l.startsWith("#"))
      .join("\n");
    const r = checkMessage(msg);
    if (!r.ok) fail(r.reason, ".githooks/commit-msg");
    process.exit(0);
  }

  if (command === "pre-commit") {
    const r = checkTrunkCommit(branchOf(cwd), gitDir(cwd));
    if (!r.ok) fail(r.reason, ".githooks/pre-commit");
    process.exit(0);
  }

  if (command === "pre-push" || command === "ci") {
    const remote = command === "pre-push" ? arg || "origin" : "origin";
    const trunk = command === "ci" && arg ? arg : trunkOf(cwd, remote);
    const branch = branchOf(cwd);
    if (command === "pre-push" && branch === trunk) process.exit(0);

    let base = `${remote}/${trunk}`;
    if (git(["rev-parse", "--verify", "--quiet", base], cwd) === null) base = trunk;

    const numstat = git(["diff", "--numstat", `${base}...HEAD`], cwd);
    if (numstat === null) process.exit(0);

    const { lines, paths } = parseNumstat(numstat);
    if (lines === 0) process.exit(0);

    const r = checkSize({ lines, paths, config: cfg });
    if (!r.ok) fail(r.reason, command === "ci" ? "CI" : ".githooks/pre-push");

    const hot = r.delta.sensitive.length ? ` (${r.delta.sensitive.length} sensitive path(s))` : "";
    process.stderr.write(`\n  ${lines} changed lines${hot} -> /code-review ${r.level}\n`);
    if (r.delta.overSoftCap) {
      process.stderr.write(`  Over the ${cfg.softCap}-line soft cap. Consider splitting.\n`);
    }
    process.stderr.write("\n");

    if (command === "ci") {
      const log = git(["log", "--format=%H%x00%B%x00%x00", `${base}..HEAD`], cwd) || "";
      let bad = 0;
      for (const entry of log.split("\0\0").filter((e) => e.trim())) {
        const [sha, body] = entry.split("\0");
        const res = checkMessage((body || "").trim());
        if (!res.ok) {
          process.stderr.write(`\n  ${sha?.trim().slice(0, 8)}: ${res.reason.split("\n")[0]}\n`);
          bad++;
        }
      }
      if (bad) process.exit(1);
    }
    process.exit(0);
  }

  process.stderr.write(`Unknown command: ${command}\n` + "  commit-msg | pre-commit | pre-push | ci\n");
  process.exit(2);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    cli(process.argv.slice(2));
  } catch {
    process.exit(0);
  }
}
