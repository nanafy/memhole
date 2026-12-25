import { spawn, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ENTRIES = {
  sweep: "scripts/sweep.mjs",
  "sweep-queue": "scripts/sweep-queue.mjs",
  ingest: "bin/ingest.ts",
  "search-daemon": "core/search-daemon.ts",
  "prefetch-models": "scripts/prefetch-models.mjs",
  "embed-server": "scripts/embed-server.mjs",
  "codex-hook-index": "scripts/codex-hook-index.mts",
};

export const PLUGIN_PROGRAMS = {
  memhole: "bin/memhole.ts",
  "request-sweep": "scripts/request-sweep.mjs",
  "checkpoint-facts": "scripts/checkpoint-facts.mjs",
  "checkpoint-start": "core/checkpoint-start.mjs",
  "checkpoint-gate": "core/checkpoint-gate.mjs",
  "compact-hits": "core/compact-hits.mjs",
  "fresh-index": "core/fresh-index.mjs",
  seal: "core/seal.mjs",
  "live-drop": "scripts/live-drop.mjs",
  "session-end": "scripts/sweep-detached.mjs",
  "sweep-queue": ENTRIES["sweep-queue"],
};
export const HOOK_PROGRAMS = ["checkpoint-start", "checkpoint-gate", "compact-hits", "fresh-index", "seal", "session-end"];
export const PLAIN_PROGRAMS = ["checkpoint-gate", "fresh-index", "seal", "session-end"];
export const INSTALLING_EXIT = 3;

const here = dirname(fileURLToPath(import.meta.url));
const bundled = !fileURLToPath(import.meta.url).replace(/\\/g, "/").endsWith("/core/entries.mjs");

const inPlugin = bundled && basename(here) === "programs";

export const ENTRY_ROOT = join(here, "..");

export const MIGRATE_WHERE = bundled
  ? "This npm install has no migrate scripts: run it in a clone of the repo at this version's tag, after npm ci there."
  : `Run it in ${ENTRY_ROOT}.`;

export function entryArgs(name) {
  if (!Object.hasOwn(ENTRIES, name)) throw new Error(`no program named ${name}`);
  if (inPlugin) return [join(ENTRY_ROOT, "scripts", "entry.mjs"), name];
  return bundled ? [join(here, `${name}.mjs`)] : ["--import", "tsx", join(ENTRY_ROOT, ENTRIES[name])];
}

export function startDetached(name) {
  return startDetachedNode(entryArgs(name), inPlugin ? tmpdir() : ENTRY_ROOT);
}

const POWERSHELL = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

export function startDetachedNode(args, cwd, { timeoutMs = 2000, powershell = POWERSHELL } = {}) {
  if (process.platform === "win32") {
    const literal = value => "'" + value.replaceAll("'", "''") + "'";
    const quoted = value => '"' + value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
    const command = `Start-Process -FilePath ${literal(process.execPath)} -ArgumentList ${literal(args.map(quoted).join(' '))} -WorkingDirectory ${literal(cwd)} -WindowStyle Hidden -ErrorAction Stop`;
    const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64')],
      { stdio: 'ignore', windowsHide: true, timeout: timeoutMs });
    if (result.status === 0) return true;
    if (result.error?.code === 'ETIMEDOUT' || result.signal) return false;
  }
  const child = spawn(process.execPath, args, { cwd, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", (e) => process.stderr.write(`[memhole] background launch failed: ${e.message}\n`));
  child.unref();
  return true;
}
