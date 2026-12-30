import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { renameRetrying } from "./rename.mjs";
import { tryLock } from "./file-lock.mjs";

const OLD_ENV = {
  MEMHOLE_HOME: "MEMORY_SEARCH_HOME", MEMHOLE_CONFIG: "MEMORY_SEARCH_CONFIG", MEMHOLE_DB: "MEMORY_DB",
  MEMHOLE_EMBED_MODEL: "MEMORY_EMBED_MODEL", MEMHOLE_SERVER: "MEMORY_SERVER", MEMHOLE_SYNC_SERVER: "MEMORY_SYNC_SERVER",
  MEMHOLE_SYNC_NOTES: "MEMORY_SYNC_NOTES", MEMHOLE_SYNC_TOOLS: "MEMORY_SYNC_TOOLS",
  MEMHOLE_DEEP_K: "MEMORY_DEEP_K", MEMHOLE_NORMAL_K: "MEMORY_NORMAL_K", MEMHOLE_SNIPPET_CHARS: "MEMORY_SNIPPET_CHARS",
  MEMHOLE_ABOUT_LINES: "MEMORY_ABOUT_LINES", MEMHOLE_TRACE: "MEMORY_SEARCH_TRACE",
};

const warnedOld = new Set();

export function envSetName(name) {
  if (process.env[name]) return name;
  const old = OLD_ENV[name];
  return old && process.env[old] ? old : undefined;
}

export function envValue(name) {
  const set = envSetName(name);
  if (set && set !== name && !warnedOld.has(set)) {
    warnedOld.add(set);
    console.error(`memhole: the environment variable ${set} is now ${name}; the old name stops working in 2.0.0`);
  }
  return set ? process.env[set] : undefined;
}

export function configHome() {
  const set = envValue("MEMHOLE_HOME");
  if (set) return set;
  const before = join(homedir(), ".memory-search");
  return existsSync(before) ? before : join(homedir(), ".memhole");
}

export function configPath(home = configHome()) {
  return envValue("MEMHOLE_CONFIG") || join(home, "config.json");
}

export function readUserConfigOrNull(home = configHome()) {
  const path = configPath(home);
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

let warned = false;

export function readUserConfig(home = configHome()) {
  const parsed = readUserConfigOrNull(home);
  if (parsed) return parsed;
  if (!warned) {
    warned = true;
    console.error(`[config] failed to parse ${configPath(home)} — using empty config`);
  }
  return {};
}

const LOCK_WAIT_MS = 5000;
const heldLocks = new Map();
export class ConfigBusy extends Error {}

export function withConfigLock(fn, home = configHome()) {
  const lock = configPath(home) + ".lock";
  const depth = heldLocks.get(lock) ?? 0;
  if (depth) {
    heldLocks.set(lock, depth + 1);
    try { return fn(); } finally { heldLocks.set(lock, depth); }
  }
  const release = tryLock(lock, LOCK_WAIT_MS);
  if (!release) throw new ConfigBusy(`another mem is changing ${configPath(home)}; try again in a moment`);
  heldLocks.set(lock, 1);
  try { return fn(); } finally { heldLocks.delete(lock); release(); }
}

export function writeUserConfig(patch, home = configHome()) {
  return withConfigLock(() => writeLocked(patch, home), home);
}

function writeLocked(patch, home) {
  const path = configPath(home);
  let user = {};
  if (existsSync(path)) {
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(path, "utf8"));
    } catch (e) {
      throw new Error(`${path} does not parse (${e.message}); fix it before running setup`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${path} does not parse as an object; fix it before running setup`);
    user = parsed;
  }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete user[key];
    else user[key] = value;
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(user, null, 2) + "\n");
  renameRetrying(tmp, path);
  return user;
}

export function resolveSetting(key, envName, fallback = null, home = configHome()) {
  const env = envName ? envValue(envName) : undefined;
  if (env !== undefined) return { value: env, from: "env" };
  const file = readUserConfig(home)[key];
  if (file !== undefined && file !== null) return { value: file, from: "file" };
  return { value: fallback, from: "default" };
}

const flagOn = (value) => ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());

export const wantsRecap = () => flagOn(resolveSetting("recap", "MEMHOLE_RECAP", "on").value);

export const wantsSweepWindow = () => flagOn(resolveSetting("sweepWindow", "MEMHOLE_SWEEP_WINDOW", "off").value);

export const homePath = (p) => (p === "~" || /^~[\\/]/.test(p) ? join(homedir(), p.slice(1)) : p);

export function resolvePath(key, envName, fallback = null, home = configHome()) {
  const r = resolveSetting(key, envName, fallback, home);
  return r.from === "file" && typeof r.value === "string" ? { value: homePath(r.value), from: r.from } : r;
}

export const indexPath = () => String(resolvePath("dbPath", "MEMHOLE_DB", join(configHome(), "memory.db")).value);
