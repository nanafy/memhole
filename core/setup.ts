import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { GPU_ABOVE, GPU_MODES, MAX_KEEP_DAYS, expandHome, getConfig, hasIndexSettings, isAbsoluteFolder, isGpuAbove, isGpuMode, isKeepDays, readIndexSettings, readRawFolders, sameFolder, userConfigPath, writeIndexSettings, type GpuMode } from "./config.ts";
import { READERS } from "./harnesses.ts";
import { HELD_SWEEP, onHold } from "./restore-hold.ts";
import { settingFlag } from "./settings.ts";

export const TOOL_CHOICES: Record<"none" | "apps" | "all", string[]> = { none: [], apps: ["mcp__*"], all: ["*"] };
export type ToolChoice = keyof typeof TOOL_CHOICES;
export const isToolChoice = (s: unknown): s is ToolChoice => typeof s === "string" && Object.keys(TOOL_CHOICES).includes(s);

export const WORKSPACE = "~/mem";

export type SetupAnswers = { agents?: string[]; tools?: ToolChoice; redactSecrets?: boolean; keepToolDays?: number | null; gpu?: GpuMode; gpuAbove?: number; workspace?: boolean; addFolders?: string[]; removeFolders?: string[] };

export type SetupStatus = {
  done: boolean;
  config: string;
  agents: { chosen: string[] | "all"; found: string[]; known: string[] };
  tools: ToolChoice | "custom";
  tool_patterns: string[];
  redact_secrets: boolean;
  keep_tool_days: number | null;
  gpu: GpuMode;
  gpu_above: number;
  folders: { path: string; found: boolean }[] | null;
  workspace: { folder: string; listed: boolean; state: "missing" | "empty" | "holds" | "blocked"; items: number };
};

export const SETUP_QUESTIONS = {
  agents: "Which coding agents' chats should memhole index? It only lists the ones it found on this computer.",
  tools: {
    question: "Should tool output be searchable? That's what your agent's tools gave back: files it read, command output, app data.",
    options: {
      none: "No (default). Search finds your chats and notes only. Tool output still gets saved, so you can turn this on later.",
      apps: "Connected apps only (MCP tools). It's kept separate, so your normal searches don't change. Search it with source 'tool'.",
      all: "Everything, also kept separate. Your index gets bigger (about 3x your chats where we measured it), and the first index of it does about 6 messages a second on the CPU.",
    },
  },
  redactSecrets: {
    question: "Hide API keys, tokens and private keys in tool output before it's saved?",
    options: {
      no: "No (default). Tool output is saved exactly as it was, so you can still find an exact key or command later.",
      yes: "Yes. New tool output gets them swapped for [REDACTED:<kind>]. Stuff already saved stays as it is.",
    },
  },
  keepToolDays: {
    question: "Should old tool output you can't search get deleted, to save space?",
    options: {
      forever: "No, keep it forever (default). Nothing gets deleted.",
      days: "A number of days, like 180. Older tool output from tools you can't search gets deleted. Your chats and notes never do. Once the original chat file is gone too, it can't come back.",
    },
  },
  gpu: {
    question: "When should indexing use the GPU?",
    options: {
      auto: `Auto (default). The GPU does the big first index of all your old chats, and any later job over ${GPU_ABOVE.toLocaleString("en-US")} chunks of text, like a big sync or a new notes folder. The first time, it downloads llama.cpp (10-30 MB) and the model (333 MB). Smaller jobs stay on the CPU.`,
      on: "Always. The GPU takes 15-30 s to start, then does about 100 chunks a second on an RTX 3060. The CPU does about 6.",
      off: "Never. Everything runs on the CPU and nothing gets downloaded.",
    },
  },
  workspace: {
    question: `Make a folder, ${WORKSPACE}, where anything you drop in gets searched? Notes, exports, a whole vault.`,
    options: {
      yes: "Yes (default the first time). memhole makes the folder and searches it.",
      no: "No. You can add folders you already have instead, right where they are.",
    },
  },
  folders: {
    question: "Any other folders of notes to search next to your chats, like an Obsidian vault? You add or remove one at a time.",
    options: {
      keep: "Leave the list as it is (default).",
      add: "Add a folder by its full path. It reads .md, .markdown and .txt files, plus PDFs (search those with source document). It skips hidden folders like .obsidian and .git, package folders, text files over 256 KB, and PDFs over 50 MB, 200 pages or 256 KB of text. Edit or delete a note and the index catches up next time it runs. A folder that goes missing for a while keeps its notes.",
      remove: "Take a folder off the list. Its notes drop out of search next time memhole indexes. Your files aren't touched.",
    },
  },
};

const agentReaders = () => READERS.filter((r) => r.kind === "agent");

export const knownAgents = () => [...new Set(agentReaders().map((r) => r.agent))];

export function foundAgents(): string[] {
  const cfg = getConfig(), s = readIndexSettings();
  return [...new Set(agentReaders().filter((r) => r.roots(cfg, s).some((root) => existsSync(root))).map((r) => r.agent))];
}

const isFolder = (p: string) => { try { return statSync(p).isDirectory(); } catch { return false; } };

export function editFolders(saved: string[], add: string[] = [], remove: string[] = []): string[] {
  if ([...add, ...remove].some((p) => !p.trim())) throw new Error("a notes folder cannot be empty");
  const unknown = remove.filter((r) => !saved.some((p) => sameFolder(p, r)));
  if (unknown.length) throw new Error(`not in the list: ${unknown.join("; ")}. Listed: ${saved.join("; ") || "none"}`);
  const out = saved.filter((p) => !remove.some((r) => sameFolder(p, r)));
  for (const p of add) {
    if (!isAbsoluteFolder(p)) throw new Error(`a notes folder must be an absolute path: ${p}`);
    if (out.filter(isAbsoluteFolder).some((q) => sameFolder(q, p))) throw new Error(`already listed: ${p}`);
    if (!isFolder(expandHome(p))) throw new Error(`no folder at ${p}`);
    out.push(p);
  }
  return out;
}

const isDropIn = (p: string) => isAbsoluteFolder(p) && sameFolder(p, WORKSPACE);

export function workspaceStatus(folders = readIndexSettings().folders): SetupStatus["workspace"] {
  const folder = expandHome(WORKSPACE), listed = !!folders?.some(isDropIn);
  try {
    const items = readdirSync(folder).filter((n) => !n.startsWith(".")).length;
    return { folder, listed, state: items ? "holds" : "empty", items };
  } catch (e) {
    return { folder, listed, state: (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "blocked", items: 0 };
  }
}

const choiceOf = (tools: string[]): ToolChoice | "custom" =>
  (Object.keys(TOOL_CHOICES) as ToolChoice[]).find((c) => TOOL_CHOICES[c].join("\n") === tools.join("\n")) ?? "custom";

export function setupStatus(): SetupStatus {
  const s = readIndexSettings();
  return {
    done: hasIndexSettings(),
    config: userConfigPath(getConfig().home),
    agents: { chosen: s.agents ?? "all", found: foundAgents(), known: knownAgents() },
    tools: choiceOf(s.tools),
    tool_patterns: s.tools,
    redact_secrets: s.redactSecrets,
    keep_tool_days: s.keepToolDays,
    gpu: s.gpu,
    gpu_above: s.gpuAbove,
    folders: s.folders && s.folders.map((path) => ({ path, found: isFolder(path) })),
    workspace: workspaceStatus(s.folders),
  };
}

export function setupTool(args: SetupAnswers & { folders?: string[] }): object {
  const { folders, ...answers } = args;
  try {
    if (folders !== undefined) throw new Error("folders replaced the whole list and is gone; pass addFolders or removeFolders instead");
    return Object.values(answers).some((v) => v !== undefined)
      ? { ...applySetup(answers), note: onHold(getConfig().dbPath) ? `saved. ${HELD_SWEEP}` : "saved; it applies at the next sweep, and memory_refresh runs one now" }
      : { ...setupStatus(), questions: SETUP_QUESTIONS };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export function applySetup(a: SetupAnswers): SetupStatus {
  const known = knownAgents();
  if (a.agents !== undefined) {
    const bad = a.agents.filter((x) => !known.includes(x));
    if (bad.length) throw new Error(`unknown agent ${bad.join(", ")}; known agents: ${known.join(", ")}`);
    if (!a.agents.length) throw new Error("choose at least one agent");
  }
  if (a.tools !== undefined && !isToolChoice(a.tools)) throw new Error(`tools must be one of ${Object.keys(TOOL_CHOICES).join(", ")}`);
  if (a.keepToolDays != null && !isKeepDays(a.keepToolDays)) throw new Error(`keepToolDays must be a whole number of days from 1 to ${MAX_KEEP_DAYS}, or null to keep tool output forever`);
  if (a.gpu !== undefined && !isGpuMode(a.gpu)) throw new Error(`gpu must be one of ${GPU_MODES.join(", ")}`);
  if (a.gpuAbove !== undefined && !isGpuAbove(a.gpuAbove)) throw new Error("gpuAbove must be a whole number of passages, 0 or more");
  const s = readIndexSettings();
  let folders: string[] | undefined;
  if (a.addFolders !== undefined || a.removeFolders !== undefined || a.workspace !== undefined) {
    const raw = readRawFolders();
    if ("problem" in raw) throw new Error(raw.problem);
    folders = editFolders(raw.list, a.addFolders, a.removeFolders);
    if (a.workspace === true) {
      const at = expandHome(WORKSPACE);
      if (existsSync(at) && !isFolder(at)) throw new Error(`${at} is a file, not a folder; rename it, or answer no`);
      mkdirSync(at, { recursive: true });
      if (!folders.some(isDropIn)) folders.push(WORKSPACE);
    }
    if (a.workspace === false) folders = folders.filter((p) => !isDropIn(p));
  }
  const found = foundAgents();
  const all = !settingFlag("hermesProfileOnly") && a.agents !== undefined && found.length > 0 && found.every((f) => a.agents!.includes(f));
  const agents = a.agents === undefined ? s.agents : all ? null : [...new Set(a.agents)];
  writeIndexSettings({
    agents,
    tools: a.tools !== undefined ? TOOL_CHOICES[a.tools] : s.tools,
    redactSecrets: a.redactSecrets ?? s.redactSecrets,
    keepToolDays: a.keepToolDays !== undefined ? a.keepToolDays : s.keepToolDays,
    gpu: a.gpu ?? s.gpu,
    gpuAbove: a.gpuAbove ?? s.gpuAbove,
    folders: folders ?? null,
  });
  return setupStatus();
}
