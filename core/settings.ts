import { resolvePath, resolveSetting } from "./user-config.mjs";

export type SettingKind = "path" | "text" | "flag" | "choice" | "number";

export type Setting = {
  key: string;
  env: string;
  kind: SettingKind;
  choices?: readonly string[];
  min?: number;
  max?: number;
  fileSettable: boolean;
  fallback: string;
  doc: string;
};

export const SETTINGS: readonly Setting[] = [
  { key: "home", env: "MEMHOLE_HOME", kind: "path", fileSettable: false, fallback: "~/.memhole, or ~/.memory-search where that is there already", doc: "data dir: index, config, models" },
  { key: "configPath", env: "MEMHOLE_CONFIG", kind: "path", fileSettable: false, fallback: "<home>/config.json", doc: "this config file" },
  { key: "dbPath", env: "MEMHOLE_DB", kind: "path", fileSettable: true, fallback: "<home>/memory.db", doc: "the index" },
  { key: "claudeHome", env: "CLAUDE_HOME", kind: "path", fileSettable: true, fallback: "~/.claude", doc: "Claude Code's home, holding projects/ and history.jsonl" },
  { key: "projectsDir", env: "CLAUDE_PROJECTS_DIR", kind: "path", fileSettable: true, fallback: "<claudeHome>/projects", doc: "Claude Code transcripts to index" },
  { key: "codexHome", env: "CODEX_HOME", kind: "path", fileSettable: true, fallback: "~/.codex", doc: "Codex sessions to index" },
  { key: "piHome", env: "PI_CODING_AGENT_DIR", kind: "path", fileSettable: true, fallback: "~/.pi/agent", doc: "pi's home, holding sessions/" },
  { key: "piSessionsDir", env: "PI_CODING_AGENT_SESSION_DIR", kind: "path", fileSettable: true, fallback: "<piHome>/sessions", doc: "pi sessions to index; set it when pi's sessionDir setting moved them" },
  { key: "opencodeDb", env: "OPENCODE_DB", kind: "path", fileSettable: true, fallback: "$XDG_DATA_HOME/opencode/opencode.db, or ~/.local/share/opencode/opencode.db", doc: "opencode's database to index" },
  { key: "antigravityHome", env: "MEMHOLE_ANTIGRAVITY_HOME", kind: "path", fileSettable: true, fallback: "~/.gemini/antigravity-cli", doc: "Antigravity CLI (agy) data folder, holding brain/ with each chat's log" },
  { key: "hermesHome", env: "HERMES_HOME", kind: "path", fileSettable: true, fallback: "~/.hermes", doc: "Hermes Agent's home, holding state.db" },
  { key: "hermesProfileOnly", env: "MEMHOLE_HERMES_PROFILE_ONLY", kind: "flag", fileSettable: true, fallback: "off", doc: "on keeps Hermes indexing and lineage inside hermesHome alone, without scanning other profiles, and defaults index.agents to hermes" },
  { key: "switchboardHome", env: "SWITCHBOARD_HOME", kind: "path", fileSettable: true, fallback: "~/.switchboard", doc: "Switchboard's home, whose chats.jsonl says which chat started which subagent" },
  { key: "saveFor", env: "MEMHOLE_SAVE_FOR", kind: "choice", choices: ["claude", "antigravity"], fileSettable: false, fallback: "claude", doc: "the agent whose skill and rule folders memhole saves into and lists" },
  { key: "historyFile", env: "CLAUDE_HISTORY_FILE", kind: "path", fileSettable: true, fallback: "<claudeHome>/history.jsonl", doc: "the prompt history file" },
  { key: "embedUrl", env: "EMBED_URL", kind: "text", fileSettable: true, fallback: "http://127.0.0.1:8090/v1/embeddings", doc: "where an embed server answers; its port is the one mem starts" },
  { key: "cacheDir", env: "MEMHOLE_CACHE_DIR", kind: "path", fileSettable: true, fallback: "<home>", doc: "shared folder for downloaded ONNX models, GGUF weights and llama.cpp runtime" },
  { key: "llamaServerBin", env: "LLAMA_SERVER_BIN", kind: "path", fileSettable: true, fallback: "(none, index.gpu downloads one)", doc: "llama-server for the GPU write path" },
  { key: "embedModelPath", env: "EMBED_MODEL_PATH", kind: "path", fileSettable: true, fallback: "<cacheDir>/models/<the model's GGUF>", doc: "GGUF weights for the GPU write path" },
  { key: "onnxCacheDir", env: "ONNX_CACHE_DIR", kind: "path", fileSettable: true, fallback: "<cacheDir>/models/onnx", doc: "where the ONNX embedder and reranker download to" },
  { key: "embedBackend", env: "EMBED_BACKEND", kind: "choice", choices: ["auto", "server", "onnx"], fileSettable: true, fallback: "auto", doc: "what indexing embeds with: auto picks a server, then index.gpu, then the CPU" },
  { key: "embedModel", env: "MEMHOLE_EMBED_MODEL", kind: "text", fileSettable: true, fallback: "embeddinggemma-300m", doc: "the registered embedding model; changing it needs the reembed migration, and the index's refusal says how to run it" },
  { key: "sweepWindow", env: "MEMHOLE_SWEEP_WINDOW", kind: "flag", fileSettable: true, fallback: "off", doc: "on opens a minimized window on Windows when a Claude Code session ends, which shows the indexing progress; for debugging" },
  { key: "server", env: "MEMHOLE_SERVER", kind: "flag", fileSettable: true, fallback: "on", doc: "off keeps the plugin enabled, but its search server starts nothing and every tool answers that mem is off; the hooks and the add-on still run" },
  { key: "searchFast", env: "SEARCH_FAST", kind: "flag", fileSettable: true, fallback: "off", doc: "on trades about 100 MB of memory per session for 10-25 ms off each query embed" },
  { key: "sharedServer", env: "SHARED_SERVER", kind: "flag", fileSettable: true, fallback: "off", doc: "on makes every terminal use one search server, so the models and vectors sit in memory once; it starts on demand and exits after 10 idle minutes" },
  { key: "syncServer", env: "MEMHOLE_SYNC_SERVER", kind: "text", fileSettable: true, fallback: "(off)", doc: "the sync server that keeps one index for all your machines, such as https://sync.example.com; run `memhole sync login` after setting it" },
  { key: "syncNotes", env: "MEMHOLE_SYNC_NOTES", kind: "flag", fileSettable: true, fallback: "off", doc: "on also syncs notes folders and their PDFs; leave it off when the folder is synced already, by Dropbox or Obsidian" },
  { key: "syncTools", env: "MEMHOLE_SYNC_TOOLS", kind: "flag", fileSettable: true, fallback: "off", doc: "on also syncs tool output, and only while index.redactSecrets is on, because tool output can hold secrets" },
  { key: "checkpointLevel", env: "CHECKPOINT_LEVEL", kind: "choice", choices: ["skim", "balanced", "heavy"], fileSettable: true, fallback: "balanced", doc: "how much of the last session the SessionStart beam carries" },
  { key: "recap", env: "MEMHOLE_RECAP", kind: "flag", fileSettable: true, fallback: "on", doc: "off starts a chat with no note on the last one; a program that starts many chats sets it, so that each begins the same and they share the provider's cache" },
  { key: "deepResults", env: "MEMHOLE_DEEP_K", kind: "number", min: 1, max: 30, fileSettable: true, fallback: "20 exchanges, or 30 messages in a search by time", doc: "how many exchanges a search returns when it asks for no count (depth deep, the default); 30 is the most a search may ask for" },
  { key: "normalResults", env: "MEMHOLE_NORMAL_K", kind: "number", min: 1, max: 30, fileSettable: true, fallback: "8", doc: "how many exchanges a search returns at depth normal when it asks for no count" },
  { key: "snippetChars", env: "MEMHOLE_SNIPPET_CHARS", kind: "number", min: 100, max: 20000, fileSettable: true, fallback: "400, or 1200 until sentence search is filled", doc: "how many characters of a message a search shows before it cuts the text with an ellipsis; the best exchange gets fifteen times as much for its messages, each one after it half of the one before, and none less than half of this; zoom shows the whole turn" },
  { key: "aboutLines", env: "MEMHOLE_ABOUT_LINES", kind: "number", min: 1, max: 200, fileSettable: true, fallback: "15", doc: "how many lines of a file memory_about shows on each side of the line you name" },
  { key: "tracePath", env: "MEMHOLE_TRACE", kind: "path", fileSettable: true, fallback: "(off)", doc: "append the ids each search returned to this file, for evals" },
];

const BY_KEY = new Map(SETTINGS.map((s) => [s.key, s]));

export const settingKeys = (): string[] => SETTINGS.map((s) => s.key);

export function settingOf(key: string): Setting {
  const s = BY_KEY.get(key);
  if (!s) throw new Error(`unknown setting ${JSON.stringify(key)}; known settings: ${settingKeys().join(", ")}`);
  return s;
}

export function settingSource(key: string): { value: string | null; from: "env" | "file" | "default" } {
  const s = settingOf(key);
  const r = (s.kind === "path" ? resolvePath : resolveSetting)(s.key, s.env, null);
  const from = r.from as "env" | "file" | "default";
  if (r.value === null || r.value === undefined) return { value: null, from: "default" };
  if (s.kind === "flag") return { value: flagText(r.value) ? "on" : "off", from };
  return { value: String(r.value), from };
}

export const settingText = (key: string): string | null => settingSource(key).value;

const TRUE = ["1", "true", "yes", "on"];
const FALSE = ["0", "false", "no", "off"];
export const flagText = (v: unknown): boolean => (typeof v === "boolean" ? v : TRUE.includes(String(v).trim().toLowerCase()));

export const settingFlag = (key: string): boolean => settingText(key) === "on";

const inRange = (s: Setting, n: number) => Number.isInteger(n) && n >= (s.min ?? -Infinity) && n <= (s.max ?? Infinity);

export function settingNumber(key: string, fallback: number): number {
  const s = settingOf(key), n = Number(settingText(key));
  return settingText(key) !== null && inRange(s, n) ? n : fallback;
}

export function parseSetting(key: string, raw: string): string | boolean | number {
  const s = settingOf(key);
  if (!s.fileSettable) throw new Error(`${s.key} can only be set as ${s.env}: the config file is found through it`);
  const v = raw.trim();
  if (!v) throw new Error(`${s.key} needs a value, or the word "default" to unset it`);
  if (s.kind === "choice" && !s.choices!.includes(v)) throw new Error(`${s.key} must be one of ${s.choices!.join(", ")}, got ${JSON.stringify(raw)}`);
  if (s.kind === "flag") {
    if (![...TRUE, ...FALSE].includes(v.toLowerCase())) throw new Error(`${s.key} must be on or off, got ${JSON.stringify(raw)}`);
    return TRUE.includes(v.toLowerCase());
  }
  if (s.kind === "number") {
    const n = Number(v);
    if (!inRange(s, n)) throw new Error(`${s.key} must be a whole number from ${s.min} to ${s.max}, got ${JSON.stringify(raw)}`);
    return n;
  }
  return v;
}
