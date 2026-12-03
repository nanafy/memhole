import { openSync, readFileSync, statSync, unlinkSync, writeFileSync, closeSync } from "node:fs";
import { tryLock } from "./file-lock.mjs";

export class IngestBusyError extends Error {}

const MARK = "memhole-lock";
const FRESH_MS = 10_000;
const releases = new Map<string, () => void>();

export function acquireIngestLock(dbPath: string, log: (s: string) => void = (s) => console.error(s)): () => void {
  const system = tryLock(dbPath + ".ingest-lock");
  if (!system) throw new IngestBusyError(`REFUSING: another job is writing ${dbPath}.`);
  const old = dbPath + ".lock";
  try { claimOldLock(old, log); } catch (e) { system(); throw e; }
  const mine = `pid ${process.pid} ${MARK}`;
  const release = () => {
    if (releases.get(dbPath) !== release) return;
    releases.delete(dbPath);
    try { if (readFileSync(old, "utf8") === mine) unlinkSync(old); } catch {  }
    system();
  };
  releases.set(dbPath, release);
  return release;
}

export const heldIngestLock = (dbPath: string): (() => void) | undefined => releases.get(dbPath);

function claimOldLock(old: string, log: (s: string) => void): void {
  for (let attempt = 0; attempt < 2; attempt++) {
    let fd: number | undefined;
    try { fd = openSync(old, "wx"); } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code !== "EEXIST") throw new Error(`REFUSING: cannot create ${old}: ${e.message}`);
    }
    if (fd !== undefined) {
      try { writeFileSync(fd, `pid ${process.pid} ${MARK}`); } catch (err) {
        closeSync(fd);
        try { unlinkSync(old); } catch {  }
        throw new Error(`REFUSING: cannot write ${old}: ${(err as Error).message}`);
      }
      closeSync(fd);
      return;
    }
    let text = "";
    let mtime = 0;
    try { text = readFileSync(old, "utf8"); mtime = statSync(old).mtimeMs; } catch { continue; }
    if (!text.includes(MARK)) {
      const pid = Number(text.match(/pid\s+(\d+)/)?.[1]);
      if (pid) {
        if (alive(pid)) throw new IngestBusyError(`REFUSING: ${old} is held by an older memhole (process ${pid}) that is still running.`);
        log(`[ingest] cleared a lock file an older memhole left behind (its process ${pid} has ended).`);
      } else {
        if (Date.now() - mtime < FRESH_MS) throw new IngestBusyError(`REFUSING: ${old} was just created and names no process yet.`);
        log(`[ingest] cleared a lock file that names no process (a job stopped while it took the lock).`);
      }
    }
    try { unlinkSync(old); } catch {  }
  }
  throw new Error(`REFUSING: ${old} exists and could not be cleared. Delete it to force.`);
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; }
}
