import { commandChat, recordTrail } from "./trail.ts";
import { openReadBackend, repeatsBeamTool, repeatsFile, repeatsPoolTool, repeatsMarkTool, repeatsOfferTool, repeatsSaveTool, repeatsTool, savedMoveTool, savedOpenTool, savedRemoveTool, savedTool, searchTool, zoomTool } from "./tools.ts";
import { renderSaved, savedPlaces } from "./saved.ts";
import type { ReadMode, RepeatsArgs, RepeatsMarkArgs, SearchArgs, SearchResult, ZoomArgs, ZoomResult } from "./tools.ts";
import { renderMarked, renderRepeats } from "./repeats.ts";
import { VERDICTS } from "./repeat-marks.ts";
import { openFile } from "./repeat-drafts.ts";
import { ANSWERS, OFFER_KINDS, answerOffer, draftOffer, isMarkKey, type AnswerVerb } from "./repeat-answer.ts";
import { claimCheck } from "./repeat-due.ts";
import { dirname, join, resolve } from "node:path";
import { text as readAll } from "node:stream/consumers";
import { GPU_MODES, MAX_KEEP_DAYS, getConfig, hasIndexSettings, isAbsoluteFolder, isGpuAbove, isGpuMode, isKeepDays, readIndexSettings, readRawFolders, sameFolder } from "./config.ts";
import { projectKey } from "./harnesses.ts";
import type { Plan } from "./remove.ts";
import type { Mark, MarkVerb } from "./mark.ts";
import { SETUP_QUESTIONS, TOOL_CHOICES, WORKSPACE, applySetup, editFolders, foundAgents, isToolChoice, knownAgents, setupStatus, workspaceStatus } from "./setup.ts";
import type { SetupAnswers, SetupStatus } from "./setup.ts";
import { isIndexKey, runConfig } from "./config-cmd.ts";
import { isAddonAgent } from "./addons.ts";
import type { AddonAgent } from "./addons.ts";
import { settingKeys } from "./settings.ts";
import { USAGE, VERSION, SWITCHES, VALUED } from "./usage.ts";
import { BACKUP_DAYS, keptInBackups } from "./backup-days.ts";
import { K_MAX, SOURCES } from "./names.mjs";
import { isChatId, isSessionId } from "./forget-list.mjs";

export { USAGE, VERSION };

export type Cli =
  | { cmd: "search"; args: SearchArgs; json: boolean; mode: ReadMode }
  | { cmd: "zoom"; args: ZoomArgs; json: boolean; mode: ReadMode }
  | { cmd: "repeats"; args: RepeatsArgs; json: boolean; mode: ReadMode }
  | { cmd: "repeats-mark"; args: RepeatsMarkArgs; json: boolean; mode: ReadMode }
  | { cmd: "repeats-start"; json: boolean }
  | { cmd: "repeats-answer"; key: string; verb: AnswerVerb; json: boolean }
  | { cmd: "repeats-beam"; json: boolean; mode: ReadMode }
  | { cmd: "repeats-due"; now: boolean; project: string; json: boolean; mode: ReadMode }
  | { cmd: "repeats-keyed-draft"; key: string; kind: string; name: string; unsure: boolean; newOnly: boolean; json: boolean }
  | { cmd: "repeats-draft"; verb: DraftVerb; id: number; kind: string; name: string; json: boolean; mode: ReadMode }
  | { cmd: "saved"; verb: "list" | "open" | "remove" | "disable" | "enable"; file: string; project: string; yes: boolean; json: boolean; mode: ReadMode }
  | { cmd: "setup"; args: SetupAnswers; json: boolean }
  | { cmd: "config"; words: string[]; json: boolean }
  | { cmd: "folders"; verb: "list" | "add" | "remove"; folder: string; json: boolean }
  | { cmd: "rm"; ids: number[]; yes: boolean; json: boolean; codexIndexOnly?: boolean }
  | { cmd: "forget"; agent: "pi" | "opencode"; chat: string; selection?: boolean; yes: boolean; json: boolean }
  | { cmd: "mark"; mark: Mark; json: boolean }
  | { cmd: "sync"; verb: SyncVerb; arg: string; flags: Record<string, string | true>; json: boolean }
  | { cmd: "backup"; folder: string; verify: boolean; replace: boolean; takeOver: boolean; encrypt?: boolean; off?: boolean }
  | { cmd: "restore"; verb: "from"; folder: string; previous: boolean; at: string | null }
  | { cmd: "restore"; verb: "finish"; withoutFiles: boolean }
  | { cmd: "mcp" }
  | { cmd: "index" }
  | { cmd: "recap" }
  | { cmd: "handles" }
  | { cmd: "compacted" }
  | { cmd: "pane"; port?: number; project?: string; agent?: "claude" | "antigravity" }
  | { cmd: "hooks"; verb: "list" | "add" | "remove" | "sync"; agent: AddonAgent | ""; json: boolean }
  | { cmd: "help" }
  | { cmd: "version" };
export type SyncCli = Extract<Cli, { cmd: "sync" }>;
export type BackupCli = Extract<Cli, { cmd: "backup" }>;
export type RestoreCli = Extract<Cli, { cmd: "restore" }>;
const BACKUP_FLAGS = ["verify", "replace", "take-over", "encrypt"];
const RESTORE_FLAGS = { from: ["previous", "at"], finish: ["without-files"] } as const;
const SYNC_VERBS: Record<string, { needs: string; flags: readonly string[] }> = {
  now: { needs: "", flags: ["json", "repull", "account-token", "token"] },
  status: { needs: "", flags: ["json"] },
  logout: { needs: "", flags: [] },
  serve: { needs: "", flags: ["data", "port", "host", "backup", "json"] },
  login: { needs: "the server's address, e.g. memhole sync login https://sync.example.com", flags: ["token", "name", "replace", "json"] },
  retire: { needs: "a machine's name, e.g. memhole sync retire old-laptop", flags: ["token"] },
  "add-user": { needs: "one name, e.g. memhole sync add-user sam", flags: ["reset", "data", "json"] },
};
type SyncVerb = "now" | "status" | "logout" | "serve" | "login" | "retire" | "add-user";
export type Handlers = { sync?: (cli: SyncCli) => Promise<number>; backup?: (cli: BackupCli) => Promise<number>; restore?: (cli: RestoreCli) => Promise<number> };

const SORTS = ["relevance", "recent", "oldest"] as const;
const MARK_VERBS: MarkVerb[] = ["hide", "unhide", "private", "unprivate"];
const REPEATS_FLAGS = ["after", "all", "json", "private"];
const DRAFT_VERBS = { offer: 3, save: 1, open: 1 } as const;
type DraftVerb = keyof typeof DRAFT_VERBS;

const WINDOW_MAX = 20;

function whole(label: string, raw: string | undefined, min: number, max: number): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${label} needs a whole number from ${min} to ${max}, got ${JSON.stringify(raw)}`);
  return n;
}

const yesNo = (label: string, v: string) => {
  if (v !== "yes" && v !== "no") throw new Error(`${label} must be yes or no, got ${JSON.stringify(v)}`);
  return v === "yes";
};

const toolChoice = (label: string, v: unknown) => {
  if (!isToolChoice(v)) throw new Error(`${label} must be one of ${Object.keys(TOOL_CHOICES).join("|")}`);
  return v;
};

const keepDays = (label: string, v: string) => {
  if (v === "forever") return null;
  if (!/^\d+$/.test(v) || !isKeepDays(Number(v))) throw new Error(`${label} must be a whole number of days from 1 to ${MAX_KEEP_DAYS}, or forever, got ${JSON.stringify(v)}`);
  return Number(v);
};

const gpuMode = (label: string, v: unknown) => {
  if (!isGpuMode(v)) throw new Error(`${label} must be one of ${GPU_MODES.join("|")}`);
  return v;
};

const gpuAbove = (label: string, v: string) => {
  if (!/^\d+$/.test(v) || !isGpuAbove(Number(v))) throw new Error(`${label} must be a whole number of passages, 0 or more, got ${JSON.stringify(v)}`);
  return Number(v);
};

const agentList = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);

const typedFolder = (p: string) => (isAbsoluteFolder(p) ? p : resolve(p));

function setupFlags(flags: Map<string, string | true>): SetupAnswers {
  const args: SetupAnswers = {};
  if (flags.has("agents")) args.agents = agentList(flags.get("agents") as string);
  if (flags.has("tools")) args.tools = toolChoice("--tools", flags.get("tools"));
  if (flags.has("redact-secrets")) args.redactSecrets = yesNo("--redact-secrets", flags.get("redact-secrets") as string);
  if (flags.has("keep-tool-days")) args.keepToolDays = keepDays("--keep-tool-days", flags.get("keep-tool-days") as string);
  if (flags.has("gpu")) args.gpu = gpuMode("--gpu", flags.get("gpu"));
  if (flags.has("gpu-above")) args.gpuAbove = gpuAbove("--gpu-above", flags.get("gpu-above") as string);
  if (flags.has("workspace")) args.workspace = yesNo("--workspace", flags.get("workspace") as string);
  return args;
}

export function parseArgs(argv: string[]): Cli {
  const words: string[] = [];
  const flags = new Map<string, string | true>(), valued: string[] = [];
  let literal = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { literal = true; words.push(...argv.slice(i + 1)); break; }
    if (!a.startsWith("--")) { words.push(a); continue; }
    const eq = a.indexOf("=");
    const name = eq === -1 ? a.slice(2) : a.slice(2, eq);
    if (SWITCHES.includes(name)) { flags.set(name, true); if (eq !== -1) valued.push(name); continue; }
    if (!VALUED.includes(name)) throw new Error(`unknown flag --${name}`);
    const value = eq === -1 ? argv[++i] : a.slice(eq + 1);
    if (value === undefined) throw new Error(`--${name} needs a value`);
    flags.set(name, value);
  }
  if (flags.has("help")) return { cmd: "help" };
  if (flags.has("version")) return { cmd: "version" };
  const json = flags.get("json") === true;
  const mode: ReadMode = { private: flags.get("private") === true };
  if (flags.has("whole")) literal = true;

  if (!literal && words[0] === "zoom" && words.length === 2 && /^\d+$/.test(words[1])) {
    const args: ZoomArgs = { id: Number(words[1]) };
    if (flags.has("before")) args.before = whole("--before", flags.get("before") as string, 0, WINDOW_MAX);
    if (flags.has("after")) args.after = whole("--after", flags.get("after") as string, 0, WINDOW_MAX);
    if (flags.has("public") && mode.private) throw new Error("use either --public or --private");
    return { cmd: "zoom", args, json, mode: flags.has("public") ? { publicOnly: true } : mode };
  }
  if (flags.has("public")) throw new Error("--public applies to zoom");
  if (!literal && words[0] === "zoom" && words.length === 1) throw new Error("zoom needs an id, e.g. memhole zoom 106781");
  if (!literal && words[0] === "repeats" && words.slice(1).every((w) => /^\d+$/.test(w)) && [...flags.keys()].every((f) => REPEATS_FLAGS.includes(f))) {
    const ids = [...new Set(words.slice(1).map(Number))];
    return { cmd: "repeats", args: { ...(ids.length ? { ids } : {}), ...(flags.has("after") ? { after: flags.get("after") as string } : {}), ...(flags.get("all") === true ? { all: true } : {}) }, json, mode };
  }
  if (!literal && words.length === 2 && words[0] === "repeats" && words[1] === "start" && [...flags.keys()].every((f) => f === "json")) {
    return { cmd: "repeats-start", json };
  }
  if (!literal && words[0] === "repeats" && words[1] === "answer" && [...flags.keys()].every((f) => f === "json")) {
    const [key = "", verb = ""] = words.slice(2);
    if (words.length !== 4 || !isMarkKey(key) || !(ANSWERS as readonly string[]).includes(verb)) {
      throw new Error("repeats answer needs a key from the list and save, no or open, e.g. memhole repeats answer 3f754f47a9e11e41 save");
    }
    return { cmd: "repeats-answer", key, verb: verb as AnswerVerb, json };
  }
  if (!literal && words.length === 2 && words[0] === "repeats" && words[1] === "due" && [...flags.keys()].every((f) => ["json", "private", "now", "project"].includes(f))) {
    return { cmd: "repeats-due", now: flags.get("now") === true, project: resolve((flags.get("project") as string | undefined) ?? "."), json, mode };
  }
  if (!literal && words[0] === "repeats" && words[1] === "draft" && [...flags.keys()].every((f) => ["json", "unsure", "new-only"].includes(f))) {
    const [key = "", kind = "", name = ""] = words.slice(2);
    if (words.length !== 5 || !isMarkKey(key) || !(OFFER_KINDS as readonly string[]).includes(kind)) {
      throw new Error("repeats draft needs a key from repeats due, workflow, rule or note, and a name, e.g. memhole repeats draft 3f754f47a9e11e41 rule ask-first < draft.md");
    }
    return { cmd: "repeats-keyed-draft", key, kind, name, unsure: flags.get("unsure") === true, newOnly: flags.get("new-only") === true, json };
  }
  if (!literal && words.length === 2 && words[0] === "repeats" && words[1] === "beam" && [...flags.keys()].every((f) => f === "json" || f === "private")) {
    return { cmd: "repeats-beam", json, mode };
  }
  if (!literal && words[0] === "repeats" && words[1] === "mark" && [...flags.keys()].every((f) => f === "json" || f === "private")) {
    const [id, verdict, ...path] = words.slice(2);
    if (id === undefined) throw new Error("repeats mark needs an id and a verdict, e.g. memhole repeats mark 106781 dismissed");
    if (id === "seen" && verdict === undefined) return { cmd: "repeats-mark", args: { verdict: "seen" }, json, mode };
    const known = verdict === "clear" || (VERDICTS as readonly string[]).includes(verdict);
    if (/^\d+$/.test(id) && known && (verdict === "saved" || !path.length)) {
      return { cmd: "repeats-mark", args: { id: Number(id), verdict: verdict as RepeatsMarkArgs["verdict"], ...(path.length ? { target: resolve(path.join(" ")) } : {}) }, json, mode };
    }
  }
  if (!literal && words[0] === "repeats" && Object.hasOwn(DRAFT_VERBS, words[1] ?? "") && /^\d+$/.test(words[2] ?? "")
    && words.length === 2 + DRAFT_VERBS[words[1] as DraftVerb] && [...flags.keys()].every((f) => f === "json" || f === "private")) {
    return { cmd: "repeats-draft", verb: words[1] as DraftVerb, id: Number(words[2]), kind: words[3] ?? "", name: words[4] ?? "", json, mode };
  }
  if (!literal && words[0] === "saved" && [...flags.keys()].every((f) => ["json", "private", "project", "yes"].includes(f))) {
    const verb = words.length === 1 ? "list" : words[1];
    if ((verb === "list" && !flags.has("yes")) || ((verb === "open" || verb === "remove" || verb === "disable" || verb === "enable") && words.length > 2)) {
      return { cmd: "saved", verb, file: verb === "list" ? "" : resolve(words.slice(2).join(" ")), project: resolve((flags.get("project") as string | undefined) ?? "."), yes: flags.get("yes") === true, json, mode };
    }
  }
  if (!literal && words.length === 1 && words[0] === "mcp" && flags.size === 0) return { cmd: "mcp" };
  if (!literal && words.length === 1 && words[0] === "index" && flags.size === 0) return { cmd: "index" };
  if (!literal && words.length === 1 && words[0] === "recap" && flags.size === 0) return { cmd: "recap" };
  if (!literal && words.length === 1 && words[0] === "handles" && flags.size === 0) return { cmd: "handles" };
  if (!literal && words.length === 1 && words[0] === "compacted" && flags.size === 0) return { cmd: "compacted" };
  if (!literal && words.length === 1 && words[0] === "pane" && [...flags.keys()].every((f) => ["port", "project", "agent"].includes(f))) {
    const port = flags.has("port") ? Number(flags.get("port")) : undefined;
    if (port !== undefined && !(Number.isInteger(port) && port >= 0 && port < 65536)) throw new Error("pane needs --port to be a port number, e.g. memhole pane --port 4777");
    const project = flags.get("project"), agent = flags.get("agent");
    if (agent !== undefined && agent !== "claude" && agent !== "antigravity") throw new Error("pane needs --agent to be claude or antigravity");
    return { cmd: "pane", ...(port === undefined ? {} : { port }), ...(typeof project === "string" ? { project: resolve(project) } : {}), ...(agent ? { agent } : {}) };
  }
  if (!literal && words[0] === "hooks" && words.length === 1) return { cmd: "hooks", verb: "list", agent: "", json };
  if (!literal && words[0] === "hooks" && words[1] === "sync") {
    if (words.length !== 2) throw new Error("hooks sync takes no arguments, e.g. memhole hooks sync");
    const bad = [...flags.keys()].filter((f) => f !== "json");
    if (bad.length) throw new Error(`hooks sync does not accept --${bad[0]}`);
    return { cmd: "hooks", verb: "sync", agent: "", json };
  }
  if (!literal && words[0] === "hooks" && (words[1] === "add" || words[1] === "remove")) {
    const agent = words[2] ?? "";
    if (words.length !== 3 || !isAddonAgent(agent)) {
      throw new Error(`hooks ${words[1]} takes pi, opencode or antigravity, e.g. memhole hooks ${words[1]} pi; Claude Code and Codex get theirs from the memhole plugin`);
    }
    return { cmd: "hooks", verb: words[1] as "add" | "remove", agent, json };
  }
  if (!literal && words[0] === "setup" && words.length === 1) return { cmd: "setup", args: setupFlags(flags), json };
  if (!literal && words[0] === "folders" && words.length === 1) return { cmd: "folders", verb: "list", folder: "", json };
  if (!literal && words[0] === "folders" && (words[1] === "add" || words[1] === "remove")) {
    const folder = words.slice(2).join(" ").trim();
    if (!folder) throw new Error(`folders ${words[1]} needs a folder, e.g. memhole folders ${words[1]} "~/Documents/Obsidian Vault"`);
    return { cmd: "folders", verb: words[1] as "add" | "remove", folder, json };
  }
  if (!literal && words[0] === "forget" && words.length === 3 && (words[1] === "pi" || words[1] === "opencode") &&
    [...flags.keys()].every((f) => f === "yes" || f === "json" || f === "selection")) {
    if (!(words[1] === "pi" ? isSessionId : isChatId)(words[2])) throw new Error(`forget needs the ${words[1]} chat's id, e.g. memhole forget ${words[1]} ${words[1] === "pi" ? "01a28bed-633e-75b8-9b62-99cc138aa84d" : "ses_d740aca3bffe6mZ1lV0g8dJ2kQ"}; to search for these words, put -- before them`);
    return { cmd: "forget", agent: words[1], chat: words[2], ...(flags.has("selection") ? { selection: true } : {}), yes: flags.get("yes") === true, json };
  }
  if (!literal && words[0] === "rm" && words.length > 1 && words.slice(1).every((w) => /^\d+$/.test(w))) {
    return { cmd: "rm", ids: [...new Set(words.slice(1).map(Number))], yes: flags.get("yes") === true, json,
      ...(flags.get("codex-index-only") === true ? {codexIndexOnly:true} : {}) };
  }
  if (!literal && words[0] === "rm" && words.length === 1) throw new Error("rm needs one or more ids, e.g. memhole rm 106781 106782");
  if (!literal && MARK_VERBS.includes(words[0] as MarkVerb)) {
    const verb = words[0] as MarkVerb, rest = words.slice(1), session = flags.get("session") === true;
    if (rest.length === 0 || rest.every((w) => /^\d+$/.test(w))) {
      return { cmd: "mark", mark: { verb, ids: [...new Set(rest.map(Number))], session }, json };
    }
    if ((verb === "private" || verb === "unprivate") && rest.length === 1 && !session) {
      return { cmd: "mark", mark: { verb, ids: [], session, folder: rest[0] }, json };
    }
  }
  if (!literal && words[0] === "sync") {
    const verb = words.length === 1 ? "now" : words[1];
    const spec = Object.hasOwn(SYNC_VERBS, verb) ? SYNC_VERBS[verb] : null;
    if (spec && [...flags.keys()].every((f) => spec.flags.includes(f))) {
      const want = spec.needs ? 3 : Math.min(words.length, 2);
      if (words.length === want) return { cmd: "sync", verb: verb as SyncVerb, arg: spec.needs ? words[2] : "", flags: Object.fromEntries(flags), json };
      if (spec.needs && words.length === 2) throw new Error(`sync ${verb} needs ${spec.needs}`);
    }
  }
  if (!literal && words[0] === "backup" && (words.length === 1 || words[1] === "to" || (words[1] === "off" && words.length === 2)) && [...flags.keys()].every((f) => BACKUP_FLAGS.includes(f))) {
    if (words[1] === "off") { if (flags.size) throw new Error(`--${[...flags.keys()][0]} does not go with memhole backup off`); return { cmd: "backup", folder: "", verify: false, replace: false, takeOver: false, off: true }; }
    const folder = words.slice(2).join(" ");
    if (words.length > 1 && !folder.trim()) throw new Error('backup needs a folder, e.g. memhole backup to "~/Google Drive"');
    if (valued.length) throw new Error(`--${valued[0]} takes no value`);
    return { cmd: "backup", folder, verify: flags.has("verify"), replace: flags.has("replace"), takeOver: flags.has("take-over"), encrypt: flags.has("encrypt") };
  }
  if (!literal && words[0] === "restore" && (words.length === 1 || (words[1] === "from" && words.length <= 3) || (words[1] === "finish" && words.length === 2)) && [...flags.keys()].every((f) => Object.values<readonly string[]>(RESTORE_FLAGS).flat().includes(f))) {
    const verb = words[1] === "finish" ? "finish" : "from", folder = words[2] ?? "";
    if (verb === "from" && (!folder.trim() || folder.startsWith("-"))) throw new Error('restore needs a folder, e.g. memhole restore from "~/Google Drive"');
    if (valued.length) throw new Error(`--${valued[0]} takes no value`);
    const other = RESTORE_FLAGS[verb === "from" ? "finish" : "from"].find((f) => flags.has(f));
    if (other) throw new Error(`--${other} goes with memhole restore ${verb === "from" ? "finish" : "from <folder>"}`);
    const at = flags.has("at") ? String(flags.get("at")) : null;
    if (at !== null && at !== "list" && !(/^\d{4}-\d{2}-\d{2}$/.test(at) && !Number.isNaN(Date.parse(at)))) throw new Error("--at takes a day such as 2026-12-29, or list");
    if (at !== null && flags.has("previous")) throw new Error("--at names the backup itself, so --previous does not go with it");
    return verb === "from" ? { cmd: "restore", verb, folder, previous: flags.has("previous"), at } : { cmd: "restore", verb, withoutFiles: flags.has("without-files") };
  }
  if (!literal && words[0] === "config" && (words.length === 1 || (words.length <= 3 && (settingKeys().includes(words[1]) || isIndexKey(words[1]))))) {
    return { cmd: "config", words: words.slice(1), json };
  }

  if (flags.has("token") || flags.has("account-token")) throw new Error("--token and --account-token go with memhole sync, sync login or sync retire; see memhole --help");
  const query = words.join(" ").trim();
  if (!query) throw new Error("the query is empty");
  const args: SearchArgs = { query };
  if (flags.has("k")) args.k = whole("--k", flags.get("k") as string, 1, K_MAX);
  if (flags.has("project")) args.project = flags.get("project") as string;
  if (flags.has("agent")) args.agent = flags.get("agent") as string;
  if (flags.has("source")) {
    const s = flags.get("source") as string;
    if (!(SOURCES as readonly string[]).includes(s)) throw new Error(`--source must be one of ${SOURCES.join("|")}`);
    args.source = s as SearchArgs["source"];
  }
  if (flags.has("since")) args.since = flags.get("since") as string;
  if (flags.has("until")) args.until = flags.get("until") as string;
  if (flags.has("sort")) {
    const s = flags.get("sort") as string;
    if (!(SORTS as readonly string[]).includes(s)) throw new Error(`--sort must be one of ${SORTS.join("|")}`);
    args.sort = s as SearchArgs["sort"];
  }
  if (flags.get("no-rerank") === true) args.rerank = false;
  if (flags.has("deep") && flags.has("whole")) throw new Error("choose --deep or --whole");
  args.depth = flags.has("whole") ? "whole" : flags.get("deep") === true ? "deep" : "normal";
  return { cmd: "search", args, json, mode };
}

const quote = (text: string) => text.split("\n").map((l) => `> ${l}`).join("\n");

export function renderSearch(query: string, res: SearchResult): string {
  if ("error" in res) {
    return `error: ${res.error}\nknown values: ${res.known_keys.join(", ") || "(none)"}\n${res.hint}`;
  }
  if ("whole" in res) {
    const lines = [`# memhole: ${query}`, `${res.results.length} whole message(s)`];
    if (res.note) lines.push(res.note);
    for (const h of res.results) {
      lines.push("", `## Chat ${h.chat}, id ${h.id}, ${h.ts ?? "undated"}, ${h.role}, ${h.agent}${h.machine ? `, from ${h.machine}` : ""}`, h.path, quote(h.text));
    }
    if (res.omitted.length) lines.push("Too large to fit. Use memhole zoom on these ids", res.omitted.join(", "));
    return lines.join("\n");
  }
  const deep = !("length" in res);
  const hits = deep ? res.results : res;
  const out: string[] = [`# memhole: ${query}`, "", `${hits.length} ${hits[0] && "exchanges" in hits[0] ? "chat(s)" : "hit(s)"}${deep ? ", deep pass" : ""}`, ""];
  hits.forEach((h, i) => {
    if ("exchanges" in h) {
      out.push(`## ${i + 1}. ${h.source} · ${h.agent} · ${h.project}${h.machine ? ` · from ${h.machine}` : ""}`, `path: ${h.path}`, "");
      for (const x of h.exchanges) {
        for (const [id, role, text, own] of x.turns) out.push(`id ${id} · ${role} · ${own ?? x.ts ?? "no date"}`, "", quote(text), "");
        if (x.identifiers) out.push(`identifiers: ${x.identifiers.join(", ")}`, "");
      }
      return;
    }
    out.push(`## ${i + 1}. id ${h.id} · ${h.source} · ${h.agent} · ${h.project} · ${h.role ?? "note"} · ${h.ts ?? "no date"}${h.machine ? ` · from ${h.machine}` : ""}`);
    out.push(`path: ${h.path}`);
    if (h.identifiers.length) out.push(`identifiers: ${h.identifiers.join(", ")}`);
    out.push("", quote(h.text), "");
  });
  if (deep) out.push(res.keep_going, "");
  if (hits.length) out.push("Next: `memhole zoom <id>` prints a hit in full with the turns around it.");
  return out.join("\n");
}

export function renderZoom(id: number, res: ZoomResult): string {
  if ("error" in res) return `error: ${res.error}`;
  const out: string[] = [`# memhole zoom ${id}`, "", res.hint, ""];
  for (const t of res.turns) {
    const mark = t.target ? ">> " : "";
    out.push(`## ${mark}id ${t.id} · ${t.role ?? "note"} · ${t.ts ?? "no date"}${t.truncated ? " · truncated" : ""}`);
    out.push("", t.text, "");
  }
  return out.join("\n");
}

const dropInState = (w: SetupStatus["workspace"]) =>
  w.listed ? (w.state === "missing" ? "indexed, but the folder is missing; --workspace yes makes it again" : "indexed")
    : w.state === "holds" ? `not indexed; it already holds ${w.items} item(s)` : w.state === "blocked" ? "not indexed; it is a file, or a folder that cannot be read" : "not indexed";

const footerHint = "Look for mem ✓ in your footer after each reply. When you see it, you're safe to /clear or close the terminal."
const openCodeNote = " OpenCode shows the footer in V2."

export function renderSetup(s: SetupStatus, saved = false): string {
  const selected = s.agents.chosen === "all" ? s.agents.found : s.agents.chosen
  const hasFooter = selected.some(agent => agent === "claude" || agent === "codex" || isAddonAgent(agent))
  const agents = s.agents.chosen === "all" ? `all (${s.agents.known.join(", ")})` : s.agents.chosen.join(", ");
  return [
    "# memhole setup",
    "",
    ...(saved ? ["Saved. Your settings apply the next time memhole indexes." + (selected.includes("opencode") ? openCodeNote : ""), ""] : []),
    `setup: ${s.done ? "done" : "not done yet"} (${s.config})`,
    `agents indexed: ${agents}; sessions found for: ${s.agents.found.join(", ") || "none"}`,
    `tool output searchable: ${s.tools}${s.tools === "custom" ? ` (${s.tool_patterns.join(", ")})` : ""}`,
    `secrets blanked in tool output: ${s.redact_secrets ? "yes" : "no"}`,
    `tool output that is not searchable kept: ${s.keep_tool_days ? `${s.keep_tool_days} days` : "forever"}`,
    `GPU for indexing: ${s.gpu}${s.gpu === "auto" ? ` (the first index, and any job of more than ${s.gpu_above.toLocaleString("en-US")} passages; change it with \`memhole setup --gpu-above N\`)` : ""}`,
    `drop-in folder: ${s.workspace.folder} (${dropInState(s.workspace)}); change it with \`memhole setup --workspace yes|no\``,
    `notes folders indexed: ${s.folders === null ? "unreadable (index.folders in config.json is not a list of folder paths)" : s.folders.map((f) => (f.found ? f.path : `${f.path} (missing)`)).join("; ") || "none"}; change them with \`memhole folders add|remove <folder>\``,
    ...(s.done ? [] : ["", "Answer in a terminal with `memhole setup`, or pass --agents, --tools, --redact-secrets, --keep-tool-days, --gpu, --gpu-above and --workspace."]),
    ...(saved && hasFooter ? [footerHint] : []),
  ].join("\n");
}

export type FolderRow = { path: string; found: boolean; notes: number | null };

export function folderRows(listed: { path: string; found: boolean }[], be: { memCountUnder(agent: string, project: string, prefix: string): number } | null): FolderRow[] {
  return listed.map((f) => ({ ...f, notes: be ? be.memCountUnder("notes", projectKey(f.path), f.path.replace(/\\/g, "/").replace(/\/+$/, "") + "/") : null }));
}

export function renderFolders(rows: FolderRow[] | null, done = "", countError = ""): string {
  const count = (f: FolderRow) => (f.notes === null ? "" : f.found ? ` · ${f.notes} note(s) in the index` : `; its ${f.notes} note(s) stay until it is back or removed`);
  const lines = rows === null
    ? ["index.folders in config.json is not a list of folder paths; fix it by hand."]
    : rows.length
      ? rows.map((f) => `${f.path}${sameFolder(f.path, WORKSPACE) ? " (drop-in folder)" : ""}${f.found ? "" : " · missing"}${count(f)}`)
      : ['none yet. Add one with: memhole folders add "<folder>"'];
  return ["# memhole folders", "", ...(done ? [done, ""] : []), ...lines, ...(countError ? ["", `(no note counts: ${countError})`] : [])].join("\n");
}

async function runFolders(cli: Extract<Cli, { cmd: "folders" }>): Promise<number> {
  let done = "";
  if (cli.verb === "add") {
    const folder = typedFolder(cli.folder);
    applySetup({ addFolders: [folder] });
    const { HELD_SWEEP, onHold } = await import("./restore-hold.ts");
    done = `Added ${folder}. ${onHold(getConfig().dbPath) ? HELD_SWEEP : "Its notes become searchable at the next sweep: the next session close, or memory_refresh now."}`;
  } else if (cli.verb === "remove") {
    applySetup({ removeFolders: [cli.folder] });
    done = `Removed ${cli.folder}. Its notes leave the search at the next sweep; its files are not touched.`;
  }
  const listed = setupStatus().folders;
  let rows: FolderRow[] | null = null, countError = "";
  if (listed) {
    try {
      const be = openReadBackend();
      try { rows = folderRows(listed, be); } finally { be.close(); }
    } catch (e) {
      rows = folderRows(listed, null);
      countError = (e as Error).message;
    }
  }
  await emit(cli.json ? JSON.stringify({ folders: rows, ...(done ? { done } : {}), ...(countError ? { countError } : {}) }, null, 2) : renderFolders(rows, done, countError));
  return 0;
}

async function runRecap(): Promise<number> {
  const { existsSync, readFileSync } = await import("node:fs");
  let hook: any = null;
  if (!process.stdin.isTTY) { try { hook = JSON.parse(readFileSync(0, "utf8")); } catch {} }
  const cwd = typeof hook?.cwd === "string" ? hook.cwd : process.cwd();
  const session = String(hook?.conversationId ?? hook?.session_id ?? "");
  const { getConfig } = await import("./config.ts");
  const { dbPath } = getConfig();
  if (!existsSync(dbPath)) return 0;
  const { default: Database } = await import("better-sqlite3");
  const sqliteVec = await import("sqlite-vec");
  const { SqliteBackend } = await import("./backend.ts");
  const { currentGate } = await import("./visibility.ts");
  const { sessionRecap } = await import("./session-recap.ts");
  const db = new Database(dbPath, { readonly: true });
  sqliteVec.load(db);
  const be = new SqliteBackend(db);
  try {
    const gate = currentGate(be, false, cwd);
    const lines = gate ? sessionRecap(db, be, gate, cwd, session, "memhole", process.stdin.isTTY || undefined) : [];
    if (lines.length) await emit(["memhole recap", ...lines].join("\n"));
  } finally { be.close(); }
  return 0;
}

async function runHandles(): Promise<number> {
  const { readFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const { handles } = await import("./mem-handles.ts");
  const { TRAIL_CHAT } = await import("./trail.ts");
  let hook: any = null;
  if (!process.stdin.isTTY) { try { hook = JSON.parse(readFileSync(0, "utf8")); } catch {} }
  const found = handles(String(hook?.lastUserInput ?? hook?.prompt ?? ""));
  if (!found.length) return 0;
  const chat = String(hook?.conversationId ?? hook?.session_id ?? "");
  const blocks = found.map((h) => {
    const args = h.kind === "zoom" ? ["zoom", h.id] : ["--k", "5", "--", h.query];
    const typed = h.kind === "zoom" ? `@mem:${h.id}` : `@mem:"${h.query}"`;
    const r = spawnSync(process.execPath, [...process.execArgv, process.argv[1], ...args], {
      encoding: "utf8", timeout: 25_000, windowsHide: true, env: { ...process.env, ...(chat ? { [TRAIL_CHAT]: chat } : {}) },
    });
    if (r.status === 0) return `mem: the person typed ${typed}; memhole returned:

${r.stdout.trim()}`;
    return `mem: ${typed} did not resolve: ${String(r.stderr ?? "").trim().split("\n").at(-1) || (r.error ? r.error.message : `exit ${r.status}`)}`;
  });
  await emit(["memhole handles", ...blocks].join("\n\n"));
  return 0;
}

async function runCompacted(): Promise<number> {
  const { readFileSync } = await import("node:fs");
  const { getConfig } = await import("./config.ts");
  const { agyDroppedSearches, render } = await import("./compact-list.mjs");
  let hook: any = null;
  if (!process.stdin.isTTY) { try { hook = JSON.parse(readFileSync(0, "utf8")); } catch {} }
  const chat = String(hook?.conversationId ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(chat)) return 0;
  let text = "";
  try { text = readFileSync(join(getConfig().antigravityHome, "brain", chat, ".system_generated", "logs", "transcript_full.jsonl"), "utf8"); } catch { return 0; }
  const rows: unknown[] = [];
  for (const line of text.split("\n")) { try { rows.push(JSON.parse(line)); } catch {  } }
  const context = render(agyDroppedSearches(rows));
  if (context) await emit(["memhole compacted", context].join("\n"));
  return 0;
}

async function runPane(cli: Extract<Cli, { cmd: "pane" }>): Promise<number> {
  const { getConfig } = await import("./config.ts");
  const [{ agyProject, startPane }, { randomUUID }, { openUrl }] = await Promise.all([import("./agy-pane.ts"), import("node:crypto"), import("./repeat-drafts.ts")]);
  const env = process.env.ANTIGRAVITY_SIDECAR_WEB_PORT;
  const agent = cli.agent ?? (env || process.env.MEMHOLE_SAVE_FOR === "antigravity" ? "antigravity" : "claude");
  process.env.MEMHOLE_SAVE_FOR = agent;
  const port = env ? Number(env) : cli.port ?? 0;
  const project = cli.project ?? (agent === "antigravity" ? agyProject(getConfig().antigravityHome, process.env.ANTIGRAVITY_CONVERSATION_ID) : undefined) ?? process.cwd();
  const server = await startPane({ port, project, agent, token: process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN ?? randomUUID() });
  const at = server.address();
  const url = `http://127.0.0.1:${typeof at === "object" && at ? at.port : port}/`;
  await emit(`memhole pane: ${url} for ${project}`);
  if (!env) openUrl(url);
  await new Promise(() => {});
  return 0;
}

async function runHooks(cli: Extract<Cli, { cmd: "hooks" }>): Promise<number> {
  const { ADDONS, addAddon, addonPath, addonState, agyStatusLineCommand, lastAgyStatusLineResult, removeAddon, syncAddons } = await import("./addons.ts");
  const restart = (agent: AddonAgent) => (agent === "pi" ? "Restart pi, or run /reload in it" : agent === "opencode" ? "Restart opencode" : "Start a new agy chat");
  if (cli.verb === "sync") {
    const res = syncAddons();
    if (cli.json) {
      await emit(JSON.stringify(res));
      return res.failed.length ? 1 : 0;
    }
    const slNote = (s?: string) => (s === "invalid-json" ? " (statusLine skipped: invalid settings.json)" : "");
    const lines: string[] = [];
    for (const r of res.updated) lines.push(`${r.agent.padEnd(13)}updated  ${r.file}${slNote(r.statusLine)}`);
    for (const r of res.current) lines.push(`${r.agent.padEnd(13)}current  ${r.file}${slNote(r.statusLine)}`);
    for (const r of res.skipped) lines.push(`${r.agent.padEnd(13)}skipped (${r.reason})  ${r.file}`);
    for (const r of res.failed) lines.push(`${r.agent.padEnd(13)}failed: ${r.error}  ${r.file}`);
    if (res.updated.length) {
      lines.push("", res.updated.map((r) => `${restart(r.agent)} to load the updated ${r.agent} add-on.`).join(" "));
    }
    lines.push("", "Claude Code and Codex update through their memhole plugins.");
    await emit(lines.join("\n"));
    return res.failed.length ? 1 : 0;
  }
  if (cli.verb === "add") {
    const file = addAddon(cli.agent as AddonAgent);
    const statusLine = cli.agent === "antigravity" ? lastAgyStatusLineResult() : undefined;
    const cmd = cli.agent === "antigravity" ? agyStatusLineCommand() : "";
    const statusNote = statusLine === "wired" || statusLine === "updated"
      ? "\nStatus line: enabled in agy settings.json (stacked below the default bar)."
      : statusLine === "unchanged"
        ? "\nStatus line: already configured in agy settings.json."
      : statusLine === "custom"
        ? `\nStatus line: left your custom statusLine untouched. Run \`${cmd}\` from your script to add memhole's tick.`
        : statusLine === "invalid-json"
          ? `\nStatus line: skipped because agy settings.json is not valid JSON. Fix it or run /statusline ${cmd}.`
          : statusLine === "unwritable"
            ? `\nStatus line: could not write agy settings.json. Run /statusline ${cmd} inside agy to enable it.`
            : "";
    const hasFooter = cli.agent !== "antigravity" || statusLine === "wired" || statusLine === "updated" || statusLine === "unchanged"
    await emit(cli.json ? JSON.stringify({ agent: cli.agent, file, state: "on", ...(statusLine ? { statusLine } : {}) })
      : [
          `${cli.agent} now indexes and syncs after every reply. ${restart(cli.agent as AddonAgent)} to load it.` + (cli.agent === "opencode" ? openCodeNote : ""),
          file + statusNote,
          ...(hasFooter ? [footerHint] : []),
        ].join("\n"))
    return 0;
  }
  if (cli.verb === "remove") {
    const removed = removeAddon(cli.agent as AddonAgent);
    const file = addonPath(cli.agent as AddonAgent);
    const statusLine = cli.agent === "antigravity" ? lastAgyStatusLineResult() : undefined;
    const statusWarn = statusLine === "invalid-json" || statusLine === "unwritable"
      ? "\nStatus line: could not update agy settings.json. Run /statusline delete inside agy to clear it."
      : "";
    await emit(cli.json ? JSON.stringify({ agent: cli.agent, file, state: "off", removed, ...(statusLine ? { statusLine } : {}) })
      : removed ? `Removed ${file}. ${restart(cli.agent as AddonAgent)} to unload it.${statusWarn}` : `${cli.agent} has no memhole add-on at ${file}${statusWarn}`);
    return 0;
  }
  const rows = (Object.keys(ADDONS) as AddonAgent[]).map((agent) => ({ agent, state: addonState(agent), file: addonPath(agent) }));
  const said = { on: "on", off: "off", other: "off, and a file memhole did not write holds the name" };
  await emit(cli.json ? JSON.stringify(rows)
    : [...rows.map((r) => `${r.agent.padEnd(9)}${said[r.state]}  ${r.file}`), "", "Claude Code and Codex index after every reply through the memhole plugin."].join("\n"));
  return 0;
}

export function renderRemovePlan(plan: Plan, held = false): string {
  const out: string[] = [`# memhole rm`, ""];
  for (const p of plan.remove) {
    out.push(`- id ${p.id} · ${p.role ?? "note"} · ${p.ts ?? "no date"}${p.preview ? `: ${p.preview}` : ""}`);
    const waits = p.waits ?? [];
    if (p.indexOnly) out.push(`  its session file keeps its copy; the turn leaves this index and is sent to peers ${held ? "once the hold after a restore has ended" : "when sync is configured"}`);
    if (!p.indexOnly && p.files.length) out.push(`  text replaced in ${p.files.length} file(s): ${p.files.join(", ")}`);
    if (waits.length) out.push(`  a chat still writes to ${waits.join(", ")}; the turn leaves search now, and its text there ${held ? "stays while the index is on hold after a restore" : "is replaced when that chat closes"}`);
    if (!p.indexOnly && !p.files.length && !waits.length) out.push("  no session file here holds it, so only the index row goes");
  }
  for (const r of plan.refused) out.push(`- id ${r.id} refused: ${r.reason}`);
  return out.join("\n");
}

async function confirm(question: string): Promise<boolean> {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim() === "yes"; } finally { rl.close(); }
}

async function runRemove(cli: Extract<Cli, { cmd: "rm" }>): Promise<number> {
  const [{ makeBackend }, { acquireIngestLock }, { planRemoval, removeTurns }] =
    await Promise.all([import("./backend.ts"), import("./ingest.ts"), import("./remove.ts")]);
  const cfg = getConfig();
  const release = acquireIngestLock(cfg.dbPath);
  const be = makeBackend();
  try {
    const found = await planRemoval(be, cli.ids, { projectsDir: cfg.projectsDir, redactSecrets: readIndexSettings().redactSecrets, syncing: be.syncMeta("sync_machine") !== null, codexIndexOnly:cli.codexIndexOnly });
    const plan = process.stdout.isTTY ? found : { ...found, remove: found.remove.map((p) => ({ ...p, preview: "" })) };
    const { HELD_SCRUB, onHold } = await import("./restore-hold.ts");
    const onhold = onHold(cfg.dbPath);
    if (!cli.json) await emit(renderRemovePlan(plan, onhold));
    if (!plan.remove.length) {
      if (cli.json) await emit(JSON.stringify({ ...plan, removed: [] }, null, 2));
      return 1;
    }
    if (!cli.yes) {
      if (!process.stdin.isTTY) { process.stderr.write("memhole: rm deletes for good; pass --yes to confirm\n"); return 1; }
      if (!(await confirm(`\nType yes to delete ${plan.remove.length} turn(s) for good: `))) { await emit("Nothing removed."); return 1; }
    }
    const kept = keptInBackups(cfg.dbPath);
    const { saved, logStays, keywordsStay, historyStays, ...res } = await removeTurns(be, plan, dirname(cfg.dbPath), dirname(cfg.projectsDir));
    const yours = saved.map((f) => `\nA removed turn led a repeats group that was saved to ${f}. That file is outside the index and yours to delete.`).join("");
    const log = (logStays ? "\nAnother program was reading the index, so its write log keeps the removed text until its next checkpoint." : "") +
      (keywordsStay ? `\nThe keyword tables were not rewritten (${keywordsStay}), so they keep the removed words until a later merge.` : "") +
      (historyStays ? "\nClaude Code's list of typed prompts (history.jsonl) could not be rewritten, so it keeps the removed ones." : "") +
      (res.removed.length && kept ? `\n${kept}` : "");
    const held = onhold && res.waiting.length ? HELD_SCRUB : "";
    const later = res.waiting.length ? `\n${res.waiting.length} session file(s) keep the text${held ? "" : " until the chat that writes to each one closes"}: ${res.waiting.join(", ")}` : "";
    await emit(cli.json ? JSON.stringify({ ...plan, ...res, saved_files: saved, log_keeps_text: logStays, keywords_keep_words: keywordsStay, history_keeps_prompts: historyStays, ...(res.removed.length && kept ? { backups_keep_text_days: BACKUP_DAYS } : {}), ...(held ? { restore_hold: held } : {}) }, null, 2) : `\nRemoved ${res.removed.length} turn(s); rewrote ${res.files.length} session file(s); deleted ${res.outputs.length} saved tool output(s).${later}${log}${yours}${held && `\n${held}`}`);
    return plan.refused.length ? 1 : 0;
  } finally {
    be.close();
    release();
  }
}

export async function askSetup(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Promise<SetupAnswers> {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input, output });
  let closed = false;
  const ended = new Promise<never>((_, reject) => rl.once("close", () => {
    closed = true;
    reject(new Error("setup stopped: the input ended before every question was answered"));
  }));
  ended.catch(() => {});
  const early: string[] = [];
  rl.on("line", (line) => early.push(line));
  const q = SETUP_QUESTIONS;
  const found = foundAgents();
  const known = knownAgents();
  const options = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `  ${k}: ${v}`).join("\n");
  const ask = async <T>(prompt: string, fallback: string, parse: (s: string) => T): Promise<T> => {
    for (;;) {
      try {
        const line = early.length ? early.shift()! : await Promise.race([rl.question(prompt), ended]);
        return parse(line.trim() || fallback);
      } catch (e) {
        if (closed) throw e;
        output.write(`${(e as Error).message}\n`);
      }
    }
  };
  const agentAnswer = (s: string) => {
    const list = agentList(s);
    const bad = list.filter((a) => !known.includes(a));
    if (bad.length) throw new Error(`unknown agent ${bad.join(", ")}; known agents: ${known.join(", ")}`);
    return list;
  };
  try {
    const agents = await ask(`${q.agents}\n  found: ${found.join(", ") || "none"}\nagents, comma separated [${found.join(",")}]: `, found.join(","), agentAnswer);
    const tools = await ask(`\n${q.tools.question}\n${options(q.tools.options)}\ntools [none]: `, "none", (s) => toolChoice("tools", s));
    const redactSecrets = await ask(`\n${q.redactSecrets.question}\n${options(q.redactSecrets.options)}\nredact secrets [no]: `, "no", (s) => yesNo("redact secrets", s));
    const keepToolDays = await ask(`\n${q.keepToolDays.question}\n${options(q.keepToolDays.options)}\nkeep tool output, days or forever [forever]: `, "forever", (s) => keepDays("keep tool output", s));
    const gpu = await ask(`\n${q.gpu.question}\n${options(q.gpu.options)}\ngpu [auto]: `, "auto", (s) => gpuMode("gpu", s));
    const raw = readRawFolders();
    const addFolders: string[] = [];
    let workspace: boolean | undefined;
    if ("problem" in raw) output.write(`\n${raw.problem}.\n`);
    else {
      const ws = workspaceStatus();
      if (ws.listed && ws.state !== "missing") output.write(`\ndrop-in folder: ${ws.folder} is indexed; turn it off with memhole setup --workspace no\n`);
      else {
        const fresh = ws.state === "missing" || ws.state === "empty";
        const wsDefault = ws.listed || (!hasIndexSettings() && fresh) ? "yes" : "no";
        const note = ws.listed ? `\n  ${ws.folder} is listed but missing; yes makes it again`
          : ws.state === "holds" ? `\n  ${ws.folder} already holds ${ws.items} item(s)`
            : ws.state === "blocked" ? `\n  ${ws.folder} is a file, or a folder that cannot be read` : "";
        const wsAnswer = await ask(`\n${q.workspace.question}\n${options(q.workspace.options)}${note}\ndrop-in folder ${WORKSPACE} [${wsDefault}]: `, wsDefault, (s) => yesNo("drop-in folder", s));
        if (wsAnswer !== ws.listed || (wsAnswer && ws.state === "missing")) workspace = wsAnswer;
      }
      const saved = raw.list;
      output.write(`\n${q.folders.question}\n${options(q.folders.options)}\n  listed now: ${saved.join("; ") || "none"}\n  to take one off: memhole folders remove <folder>\n`);
      for (;;) {
        const one = await ask("add a notes folder [Enter to go on]: ", "", (s) => (s ? editFolders([...saved, ...addFolders], [typedFolder(s)]).at(-1)! : null));
        if (one === null) break;
        addFolders.push(one);
      }
    }
    return { tools, redactSecrets, keepToolDays, gpu, ...(workspace !== undefined ? { workspace } : {}), ...(addFolders.length ? { addFolders } : {}), ...(agents.length ? { agents } : {}) };
  } finally {
    rl.close();
  }
}

const emit = (s: string) => new Promise<void>((resolve) => process.stdout.write(s + "\n", () => resolve()));

async function runDue(cli: Extract<Cli, { cmd: "repeats-due" }>): Promise<number> {
  let due: ReturnType<typeof claimCheck>;
  try { due = claimCheck(cli.now); } catch (e) {
    await emit(cli.json ? JSON.stringify({ error: (e as Error).message }, null, 2) : `error: ${(e as Error).message}`);
    return 1;
  }
  const { claimed, before, ...stands } = due;
  let pool: Awaited<ReturnType<typeof repeatsPoolTool>> | undefined;
  if (claimed) {
    const backend = openReadBackend();
    try { pool = await repeatsPoolTool(backend, before, cli.mode, savedPlaces(cli.project)); } finally { backend.close(); }
  }
  const res = pool && "error" in pool ? pool : { ...stands, ...(pool ?? {}) };
  if (cli.json) await emit(JSON.stringify(res, null, 2));
  else if ("error" in res) await emit(`error: ${res.error}`);
  else await emit([
    `offers answered: ${res.saved} saved, ${res.dismissed} dismissed${res.streak ? `, the last ${res.streak} of them No` : ""}`,
    res.waiting.length ? `waiting for your answer: ${res.waiting.map((w) => `${w.kind} ${w.name} (${w.key})`).join(", ")}` : res.next ? `next offer from ${res.next.slice(0, 10)}` : "an offer may come now",
    ...(pool && !("error" in pool) ? [`${pool.candidates.length} new repeat(s) to pick from, ${pool.have.length} skill(s) and rule(s) the agent has`] : []),
  ].join("\n"));
  return "error" in res ? 1 : 0;
}

export async function main(handlers: Handlers = {}): Promise<number | null> {
  let cli: Cli;
  try {
    cli = parseArgs(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`memhole: ${(e as Error).message}\n\n${USAGE}\n`);
    return 2;
  }
  if (cli.cmd === "help") { await emit(USAGE); return 0; }
  if (cli.cmd === "version") { await emit(VERSION); return 0; }
  if (cli.cmd === "mcp") {
    const { startDetached } = await import("./entries.mjs");
    const { catchUpDue, requestSweep } = await import("./sweep-queue.mjs");
    if (catchUpDue()) requestSweep();
    startDetached("prefetch-models");
    await import("./memory-mcp.ts");
    return null;
  }
  if (cli.cmd === "index") {
    const { requestSweep } = await import("./sweep-queue.mjs");
    const { HELD_SWEEP, onHold } = await import("./restore-hold.ts");
    if (onHold(getConfig().dbPath)) { await emit(HELD_SWEEP); return 0; }
    requestSweep(undefined, undefined, process.env.MEMHOLE_INDEX_CHAT || undefined);
    await emit("indexing new chats in the background");
    return 0;
  }
  if (cli.cmd === "recap") return runRecap();
  if (cli.cmd === "handles") return runHandles();
  if (cli.cmd === "compacted") return runCompacted();
  if (cli.cmd === "pane") return runPane(cli);
  if (cli.cmd === "hooks") return runHooks(cli);
  if (cli.cmd === "sync") {
    if (handlers.sync) return handlers.sync(cli);
    process.stderr.write("memhole: sync runs from the memhole command\n");
    return 2;
  }
  if (cli.cmd === "backup") {
    if (handlers.backup) return handlers.backup(cli);
    process.stderr.write("memhole: backup runs from the memhole command\n");
    return 2;
  }
  if (cli.cmd === "restore") {
    if (handlers.restore) return handlers.restore(cli);
    process.stderr.write("memhole: restore runs from the memhole command\n");
    return 2;
  }
  if (cli.cmd === "config") {
    await emit(runConfig(cli.words, cli.json));
    return 0;
  }
  if (cli.cmd === "rm") return runRemove(cli);
  if (cli.cmd === "forget") {
    const { forgetForCaller } = await import("./forget-agent.ts");
    let parts = {};
    if (cli.selection) {
      const { selection } = await import("./forget-selection.ts");
      if (process.stdin.isTTY) throw new Error("--selection needs a JSON selection on stdin");
      parts = selection.parse(JSON.parse(await readAll(process.stdin)));
      if (!Object.keys(parts).length) throw new Error("--selection needs about, minutes or parts");
    }
    const text = await forgetForCaller({ agent: cli.agent, chat: cli.chat, root: cli.chat }, { ...parts, preview: !cli.yes }, { tool: "memhole_forget" });
    await emit(cli.json ? JSON.stringify({ text }, null, 2) : text);
    return text.startsWith("Nothing was forgotten:") ? 1 : 0;
  }
  if (cli.cmd === "folders") return runFolders(cli);
  if (cli.cmd === "mark") {
    const [{ applyMark, renderMark }, { makeBackend }] = await Promise.all([import("./mark.ts"), import("./backend.ts")]);
    const be = makeBackend();
    try {
      const res = applyMark(be, cli.mark);
      await emit(cli.json ? JSON.stringify(res, null, 2) : renderMark(cli.mark, res));
      return res.refused.length ? 1 : 0;
    } finally {
      be.close();
    }
  }
  if (cli.cmd === "setup") {
    const given = Object.keys(cli.args).length > 0;
    const answers = !given && process.stdin.isTTY ? await askSetup() : cli.args;
    const saved = Object.keys(answers).length > 0;
    const status = saved ? applySetup(answers) : setupStatus();
    await emit(cli.json ? JSON.stringify(status, null, 2) : renderSetup(status, saved));
    return 0;
  }
  if (cli.cmd === "repeats-start") {
    const { startLive } = await import("./repeat-marks.ts");
    let res: { setup: string } | { error: string };
    try { res = { setup: startLive() }; } catch (e) { res = { error: (e as Error).message }; }
    await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : `new repeats are offered from ${res.setup.slice(0, 10)}`);
    return "error" in res ? 1 : 0;
  }
  if (cli.cmd === "repeats-due") return runDue(cli);
  if (cli.cmd === "repeats-keyed-draft") {
    if (process.stdin.isTTY) {
      process.stderr.write("memhole: repeats draft reads the draft from standard input, e.g. memhole repeats draft 3f754f47a9e11e41 rule ask-first < draft.md\n");
      return 2;
    }
    const res = draftOffer(cli.key, cli.kind, cli.name, await readAll(process.stdin), undefined, cli.unsure, cli.newOnly);
    await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : `Draft kept in ${res.file}`);
    return "error" in res ? 1 : 0;
  }
  if (cli.cmd === "repeats-answer") {
    const res = answerOffer(cli.key, cli.verb, undefined, "offer");
    if (!("error" in res) && res.verdict === "open") openFile(res.file);
    const said = "error" in res ? `error: ${res.error}` : res.verdict === "open" ? `Opened ${res.file}` : `Marked ${res.verdict}: ${res.file}`;
    await emit(cli.json ? JSON.stringify(res, null, 2) : said);
    return "error" in res ? 1 : 0;
  }
  const backend = openReadBackend();
  const trail = (tool: string, res: unknown) => recordTrail(commandChat(), tool, res, (ids) => backend.docHashes(ids));
  try {
    if (cli.cmd === "zoom") {
      const res = zoomTool(backend, cli.args, cli.mode);
      trail("memory_zoom", res);
      await emit(cli.json ? JSON.stringify(res, null, 2) : renderZoom(cli.args.id, res));
      return "error" in res ? 1 : 0;
    }
    if (cli.cmd === "repeats") {
      const res = await repeatsTool(backend, cli.args, cli.mode);
      trail("memory_repeats", res);
      await emit(cli.json ? JSON.stringify(res, null, 2) : renderRepeats(res));
      return "error" in res ? 1 : 0;
    }
    if (cli.cmd === "repeats-beam") {
      const res = await repeatsBeamTool(backend, cli.mode);
      await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : res.beam || "No Claude Code home, so no rules file was written.");
      return "error" in res ? 1 : 0;
    }
    if (cli.cmd === "repeats-mark") {
      const res = await repeatsMarkTool(backend, cli.args, cli.mode);
      await emit(cli.json ? JSON.stringify(res, null, 2) : renderMarked(res));
      return "error" in res ? 1 : 0;
    }
    if (cli.cmd === "repeats-draft" && cli.verb === "open") {
      const held = await repeatsFile(backend, cli.id, cli.mode);
      const res = "error" in held ? held : held.file ? { opened: held.file } : { error: `the group of id ${cli.id} has no draft and no saved file` };
      if ("opened" in res) openFile(res.opened);
      await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : `Opened ${res.opened}`);
      return "error" in res ? 1 : 0;
    }
    if (cli.cmd === "repeats-draft") {
      if (cli.verb === "offer" && process.stdin.isTTY) {
        process.stderr.write("memhole: repeats offer reads the draft from standard input, e.g. memhole repeats offer 106781 rule ask-first < draft.md\n");
        return 2;
      }
      const res = cli.verb === "offer" ? await repeatsOfferTool(backend, { id: cli.id, kind: cli.kind, name: cli.name, text: await readAll(process.stdin) }, cli.mode)
        : await repeatsSaveTool(backend, { id: cli.id }, cli.mode);
      await emit(cli.json ? JSON.stringify(res, null, 2) : renderMarked(res));
      return "error" in res ? 1 : 0;
    }
    if (cli.cmd === "saved") {
      const places = savedPlaces(cli.project);
      if (cli.verb === "list") {
        const res = await savedTool(backend, cli.mode, places);
        await emit(cli.json ? JSON.stringify(res, null, 2) : renderSaved(res));
        return "error" in res ? 1 : 0;
      }
      if (cli.verb === "open") {
        const res = savedOpenTool(cli.file, places);
        if ("opened" in res) openFile(res.opened);
        await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : `Opened ${res.opened}`);
        return "error" in res ? 1 : 0;
      }
      if (cli.verb === "disable" || cli.verb === "enable") {
        const res = await savedMoveTool(backend, cli.file, cli.verb === "disable", cli.mode, places);
        await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : `${cli.verb === "disable" ? "Disabled" : "Enabled"} ${res.moved}
Now at ${res.to}${res.beam ? `
${res.beam}` : ""}`);
        return "error" in res ? 1 : 0;
      }
      if (!cli.yes) {
        if (!process.stdin.isTTY) { process.stderr.write("memhole: saved remove deletes the file for good; pass --yes to confirm\n"); return 1; }
        if (!(await confirm(`Type yes to delete ${cli.file} for good: `))) { await emit("Nothing removed."); return 1; }
      }
      const res = await savedRemoveTool(backend, cli.file, cli.mode, places);
      await emit(cli.json ? JSON.stringify(res, null, 2) : "error" in res ? `error: ${res.error}` : `Removed ${res.removed}${res.beam ? `\n${res.beam}` : ""}`);
      return "error" in res ? 1 : 0;
    }
    const res = await searchTool(backend, cli.args, cli.mode);
    trail("memory_search", res);
    await emit(cli.json ? JSON.stringify(res, null, 2) : renderSearch(cli.args.query, res));
    return "error" in res ? 1 : 0;
  } finally {
    backend.close();
  }
}
