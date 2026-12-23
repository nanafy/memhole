import { homedir } from "node:os";
import { join, dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EMBED } from "./models.ts";
import { flagText, settingFlag, settingText } from "./settings.ts";
import { configHome, configPath, envValue, homePath, readUserConfig, readUserConfigOrNull, writeUserConfig } from "./user-config.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export type MemoryConfig = {
  repoRoot: string;
  dbPath: string;
  lockPath: string;
  projectsDir: string;
  codexHome: string;
  piHome: string;
  piSessionsDir: string;
  opencodeDb: string;
  antigravityHome: string;
  hermesHome: string;
  hermesProfileOnly: boolean;
  cacheDir: string;
  historyFile: string;
  embedUrl: string;
  embedPort: number;
  llamaServerBin: string | null;
  embedModelPath: string;
  onnxCacheDir: string;
  home: string;
  repoRoots: Record<string, string>;
  aliasPairs: [string, string][];
  ticketPrefixes: string[];
};

type UserConfig = {
  repoRoots?: Record<string, string>;
  aliasPairs?: [string, string][];
  ticketPrefixes?: string[];
  hermesProfileOnly?: unknown;
  index?: { tools?: unknown; agents?: unknown; redactSecrets?: unknown; keepToolDays?: unknown; gpu?: unknown; gpuAbove?: unknown; folders?: unknown };
};

export const userConfigPath = (home: string) => configPath(home);

const loadUserConfig = (home: string): UserConfig => readUserConfig(home) as UserConfig;

export const GPU_MODES = ["auto", "on", "off"] as const;
export type GpuMode = (typeof GPU_MODES)[number];
export const isGpuMode = (v: unknown): v is GpuMode => (GPU_MODES as readonly unknown[]).includes(v);

export const GPU_ABOVE = 3000;
export const isGpuAbove = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

export type IndexSettings = { tools: string[]; agents: string[] | null; redactSecrets: boolean; keepToolDays: number | null; gpu: GpuMode; gpuAbove: number; folders: string[] | null };

const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : null);

const parseAgents = (v: unknown, profileOnly: boolean): string[] | null => {
  if (v === "all") return null;
  const list = strings(v);
  if (list !== null) return list;
  return profileOnly ? ["hermes"] : null;
};

const fromHome = (p: string) => p === "~" || /^~[\\/]/.test(p);

export const expandHome = (p: string) => resolve(homePath(p));

export const isAbsoluteFolder = (p: string) =>
  fromHome(p) || (process.platform === "win32" ? /^([A-Za-z]:[\\/]|[\\/]{2}[^\\/])/.test(p) : isAbsolute(p));

const folderList = (v: unknown): string[] | null => {
  const list = v === undefined ? [] : typeof v === "string" ? [v] : strings(v);
  return list && [...new Set(list.filter(isAbsoluteFolder).map(expandHome))];
};

export const sameFolder = (a: string, b: string) => {
  const x = expandHome(a), y = expandHome(b);
  return process.platform === "win32" || process.platform === "darwin" ? x.toLowerCase() === y.toLowerCase() : x === y;
};

export function readRawFolders(): { list: string[] } | { problem: string } {
  const file = readUserConfigOrNull(getConfig().home) as UserConfig | null;
  if (file === null) return { problem: "config.json does not parse; fix it before changing the notes folders" };
  const v = file.index?.folders;
  if (v === undefined) return { list: [] };
  if (typeof v === "string") return { list: [v] };
  if (Array.isArray(v) && v.every((s) => typeof s === "string")) return { list: v };
  return { problem: "index.folders in config.json is not a list of folder paths; fix it by hand first" };
}

export const MAX_KEEP_DAYS = 36_500;
export const isKeepDays = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_KEEP_DAYS;

export function readIndexSettings(): IndexSettings {
  const home = getConfig().home;
  const file = readUserConfigOrNull(home) as UserConfig | null;
  const parsed = file ?? loadUserConfig(home);
  const index = parsed.index;
  const envIso = envValue("MEMHOLE_HERMES_PROFILE_ONLY");
  const rawIso = envIso !== undefined ? envIso : parsed.hermesProfileOnly;
  const profileOnly = rawIso !== undefined && rawIso !== null && flagText(rawIso);
  return {
    tools: strings(index?.tools) ?? [],
    agents: parseAgents(index?.agents, profileOnly),
    redactSecrets: index?.redactSecrets === true,
    keepToolDays: isKeepDays(index?.keepToolDays) ? index.keepToolDays : null,
    gpu: isGpuMode(index?.gpu) ? index.gpu : "auto",
    gpuAbove: isGpuAbove(index?.gpuAbove) ? index.gpuAbove : GPU_ABOVE,
    folders: file === null ? null : folderList(index?.folders),
  };
}

export function hasIndexSettings(): boolean {
  return loadUserConfig(getConfig().home).index !== undefined;
}

export function writeIndexSettings(s: IndexSettings): void {
  const home = getConfig().home;
  writeUserConfig({
    index: {
      agents: s.agents ?? "all",
      tools: s.tools,
      redactSecrets: s.redactSecrets,
      keepToolDays: s.keepToolDays ?? "forever",
      gpu: s.gpu,
      gpuAbove: s.gpuAbove,
      folders: s.folders ?? loadUserConfig(home).index?.folders ?? [],
    },
  }, home);
}

function piDir(key: string): string | null {
  let p = settingText(key);
  if (p === null) return null;
  const drive = process.platform === "win32" && !p.includes("\\") ? /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(p) : null;
  if (drive) p = `${drive[1].toUpperCase()}:\\${(drive[2] ?? "").replaceAll("/", "\\")}`;
  if (p === "~" || p.startsWith("~/") || (process.platform === "win32" && p.startsWith("~\\"))) return join(homedir(), p.slice(1));
  return p.startsWith("file://") ? fileURLToPath(p) : p;
}

function opencodeDbPath(set: string | null): string {
  if (set === ":memory:") return "";
  const data = join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode");
  return set === null ? join(data, "opencode.db") : isAbsolute(set) ? set : join(data, set);
}

let _cfg: MemoryConfig | null = null;

export function getConfig(): MemoryConfig {
  if (_cfg) return _cfg;
  const home = configHome();
  const claudeHome = settingText("claudeHome") ?? join(homedir(), ".claude");
  const embedUrl = settingText("embedUrl") ?? "http://127.0.0.1:8090/v1/embeddings";
  let embedPort: number;
  try {
    embedPort = Number(new URL(embedUrl).port || 8090);
  } catch {
    throw new Error(`[config] EMBED_URL is not a valid URL: ${JSON.stringify(embedUrl)}`);
  }
  const user = loadUserConfig(home);
  const dbPath = settingText("dbPath") ?? join(home, "memory.db");
  const cacheDir = settingText("cacheDir") ?? home;
  const piHome = piDir("piHome") ?? join(homedir(), ".pi", "agent");
  _cfg = {
    repoRoot: REPO_ROOT,
    dbPath,
    lockPath: dbPath + ".lock",
    projectsDir: settingText("projectsDir") ?? join(claudeHome, "projects"),
    codexHome: settingText("codexHome") ?? join(homedir(), ".codex"),
    piHome,
    piSessionsDir: piDir("piSessionsDir") ?? join(piHome, "sessions"),
    opencodeDb: opencodeDbPath(settingText("opencodeDb")),
    antigravityHome: settingText("antigravityHome") ?? join(homedir(), ".gemini", "antigravity-cli"),
    hermesHome: settingText("hermesHome") ?? join(homedir(), ".hermes"),
    hermesProfileOnly: settingFlag("hermesProfileOnly"),
    cacheDir,
    historyFile: settingText("historyFile") ?? join(claudeHome, "history.jsonl"),
    embedUrl,
    embedPort,
    llamaServerBin: settingText("llamaServerBin"),
    embedModelPath: settingText("embedModelPath") ?? join(cacheDir, "models", EMBED.ggufFile),
    onnxCacheDir: settingText("onnxCacheDir") ?? join(cacheDir, "models", "onnx"),
    home,
    repoRoots: user.repoRoots ?? {},
    aliasPairs: user.aliasPairs ?? [],
    ticketPrefixes: (user.ticketPrefixes ?? []).filter((p) => /^[A-Z]{2,6}$/.test(p)),
  };
  return _cfg;
}
