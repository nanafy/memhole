import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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

export const ADDONS = {
  pi: {
    dir: () => join(getConfig().piHome, "extensions"),
    text: `${MARK} pi; memhole hooks remove pi deletes it.
// After each reply, memhole indexes this chat and syncs. agent_settled fires once pi has stopped for good,
// after its retries and follow-ups (docs/extensions.md, "agent_start / agent_end / agent_before_settle / agent_settled").
import { spawn, spawnSync } from "node:child_process";

${RUN}

export default function (pi) {
  pi.on("agent_settled", () => index());
}
`,
  },
  opencode: {
    dir: () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode", "plugins"),
    text: `${MARK} opencode; memhole hooks remove opencode deletes it.
// After each reply, memhole indexes this chat and syncs. session.idle fires when a session's run ends
// (packages/opencode/src/session/status.ts).
import { spawn, spawnSync } from "node:child_process";

${RUN}

export const MemholePlugin = async () => ({
  event: async ({ event }) => {
    if (event.type === "session.idle") index();
  },
});
`,
  },
} as const;

export type AddonAgent = keyof typeof ADDONS;
export const isAddonAgent = (a: string): a is AddonAgent => Object.hasOwn(ADDONS, a);
export const addonPath = (agent: AddonAgent) => join(ADDONS[agent].dir(), "memhole.js");

export function addonState(agent: AddonAgent): "on" | "off" | "other" {
  const file = addonPath(agent);
  if (!existsSync(file)) return "off";
  return readFileSync(file, "utf8").startsWith(MARK) ? "on" : "other";
}

export function addAddon(agent: AddonAgent): string {
  const file = addonPath(agent);
  if (addonState(agent) === "other") throw new Error(`${file} is a file memhole did not write; move it, then run memhole hooks add ${agent} again`);
  mkdirSync(ADDONS[agent].dir(), { recursive: true });
  writeFileSync(file, ADDONS[agent].text);
  return file;
}

export function removeAddon(agent: AddonAgent): boolean {
  const state = addonState(agent);
  if (state === "other") throw new Error(`${addonPath(agent)} is a file memhole did not write, so it stays`);
  if (state === "off") return false;
  rmSync(addonPath(agent));
  return true;
}
