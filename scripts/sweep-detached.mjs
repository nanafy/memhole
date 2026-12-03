import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { recordClosed } from "../core/closed-chats.mjs";
import { requestSweep } from "../core/sweep-queue.mjs";

const pluginRoot = process.env.MEMHOLE_PLUGIN_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), "..");
try { if (!process.stdin.isTTY) recordClosed(JSON.parse(readFileSync(0, "utf8") || "{}").session_id); } catch {  }
let request;
try { request = requestSweep(); } catch { process.exit(0); }
if (process.platform === "win32") {
  spawn("wscript", [join(pluginRoot, "scripts", "win", "sweep-window.vbs"), request], { detached: true, stdio: "ignore", windowsHide: true }).unref();
}
