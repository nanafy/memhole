import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import type { Backend } from "./backend.ts";
import { codexThreads } from "./codex-chat.ts";
import { codexContextFiles, codexPath } from "./codex-context.mjs";
import { getConfig } from "./config.ts";
import { nativeCodex } from "./forget-list.mjs";
import { linesOf } from "./lines.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { VERSION } from "./usage.ts";

function deleteThread(home: string, threadId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn("codex", ["app-server"], {
      cwd: home, env: { ...process.env, CODEX_HOME: home }, shell: process.platform === "win32", windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let done = false, ready = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.stdin.end();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => { finish(new Error("Codex did not answer")); child.kill(); }, 15_000);
    child.once("error", finish);
    child.stdin.on("error", finish);
    child.once("close", () => finish(new Error("Codex closed without answering")));
    const send = (method: string, params: object, id?: number) =>
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const answer = (line: string) => {
      if (done) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (!message || message.method || message.id !== (ready ? 2 : 1)) return;
      if (message.error || !message.result) return finish(new Error(message.error?.message ?? "Codex refused"));
      if (ready) return finish();
      if (codexPath(message.result.codexHome) !== codexPath(home)) return finish(new Error("Codex opened another home"));
      ready = true;
      send("initialized", {});
      send("thread/delete", { threadId }, 2);
    };
    (async () => { for await (const line of linesOf(child.stdout)) answer(line); })().catch(finish);
    send("initialize", { clientInfo: { name: "memhole", version: VERSION } }, 1);
  });
}

export async function deleteClosedCodex(be: Backend, log: (s: string) => void, remove = deleteThread) {
  const pending = nativeCodex(readUserConfigOrNull()).filter(({ session }) =>
    existsSync(codexContextFiles(session)[0] + ".closed") && !be.sessionRows(session).length);
  if (!pending.length) return;
  const home = getConfig().codexHome;
  const { standalone, unread } = await codexThreads(home);
  if (unread.length) { log("\nforget: unread Codex rollouts, keeping the agent's copies\n"); return; }
  for (const { session, native } of pending) {
    const marker = codexContextFiles(session)[0] + ".closed";
    try {
      if (standalone.get(session) !== native || readFileSync(marker, "utf8") !== native) continue;
      await remove(home, session);
      rmSync(marker, { force: true });
    } catch (e) { log(`\nforget: Codex delete of ${session} waits: ${(e as Error).message}\n`); }
  }
}
