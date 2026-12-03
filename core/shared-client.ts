import net from "node:net";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, unlinkSync, closeSync } from "node:fs";
import { join } from "node:path";
import { userInfo } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { getConfig } from "./config.ts";
import { entryArgs } from "./entries.mjs";

export class SharedUnavailable extends Error {}

export type Call = { tool: string; args: unknown; private: boolean; folder: string; chat?: string };
export type Reply = { ok: true; text: string } | { ok: false; reason: "stale" | "auth" | "busy" | "error"; message?: string };

const MAX_SOCKET_PATH = 100;
const STARTUP_MS = 45_000;

export const serverVersion = (): string =>
  (JSON.parse(readFileSync(join(getConfig().repoRoot, "package.json"), "utf8")) as { version: string }).version;

export const tokenPath = () => join(getConfig().home, "server.token");

export function endpoint(): string {
  const id = createHash("sha1").update(getConfig().home).digest("hex").slice(0, 10);
  if (process.platform === "win32") return `\\\\.\\pipe\\memsearch-${userInfo().username}-${id}`;
  const dir = `/tmp/memsearch-${process.getuid?.() ?? 0}`;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, `${id}.sock`);
  if (Buffer.byteLength(path) > MAX_SOCKET_PATH) throw new SharedUnavailable(`socket path too long (${path})`);
  return path;
}

const connect = (path: string) => new Promise<net.Socket>((resolve, reject) => {
  const s = net.connect(path);
  s.once("connect", () => resolve(s));
  s.once("error", reject);
});

function exchange(sock: net.Socket, req: object): Promise<Reply> {
  return new Promise((resolve, reject) => {
    let buf = "";
    sock.on("data", (d) => {
      buf += d;
      const nl = buf.indexOf("\n");
      if (nl >= 0) { sock.destroy(); resolve(JSON.parse(buf.slice(0, nl)) as Reply); }
    });
    sock.once("close", () => reject(new SharedUnavailable("the server closed the connection")));
    sock.once("error", (e) => reject(new SharedUnavailable(e.message)));
    sock.write(JSON.stringify(req) + "\n");
  });
}

function startServer(): void {
  const { repoRoot, home } = getConfig();
  mkdirSync(home, { recursive: true });
  const log = openSync(join(home, "server.log"), "w");
  spawn(process.execPath, entryArgs("search-daemon"), {
    cwd: repoRoot, detached: true, stdio: ["ignore", log, log], windowsHide: true,
  }).unref();
  closeSync(log);
}

async function ensure(path: string): Promise<net.Socket> {
  let started = false;
  for (const deadline = Date.now() + STARTUP_MS; Date.now() < deadline; ) {
    try { return await connect(path); }
    catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (!started) {
        if (process.platform !== "win32" && code === "ECONNREFUSED" && existsSync(path)) unlinkSync(path);
        startServer();
        started = true;
      }
      await sleep(100);
    }
  }
  throw new SharedUnavailable(`the server did not come up in ${STARTUP_MS / 1000} s (see ${join(getConfig().home, "server.log")})`);
}

async function retire(path: string, token: string): Promise<void> {
  try { await exchange(await connect(path), { op: "shutdown", token }); } catch {  }
  for (let i = 0; i < 50; i++) {
    try { (await connect(path)).destroy(); await sleep(100); } catch { return; }
  }
}

export async function callShared(call: Call): Promise<string> {
  const path = endpoint();
  const version = serverVersion();
  let lastReason = "";
  for (let round = 0; round < 2; round++) {
    let reply: Reply;
    try {
      const sock = await ensure(path);
      let token = "";
      for (let i = 0; i < 50 && !token; i++) {
        try { token = readFileSync(tokenPath(), "utf8").trim(); } catch { await sleep(100); }
      }
      reply = await exchange(sock, { op: "call", token, version, ...call });
      if (!reply.ok && reply.reason === "stale") await retire(path, token);
    } catch (e) {
      if (!(e instanceof SharedUnavailable)) throw e;
      lastReason = e.message;
      continue;
    }
    if (reply.ok) return reply.text;
    lastReason = reply.message ?? reply.reason;
    if (reply.reason === "error") throw new Error(reply.message);
    if (reply.reason === "auth") await sleep(300);
    if (reply.reason === "busy") return JSON.stringify({ error: "the shared search server has too many requests waiting; try again" });
  }
  throw new SharedUnavailable(lastReason || "no answer");
}
