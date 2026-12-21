import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getConfig } from "./config.ts";
import { renameRetrying } from "./rename.mjs";
import { useFirstText } from "./use-first.mjs";
import { FORGET_DESCRIPTION, FORGET_TOOL, PREVIEW_DESCRIPTION, SEALED, forgetChat } from "./addon-forget.mjs";

const MARK = "// Written by memhole hooks add";

const RUN = `function index() {
  let ok = true;
  try {
    if (process.platform === "win32") {
      const r = spawnSync('start "" /b memhole index', { shell: true, stdio: "ignore", windowsHide: true, timeout: 5000 });
      ok = !r.error && r.status === 0;
    } else {
      const c = spawn("memhole", ["index"], { detached: true, stdio: "ignore" });
      c.on("error", () => { ok = false; });
      c.unref();
    }
  } catch { ok = false; }
  return () => ok;
}`;

const CONFIG_HELPERS = `const envVal = (name, old) => process.env[name] || process.env[old] || "";

function memholeHome() {
  const before = join(homedir(), ".memory-search");
  return envVal("MEMHOLE_HOME", "MEMORY_SEARCH_HOME") || (existsSync(before) ? before : join(homedir(), ".memhole"));
}

const configPath = () => envVal("MEMHOLE_CONFIG", "MEMORY_SEARCH_CONFIG") || join(memholeHome(), "config.json");`;

const SWEEP_STATE_HELPERS = `${CONFIG_HELPERS}
const homePath = (p) => (p === "~" || /^~[\\\\/]/.test(p) ? join(homedir(), p.slice(1)) : p);

function indexPath() {
  const explicit = envVal("MEMHOLE_DB", "MEMORY_DB");
  if (explicit) return explicit;
  const home = memholeHome();
  const cfgPath = configPath();
  try {
    const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
    if (cfg && typeof cfg === "object" && !Array.isArray(cfg) && typeof cfg.dbPath === "string" && cfg.dbPath) {
      return homePath(cfg.dbPath);
    }
  } catch {}
  return join(home, "memory.db");
}

function readTrim(p) {
  try { return readFileSync(p, "utf8").trim(); } catch { return ""; }
}

function lastLine(p) {
  let fd;
  try {
    fd = openSync(p, "r");
    const size = fstatSync(fd).size;
    if (!size) return "";
    const n = Math.min(size, 512);
    const buf = Buffer.alloc(n);
    readSync(fd, buf, 0, n, size - n);
    return buf.toString("utf8").trim().split(/\\r?\\n/).at(-1) || "";
  } catch { return ""; } finally {
    if (fd !== undefined) try { closeSync(fd); } catch {}
  }
}`;

const AGY_HOOK = `${MARK} antigravity; memhole hooks remove antigravity deletes this folder.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

${RUN}

${SWEEP_STATE_HELPERS}

function sweepIntervalMs() {
  const env = envVal("MEMHOLE_SWEEP_INTERVAL_MIN", "");
  let raw = env || undefined;
  if (raw === undefined) {
    try { raw = JSON.parse(readFileSync(configPath(), "utf8")).sweepIntervalMinutes; } catch {}
  }
  if (raw === undefined || raw === null) return 0;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= 1440 ? n * 60 * 1000 : 0;
}

// agy redraws statusLine on state transitions (working -> idle), not on an idle timer. Waiting briefly lets fast
// sweeps write .sweep-done before Stop returns, staying well under hooks.json's 10s Stop timeout.
async function waitBrief(db, prevReq, startedAt, launched) {
  const raw = (process.env.MEMHOLE_STOP_WAIT_MS ?? "").trim();
  const parsed = raw ? Number(raw) : 8000;
  const maxMs = Number.isFinite(parsed) ? Math.min(Math.max(0, parsed), 10000) : 8000;
  if (!(maxMs > 0) || !existsSync(db) || !launched()) return;
  const deadline = startedAt + maxMs;
  const delay = (ms) => new Promise((r) => setTimeout(r, ms));
  let seenNew = false;
  while (Date.now() < deadline && launched()) {
    const req = lastLine(db + ".sweep-request");
    if (req && req !== prevReq) seenNew = true;
    if (seenNew) {
      const done = readTrim(db + ".sweep-done");
      const failed = readTrim(db + ".sweep-failed").split(/\\s+/)[0] || "";
      if (done === req || failed === req) return;
    } else if (Date.now() - startedAt >= 1200) {
      return;
    }
    const left = deadline - Date.now();
    if (left <= 0) return;
    await delay(Math.min(150, left));
  }
}

// What a memhole command printed, or "" when its first line is not its own name, as an older memhole's search is.
function said(command, input, timeout) {
  const r = spawnSync("memhole " + command, { shell: true, input, encoding: "utf8", windowsHide: true, timeout });
  const [head, ...rest] = r.status === 0 ? String(r.stdout).trim().split(/\\r?\\n/) : [];
  return head === "memhole " + command ? rest.join("\\n").trim() : "";
}
const note = (text) => ({ injectSteps: [{ systemMessage: { systemMessage: text } }] });
const hash = (text) => createHash("sha256").update(text).digest("hex");
// agy gives every hook and tool server of the plugin this folder, and only the hooks the chat's id. memory_forget
// reads here which chat has a turn running, and seals a chat here (core/agy-forget.ts).
const data = process.env.PLUGIN_DATA || "";
const chatOf = (hook) => String(process.env.ANTIGRAVITY_CONVERSATION_ID || hook.conversationId || "");
const isId = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
function turn(chat, open) {
  if (!data || !isId(chat)) return;
  mkdirSync(join(data, "turns"), { recursive: true });
  writeFileSync(join(data, "turns", chat), JSON.stringify({ open, at: new Date().toISOString() }));
}
const sealed = (chat) => !!data && isId(chat) && existsSync(join(data, "sealed", chat));
// agy writes a CHECKPOINT step to the chat's log when it compacts the chat. This reads only what the log gained since
// the last look, kept in the data folder, which sits at <agy home>/plugin_data/<plugin> beside brain/.
function compactedSince(chat) {
  if (!data || !isId(chat)) return false;
  const log = join(dirname(dirname(data)), "brain", chat, ".system_generated", "logs", "transcript_full.jsonl");
  const mark = join(data, "compact", chat);
  let from = 0, size = 0;
  try { from = Number(readFileSync(mark, "utf8")) || 0; } catch {}
  try { size = statSync(log).size; } catch { return false; }
  if (size < from) from = 0;
  let found = false;
  if (size > from) {
    const fd = openSync(log, "r");
    try {
      const buf = Buffer.alloc(size - from);
      readSync(fd, buf, 0, buf.length, from);
      found = /"type":\\s*"CHECKPOINT"/.test(buf.toString("utf8"));
    } finally { closeSync(fd); }
  }
  mkdirSync(join(data, "compact"), { recursive: true });
  writeFileSync(mark, String(size));
  return found;
}

let input = "";
try { input = readFileSync(0, "utf8"); } catch {}
let out = {};
try {
  if (process.argv[2] === "start") {
    const text = said("recap", input, 15000);
    if (text) out = note("memhole, from earlier chats in this folder:\\n" + text);
  } else if (process.argv[2] === "turn") {
    const hook = JSON.parse(input || "{}");
    const chat = chatOf(hook);
    // A forgotten chat ends every turn before the model is called, as Claude Code's seal refuses every prompt.
    if (sealed(chat)) {
      out = { injectSteps: [{ errorMessage: { userMessage: "This chat is forgotten and sealed. Start a new agy chat to keep working." } }], terminationBehavior: "terminate" };
      process.stdout.write(JSON.stringify(out));
      process.exit(0);
    }
    turn(chat, true);
    // agy calls this before every model call of a turn and keeps what it adds, so a prompt's handles are added once.
    const prompt = String(hook.lastUserInput ?? "");
    if (prompt.includes("@mem:")) {
      const dir = join(tmpdir(), "memhole-agy");
      const mark = join(dir, hash(String(hook.conversationId ?? "")));
      let last = "";
      try { last = readFileSync(mark, "utf8"); } catch {}
      if (last !== hash(prompt)) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(mark, hash(prompt));
        const text = said("handles", input, 80000);
        if (text) out = note(text);
      }
    }
    // After a compaction, the searches it dropped come back once, as Claude Code's compaction hook adds them.
    if (compactedSince(chat)) {
      const text = said("compacted", JSON.stringify({ conversationId: chat }), 15000);
      if (text) out = { injectSteps: [...(out.injectSteps ?? []), ...note(text).injectSteps] };
    }
  } else if (process.argv[2] === "stop") {
    try { turn(chatOf(JSON.parse(input || "{}")), false); } catch {}
    const db = indexPath();
    const prevReq = lastLine(db + ".sweep-request");
    const lastReqAt = Number(prevReq.split(":")[0]) || 0;
    const minGap = sweepIntervalMs();
    if (!(minGap > 0 && lastReqAt > 0 && Date.now() - lastReqAt < minGap)) {
      const startedAt = Date.now();
      const launched = index();
      await waitBrief(db, prevReq, startedAt, launched);
    }
  }
} catch {}
process.stdout.write(JSON.stringify(out));
`;

export const AGY_PANE_TEXT = "When the person asks what they keep repeating, or for their saved skills and rules, offer [memhole repeats](sidecar://memhole/pane/), which lists the drafts with Save and No, and what is in use.";

const MARK_MD = "<!-- Written by memhole hooks add antigravity; memhole hooks remove antigravity deletes it. -->";
const OPENCODE_PKG_MARK = "Written by memhole hooks add opencode; memhole hooks remove opencode deletes it.";

const SKILLS = new URL("../skills/", import.meta.url);

type Addon = { dir: () => string; main: string; files: Record<string, string>; skills?: true };

export const ADDONS: Record<"pi" | "opencode" | "antigravity", Addon> = {
  pi: {
    dir: () => join(getConfig().piHome, "extensions"),
    main: "memhole.js",
    files: {
      get "memhole.js"() {
        return `${MARK} pi; memhole hooks remove pi deletes it.\n` + readFileSync(new URL("../dist/pi-addon.mjs", import.meta.url), "utf8");
      },
    },
  },
  opencode: {
    dir: () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode", "plugins"),
    main: "memhole.js",
    files: {
      "memhole.js": `${MARK} opencode; memhole hooks remove opencode deletes it.
// Dual V1 (server()) + V2 (setup(ctx)) default export: injects memhole's shared memory-first reminder,
// indexes + syncs when the session goes idle, gives V1 the ${FORGET_TOOL} tool, which forgets the chat it runs in,
// and refuses every later prompt in a chat memhole forgot.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

${RUN}

${CONFIG_HELPERS}

const forgetChat = ${forgetChat.toString()};
const SEALED = ${JSON.stringify(SEALED)};

// True when memhole's forget list names the chat. Any error lets the prompt through, as this runs on every prompt.
function sealed(session) {
  try {
    const forget = JSON.parse(readFileSync(configPath(), "utf8")).forget;
    return typeof session === "string" && Array.isArray(forget) && forget.some((e) => e && e.session === session);
  } catch { return false; }
}

// A tool's args are zod schemas, and the zod opencode's tools use comes with @opencode-ai/plugin, which opencode
// installs in its config folder. Without it there is no forget tool, and the rest still loads.
async function forgetTool() {
  let z;
  try { z = (await import("@opencode-ai/plugin")).tool.schema; } catch { return {}; }
  return { ${JSON.stringify(FORGET_TOOL)}: {
    description: ${JSON.stringify(FORGET_DESCRIPTION)},
    args: {
      preview: z.boolean().optional().describe(${JSON.stringify(PREVIEW_DESCRIPTION)}),
      about: z.array(z.string()).optional(), minutes: z.number().int().min(1).optional(), parts: z.array(z.string()).min(1).optional(),
    },
    execute: (args, context) => forgetChat(spawn, "opencode", context?.sessionID, args?.preview === true, context?.abort, args),
  } };
}

const USE_FIRST = ${JSON.stringify(useFirstText({ whenAvailable: true }))};

export default {
  id: "memhole",
  server: async (input) => ({
    tool: await forgetTool(),
    // opencode saves the prompt and calls the model only after this hook, so a throw stops both (run on opencode
    // 1.19.6, 2026-12-19). opencode shows its own generic error, so a toast says why where the TUI runs.
    "chat.message": async (hook) => {
      if (!sealed(hook?.sessionID)) return;
      try { await input?.client?.tui?.showToast?.({ body: { message: SEALED, variant: "warning" } }); } catch {}
      throw new Error(SEALED);
    },
    "experimental.chat.system.transform": async (_input, output) => {
      if (!Array.isArray(output?.system)) return;
      if (output.system.some((s) => typeof s === "string" && s.includes(USE_FIRST))) return;
      output.system.push(USE_FIRST);
    },
    event: async ({ event }) => {
      if (event?.type === "session.idle") index();
    },
  }),
  setup: async (ctx) => {
    if (typeof ctx?.session?.hook !== "function") return;
    await ctx.session.hook("context", (event) => {
      if (!Array.isArray(event?.system)) return;
      if (event.system.some((p) => (typeof p === "string" ? p : typeof p?.text === "string" ? p.text : "").includes(USE_FIRST))) return;
      event.system.push({ type: "text", text: USE_FIRST });
    });
    await ctx.session.hook("experimental.idle", () => {
      try { index(); } catch {}
    });
  },
};
`,
      "memhole-footer/package.json": JSON.stringify({ type: "module", memhole: OPENCODE_PKG_MARK }, null, 2) + "\n",
      "memhole-footer/server.js": `${MARK} opencode; memhole hooks remove opencode deletes it.\nexport default { id: "memhole.footer", setup() {} };\n`,
      get "memhole-footer/tui.js"() {
        return `${MARK} opencode; memhole hooks remove opencode deletes it.\n` + readFileSync(new URL("../dist/opencode-footer.mjs", import.meta.url), "utf8");
      },
    },
  },
  antigravity: {
    dir: () => join(dirname(getConfig().antigravityHome), "config", "plugins", "memhole"),
    main: "hook.mjs",
    skills: true,
    files: {
      "plugin.json": JSON.stringify({ name: "memhole", displayName: "memhole", version: "1.0.0",
        description: "Search your coding-agent chats with memhole, see the last chat as one starts, and index after every reply." }, null, 2) + "\n",
      "mcp_config.json": JSON.stringify({ mcpServers: { memhole: { command: "memhole", args: ["mcp"], env: { MEMHOLE_SAVE_FOR: "antigravity" } } } }, null, 2) + "\n",
      "hooks.json": JSON.stringify({ memhole: {
        SessionStart: [{ type: "command", command: "node ./hook.mjs start", timeout: 20 }],
        PreInvocation: [{ type: "command", command: "node ./hook.mjs turn", timeout: 90 }],
        Stop: [{ type: "command", command: "node ./hook.mjs stop", timeout: 15 }],
      } }, null, 2) + "\n",
      "hook.mjs": AGY_HOOK,
      get "statusline.mjs"() {
        return MARK + " antigravity\n" + readFileSync(new URL("../dist/agy-statusline.mjs", import.meta.url), "utf8");
      },
      "sidecars/pane/sidecar.json": JSON.stringify({ command: "memhole", args: ["pane"], env: { MEMHOLE_SAVE_FOR: "antigravity" },
        restart_policy: "always", display_name: "memhole repeats", has_web_ui: true,
        description: "What you keep asking across chats, as drafts to save as a skill or a rule, and the skills and rules in use.",
        ui_config: { display_name: "memhole repeats", views: [{ path: "/", entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE", title: "memhole repeats" }] } }, null, 2) + "\n",
      "rules/AGENTS.md": `${MARK_MD}

${useFirstText()}

${AGY_PANE_TEXT}
`,
    },
  },
};

export type AddonAgent = keyof typeof ADDONS;
export const isAddonAgent = (a: string): a is AddonAgent => Object.hasOwn(ADDONS, a);
export const addonPath = (agent: AddonAgent) => join(ADDONS[agent].dir(), ADDONS[agent].main);

export function addonState(agent: AddonAgent): "on" | "off" | "other" {
  const file = addonPath(agent);
  if (!existsSync(file)) return "off";
  return readFileSync(file, "utf8").startsWith(MARK) ? "on" : "other";
}

export type AgyStatusLineResult = "wired" | "updated" | "unchanged" | "custom" | "invalid-json" | "unwritable" | "removed" | "none";

const normPath = (p: string) => {
  const s = p.replace(/\\/g, "/");
  return process.platform === "win32" ? s.toLowerCase() : s;
};

export function agyStatusLineCommand(file = join(ADDONS.antigravity.dir(), "statusline.mjs")): string {
  if (/^[a-zA-Z0-9_./:\\-]+$/.test(file)) return "node " + file.replaceAll("\\", "/");
  const url = pathToFileURL(file).href.replace(/[!'()*&;$]/g, c => "%" + c.charCodeAt(0).toString(16));
  return "node --import=" + url + " -e 0";
}

function ownsAgyStatusLine(entry: unknown, file: string): boolean {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const cmd = (entry as { command?: unknown }).command;
  if (typeof cmd !== "string") return false;
  if (cmd === agyStatusLineCommand(file)) return true;
  const m = cmd.trim().match(/^node\s+(.+)$/i);
  if (!m) return false;
  let target = m[1].trim();
  if ((target.startsWith('"') && target.endsWith('"')) || (target.startsWith("'") && target.endsWith("'"))) {
    target = target.slice(1, -1).replace(/'\\''/g, "'");
  }
  return normPath(target) === normPath(file);
}

function resolveTargetPath(target: string): string {
  let lst;
  try {
    lst = lstatSync(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return target;
    throw e;
  }
  if (!lst.isSymbolicLink()) return target;
  try {
    return realpathSync(target);
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new Error(`${target} is a broken symlink; fix or remove it first`);
    }
    throw e;
  }
}

const normLf = (s: string) => s.replaceAll("\r\n", "\n");

function sameFile(target: string, desired: string): boolean {
  let dest: string;
  try { dest = resolveTargetPath(target); } catch { return false; }
  try {
    if (!statSync(dest).isFile()) return false;
    return normLf(readFileSync(dest, "utf8")) === normLf(desired);
  } catch {
    return false;
  }
}

function writeFileAtomic(target: string, content: string): void {
  const dest = resolveTargetPath(target);
  let existingMode: number | undefined;
  try {
    const st = statSync(dest);
    if (st.isDirectory()) throw new Error(`${dest} is a directory`);
    existingMode = st.mode & 0o777;
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code !== "ENOENT") throw e;
  }
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, content, existingMode !== undefined ? { mode: existingMode } : undefined);
    if (existingMode !== undefined && process.platform !== "win32") chmodSync(tmp, existingMode);
    renameRetrying(tmp, dest);
  } catch (e) {
    try { rmSync(tmp, { force: true }); } catch {}
    throw e;
  }
}

function writeSettingsAtomic(path: string, data: Record<string, unknown>): void {
  writeFileAtomic(path, JSON.stringify(data, null, 2) + "\n");
}

function collectSkills(dir: string, prefix: string, out: Array<[string, string]>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(dir, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) collectSkills(full, rel, out);
    else if (entry.isFile()) out.push([rel, readFileSync(full, "utf8")]);
  }
}

function desiredFiles(agent: AddonAgent): Array<[string, string]> {
  const entries: Array<[string, string]> = Object.entries(ADDONS[agent].files);
  if (ADDONS[agent].skills && existsSync(SKILLS)) {
    collectSkills(fileURLToPath(SKILLS), "skills", entries);
  }
  return entries;
}

let lastAgyStatus: AgyStatusLineResult = "none";
export const lastAgyStatusLineResult = (): AgyStatusLineResult => lastAgyStatus;

function wireAgyStatusLine(wireIfMissing = true): AgyStatusLineResult {
  const settingsPath = join(getConfig().antigravityHome, "settings.json");
  const file = join(ADDONS.antigravity.dir(), "statusline.mjs");
  const command = agyStatusLineCommand(file);
  let settings: Record<string, unknown> = {};
  if (existsSync(settingsPath)) {
    let raw: string;
    try { raw = readFileSync(settingsPath, "utf8"); } catch { return "unwritable"; }
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "invalid-json";
      settings = parsed as Record<string, unknown>;
    } catch {
      return "invalid-json";
    }
  }
  const existing = settings.statusLine;
  if (existing === undefined) {
    if (!wireIfMissing) return "none";
    settings.statusLine = { type: "command", command, enabled: true, stack_with_default: true };
    try { writeSettingsAtomic(settingsPath, settings); return "wired"; } catch { return "unwritable"; }
  }
  if (ownsAgyStatusLine(existing, file)) {
    const cur = existing as Record<string, unknown>;
    if (cur.type === "command" && cur.command === command) return "unchanged";
    settings.statusLine = { ...cur, type: "command", command };
    try { writeSettingsAtomic(settingsPath, settings); return "updated"; } catch { return "unwritable"; }
  }
  return "custom";
}

function unwireAgyStatusLine(): AgyStatusLineResult {
  const settingsPath = join(getConfig().antigravityHome, "settings.json");
  if (!existsSync(settingsPath)) return "none";
  const file = join(ADDONS.antigravity.dir(), "statusline.mjs");
  let settings: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(settingsPath, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return "invalid-json";
    settings = parsed as Record<string, unknown>;
  } catch {
    return "invalid-json";
  }
  if (settings.statusLine === undefined) return "none";
  if (!ownsAgyStatusLine(settings.statusLine, file)) return "custom";
  delete settings.statusLine;
  try { writeSettingsAtomic(settingsPath, settings); return "removed"; } catch { return "unwritable"; }
}

function isOwnedFile(rel: string, content: string): boolean {
  if (rel.endsWith(".md")) return content.startsWith(MARK_MD);
  if (rel.endsWith("package.json")) {
    try {
      const parsed = JSON.parse(content) as { memhole?: unknown };
      return parsed?.memhole === OPENCODE_PKG_MARK;
    } catch {
      return false;
    }
  }
  return content.startsWith(MARK);
}

function assertOwnedBeforeChange(agent: AddonAgent, dir: string, rels: string[], action: "write" | "remove"): void {
  if (agent === "antigravity") return;
  const checkedDirs = new Set<string>();
  for (const rel of rels) {
    for (let sub = dirname(rel); sub !== "."; sub = dirname(sub)) {
      if (checkedDirs.has(sub)) continue;
      checkedDirs.add(sub);
      const subPath = join(dir, sub);
      let subLst;
      try {
        subLst = lstatSync(subPath);
      } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === "ENOENT") continue;
        throw e;
      }
      if (subLst.isSymbolicLink()) throw new Error(`${subPath} is a symlink; remove it first`);
      if (!subLst.isDirectory()) throw new Error(`${subPath} is not a directory`);
    }
  }
  const seen = new Set<string>();
  for (const rel of rels) {
    const target = join(dir, rel);
    const dest = resolveTargetPath(target);
    const key = normPath(dest);
    if (seen.has(key)) throw new Error(`${target} aliases another managed file; fix or remove the symlink first`);
    seen.add(key);
    let lst;
    try {
      lst = lstatSync(target);
    } catch (e) {
      if ((e as NodeJS.ErrnoException)?.code === "ENOENT") continue;
      throw e;
    }
    if (lst.isDirectory()) throw new Error(`${target} is a directory`);
    const st = statSync(dest);
    if (st.isDirectory()) throw new Error(`${dest} is a directory`);
    if (!isOwnedFile(rel, readFileSync(dest, "utf8"))) {
      throw new Error(
        action === "remove"
          ? `${target} is a file memhole did not write, so it stays`
          : `${target} is a file memhole did not write; move it, then run memhole hooks add ${agent} again`,
      );
    }
  }
}

function reconcileAddon(agent: AddonAgent, mode: "add" | "sync"): { file: string; changed: boolean; statusLine?: AgyStatusLineResult } {
  const dir = ADDONS[agent].dir();
  const desired = desiredFiles(agent);
  assertOwnedBeforeChange(agent, dir, desired.map(([rel]) => rel), "write");
  const hadStatusLineFile = agent === "antigravity" && existsSync(join(dir, "statusline.mjs"));
  const deferStatusLine = agent === "antigravity" && mode === "sync" && !hadStatusLineFile;
  let statusLineEntry: [string, string] | undefined;
  let changed = false;
  for (const [rel, text] of desired) {
    if (deferStatusLine && rel === "statusline.mjs") {
      statusLineEntry = [rel, text];
      continue;
    }
    const target = join(dir, rel);
    if (!sameFile(target, text)) {
      writeFileAtomic(target, text);
      changed = true;
    }
  }
  if (agent === "antigravity") {
    lastAgyStatus = wireAgyStatusLine(mode === "add" || !hadStatusLineFile);
    if (statusLineEntry && lastAgyStatus !== "unwritable" && lastAgyStatus !== "invalid-json") {
      const target = join(dir, statusLineEntry[0]);
      if (!sameFile(target, statusLineEntry[1])) {
        writeFileAtomic(target, statusLineEntry[1]);
        changed = true;
      }
    }
    if (lastAgyStatus === "wired" || lastAgyStatus === "updated") changed = true;
    return { file: addonPath(agent), changed, statusLine: lastAgyStatus };
  }
  return { file: addonPath(agent), changed };
}

export function addAddon(agent: AddonAgent): string {
  const file = addonPath(agent);
  if (addonState(agent) === "other") throw new Error(`${file} is a file memhole did not write; move it, then run memhole hooks add ${agent} again`);
  return reconcileAddon(agent, "add").file;
}

export type SyncAddonsResult = {
  updated: Array<{ agent: AddonAgent; file: string; statusLine?: AgyStatusLineResult }>;
  current: Array<{ agent: AddonAgent; file: string; statusLine?: AgyStatusLineResult }>;
  skipped: Array<{ agent: AddonAgent; reason: "off" | "other"; file: string }>;
  failed: Array<{ agent: AddonAgent; file: string; error: string }>;
};

export function syncAddons(): SyncAddonsResult {
  const updated: SyncAddonsResult["updated"] = [];
  const current: SyncAddonsResult["current"] = [];
  const skipped: SyncAddonsResult["skipped"] = [];
  const failed: SyncAddonsResult["failed"] = [];
  for (const agent of Object.keys(ADDONS) as AddonAgent[]) {
    const file = addonPath(agent);
    try {
      const state = addonState(agent);
      if (state !== "on") {
        skipped.push({ agent, reason: state, file });
        continue;
      }
      const res = reconcileAddon(agent, "sync");
      if (res.statusLine === "unwritable") {
        failed.push({ agent, file: res.file, error: "could not write agy settings.json" });
        continue;
      }
      const row = { agent, file: res.file, ...(res.statusLine ? { statusLine: res.statusLine } : {}) };
      (res.changed ? updated : current).push(row);
    } catch (e) {
      failed.push({ agent, file, error: (e as Error).message });
    }
  }
  return { updated, current, skipped, failed };
}

export function removeAddon(agent: AddonAgent): boolean {
  const state = addonState(agent);
  if (state === "other") throw new Error(`${addonPath(agent)} is a file memhole did not write, so it stays`);
  if (state === "off") {
    if (agent === "antigravity") {
      lastAgyStatus = unwireAgyStatusLine();
      return lastAgyStatus === "removed";
    }
    const dir = ADDONS[agent].dir();
    const names = Object.keys(ADDONS[agent].files);
    const hasOrphan = names.some((name) => {
      try { lstatSync(join(dir, name)); return true; } catch { return false; }
    });
    if (!hasOrphan) return false;
    assertOwnedBeforeChange(agent, dir, names, "remove");
    for (const name of names) rmSync(join(dir, name), { force: true });
    for (const name of names) {
      for (let sub = dirname(name); sub !== "."; sub = dirname(sub)) { try { rmdirSync(join(dir, sub)); } catch { break; } }
    }
    return true;
  }
  assertOwnedBeforeChange(agent, ADDONS[agent].dir(), Object.keys(ADDONS[agent].files), "remove");
  for (const name of Object.keys(ADDONS[agent].files)) rmSync(join(ADDONS[agent].dir(), name), { force: true });
  for (const name of Object.keys(ADDONS[agent].files)) {
    for (let dir = dirname(name); dir !== "."; dir = dirname(dir)) { try { rmdirSync(join(ADDONS[agent].dir(), dir)); } catch { break; } }
  }
  if (ADDONS[agent].skills) rmSync(join(ADDONS[agent].dir(), "skills"), { recursive: true, force: true });
  if (agent === "antigravity") {
    try { rmdirSync(ADDONS[agent].dir()); } catch {}
    lastAgyStatus = unwireAgyStatusLine();
  }
  return true;
}
