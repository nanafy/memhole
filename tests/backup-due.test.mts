import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "memhole-backup-due-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
const home = join(dir, "home"), index = join(home, "memory.db");
mkdirSync(home);
Object.assign(process.env, { MEMHOLE_HOME: home, MEMHOLE_DB: index, MEMHOLE_CONFIG: join(home, "config.json"), CLAUDE_HOME: join(dir, "claude"), CLAUDE_CONFIG_DIR: join(dir, "claude"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved") });

const { EMBED_DIM, openDb } = await import("../core/db.ts");
const { backupTo, runBackupCommand } = await import("../integrations/backup/commands.ts");
const { EVERY_MS, backupDue, lastBackup } = await import("../integrations/backup/due.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
let made = 0;
function add(n: number) {
  const db = openDb(index), v = Buffer.from(new Float32Array(EMBED_DIM).fill(0.1).buffer);
  for (let i = 0; i < n; i++) {
    const text = `walrus number ${++made}`;
    const doc = db.prepare("INSERT INTO docs(source, project, session_id, role, path, hash, text) VALUES ('transcript', 'p', 's', 'user', '/old/f', ?, ?)").run(`h${made}`, text).lastInsertRowid;
    const id = BigInt(db.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)").run(doc, text).lastInsertRowid);
    db.prepare("INSERT INTO vec(rowid, embedding, project, source, agent) VALUES (?, ?, 'p', 'transcript', 'claude')").run(id, v);
    db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(id, text);
  }
  db.close();
}
const drive = (name: string) => { const d = join(dir, name); mkdirSync(d); return d; };
const lists = (folder: string) => {
  const root = join(folder, "memhole-backup");
  return existsSync(root) ? readdirSync(root).flatMap((m) => (existsSync(join(root, m, "lists")) ? readdirSync(join(root, m, "lists")) : [])).map((n) => Number(n.split("-")[0])).sort((a, b) => a - b) : [];
};
const everything = (folder: string) => readdirSync(folder, { recursive: true }).length;
const quiet = () => {};
const keep = (folder: string | null) => (folder ? writeFileSync(index + ".backup-folder", JSON.stringify(folder) + "\n") : rmSync(index + ".backup-folder", { force: true }));

add(20);
const cloud = drive("cloud");
ok((await backupDue()) === "off" && lastBackup() === null, "with no folder remembered nothing runs and nothing is written");

keep(cloud);
ok((await backupDue()) === "failed" && everything(cloud) === 0 && lastBackup()?.ok === false && /does not hold this index's backup/.test(lastBackup()?.why ?? ""), "by itself it never begins a backup: an empty folder stays empty, and the failure is written down");
ok((await backupDue(Date.now() + 1000)) === "early", "a failure counts as a try, so a broken folder is not asked again within the hour");
keep(null);

const told: string[] = [];
ok((await runBackupCommand({ cmd: "backup", folder: cloud, verify: false, replace: false, takeOver: false }, (l) => told.push(l), quiet)) === 0 && JSON.parse(readFileSync(index + ".backup-folder", "utf8")) === cloud && told.some((l) => /by itself/.test(l)) && lastBackup()?.ok === true,
  "the folder a person backs up to is remembered, the backup says so, and the last good backup is written down");
add(5);
ok((await backupDue()) === "early" && lists(cloud).join() === "1", "within the hour after a backup none runs");
ok((await backupDue(Date.now() + EVERY_MS + 1)) === "done" && lists(cloud).join() === "1,2", "an hour later the next call backs up what is new, into the same folder");
const again: string[] = [];
add(1);
ok((await runBackupCommand({ cmd: "backup", folder: "", verify: false, replace: false, takeOver: false }, (l) => again.push(l), quiet)) === 0 && lists(cloud).join() === "2,3" && !again.some((l) => /by itself/.test(l)), "memhole backup with no folder goes to the remembered one, and does not say again that it is remembered");

const other = drive("other");
keep(other);
ok((await backupDue(Date.now() + 2 * EVERY_MS)) === "failed" && everything(other) === 0 && lastBackup()?.ok === false, "a folder without this index's backup gets nothing, and the last good backup no longer counts as the state");
keep(join(dir, "no-such-drive"));
ok((await backupDue(Date.now() + 4 * EVERY_MS)) === "failed" && !existsSync(join(dir, "no-such-drive")), "a folder that is not there is not made");
keep(cloud);

ok((await backupDue(Date.now() + 6 * EVERY_MS, async () => { throw new Error("the disk is full"); })) === "failed" && lastBackup()?.why === "the disk is full", "a backup that fails is written down with its reason");
const { BackupBusy } = await import("../integrations/backup/commands.ts");
const before = readFileSync(index + ".backup-last", "utf8");
ok((await backupDue(Date.now() + 8 * EVERY_MS, async () => { throw new BackupBusy("busy"); })) === "busy" && readFileSync(index + ".backup-last", "utf8") === before, "a backup that another job is in the way of leaves the record as it was, so the next call tries again");
const stray = drive("stray"), id = readFileSync(index + ".backup-id", "utf8").trim();
mkdirSync(join(stray, "memhole-backup", id, "lists"), { recursive: true });
writeFileSync(join(stray, "memhole-backup", id, "lists", "desktop.ini"), "x");
keep(stray);
ok((await backupDue(Date.now() + 10 * EVERY_MS)) === "failed" && everything(stray) === 4, "a stray file where the lists would be does not pass for a backup: nothing is written");
keep(cloud);
const elsewhere = drive("elsewhere"), heard: string[] = [];
ok((await runBackupCommand({ cmd: "backup", folder: elsewhere, verify: false, replace: false, takeOver: false }, (l) => heard.push(l), quiet)) === 0 && heard.some((l) => /From now on/.test(l) && l.includes(elsewhere)) && JSON.parse(readFileSync(index + ".backup-folder", "utf8")) === elsewhere,
  "a backup by hand to another folder moves the backups by themselves there, and says so");
keep(cloud);
const Database = (await import("better-sqlite3")).default;
const tomb = (sql: string) => { const db = new Database(index); try { db.exec(sql); } finally { db.close(); } };
tomb("INSERT INTO sync_tomb(hash) SELECT hash FROM docs LIMIT 1");
const kept = lists(cloud).join();
ok((await backupDue(Date.now() + 12 * EVERY_MS)) === "waiting" && lists(cloud).join() === kept, "while a removed turn is still in the index the run by itself waits, and the folder keeps the backups it has");
tomb("DELETE FROM sync_tomb");
ok(EVERY_MS === 60 * 60 * 1000, "the wait between two backups is one hour");
const odd = drive("odd");
mkdirSync(join(odd, "memhole-backup", id, "lists", "1-aaaaaaaa.json"), { recursive: true });
for (const name of ["1-12345678 (1).json", "123-report.json"]) writeFileSync(join(odd, "memhole-backup", id, "lists", name), "{}");
keep(odd);
ok((await backupDue(Date.now() + 13 * EVERY_MS)) === "failed" && !existsSync(join(odd, "memhole-backup", id, "blobs")), "a conflict copy of a list, another json file and a folder named as a list are no backup: nothing is written");
keep(cloud);
ok((await backupDue(lastBackup()!.at - 1000)) === "early", "a clock set back within the hour starts no backup");
await backupDue(Date.now() + 14 * EVERY_MS, async () => { throw new Error("the disk is full"); });
const { backupFailed } = await import("../core/sweep-queue.mjs");
const red = backupFailed({ db: index } as never), said: string[] = [];
ok(red && (await runBackupCommand({ cmd: "backup", folder: "", verify: false, replace: false, takeOver: false, off: true }, (l) => said.push(l), quiet)) === 0 && said.some((l) => /no longer backs up by itself/.test(l)) && !existsSync(index + ".backup-folder") && !backupFailed({ db: index } as never) && (await backupDue(Date.now() + 16 * EVERY_MS)) === "off" && lists(cloud).join() === kept,
  "memhole backup off ends the backups by themselves, the footer says nothing of the failure any more, and the backups that were written stay");
keep(cloud);
await backupDue(Date.now() + 17 * EVERY_MS, async () => { throw new Error("the disk is full"); });
keep(null);
ok(backupFailed({ db: index } as never) && (await backupDue()) === "off" && !backupFailed({ db: index } as never), "with the folder's file gone, a failure that was written down goes at the next call");
keep(cloud);
await backupDue(Date.now() + 18 * EVERY_MS, async () => { throw new Error("the disk is full"); });

const spaced = drive("Archive\u00a0"), { keptFolder } = await import("../integrations/backup/commands.ts");
ok((await runBackupCommand({ cmd: "backup", folder: spaced, verify: false, replace: false, takeOver: false }, quiet, quiet)) === 0 && keptFolder() === spaced && (await runBackupCommand({ cmd: "backup", folder: "", verify: false, replace: false, takeOver: false }, quiet, quiet)) === 0 && lists(spaced).length === 2 && !existsSync(join(dir, "Archive")),
  "a folder name that ends in a nonbreaking space is remembered as it is, and the next backup goes into that folder");
keep(cloud);

const { ENTRY_ROOT, entryArgs } = await import("../core/entries.mjs");
const { spawnSync } = await import("node:child_process");
await backupTo(cloud);
const good = lastBackup()!, was = lists(cloud).at(-1)!;
writeFileSync(index + ".backup-last", JSON.stringify({ ...good, at: good.at - 2 * EVERY_MS }));
add(1);
const worker = spawnSync(process.execPath, entryArgs("sweep-queue"), { cwd: ENTRY_ROOT, env: process.env, encoding: "utf8", windowsHide: true });
ok(worker.status === 0 && lists(cloud).at(-1) === was + 1 && lastBackup()?.ok === true, `the sweep queue's worker backs up when one is due (${worker.stderr.trim().slice(0, 200)})`);
await backupDue(Date.now() + 18 * EVERY_MS, async () => { throw new Error("the disk is full"); });

const { runSweeps, sweepPaths, sweepStatus } = await import("../core/sweep-queue.mjs");
const paths = sweepPaths(index);
writeFileSync(paths.request, "1:a\n");
writeFileSync(paths.worker, String(process.pid));
const lost = await runSweeps(paths, async () => 0);
rmSync(paths.worker);
const won = await runSweeps(paths, async () => 0);
writeFileSync(paths.request, "1:a\n2:b\n");
const left = await runSweeps(paths, async () => 1, { timeoutMs: 50, pollMs: 1 });
ok(!lost && won === true && !left, "the queue says who swept: not the worker that found it held, and not one that leaves a request behind");
writeFileSync(paths.request, "1:a\n"); writeFileSync(paths.done, "1:a");
const failing = sweepStatus(paths)?.state;
await backupTo(cloud);
ok(failing === "backup failed" && sweepStatus(paths)?.state === "done", "while the last backup failed the footer says so, and a good backup clears it");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
