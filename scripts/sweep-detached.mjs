import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { closedChats, recordClosed } from "../core/closed-chats.mjs";
import { liveSessions } from "../core/live-sessions.ts";
import { requestSweep } from "../core/sweep-queue.mjs";
import { readUserConfigOrNull, wantsSweepWindow } from "../core/user-config.mjs";
import { forgetCuts, forgottenSessions } from "../core/forget-list.mjs";

const pluginRoot = process.env.MEMHOLE_PLUGIN_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..");
let request, chat;
try {
  const hook = process.stdin.isTTY ? {} : JSON.parse(readFileSync(0, "utf8") || "{}");
  recordClosed(hook.session_id);
  const config = readUserConfigOrNull(), leaving = [...forgottenSessions(config), ...forgetCuts(config).keys()];
  const closed = closedChats(), open = [...liveSessions(dirname(dirname(hook.transcript_path)))].some((sid) => !closed.has(sid));
  if (config && open && !leaving.includes(hook.session_id)) chat = hook.transcript_path;
} catch {  }
try { request = requestSweep(undefined, undefined, chat); } catch { process.exit(0); }
try {
  if (process.platform === "win32" && wantsSweepWindow()) {
    spawn("wscript", [join(pluginRoot, "scripts", "win", "sweep-window.vbs"), request], { detached: true, stdio: "ignore", windowsHide: true })
      .on("error", () => {}).unref();
  }
} catch {  }
