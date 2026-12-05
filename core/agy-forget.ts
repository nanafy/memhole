import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scrubAgyShared } from "./agy-scrub.ts";
import { isSessionId } from "./forget-list.mjs";

export const OPEN_MS = 30 * 60_000;
const QUIET_MS = 5 * 60_000;

export const SEALED = "This chat is forgotten and sealed. Start a new agy chat to keep working.";

export const FORGOTTEN =
  "This chat is forgotten. Search hides it at once, in every mode, and memhole stores nothing more from it. A sweep " +
  "deletes its rows from the index and every copy in other chats, and once agy has left the chat quiet for five " +
  "minutes, its folder under brain/, its database under conversations/, and its entries in agy's list of chats, its " +
  "summary file, its last-chat cache and its history of typed prompts. agy's logs keep the chat's id. " +
  "This chat is sealed: start a new agy chat to keep working.";

export const agyData = (env = process.env) => env.PLUGIN_DATA ?? "";

export function agyChat(data = agyData(), now = Date.now()): { session: string } | { error: string } | null {
  if (!data) return null;
  let names: string[] = [];
  try { names = readdirSync(join(data, "turns")); } catch {  }
  const open = names.filter((sid) => {
    if (!isSessionId(sid)) return false;
    try {
      const t = JSON.parse(readFileSync(join(data, "turns", sid), "utf8"));
      return t.open === true && now - Date.parse(t.at) < OPEN_MS;
    } catch { return false; }
  });
  if (open.length === 1) return { session: open[0] };
  return { error: open.length ? `${open.length} agy chats have a turn running, so memhole cannot tell which one asked` : "the memhole plugin's hook has seen no agy chat with a turn running; is `memhole hooks add antigravity` installed?" };
}

export function sealAgy(data: string, session: string): void {
  if (!isSessionId(session)) throw new Error(`not a session id: ${session}`);
  mkdirSync(join(data, "sealed"), { recursive: true });
  writeFileSync(join(data, "sealed", session), new Date().toISOString());
}

export const ownFiles = (home: string, sid: string) =>
  [join(home, "brain", sid), ...["", "-wal", "-shm", "-journal"].map((end) => join(home, "conversations", `${sid}.db${end}`))];

function newest(p: string): number {
  const s = statSync(p);
  if (!s.isDirectory()) return s.mtimeMs;
  return readdirSync(p).reduce((most, name) => Math.max(most, newest(join(p, name))), s.mtimeMs);
}

export function forgetAgyFiles(home: string, data: string, sids: string[], now = Date.now(), log: (s: string) => void = () => {}): string[] {
  const done: string[] = [], quiet: string[] = [];
  for (const sid of sids) {
    if (!isSessionId(sid)) continue;
    try {
      const files = ownFiles(home, sid).filter((p) => existsSync(p));
      const turn = data ? join(data, "turns", sid) : "";
      let open = false;
      try { const t = JSON.parse(readFileSync(turn, "utf8")); open = t.open === true && now - Date.parse(t.at) < OPEN_MS; } catch {  }
      if (open || files.some((p) => now - newest(p) < QUIET_MS)) continue;
      quiet.push(sid);
      if (!files.length) continue;
      for (const p of files) rmSync(p, { recursive: true, force: true, maxRetries: 3 });
      if (turn) rmSync(turn, { force: true });
      done.push(sid);
      log(`\nforgot agy chat ${sid}: deleted its folder under brain/ and its database under conversations/\n`);
    } catch (e) { log(`\nforget: agy chat ${sid} waits for the next sweep: ${(e as Error).message}\n`); }
  }
  const { changed, failed } = scrubAgyShared(home, quiet);
  if (changed.length) log(`\nforget: removed forgotten agy chats from ${changed.join(", ")}\n`);
  for (const f of failed) log(`\nforget: an agy shared file waits for the next sweep: ${f}\n`);
  return done;
}
