import { cpSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { getConfig } from "./config.ts";

const MARK = "// Written by memhole hooks add";

const RUN = `function index() {
  try {
    if (process.platform === "win32") {
      spawnSync('start "" /b memhole index', { shell: true, stdio: "ignore", windowsHide: true, timeout: 5000 });
    } else {
      spawn("memhole", ["index"], { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
    }
  } catch {}
}`;

const AGY_HOOK = `${MARK} antigravity; memhole hooks remove antigravity deletes this folder.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

${RUN}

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
    index();
  }
} catch {}
process.stdout.write(JSON.stringify(out));
`;

const USE_FIRST_TEXT = [
  "Before you answer a question or start a task, call the memory_search tool on its topic and read the hits. Skip this only for a greeting or a one-word reply.",
  "Memory holds every past session, so the answer may already be there. Search the web or the code after memory, never before.",
].join("\n");
export const AGY_PANE_TEXT = "When the person asks what they keep repeating, or for their saved skills and rules, offer [memhole repeats](sidecar://memhole/pane/), which lists the drafts with Save and No, and what is in use.";

const MARK_MD = "<!-- Written by memhole hooks add antigravity; memhole hooks remove antigravity deletes it. -->";

const SKILLS = new URL("../skills/", import.meta.url);

type Addon = { dir: () => string; main: string; files: Record<string, string>; skills?: true };

export const ADDONS: Record<"pi" | "opencode" | "antigravity", Addon> = {
  pi: {
    dir: () => join(getConfig().piHome, "extensions"),
    main: "memhole.js",
    files: { "memhole.js": `${MARK} pi; memhole hooks remove pi deletes it.
// After each reply, memhole indexes this chat and syncs. agent_settled fires once pi has stopped for good,
// after its retries and follow-ups (docs/extensions.md, "agent_start / agent_end / agent_before_settle / agent_settled").
import { spawn, spawnSync } from "node:child_process";

${RUN}

export default function (pi) {
  pi.on("agent_settled", () => index());
}
` },
  },
  opencode: {
    dir: () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode", "plugins"),
    main: "memhole.js",
    files: { "memhole.js": `${MARK} opencode; memhole hooks remove opencode deletes it.
// After each reply, memhole indexes this chat and syncs. session.idle fires when a session's run ends
// (packages/opencode/src/session/status.ts).
import { spawn, spawnSync } from "node:child_process";

${RUN}

export const MemholePlugin = async () => ({
  event: async ({ event }) => {
    if (event.type === "session.idle") index();
  },
});
` },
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
        Stop: [{ type: "command", command: "node ./hook.mjs stop", timeout: 10 }],
      } }, null, 2) + "\n",
      "hook.mjs": AGY_HOOK,
      "sidecars/pane/sidecar.json": JSON.stringify({ command: "memhole", args: ["pane"], env: { MEMHOLE_SAVE_FOR: "antigravity" },
        restart_policy: "always", display_name: "memhole repeats", has_web_ui: true,
        description: "What you keep asking across chats, as drafts to save as a skill or a rule, and the skills and rules in use.",
        ui_config: { display_name: "memhole repeats", views: [{ path: "/", entrypoint: "SIDECAR_UI_ENTRYPOINT_AUX_PANE", title: "memhole repeats" }] } }, null, 2) + "\n",
      "rules/AGENTS.md": `${MARK_MD}

${USE_FIRST_TEXT}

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

export function addAddon(agent: AddonAgent): string {
  const file = addonPath(agent);
  if (addonState(agent) === "other") throw new Error(`${file} is a file memhole did not write; move it, then run memhole hooks add ${agent} again`);
  mkdirSync(ADDONS[agent].dir(), { recursive: true });
  for (const [name, text] of Object.entries(ADDONS[agent].files)) {
    mkdirSync(dirname(join(ADDONS[agent].dir(), name)), { recursive: true });
    writeFileSync(join(ADDONS[agent].dir(), name), text);
  }
  if (ADDONS[agent].skills && existsSync(SKILLS)) cpSync(SKILLS, join(ADDONS[agent].dir(), "skills"), { recursive: true, force: true });
  return file;
}

export function removeAddon(agent: AddonAgent): boolean {
  const state = addonState(agent);
  if (state === "other") throw new Error(`${addonPath(agent)} is a file memhole did not write, so it stays`);
  if (state === "off") return false;
  for (const name of Object.keys(ADDONS[agent].files)) rmSync(join(ADDONS[agent].dir(), name), { force: true });
  for (const name of Object.keys(ADDONS[agent].files)) {
    for (let dir = dirname(name); dir !== "."; dir = dirname(dir)) { try { rmdirSync(join(ADDONS[agent].dir(), dir)); } catch { break; } }
  }
  if (ADDONS[agent].skills) rmSync(join(ADDONS[agent].dir(), "skills"), { recursive: true, force: true });
  if (agent === "antigravity") { try { rmdirSync(ADDONS[agent].dir()); } catch {} }
  return true;
}
