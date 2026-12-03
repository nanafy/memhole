import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isSessionId } from "./forget-list.mjs";

const CLAUDE_PID = "MEMHOLE_CLAUDE_PID";
const TRIES = 5, WAIT_MS = 50;
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export type ThisChat = { session: string; transcript?: string } | { error: string };

export function thisChat(projectsDir: string, pid = process.env[CLAUDE_PID], findTranscript = true): ThisChat {
  if (!pid || !/^\d+$/.test(pid)) return { error: "this server was not started by a Claude Code window" };
  let s: { pid?: unknown; sessionId?: unknown } | null = null;
  for (let i = 0; i < TRIES && !s; i++) {
    try { s = JSON.parse(readFileSync(join(dirname(projectsDir), "sessions", `${pid}.json`), "utf8")); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") break;
      if (i < TRIES - 1) pause(WAIT_MS);
    }
  }
  if (!s) return { error: `the Claude Code window ${pid} keeps no readable record of its chat` };
  if (String(s.pid) !== pid || !isSessionId(s.sessionId)) return { error: `the record for window ${pid} names no chat` };
  const session = s.sessionId as string;
  if (!findTranscript) return { session };
  let projects: string[] = [];
  try { projects = readdirSync(projectsDir); } catch {  }
  const transcript = projects.map((p) => join(projectsDir, p, `${session}.jsonl`)).find((fp) => existsSync(fp));
  return transcript ? { session, transcript } : { session };
}
