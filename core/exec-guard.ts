import { execFileSync } from "node:child_process";

const PLAIN = new Set(["ls", "cat", "sed", "grep", "wc", "test", "head", "tail", "jq", "pwd",
                       "file", "sort", "uniq", "cut", "echo", "find", "stat"]);

const SUB: Record<string, Set<string>> = {
  git: new Set(["log", "show", "ls-tree", "ls-files", "rev-parse", "branch", "diff",
                "status", "merge-base", "cat-file", "describe", "for-each-ref"]),
  gh: new Set(["pr", "issue"]),
};

const BANNED_ARG = /^(-i|--in-place|-delete|-exec|-execdir|-fdelete|-X|--method)$/;

export function guard(argv: string[]): string | null {
  if (!Array.isArray(argv) || argv.length === 0) return "empty argv";
  const [cmd, ...rest] = argv;
  if (rest.some((a) => BANNED_ARG.test(String(a)))) return `write-capable flag in: ${argv.join(" ")}`;
  if (SUB[cmd]) {
    if (!SUB[cmd].has(String(rest[0]))) return `${cmd} subcommand not allowed: ${rest[0]}`;
    if (cmd === "gh" && !["view", "list"].includes(String(rest[1]))) return `gh ${rest[0]} ${rest[1]} not allowed`;
    return null;
  }
  if (!PLAIN.has(cmd)) return `command not allowed: ${cmd}`;
  return null;
}

export type RunResult = { ok: boolean; ran: boolean; code: number | null; out: string; err?: string };

export function run(argv: string[], cwd: string, timeout = 15000): RunResult {
  const bad = guard(argv);
  if (bad) return { ok: false, ran: false, code: null, out: "", err: bad };
  try {
    const out = execFileSync(argv[0], argv.slice(1), {
      cwd, encoding: "utf8", timeout, maxBuffer: 8 << 20, stdio: ["ignore", "pipe", "pipe"],
    });
    return { ok: true, ran: true, code: 0, out: out.trim() };
  } catch (err) {
    const e = err as { status?: number | null; stdout?: string; stderr?: string; message?: string };
    return {
      ok: false,
      ran: e.status !== undefined,
      code: e.status ?? null,
      out: String(e.stdout ?? "").trim(),
      err: String(e.stderr ?? e.message ?? "").trim(),
    };
  }
}
