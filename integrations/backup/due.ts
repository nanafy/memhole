import { lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readWaits, waitLines } from "../../core/restore-waits.ts";
import { indexPath, readUserConfigOrNull } from "../../core/user-config.mjs";
import { BackupBusy, backupTo, homeIn, keptFolder, lastPath } from "./commands.ts";
import { isListName } from "./store.ts";

export const EVERY_MS = 60 * 60 * 1000;
export type Last = { ok: boolean; at: number; folder: string; list?: string; why?: string };
export function lastBackup(index = resolve(indexPath())): Last | null {
  try { const last = JSON.parse(readFileSync(lastPath(index), "utf8")); return typeof last?.at === "number" && typeof last.ok === "boolean" ? last : null; } catch { return null; }
}

export async function backupDue(now = Date.now(), run: typeof backupTo = backupTo): Promise<"off" | "early" | "busy" | "waiting" | "done" | "failed"> {
  const index = resolve(indexPath()), folder = keptFolder(index), last = lastBackup(index);
  if (!folder) {
    try { if (JSON.parse(readFileSync(lastPath(index), "utf8")).ok === false) rmSync(lastPath(index), { force: true }); } catch {  }
    return "off";
  }
  if (last && Math.abs(now - last.at) < EVERY_MS) return "early";
  const fail = (why: string) => { writeFileSync(lastPath(index), JSON.stringify({ ok: false, at: now, folder, why }) + "\n"); return "failed" as const; };
  const home = homeIn(folder, index);
  let begun = false;
  try { begun = !!home && readdirSync(join(home, "lists")).some((name) => isListName(`lists/${name}`) && lstatSync(join(home, "lists", name)).isFile()); } catch {  }
  if (!begun) return fail(`${folder} does not hold this index's backup now. Is the drive there? Nothing was changed. memhole backup to "${folder}" by hand starts it anew.`);
  try {
    const config = readUserConfigOrNull();
    if (config && waitLines(readWaits(index, config)).length) return "waiting";
    await run(folder);
    return "done";
  } catch (e) {
    if (e instanceof BackupBusy || String((e as { code?: unknown }).code).startsWith("SQLITE_BUSY")) return "busy";
    return fail((e as Error).message);
  }
}
