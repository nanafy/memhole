import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const dir = mkdtempSync(join(tmpdir(), "memhole-backup-cmd-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
const home = join(dir, "home"), index = join(home, "memory.db"), config = join(dir, "elsewhere", "config.json");
for (const d of [home, dirname(config), join(dir, "drive")]) mkdirSync(d);
Object.assign(process.env, { MEMHOLE_HOME: home, MEMHOLE_DB: index, MEMHOLE_CONFIG: config, HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved") });

const { parseArgs } = await import("../core/cli.ts");
const { openDb, SCHEMA_VERSION } = await import("../core/db.ts");
const { tryLock } = await import("../core/file-lock.mjs");
const { acquireIngestLock } = await import("../core/ingest-lock.ts");
const { readRun } = await import("../core/backup-rows.ts");
const { BackupBusy, backupTo, indexLock, runBackupCommand, unfit } = await import("../integrations/backup/commands.ts");
const { folderPlace } = await import("../integrations/backup/folder.ts");
const { BackupRefused, openStore } = await import("../integrations/backup/store.ts");
const { makeBackend } = await import("../core/backend.ts");
const { HELD_SWEEP } = await import("../core/restore-hold.ts");
const { sweepPaths } = await import("../core/sweep-queue.mjs");
const { searchTool } = await import("../core/tools.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const thrown = async (run: () => unknown) => { try { await run(); return null; } catch (e) { return e as Error; } };
const sql = (path: string, text: string) => { const db = new Database(path); try { db.exec(text); } finally { db.close(); } };
const reach = (path: string, id: number) => sql(path, `INSERT INTO meta (key, value) VALUES ('last_doc_id', '${id}') ON CONFLICT (key) DO UPDATE SET value = excluded.value`);
const beside = (folder: string) => (existsSync(folder) ? readdirSync(folder).filter((n) => !/-(wal|shm)$/.test(n)).sort().join(" ") : "none");
const drive = (name: string) => { const d = join(dir, name); mkdirSync(d, { recursive: true }); return d; };
const machines = (folder: string) => (existsSync(join(folder, "memhole-backup")) ? readdirSync(join(folder, "memhole-backup")) : []);
const storeOf = (folder: string) => openStore(folderPlace(join(folder, "memhole-backup", machines(folder)[0])));
const said = async (folder: string, opts = {}) => { const lines: string[] = []; await backupTo(folder, opts, (l) => lines.push(l)); return lines; };

const to = parseArgs(["backup", "to", "My", "Drive", "--verify", "--take-over"]);
ok(to.cmd === "backup" && to.folder === "My Drive" && to.verify && to.takeOver && !to.replace, "backup to <folder> is the backup, with a folder name the shell split joined back");
ok(parseArgs(["backup", "plans"]).cmd === "search" && parseArgs(["backup to x"]).cmd === "search" && parseArgs(["--", "backup", "to", "x"]).cmd === "search" && parseArgs(["backup", "to", "x", "--k", "3"]).cmd === "search", "other words after backup, one quoted query, words after -- and a search flag stay a search");
const off = parseArgs(["backup", "off"]);
ok(off.cmd === "backup" && off.off === true && parseArgs(["backup", "off", "now"]).cmd === "search" && (await thrown(() => parseArgs(["backup", "off", "--verify"])))?.message.includes("does not go with") === true, "backup off ends the backups by themselves, takes no flag, and with another word it is a search");
const bare = parseArgs(["backup"]);
ok(bare.cmd === "backup" && bare.folder === "" && (await thrown(() => parseArgs(["backup", "to"])))?.message.includes("needs a folder") === true, "backup alone is a backup to the remembered folder, and backup to says that a folder is missing");
ok(["--replace=false", "--take-over=0", "--verify=no"].every((flag) => /takes no value/.test((() => { try { parseArgs(["backup", "to", "x", flag]); return ""; } catch (e) { return (e as Error).message; } })())), "a flag of the backup given with a value is a mistake to name, as --replace=false would read as --replace");
const lead = parseArgs(["backup", "to", " drive"]);
ok(lead.cmd === "backup" && lead.folder === " drive", "a folder name is taken as it was typed, a space at its start too");
const serve = parseArgs(["sync", "serve", "--backup", "DIR"]);
ok(serve.cmd === "sync" && serve.verb === "serve" && serve.flags.backup === "DIR", "sync serve --backup DIR is still the sync server's own copy");

const wrong = (...argv: string[]) => { try { parseArgs(argv); return ""; } catch (e) { return (e as Error).message; } };
const from = parseArgs(["restore", "from", "My Drive", "--previous"]), typed = parseArgs(["restore", "from", " drive"]), fin = parseArgs(["restore", "finish", "--without-files"]), unflagged = parseArgs(["restore", "finish"]);
ok(from.cmd === "restore" && from.verb === "from" && from.folder === "My Drive" && from.previous && typed.cmd === "restore" && typed.verb === "from" && typed.folder === " drive" && !typed.previous,
  "restore from <folder> is the restore, with the folder as one word taken as typed, and --previous only when it is given");
ok([["restore", "from", "cloud", "backup"], ["restore", "from", "foo", "--previous", "false"], ["restore", "from", "My", "Drive", "--previous"]].every((argv) => parseArgs(argv).cmd === "search"), "more than one word after restore from is a search, so a search for such words restores nothing and a value after --previous names no folder");
ok([wrong("restore", "from", "-h"), wrong("restore", "from", "-previous")].every((said) => said.includes("restore needs a folder")), "a word that begins with a dash is no folder");
ok(fin.cmd === "restore" && fin.verb === "finish" && fin.withoutFiles && unflagged.cmd === "restore" && unflagged.verb === "finish" && !unflagged.withoutFiles, "restore finish is the end of the hold, and without its flag it still reaches the command, which says what the flag gives up");
ok([["restore", "plans"], ["restore from x"], ["--", "restore", "from", "x"], ["restore", "from", "x", "--k", "3"], ["restore", "finish", "line"], ["restore", "finish", "--verify"], ["--whole", "restore", "from", "x"]].every((argv) => parseArgs(argv).cmd === "search"),
  "another word after restore, a word after finish, one quoted query, words after -- and a flag of another command stay a search");
ok([wrong("restore"), wrong("restore", "from"), wrong("restore", "from", " "), wrong("restore", "--previous")].every((said) => said.includes("restore needs a folder")), "restore alone and restore from say that a folder is missing");
ok(wrong("restore", "finish", "--previous").includes("--previous goes with memhole restore from") && wrong("restore", "from", "x", "--without-files").includes("--without-files goes with memhole restore finish"), "a flag of the other verb is a mistake to name, and neither a search nor a restore");
ok(/--previous takes no value/.test(wrong("restore", "from", "x", "--previous=false")) && /--without-files takes no value/.test(wrong("restore", "finish", "--without-files=no")), "a flag of the restore given with a value is a mistake to name, as --previous=false would read as --previous");

const odd = join(dir, "odd");
mkdirSync(odd);
const sources: [string, string, () => void][] = [
  ["a missing index", "no index", () => {}],
  ["a file of no bytes", "not a memhole index", () => writeFileSync(join(odd, "i.db"), "")],
  ["another program's SQLite file", "not a memhole index", () => sql(join(odd, "i.db"), "CREATE TABLE notes (t)")],
  ["a file whose only table is named docs", "not a memhole index", () => sql(join(odd, "i.db"), `CREATE TABLE docs (anything TEXT); PRAGMA user_version = ${SCHEMA_VERSION}`)],
  ["a file with tables of an index's names and none of its making", "not a memhole index", () => sql(join(odd, "i.db"), `PRAGMA user_version = ${SCHEMA_VERSION}; CREATE TABLE docs (id, agent, tool, kind); CREATE TABLE chunks (x); CREATE TABLE vec (project TEXT, source TEXT, agent TEXT); CREATE TABLE meta (key, value)`)],
  ["a file whose vector table is another module's", "not a memhole index", () => sql(join(odd, "i.db"), `PRAGMA user_version = ${SCHEMA_VERSION}; CREATE TABLE docs (id, source, project, session_id, role, ts, path, hash, text, kind, agent, tool); CREATE TABLE chunks (id, doc_id, text); CREATE TABLE meta (key, value); INSERT INTO meta VALUES ('embed_model', 'local'); CREATE VIRTUAL TABLE vec USING fts4(project TEXT, source TEXT, agent TEXT)`)],
  ["a file whose vector table names sqlite-vec in a comment only", "not a memhole index", () => sql(join(odd, "i.db"), `PRAGMA user_version = ${SCHEMA_VERSION}; CREATE TABLE docs (id, source, project, session_id, role, ts, path, hash, text, kind, agent, tool); CREATE TABLE chunks (id, doc_id, text); CREATE TABLE meta (key, value); INSERT INTO meta VALUES ('embed_model', 'local'); CREATE VIRTUAL TABLE vec USING fts4(project TEXT, source TEXT, agent TEXT /* formerly USING vec0( */)`)],
  ["a file whose vector table has no columns to filter by", "not a memhole index", () => { const db = new Database(join(odd, "i.db")); sqliteVec.load(db); db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}; CREATE TABLE docs (id, source, project, session_id, role, ts, path, hash, text, kind, agent, tool); CREATE TABLE chunks (id, doc_id, text); CREATE TABLE meta (key, value); INSERT INTO meta VALUES ('embed_model', 'local'); CREATE VIRTUAL TABLE vec USING vec0(embedding float[4])`); db.close(); }],
  ["a UTF-16 file", "not a memhole index", () => sql(join(odd, "i.db"), "PRAGMA encoding = 'UTF-16le'; CREATE TABLE notes (t)")],
];
process.env.MEMHOLE_DB = join(odd, "i.db");
for (const [what, word, make] of sources) {
  rmSync(join(odd, "i.db"), { force: true });
  make();
  const before = beside(odd), e = await thrown(() => backupTo(join(dir, "drive")));
  ok(e instanceof BackupRefused && e.message.includes(word) && beside(odd) === before && machines(join(dir, "drive")).length === 0 && !existsSync(join(dir, "drive", "memhole-backup")), `${what} is refused, and no file is made beside it or in the folder`);
}
process.env.MEMHOLE_DB = join(dir, "gone", "memory.db");
ok((await thrown(() => backupTo(join(dir, "drive")))) instanceof BackupRefused && !existsSync(join(dir, "gone")), "an index in a folder that is not there is refused, and the folder is still not there");
process.env.MEMHOLE_DB = index;

openDb(index).close();
const old = join(dir, "old.db");
openDb(old).close();
sql(old, "PRAGMA user_version = 4");
process.env.MEMHOLE_DB = old;
const older = await thrown(() => backupTo(join(dir, "drive")));
ok(older instanceof BackupRefused && older.message.includes("memhole index") && beside(dir).includes("old.db") && !beside(dir).includes("old.db.backup"), "an index of an older version is refused with the command that brings it up to date");
const hurts = [
  ["the text of its messages", "ALTER TABLE docs DROP COLUMN text"],
  ["the name of its model", "DELETE FROM meta WHERE key = 'embed_model'"],
  ["its chunk table", "DROP TABLE chunks"],
  ["the text of its chunks", "ALTER TABLE chunks DROP COLUMN text"],
  ["its messages to a view of their name", "DROP TABLE docs; CREATE VIEW docs AS SELECT 1 AS id, '' AS source, '' AS project, '' AS session_id, '' AS role, '' AS ts, '' AS path, '' AS hash, '' AS text, '' AS kind, '' AS agent, '' AS tool"],
  ["its messages to a view, behind a table that stands in for SQLite's list of tables", "CREATE TABLE snapshot AS SELECT * FROM pragma_table_list; ALTER TABLE snapshot RENAME TO pragma_table_list; ALTER TABLE docs RENAME TO archive; CREATE VIEW docs AS SELECT * FROM archive"],
  ["its messages to a keyword table of their name", "DROP TABLE docs; CREATE VIRTUAL TABLE docs USING fts5(id, source, project, session_id, role, ts, path, hash, text, kind, agent, tool)"],
];
for (const [n, [what, harm]] of hurts.entries()) {
  const hurtDb = join(dir, `hurt-${n}.db`);
  openDb(hurtDb).close();
  sql(hurtDb, harm);
  process.env.MEMHOLE_DB = hurtDb;
  const e = await thrown(() => backupTo(join(dir, "drive")));
  ok(e instanceof BackupRefused && e.message.includes("not a memhole index") && machines(join(dir, "drive")).length === 0, `an index that lost ${what} is refused`);
}
const lockedDb = join(dir, "locked.db");
openDb(lockedDb).close();
const holder = new Database(lockedDb);
holder.pragma("locking_mode = EXCLUSIVE");
holder.exec("BEGIN EXCLUSIVE");
process.env.MEMHOLE_DB = lockedDb;
const lockedOut = await thrown(() => backupTo(join(dir, "drive")));
holder.exec("COMMIT");
holder.close();
ok(lockedOut instanceof BackupBusy && lockedOut.message.includes("Another program holds") && machines(join(dir, "drive")).length === 0, "an index that another program holds is busy, and is not called a file that is no index");
process.env.MEMHOLE_DB = old;
sql(old, `PRAGMA user_version = ${SCHEMA_VERSION + 1}`);
const newerIndex = await thrown(() => backupTo(join(dir, "drive")));
ok(newerIndex instanceof BackupRefused && newerIndex.message.includes("newer memhole") && machines(join(dir, "drive")).length === 0, "an index written by a newer memhole is refused with the advice to update");
sql(old, `PRAGMA user_version = ${SCHEMA_VERSION}`);
process.env.MEMHOLE_DB = index;

const first = await said(join(dir, "drive")), a = storeOf(join(dir, "drive")), lists1 = await a.lists();
const list1 = lists1[0].state === "reads" ? lists1[0].list : null, content1 = list1?.content as { covers: string[]; paths: { index: string; config: string }; config: string | null; index: { userVersion: number; tables: { name: string; rows: number; runs: [string, string, number][] }[] } };
ok(first.length === 2 && !first.some((l) => l.includes("cannot restore")) && lists1.length === 1 && lists1[0].state === "reads" && lists1[0].resolves && list1!.highestId === 0 && content1.config === null && content1.paths.index === index && content1.paths.config === config && content1.index.userVersion === SCHEMA_VERSION, "a new index with no messages and no config file gives a backup that says so in its two lines, and none of them says that it cannot be restored");
ok(readFileSync(join(dir, "drive", "memhole-backup", machines(join(dir, "drive"))[0], "readme.txt"), "utf8").includes('"memhole restore from <this folder>" brings the index of a backup back') && existsSync(index + ".backup-id") && existsSync(join(home, "backup-writer-id")) && !existsSync(join(dir, "moved")), "the folder has its readme, which names the restore, the two ids are kept beside the index and in the data folder, and nothing is written to the home folder");
const metaRows = async (store: ReturnType<typeof storeOf>, content: typeof content1) => { const out: string[] = []; for (const [, hash] of content.index.tables.find((t) => t.name === "meta")!.runs) for (const row of readRun(await store.read(hash))) out.push(row.values.map((v) => (v && typeof v === "object" && "text" in v && typeof v.text !== "boolean" ? Buffer.from(v.text).toString() : String(v))).join("=")); return out.sort(); };
const real = new Database(index, { readonly: true }), wantMeta = (real.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[]).map((r) => `${r.key}=${r.value}`).sort();
real.close();
ok(JSON.stringify(await metaRows(a, content1)) === JSON.stringify(wantMeta) && wantMeta.length > 0, "the rows in the backup are the index's own");

writeFileSync(config, '{ "recap": "off" }\n');
reach(index, 5000);
await backupTo(join(dir, "drive"));
const lists2 = await a.lists(), list2 = lists2.at(-1)!, content2 = (list2.state === "reads" ? list2.list.content : null) as typeof content1;
ok(lists2.length === 2 && list2.state === "reads" && list2.list.highestId === 5000 && content2.config !== null && Buffer.from(await a.read(content2.config!)).toString() === '{ "recap": "off" }\n' && machines(join(dir, "drive")).length === 1, "the config file is kept as its bytes, the highest message id is the one the index counts on from, and the same folder is used again");
writeFileSync(config, "{ not json");
const unparsed = await thrown(() => backupTo(join(dir, "drive")));
ok(unparsed instanceof BackupRefused && unparsed.message.includes("does not parse") && (await a.lists()).length === 2 && (await a.lists()).every((l) => l.state === "reads" && l.resolves), "a config file that does not parse stops the backup, and the backups before it stay whole");
writeFileSync(config, JSON.stringify({ dbPath: old }));
await backupTo(join(dir, "drive"));
const list3 = (await a.lists()).at(-1)!;
ok(list3.state === "reads" && (list3.list.content as typeof content1).paths.index === index, "with the index named in the environment, a config file that names another one is not followed");
writeFileSync(config, "{}");

reach(index, 40);
const lower = await thrown(() => backupTo(join(dir, "drive"))), before4 = (await a.lists()).map((l) => l.name).join(" ");
ok(lower instanceof BackupRefused && lower.message.includes("40") && lower.message.includes("5000") && lower.message.includes("--replace") && before4 === (await a.lists()).map((l) => l.name).join(" "), "an index that ends before the backup does is refused with both numbers, and nothing is written or dropped");
const cmd = (flags: { verify?: boolean; replace?: boolean; takeOver?: boolean }, lines: string[] = []) => runBackupCommand({ cmd: "backup", folder: join(dir, "drive"), verify: false, replace: false, takeOver: false, ...flags }, (l) => lines.push(l), () => {});
ok((await cmd({ verify: true, takeOver: true })) === 1 && (await cmd({ replace: true })) === 0, "the command passes --replace on, and no other flag stands in for it");
ok(((await a.lists()).at(-1) as { list: { highestId: number } }).list.highestId === 40, "--replace lets it through");
const writerFile = join(home, "backup-writer-id"), writerWas = readFileSync(writerFile, "utf8");
writeFileSync(writerFile, "another-copy-of-memhole");
const stranger = await thrown(() => backupTo(join(dir, "drive")));
ok(stranger instanceof BackupRefused && stranger.message.includes("--take-over") && (await cmd({ verify: true, replace: true })) === 1 && (await cmd({ takeOver: true })) === 0, "a data folder with another writer id is refused, and --take-over lets it write");
writeFileSync(writerFile, writerWas);
await backupTo(join(dir, "drive"), { takeOver: true });
const root = join(dir, "drive", "memhole-backup", machines(join(dir, "drive"))[0]), newest = (await a.lists()).at(-1) as { list: { blobs: { hash: string }[] } };
const hurt = newest.list.blobs[0].hash, hurtFile = join(root, "blobs", hurt.slice(0, 2), `${hurt}.gz`), good = readFileSync(hurtFile), leftover = join(root, "blobs", `x~tmp-${"0".repeat(16)}`);
writeFileSync(hurtFile, Buffer.alloc(good.length, 7));
writeFileSync(leftover, "half a file");
const plainRun: string[] = [], verifyRun: string[] = [];
ok((await cmd({}, plainRun)) === 0 && !plainRun.some((l) => l.includes("damaged")) && !existsSync(leftover) && (await cmd({ verify: true }, verifyRun)) === 0 && verifyRun.some((l) => l.includes("damaged") && l.includes(hurt)) && readFileSync(hurtFile).equals(good),
  "a run clears what a killed write left, and --verify finds a blob that was damaged with no change of size and writes it again");
const twin = join(home, "twin.db");
openDb(twin).close();
process.env.MEMHOLE_DB = twin;
await backupTo(join(dir, "drive"));
process.env.MEMHOLE_DB = index;
sql(twin, "INSERT INTO docs (id, source, project, path, hash, text) VALUES (120, 'transcript', 'p', 'f', 'h', 't')");
reach(twin, 2);
process.env.MEMHOLE_DB = twin;
await backupTo(join(dir, "drive"));
const twinStore = openStore(folderPlace(join(dir, "drive", "memhole-backup", readFileSync(twin + ".backup-id", "utf8").trim())));
ok(((await twinStore.lists()).at(-1) as { list: { highestId: number } }).list.highestId === 120, "the highest message id is the larger of the highest row and the number the index keeps");
writeFileSync(old + ".backup-id", "");
process.env.MEMHOLE_DB = old;
const noName = await thrown(() => backupTo(join(dir, "drive")));
rmSync(old + ".backup-id");
process.env.MEMHOLE_HOME = join(dir, "new-home");
const fromNew = await thrown(() => backupTo(drive("drive-new")));
process.env.MEMHOLE_HOME = home;
process.env.MEMHOLE_DB = index;
ok(noName !== null && noName.message.includes("old.db.backup-id") && readdirSync(join(dir, "drive", "memhole-backup")).length === 2 && fromNew === null && existsSync(join(dir, "new-home", "backup-writer-id")), "an empty folder name beside the index stops the backup by naming the file, and a data folder that is missing is made");
ok(machines(join(dir, "drive")).length === 2 && readFileSync(twin + ".backup-id", "utf8") !== readFileSync(index + ".backup-id", "utf8"), "two indexes write two folders");

const noFolder = await runBackupCommand({ cmd: "backup", folder: join(dir, "nowhere"), verify: false, replace: false, takeOver: false }, () => {}, () => {});
writeFileSync(join(dir, "a-file"), "x");
const errs: string[] = [];
const onFile = await runBackupCommand({ cmd: "backup", folder: join(dir, "a-file"), verify: false, replace: false, takeOver: false }, () => {}, (l) => errs.push(l));
process.env.MEMHOLE_HOME = join(dir, "home-to-be");
const intoHome = await thrown(() => backupTo(join(dir, "home-to-be")));
process.env.MEMHOLE_HOME = home;
ok(noFolder === 1 && onFile === 1 && errs.length === 1 && errs[0].includes("a-file") && !existsSync(join(dir, "nowhere")) && intoHome instanceof BackupRefused && intoHome.message.includes("no folder") && !existsSync(join(dir, "home-to-be")), "a folder that is not there, or is a file, gives exit 1 and one line with the path, and is not made, also when the run would have made it for another use");

const holdBackup = tryLock(index + ".backup-lock")!;
const busyLines: string[] = [];
const busy = await runBackupCommand({ cmd: "backup", folder: join(dir, "drive"), verify: false, replace: false, takeOver: false }, () => {}, (l) => busyLines.push(l));
holdBackup();
ok(busy === 75 && busyLines.length === 1 && busyLines[0].includes("is running"), "a second backup of an index answers that one is running, with exit 75");
const sweeping = acquireIngestLock(index, () => {});
const count = async () => (await a.lists()).at(-1)!.number;
const free = (path: string) => { const release = tryLock(path); release?.(); return release !== null; };
const n0 = await count(), waited = await thrown(() => backupTo(join(dir, "drive"), { waitMs: 300 }));
ok(waited instanceof BackupBusy && (await count()) === n0 && free(index + ".backup-lock"), "a backup that outwaits a sweep gives up as busy, writes nothing and lets go of its own lock");
setTimeout(sweeping, 400);
const afterSweep = await thrown(() => backupTo(join(dir, "drive"), { waitMs: 10_000 }));
ok(afterSweep === null && (await count()) === n0 + 1 && free(index + ".ingest-lock"), "a backup started during a sweep waits, runs once the sweep lets go, and holds the index lock no longer than its instant");
let open = "";
await backupTo(join(dir, "drive"), { atCopy: () => { open = `${free(index + ".ingest-lock")} ${free(config + ".lock")} ${free(index + ".backup-lock")}`; reach(index, 9000); } });
const atInstant = (await a.lists()).at(-1) as { list: { highestId: number } };
ok(open === "true true false" && atInstant.list.highestId === 40, "while the copy reads, the index and the config file are free for other jobs, the backup lock is held, and a write made then is not in the backup");
reach(index, 40);
delete process.env.MEMHOLE_DB;
writeFileSync(config, JSON.stringify({ dbPath: index }));
const sweepAgain = acquireIngestLock(index, () => {});
setTimeout(() => writeFileSync(config, JSON.stringify({ dbPath: old })), 150);
setTimeout(sweepAgain, 500);
const moved = await thrown(() => backupTo(join(dir, "drive"), { waitMs: 10_000 }));
process.env.MEMHOLE_DB = index;
writeFileSync(config, "{}");
ok(moved instanceof BackupRefused && moved.message.includes("another index") && (await count()) === n0 + 2 && free(index + ".ingest-lock") && free(index + ".backup-lock"), "a config file that names another index by the instant stops the backup, with no lock left held");
const leaves = join(dir, "leaves");
mkdirSync(leaves);
const sweepFourth = acquireIngestLock(index, () => {});
setTimeout(() => renameSync(leaves, join(dir, "left")), 150);
setTimeout(sweepFourth, 500);
const left = await thrown(() => backupTo(leaves, { waitMs: 10_000 }));
ok(left instanceof BackupRefused && left.message.includes("no folder") && !existsSync(leaves) && machines(join(dir, "left")).length === 0 && free(index + ".ingest-lock") && free(index + ".backup-lock") && free(config + ".lock"), "a folder that was moved away during the wait for a sweep is not made anew, and nothing is written");
const owns: [string, (folder: string) => string][] = [
  ["the data home to be", (folder) => { process.env.MEMHOLE_HOME = join(folder, "deep", "home"); return folder; }],
  ["the data home to be, when that is named through a junction", (folder) => { symlinkSync(folder, folder + "-link", "junction"); process.env.MEMHOLE_HOME = join(folder + "-link", "deep", "home"); return folder; }],
  ["the data home in a folder whose name begins with two dots", (folder) => { process.env.MEMHOLE_HOME = join(folder, "..data", "home"); return folder; }],
  ["the config file by its name, through a junction in it that leads elsewhere", (folder) => { mkdirSync(folder + "-far"); writeFileSync(join(folder + "-far", "config.json"), "{}"); symlinkSync(folder + "-far", join(folder, "cfg"), "junction"); process.env.MEMHOLE_CONFIG = join(folder, "cfg", "config.json"); return folder; }],
  ["the index", (folder) => { openDb(join(folder, "memory.db")).close(); process.env.MEMHOLE_DB = join(folder, "memory.db"); return folder; }],
  ["the config file", (folder) => { writeFileSync(join(folder, "config.json"), "{}"); process.env.MEMHOLE_CONFIG = join(folder, "config.json"); return folder; }],
  ["the config file, when it is named by a junction to that folder", (folder) => { writeFileSync(join(folder, "config.json"), "{}"); process.env.MEMHOLE_CONFIG = join(folder, "config.json"); symlinkSync(folder, folder + "-link", "junction"); return folder + "-link"; }],
  ["the config file, when that is named through a junction", (folder) => { writeFileSync(join(folder, "config.json"), "{}"); symlinkSync(folder, folder + "-link", "junction"); process.env.MEMHOLE_CONFIG = join(folder + "-link", "config.json"); return folder; }],
];
for (const [n, [what, set]] of owns.entries()) {
  const folder = join(dir, `own-${n}`);
  mkdirSync(folder);
  const named = set(folder), before = beside(folder);
  const e = await thrown(() => backupTo(named));
  Object.assign(process.env, { MEMHOLE_HOME: home, MEMHOLE_DB: index, MEMHOLE_CONFIG: config });
  ok(e instanceof BackupRefused && e.message.includes("memhole's own files") && beside(folder) === before && free(index + ".backup-lock"), `a folder that holds ${what} is refused, and nothing is made in it`);
}
const swapped = join(dir, "swapped");
mkdirSync(swapped);
const sweepFifth = acquireIngestLock(index, () => {});
setTimeout(() => { renameSync(swapped, swapped + "-was"); symlinkSync(dirname(config), swapped, "junction"); }, 150);
setTimeout(sweepFifth, 500);
const swap = await thrown(() => backupTo(swapped, { waitMs: 10_000 }));
ok(swap instanceof BackupRefused && swap.message.includes("memhole's own files") && !existsSync(join(dirname(config), "memhole-backup")) && free(index + ".ingest-lock") && free(index + ".backup-lock") && free(config + ".lock"), "a named folder that became a way into memhole's own during the wait is refused at the instant");
const sweepSixth = acquireIngestLock(index, () => {});
setTimeout(() => writeFileSync(config, "{bad"), 150);
setTimeout(sweepSixth, 500);
const broke = await thrown(() => backupTo(join(dir, "drive"), { waitMs: 10_000 }));
writeFileSync(config, "{}");
ok(broke instanceof BackupRefused && broke.message.includes("does not parse") && (await count()) === n0 + 2 && free(index + ".ingest-lock") && free(config + ".lock"), "a config file that no longer parses at the instant stops the backup");
const sweepThird = acquireIngestLock(index, () => {});
setTimeout(() => sql(index, `PRAGMA user_version = ${SCHEMA_VERSION + 1}`), 150);
setTimeout(sweepThird, 500);
const changed = await thrown(() => backupTo(join(dir, "drive"), { waitMs: 10_000 }));
sql(index, `PRAGMA user_version = ${SCHEMA_VERSION}`);
ok(changed instanceof BackupRefused && changed.message.includes("newer memhole") && (await count()) === n0 + 2 && free(index + ".ingest-lock") && free(index + ".backup-lock"), "an index that changed its version during the wait for a sweep is refused at the instant, and nothing is written");
const badConfig = join(dir, "bad", "config.json");
mkdirSync(badConfig + ".lock", { recursive: true });
process.env.MEMHOLE_CONFIG = badConfig;
const noLock = await runBackupCommand({ cmd: "backup", folder: join(dir, "drive"), verify: false, replace: false, takeOver: false }, () => {}, () => {});
process.env.MEMHOLE_CONFIG = config;
ok(noLock === 1 && free(index + ".ingest-lock") && free(index + ".backup-lock"), "a config lock that cannot be opened is exit 1, with no lock left held");
const holdConfig = tryLock(config + ".lock")!;
const noConfig = await thrown(() => backupTo(join(dir, "drive")));
holdConfig();
ok(noConfig instanceof BackupBusy && (await count()) === n0 + 2 && free(index + ".ingest-lock") && free(index + ".backup-lock"), "a backup that cannot have the config lock gives up as busy and holds no lock after");

const tool = openDb(index);
const gone = "ZEBRAQUARTZ" + "x".repeat(3000);
let stuck = false;
await backupTo(join(dir, "drive"), { atCopy: () => {
  const id = tool.prepare("INSERT INTO docs (source, project, path, hash, text) VALUES ('transcript', 'p', 'none', 'h', ?)").run(gone).lastInsertRowid;
  tool.prepare("DELETE FROM docs WHERE id = ?").run(id);
  stuck = (tool.pragma("wal_checkpoint(TRUNCATE)") as { busy: number }[])[0].busy === 1 && readFileSync(index + "-wal").includes("ZEBRAQUARTZ");
} });
const logAfter = existsSync(index + "-wal") ? readFileSync(index + "-wal") : Buffer.alloc(0);
tool.prepare("INSERT INTO meta (key, value) VALUES ('later', '1') ON CONFLICT (key) DO UPDATE SET value = value || '1'").run();
tool.exec("BEGIN");
tool.prepare("SELECT count(*) FROM docs").get();
const heldSince = Date.now();
await backupTo(join(dir, "drive"));
const heldFor = Date.now() - heldSince, writes = new Database(index, { timeout: 0 });
const wrote = (() => { try { writes.exec("BEGIN IMMEDIATE; ROLLBACK"); return true; } catch { return false; } finally { writes.close(); } })();
tool.exec("COMMIT");
tool.close();
ok(wrote && heldFor < 4000, `a backup that ends while another reader holds the log does not wait for it (${heldFor} ms)`);
ok(stuck && !logAfter.includes("ZEBRAQUARTZ") && !readFileSync(index).includes("ZEBRAQUARTZ"), "text removed while the copy read is out of the index's log once the backup has ended");

const quoted = join(home, "quoted.db"), other = new Database((openDb(quoted).close(), quoted));
other.exec("CREATE TABLE odd (v)");
other.unsafeMode(true);
other.pragma("writable_schema = ON");
other.prepare("UPDATE sqlite_master SET sql = ? WHERE name = 'odd'").run('CREATE TABLE odd (v CHECK(v <> "x"))');
other.close();
process.env.MEMHOLE_DB = quoted;
const unbuilt = await thrown(() => backupTo(drive("drive-quoted")));
ok(sql(quoted, "INSERT INTO odd VALUES ('y')") === undefined && unbuilt instanceof BackupRefused && /schema row of odd cannot be run/.test(unbuilt.message) && unbuilt.message.includes("Nothing was changed") && machines(join(dir, "drive-quoted")).length === 0 && !existsSync(quoted + ".backup-id"),
  "an index with a table whose schema text a restore could not run is refused by the backup, with the table named, and nothing is written");
const marked = (name: string, mark: string) => { const path = join(home, name); openDb(path).close(); sql(path, `INSERT INTO meta (key, value) VALUES ('restore_hold', '${mark}')`); process.env.MEMHOLE_DB = path; return path; };
const wasConfig = process.env.MEMHOLE_CONFIG, heldConfig = join(drive("held-home"), "config.json"), heldDrive = drive("drive-held");
writeFileSync(heldConfig, JSON.stringify({ recap: "off" }));
process.env.MEMHOLE_CONFIG = heldConfig;
const refusals: string[] = [];
for (const mark of [JSON.stringify({ folder: "old-pc-1a2b3c4d", list: 3, host: "OLD", hash: "", rules: { hidden: ["h-held"], forget: [{ session: "88888888-1111-4111-8111-111111111111" }] } }), "not json"]) {
  const path = marked(`held-${refusals.length}.db`, mark), no = await thrown(() => backupTo(heldDrive));
  refusals.push(`${no instanceof BackupRefused} ${no?.message === `${path} is on hold after a restore. Nothing was changed. End the hold with memhole restore finish --without-files, then back up.`} ${existsSync(path + ".backup-id")} ${readdirSync(heldDrive).length} ${readFileSync(heldConfig, "utf8")}`);
}
const waiting = marked("held-late.db", "x");
sql(waiting, "DELETE FROM meta WHERE key = 'restore_hold'");
const sweepHolds = acquireIngestLock(waiting, () => {}), lateHold = thrown(() => backupTo(heldDrive));
await new Promise((r) => setTimeout(r, 600));
sql(waiting, "INSERT INTO meta (key, value) VALUES ('restore_hold', 'x')");
sweepHolds();
const foundLate = await lateHold;
Object.assign(process.env, { MEMHOLE_DB: index, MEMHOLE_CONFIG: wasConfig });
ok(refusals.join() === Array(2).fill('true true false 0 {"recap":"off"}').join() && foundLate instanceof BackupRefused && foundLate.message.includes("is on hold after a restore") && readdirSync(heldDrive).length === 0,
  `a backup of an index on hold after a restore is refused with one line, and no id file, no folder and no rule in the config file is made, also when the hold comes while the backup waits (${refusals.join(" | ")} | ${foundLate?.message})`);
const swept = acquireIngestLock(index, () => {}), late = await thrown(() => indexLock(index, 0, "restore"));
swept();
ok(late instanceof BackupBusy && late.message.endsWith("Try the restore again later.") && unfit(index, () => { throw new Error("no file"); }) === `${index} is not a memhole index. Nothing was changed.`, "the wait for the index lock and the judging of an index are the restore's to call too, and the wait names the job");

const bundle = join(dirname(fileURLToPath(import.meta.url)), "..", "dist", "memhole.mjs");
if (!existsSync(bundle)) ok(false, "dist/memhole.mjs is not built: run npm run build first");
else {
  const run = (...args: string[]) => spawnSync(process.execPath, [bundle, ...args], { encoding: "utf8", env: process.env });
  const spaced = drive("my drive"), built = run("backup", "to", spaced), alone = run("backup"), search = run("backup", "to");
  ok(built.status === 0 && !built.stdout.includes("cannot restore") && machines(spaced).length === 1 && (await storeOf(spaced).lists()).every((l) => l.state === "reads" && l.resolves), "the built command backs up into a folder with a space in its name and exits 0");
  ok(built.stdout.includes("by itself") && alone.status === 0 && alone.stdout.includes(spaced) && !alone.stdout.includes("by itself") && search.status === 2 && search.stderr.includes("needs a folder"), "the built command remembers the folder, backup alone goes to it, and backup to with no folder says what is missing, with exit 2");
  writeFileSync(config, "{");
  const broken = run("backup", "to", spaced);
  writeFileSync(config, "{}");
  ok(broken.status === 1 && broken.stderr.trim().split("\n").at(-1)!.includes("does not parse") && broken.stdout === "", "the built command refuses a config file that does not parse, with exit 1");
  const refused = run("backup", "to", join(dir, "nowhere"));
  ok(refused.status === 1 && refused.stderr.trim().split("\n").length === 1 && refused.stderr.includes("nowhere") && !existsSync(join(dir, "moved")), "the built command gives exit 1 and one line for a folder that is not there, and writes nothing to the home folder");

  const agents = (part: string) => join(dir, "agents", part), far = join(dir, "second"), farIndex = join(far, "memory.db"), queue = sweepPaths(farIndex);
  const second: NodeJS.ProcessEnv = { ...process.env, MEMHOLE_HOME: far, MEMHOLE_DB: farIndex, MEMHOLE_CONFIG: join(far, "config.json"), CLAUDE_HOME: agents("claude"), CLAUDE_CONFIG_DIR: agents("claude"), CLAUDE_PROJECTS_DIR: agents("projects"),
    CODEX_HOME: agents("codex"), MEMHOLE_ANTIGRAVITY_HOME: agents("agy"), HERMES_HOME: agents("hermes"), PI_CODING_AGENT_SESSION_DIR: agents("pi"), OPENCODE_DB: agents("opencode.db") };
  for (const name of ["MEMHOLE_CLAUDE_PID", "MEMHOLE_INDEX_CHAT", "PLUGIN_DATA", "SHARED_SERVER", "MEMHOLE_SERVER", "MEMORY_SERVER"]) delete second[name];
  for (const d of [far, agents("claude"), agents("projects"), agents("codex"), agents("agy"), agents("hermes"), agents("pi")]) mkdirSync(d, { recursive: true });
  const there = (...args: string[]) => spawnSync(process.execPath, [bundle, ...args], { encoding: "utf8", env: second, cwd: far });
  const mark = () => { const db = new Database(farIndex, { readonly: true, fileMustExist: true }); try { return db.prepare("SELECT value FROM meta WHERE key = 'restore_hold'").pluck().get() as string | undefined; } finally { db.close(); } };
  const near = join(home, "journey.db"), source = openDb(near), words = "the walrus sang on the old machine";
  const doc = source.prepare("INSERT INTO docs (source, project, session_id, role, path, hash, text) VALUES ('transcript', 'p', '11111111-1111-4111-8111-111111111111', 'user', '/old/f', 'hj', ?)").run(words).lastInsertRowid;
  const passage = BigInt(source.prepare("INSERT INTO chunks (doc_id, text) VALUES (?, ?)").run(doc, words).lastInsertRowid);
  source.prepare("INSERT INTO vec (rowid, embedding, project, source, agent) VALUES (?, ?, 'p', 'transcript', 'claude')").run(passage, Buffer.from(fakeEmbed(words).buffer));
  source.prepare("INSERT INTO fts (rowid, text) VALUES (?, ?)").run(passage, words);
  source.close();
  const kept = drive("journey drive"), wrote = spawnSync(process.execPath, [bundle, "backup", "to", kept], { encoding: "utf8", env: { ...process.env, MEMHOLE_DB: near } });
  const shapes = [["restore"], ["restore", "from"], ["restore", "finish", "--previous"], ["restore", "from", kept, "--without-files"], ["restore", "from", kept, "--previous=no"]].map((argv) => there(...argv));
  ok(shapes.every((r) => r.status === 2 && r.stdout === "" && r.stderr.includes("\nusage:\n")) && shapes[1].stderr.startsWith("memhole: restore needs a folder") && shapes[2].stderr.startsWith("memhole: --previous goes with") && !existsSync(farIndex),
    `the built command says what is wrong with restore, restore from and a flag of the other verb, with the usage and exit 2, and restores nothing (${shapes.map((r) => r.status).join(" ")})`);
  const back = there("restore", "from", kept), be = makeBackend(farIndex);
  const hits = JSON.stringify(await searchTool(be, { query: "walrus", k: 5, rerank: false, depth: "normal" }, {}, fakeEncoder));
  be.close();
  const held = there("index"), early = there("restore", "finish");
  ok(wrote.status === 0 && back.status === 0 && back.stdout.includes(`Restoring backup 1 of ${machines(kept)[0]}`) && back.stdout.includes(`The index is at ${farIndex}`) && back.stdout.trimEnd().endsWith("memhole restore finish --without-files") && hits.includes(words),
    `the built command restores a backup that the built command wrote into a second, empty data folder, and a search there finds its message (${wrote.status} ${back.status}: ${(wrote.stderr + back.stderr).trim().slice(0, 200)})`);
  ok(JSON.parse(mark() ?? "{}").folder === machines(kept)[0] && held.status === 0 && held.stdout.trim() === HELD_SWEEP && existsSync(queue.held) && !existsSync(queue.request) && early.status === 1 && early.stdout === "" && early.stderr.startsWith("memhole: memhole restore finish needs --without-files") && early.stderr.includes("Nothing was changed.") && mark() !== undefined,
    `the restored index is on hold: memhole index asks for no sweep, and restore finish without its flag is exit 1 and leaves the hold (${held.status} ${early.status}: ${early.stderr.slice(0, 80)})`);
  const ended = there("restore", "finish", "--without-files"), lastAsk = () => (existsSync(queue.request) ? readFileSync(queue.request, "utf8").trim().split("\n").at(-1) : "");
  for (let i = 0; i < 1800 && (existsSync(queue.worker) || (!existsSync(queue.failed) && (!existsSync(queue.done) || readFileSync(queue.done, "utf8").trim() !== lastAsk()))); i++) await new Promise((r) => setTimeout(r, 100));
  const strays = existsSync(join(dir, "moved")) ? readdirSync(join(dir, "moved"), { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => e.name) : [];
  const rows = (() => { const db = new Database(farIndex, { readonly: true }); try { return db.prepare("SELECT count(*) FROM docs").pluck().get(); } finally { db.close(); } })();
  ok(ended.status === 0 && ended.stdout.includes("The hold is over") && mark() === undefined && !existsSync(queue.held) && lastAsk() !== "" && existsSync(queue.done) && !existsSync(queue.failed) && rows === 1 && strays.length === 0 && there("restore", "finish", "--without-files").stdout.includes("nothing to finish"),
    `restore finish --without-files ends the hold, the sweep it starts runs inside the temp folders and keeps the message, and a second one finds nothing to finish (${ended.status}, in the home folder ${strays.join() || "nothing"}: ${ended.stderr.trim().slice(0, 200)} | ${existsSync(queue.log) ? readFileSync(queue.log, "utf8").trim().replace(/\s+/g, " ").slice(-160) : "no log"})`);
}
mkdirSync(join(dir, "moved", "tilde"), { recursive: true });
await backupTo("~/tilde");
ok(machines(join(dir, "moved", "tilde")).length === 1, "a folder that begins with ~ is looked for in the home folder");

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
