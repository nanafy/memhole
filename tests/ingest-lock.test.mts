import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { IngestBusyError, acquireIngestLock } from "../core/ingest-lock.ts";
import { tryLock } from "../core/file-lock.mjs";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const root = mkdtempSync(join(tmpdir(), "ingest-lock-"));
const db = join(root, "memory.db");
const busy = () => { try { acquireIngestLock(db, () => {})(); return false; } catch (e) { return e instanceof IngestBusyError; } };

const holderFile = join(root, "holder.mts");
const url = (file: string) => JSON.stringify(pathToFileURL(join(process.cwd(), "core", file)).href);
writeFileSync(holderFile, `import { acquireIngestLock } from ${url("ingest-lock.ts")};
import { tryLock } from ${url("file-lock.mjs")};
acquireIngestLock(process.argv[2], () => {});
// The release function is dropped on purpose: the lock must hold anyway.
tryLock(process.argv[3]);
console.log("held");
setInterval(() => (globalThis as any).gc(), 100);
`);
const bare = join(root, "bare.lock");
const holder = spawn(process.execPath, ["--expose-gc", "--import", "tsx", holderFile, db, bare], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((resolve) => createInterface({ input: holder.stdout! }).once("line", resolve));
await new Promise((r) => setTimeout(r, 1000));
ok(busy(), "a lock held in another process refuses this one, after that process collected its garbage");
ok(tryLock(bare) === null, "a lock whose holder dropped its release function still holds, after that process collected its garbage");
const text = readFileSync(db + ".lock", "utf8");
ok(text.match(/pid\s+(\d+)/)?.[1] === String(holder.pid), `the old lock file names the holder, so memhole 1.8.0 reports busy too (${text})`);

holder.kill("SIGKILL");
await new Promise((r) => holder.once("exit", r));
const t = Date.now();
let release: (() => void) | null = null;
try { release = acquireIngestLock(db, () => {}); } catch {  }
ok(!!release && Date.now() - t < 1000, `after a hard kill of the holder the next job gets the lock at once (${Date.now() - t} ms)`);
release?.();
ok(!existsSync(db + ".lock"), "the old file the dead holder left is replaced, then removed on release");

writeFileSync(db + ".lock", `pid ${process.pid} memhole-lock`);
ok(!busy(), "an old lock file this version wrote is ignored, whatever process it names");

writeFileSync(db + ".lock", `pid ${process.pid}`);
ok(busy(), "an old lock file from an older memhole whose process lives refuses the job");
writeFileSync(db + ".lock", "pid 999999999");
ok(!busy() && !existsSync(db + ".lock"), "an old lock file from an older memhole whose process ended is cleared");

writeFileSync(db + ".lock", "");
ok(busy() && existsSync(db + ".lock"), "an empty old lock file a few seconds old refuses the job");
const minuteAgo = new Date(Date.now() - 60_000);
utimesSync(db + ".lock", minuteAgo, minuteAgo);
ok(!busy() && !existsSync(db + ".lock"), "an empty old lock file a minute old is cleared");

const first = acquireIngestLock(db, () => {});
ok(busy(), "a second job in the same process is refused");
first();
ok(!busy(), "after release the lock is free");

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
