import Database from "better-sqlite3";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, renameSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

const dir = mkdtempSync(join(tmpdir(), "memhole-restore-cmd-"));
const open: Database.Database[] = [];
process.on("exit", () => { for (const db of open) if (db.open) db.close(); rmSync(dir, { recursive: true, force: true }); });
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
const away = (part: string) => join(dir, "agents", part);
Object.assign(process.env, { CLAUDE_HOME: join(dir, "claude"), CLAUDE_CONFIG_DIR: join(dir, "claude"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved"),
  CLAUDE_PROJECTS_DIR: away("projects"), CODEX_HOME: away("codex"), MEMHOLE_ANTIGRAVITY_HOME: away("agy"), HERMES_HOME: away("hermes"), PI_CODING_AGENT_SESSION_DIR: away("pi"), OPENCODE_DB: away("opencode.db") });
for (const d of ["claude", "moved", "agents/projects", "agents/codex", "agents/agy", "agents/hermes", "agents/pi"]) mkdirSync(join(dir, d), { recursive: true });
const use = (name: string) => { const home = join(dir, name); mkdirSync(home, { recursive: true }); Object.assign(process.env, { MEMHOLE_HOME: home, MEMHOLE_DB: join(home, "memory.db"), MEMHOLE_CONFIG: join(home, "config.json") }); return join(home, "memory.db"); };
use("first");
(globalThis as { fetch: unknown }).fetch = async () => { throw new Error("this test has no embed server"); };

const { EMBED_DIM, openDb } = await import("../core/db.ts");
const { ENTRY_ROOT, entryArgs } = await import("../core/entries.mjs");
const { tryLock } = await import("../core/file-lock.mjs");
const { markForgotten } = await import("../core/forget.ts");
const { acquireIngestLock, runIngest } = await import("../core/ingest.ts");
const { SqliteBackend } = await import("../core/backend.ts");
const { RestoreHold } = await import("../core/restore-hold.ts");
const { makeGate, readRules } = await import("../core/visibility.ts");
const { RestoreRefused } = await import("../core/restore-rows.ts");
const { BackupRefused } = await import("../integrations/backup/store.ts");
const { backupTo } = await import("../integrations/backup/commands.ts");
const { chooseBackup } = await import("../integrations/backup/choose.ts");
const { buildBackup, clearLeft, holdOf, runRestoreCommand } = await import("../integrations/backup/restore.ts");
type Chosen = import("../integrations/backup/choose.ts").Chosen;

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const thrown = async (run: () => unknown) => { try { await run(); return null; } catch (e) { return e as Error; } };
const sql = (path: string, text: string) => { const db = new Database(path); try { db.exec(text); } finally { db.close(); } };
const ask = (path: string, text: string) => { const db = new Database(path, { readonly: true, fileMustExist: true }); try { return db.prepare(text).pluck().get(); } finally { db.close(); } };
const chat = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const ROWS = 30, TOTAL = ROWS + 3;
function seed(path: string, extra = "") {
  const db = openDb(path), v = Buffer.from(new Float32Array(EMBED_DIM).fill(0.1).buffer);
  for (let i = 1; i <= ROWS; i++) {
    const text = `walrus number ${i} of the old machine`;
    const doc = db.prepare("INSERT INTO docs(source, project, session_id, role, path, hash, text) VALUES ('transcript', 'p', ?, 'user', '/old/f', ?, ?)").run(chat(i % 3), `h${i}`, text).lastInsertRowid;
    const id = BigInt(db.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)").run(doc, text).lastInsertRowid);
    db.prepare("INSERT INTO vec(rowid, embedding, project, source, agent) VALUES (?, ?, 'p', 'transcript', 'claude')").run(id, v);
    db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(id, text);
  }
  db.exec(`INSERT INTO meta (key, value) VALUES ('last_doc_id', '${ROWS + 5}'); ${extra}`);
  db.close();
}
async function backedUp(name: string, extra = "", config?: object) {
  const index = use(name), drive = join(dir, `${name}-drive`);
  mkdirSync(drive);
  seed(index, extra);
  if (config) writeFileSync(process.env.MEMHOLE_CONFIG!, JSON.stringify(config));
  await backupTo(drive);
  return drive;
}
const machineOf = (drive: string) => readdirSync(join(drive, "memhole-backup"))[0];
const left = (index: string) => readdirSync(dirname(index)).filter((n) => n.startsWith(basename(index) + ".restore-")).join();

const NOTE = "INSERT INTO docs (source, project, path, hash, text, agent) VALUES ('memory', 'p', '/old/notes/a.md', 'n1', 'a note', 'notes'); INSERT INTO docs (source, project, path, hash, text, agent) VALUES ('document', 'p', '/old/notes/b.pdf', 'd1', 'a page', 'notes'); INSERT INTO docs (source, project, path, hash, text, kind, tool, ts) VALUES ('transcript', 'p', '/old/f', 't1', 'file body', 'tool', 'Read', '2020-01-01T00:00:00.000Z')";
const plain = await backedUp("old", NOTE + "; INSERT INTO sync_scrub (key, file) VALUES ('k', '/old/t/1.jsonl'); INSERT INTO sync_tomb (hash, key) VALUES ('gone', 'k'); INSERT INTO meta (key, value) VALUES ('sync_machine', 'm1'); ANALYZE", { ...{ hidden: ["h-old"], syncClocks: { hidden: { "h-off": [5, 0, "m"] } }, partCuts: { [chat(9)]: ["pc"] } }, recap: "off" });
const fresh = use("new"), said: string[] = [], picked = await chooseBackup(plain), host = picked.list.writer.host;
const ready = await buildBackup(picked, fresh, (l) => said.push(l)), mark = { folder: machineOf(plain), list: 1, host, hash: readFileSync(join(picked.root, picked.name)).subarray(0, 64).toString(), rules: { hidden: ["h-old"], syncClocks: { hidden: { "h-off": [5, 0, "m"] } }, partCuts: { [chat(9)]: ["pc"] } } };
ok(dirname(ready.built) === dirname(fresh) && basename(ready.built).startsWith("memory.db.restore-") && left(fresh) === basename(ready.built) && !existsSync(fresh),
  `the index is built beside its name, under another one, with no side file, and the name stays free (${left(fresh)})`);
ok(ask(ready.built, "SELECT count(*) FROM docs") === TOTAL && ask(ready.built, "SELECT count(*) FROM fts WHERE fts MATCH 'walrus'") === ROWS && ask(ready.built, "SELECT count(*) FROM sync_scrub") === 1 && ask(ready.built, "SELECT value FROM meta WHERE key = 'restore_hold'") === JSON.stringify(mark) && JSON.stringify(ready.mark) === JSON.stringify(mark),
  "the built file holds the backup's messages, their keyword rows and a scrub that waits, and the hold that names the machine folder, the list, the host and the hash that the list's file begins with, and holds the backup's rules as they are, the stamp of an unhide and the cut parts among them, and no setting of its config file");
ok(said[0].startsWith(`Restoring backup 1 of ${mark.folder}, written from ${host}: `) && /: [1-9][\d,]* rows, messages up to 35$/.test(said[0]) && /^Built \d+ tables\. Stored 30 keyword rows again from their passages$/.test(said[1]) && said[2] === "Left out the statistics of ANALYZE" && ready.synced,
  `it says which backup it restores, what it built and that the statistics were left out, and hands back that the index was synced (${said.join(" | ")})`);
openDb(ready.built).close();
ok(left(fresh) === basename(ready.built), "the engine's gate opens the built file and leaves no log beside it");

const none = join(dir, "new", "none.db"), empty = join(dir, "new", "empty.db"), notes = join(dir, "new", "notes.db");
writeFileSync(empty, ""); writeFileSync(empty + "-wal", "a log"); writeFileSync(notes, "notes of the person's own ".repeat(40));
const copy = join(dir, "new", "copy.db");
copyFileSync(ready.built, copy);
ok(holdOf(none) === null && holdOf(empty) === null && readFileSync(empty + "-wal", "utf8") === "a log" && holdOf(notes) === null && JSON.stringify(holdOf(copy)) === JSON.stringify(mark) && !existsSync(none),
  "no file, a file of no bytes and a file that is no index have no hold, the log beside the second stays, and a built file has its own");

const dead = "memory.db.restore-0a1b2c3d-1111-4111-8111-0123456789ab", KEPT = ["memory.db.restore-2026-12-01", "memory.db.restored notes", `${dead}.bak`, `${dead}-wal.old`, `${dead}0`, `other.db${dead.slice(9)}`].sort();
for (const name of [dead, `${dead}-wal`, `${dead}-shm`, `${dead}-journal`, ...KEPT]) writeFileSync(join(dirname(fresh), name), "left");
const built = existsSync(ready.built), held = clearLeft(fresh), stay = readdirSync(dirname(fresh)).filter((n) => /restore/i.test(n)).sort().join();
ok(built && held.length === 0 && stay === KEPT.join(), `a built file that was never placed and the leftovers of an earlier restore of this index go, with their side files, and no file of another shape does, such as an index a person saved under a like name (${stay})`);
for (const name of KEPT) rmSync(join(dirname(fresh), name), { force: true });
ok(clearLeft(join(dir, "nowhere", "memory.db")).length === 0 && !existsSync(join(dir, "nowhere")), "an index in a folder that is not there has no leftovers, and the folder is not made");

const content = (c: Chosen) => c.list.content as { covers: string[]; config: string | null; index: { tables: { name: string; runs: [string, string, number][] }[] } };
const changed = (change: (c: Chosen) => void) => { const c: Chosen = { ...picked, list: structuredClone(picked.list) }; change(c); return c; };
const stops = async (c: Chosen, word: RegExp, refused = true) => { const e = await thrown(() => buildBackup(c, fresh)); return e !== null && word.test(e.message) && e instanceof RestoreRefused === refused && left(fresh) === "" && !existsSync(fresh); };
ok(await stops(changed((c) => { content(c).covers = ["files"]; }), /^This backup holds no index\. Nothing was changed\.$/), "a list that does not cover the index is refused");
ok(await stops(changed((c) => { content(c).config = "0".repeat(64); }), /does not name a file it needs/), "a config file that the list's blobs do not hold is refused, and no such file is read");
ok(await stops(changed((c) => { const read = c.store.read; c.store = { ...c.store, read: async (hash) => (hash === content(c).config ? Buffer.from("{ not json") : read(hash)) }; }), /backup's config file does not parse/), "a backup whose config file does not parse is refused before anything is built");
const model = await chooseBackup(await backedUp("model", "UPDATE meta SET value = 'another-model' WHERE key = 'embed_model'"));
ok(await stops(model, /^This backup's index was embedded with "another-model" \(\d+-d\), which this memhole does not run.* Nothing was changed\. Restore it with the memhole version that wrote the backup\.$/) && !(await thrown(() => buildBackup(model, fresh)))!.message.includes("migrate"),
  "a backup of another embedding model is refused in words for a restore, with no advice to re-embed");
const tombed = await chooseBackup(await backedUp("tombed", "INSERT INTO sync_tomb (hash, key) VALUES ('h7', 'k')"));
ok(await stops(tombed, /^1 removed turn still in the index\n.*Nothing was changed\.$/), "a backup with a delete that this version cannot carry is refused after the build, and the built file goes");
const hurt = await chooseBackup(await backedUp("hurt")), blob = content(hurt).index.tables.find((t) => t.name === "docs")!.runs[0][1];
writeFileSync(join(hurt.root, "blobs", blob.slice(0, 2), `${blob}.gz`), gzipSync("other bytes"));
ok(await stops(hurt, /missing or damaged/, false), "a blob that holds other bytes stops the build with the system's error, and the built file goes");

type Opts = Parameters<typeof runRestoreCommand>[3];
const go = async (folder: string, opts: Opts = {}, previous = false) => { const out: string[] = [], err: string[] = []; const exit = await runRestoreCommand({ cmd: "restore", verb: "from", folder, previous, at: null }, (l) => out.push(l), (l) => err.push(l), opts); return { exit, out: out.join("\n"), err: err.join("\n") }; };
const finish = async (withoutFiles: boolean, opts: Opts = {}) => { const out: string[] = [], err: string[] = []; const exit = await runRestoreCommand({ cmd: "restore", verb: "finish", withoutFiles }, (l) => out.push(l), (l) => err.push(l), opts); return { exit, out: out.join("\n"), err: err.join("\n") }; };
const config = () => process.env.MEMHOLE_CONFIG!, bytes = (path: string) => (existsSync(path) ? readFileSync(path).toString("base64") : "none");
const sides = (index: string) => readdirSync(dirname(index)).filter((n) => /-(wal|shm|journal)$/.test(n)).join();
const state = (index: string) => `${ask(index, "SELECT count(*) FROM docs")} ${ask(index, "SELECT value FROM meta WHERE key = 'restore_hold'") === JSON.stringify(mark) ? "marked" : "no mark"} ${ask(index, "PRAGMA quick_check")}`;
const ROW = "INSERT INTO docs (source, project, path, hash, text) VALUES ('transcript', 'p', 'f', 'h', 'a message of this machine')";
const WHOLE = `${TOTAL} marked ok`;
const nameAt = (index: string) => (existsSync(index + ".backup-id") ? readFileSync(index + ".backup-id", "utf8") : "none");
const id = (path: string) => statSync(path, { bigint: true }).ino;
const cfg = () => JSON.parse(readFileSync(config(), "utf8"));
const STALE = "index-before-00000000", NOT_JOINED = "on hold, and the backup's hide and private rules are not joined into";
const printed = (out: string) => { const [, to, take, replace] = /memhole backup to "([^"]+)"( --take-over)?( --replace)?\./.exec(out)!; return thrown(() => backupTo(to, { takeOver: !!take, replace: !!replace })); };
const sweep = () => spawnSync(process.execPath, entryArgs("ingest"), { cwd: ENTRY_ROOT, env: process.env, encoding: "utf8" });
const machine = (name: string, fresh = false, own: object = { recap: "on", index: { gpu: "off", keepToolDays: 30 } }) => { const index = use(name); writeFileSync(config(), JSON.stringify(own)); if (fresh) openDb(index).close(); return index; };

const a = machine("a"), killedBuild = `${a}.restore-0a1b2c3d-2222-4222-8222-0123456789ab`;
for (const side of ["", "-wal"]) writeFileSync(killedBuild + side, "what a killed restore built");
let seen = "";
const first = await go(plain, { at: (m) => { if (m === "placed" || m === "joined") seen += `${m} ${existsSync(a) && existsSync(a + ".sweep-held")} ${cfg().hidden} ${nameAt(a)} `; } }), cfgA = cfg();
ok(first.exit === 0 && first.err === "" && sides(a) === "" && left(a) === "" && statSync(a).nlink === 1 && !first.out.includes("Copied into") && first.out.includes(`The index is at ${a}`) && state(a) === WHOLE,
  `a free name is taken by a link: exit 0, the whole index with its mark, no side file, and neither this run's built file nor one that a killed run left (${first.exit}: ${first.err})`);
ok(seen === "placed true undefined none joined true h-old none " && JSON.stringify(cfgA) === JSON.stringify({ recap: "on", index: { gpu: "off", keepToolDays: 30 }, hidden: ["h-old"] }) && first.out.includes(`Joined into ${config()}: 1 hidden, 0 private\n`) && first.out.includes("\n1 forget rule of the backup waits in the index and is joined when the hold ends\n"),
  `the index has its name and its hold before a rule is in the config file, the folder's name is written last, every setting of this machine is as it was, and the line counts the rules (${seen})`);
ok(nameAt(a) === mark.folder && existsSync(a + ".sweep-held") && first.out.includes(`This index belongs to the backup in ${picked.root}, which ${host} wrote. To go on backing up from this machine once the hold has ended: memhole backup to "${plain}" --take-over. `) &&
  first.out.includes("This index was synced. Once the hold has ended, log in again with memhole sync login <server> --name") && first.out.endsWith("To index without them: memhole restore finish --without-files") && /Left out the statistics of ANALYZE/.test(first.out),
  "the index gets the machine folder's name and the footer's mark, and the last lines name the take-over, the login after the hold, and the hold");
ok((await thrown(() => runIngest({ log: () => {} }))) instanceof RestoreHold && state(a) === WHOLE, "a sweep of the restored index is held and changes nothing");
const pre = await backedUp("pre", "", { forget: [{ session: chat(7), agent: "codex", scope: "index" }], index: { gpu: "off" } }), preMark = machineOf(pre);
const state2 = (index: string) => `${ask(index, "SELECT count(*) FROM docs")} ${holdOf(index)?.folder === preMark ? "held" : "no hold"}`;
const k = machine("k");
writeFileSync(k + ".backup-id", STALE);
const killed = await go(pre, { at: (m) => { if (m === "placed") throw new Error("killed here"); } });
const idWas = nameAt(k), rulesWere = cfg().forget, strand = await thrown(() => backupTo(pre)), folders = readdirSync(join(pre, "memhole-backup")).join();
const second = await go(pre);
ok(killed.exit === 1 && killed.err.includes(`killed here The index is in place at ${k} and ${NOT_JOINED} ${config()}. Until they are, the hidden and private messages of the backup can come up in a search on this machine. Run the restore again or memhole restore finish --without-files: either joins them.`) && rulesWere === undefined && idWas === STALE && state2(k) === `${ROWS} held` && strand instanceof BackupRefused && strand.message.includes("is on hold after a restore. Nothing was changed.") && folders === preMark && cfg().forget === undefined,
  `a restore that stops once the index is in place says that it is on hold with no rule joined and what that means, and a backup from there is refused, as the index is on hold, and joins nothing (${killed.err} | ${strand?.message})`);
ok(second.exit === 0 && second.out.includes("already holds this restore of backup 1: nothing is built or copied") && !second.out.includes("Built") && second.out.includes(`Joined into ${config()}: 0 hidden, 0 private\n1 forget rule of the backup waits in the index and is joined when the hold ends`) && cfg().forget === undefined && holdOf(k)?.rules?.forget !== undefined && nameAt(k) === preMark && second.out.endsWith("memhole restore finish --without-files"),
  `a second run finds its own restore: exit 0, nothing built, the rules read from the index's own mark, of which the forget list waits there, and the file names the restored backup's folder (${second.exit}: ${second.err})`);
const jw = machine("jw");
const waitedFor = await go(plain, { at: (m) => { if (m === "placed") setTimeout(tryLock(config() + ".lock")!, 200); } });
const jb = machine("jb");
let letGo = () => {};
const gaveUp = await go(plain, { at: (m) => { if (m === "placed") letGo = tryLock(config() + ".lock")!; } }), unjoined = `${state(jb)} ${cfg().hidden}`;
letGo();
const joinedLate = await go(plain);
ok(waitedFor.exit === 0 && state(jw) === WHOLE && gaveUp.exit === 75 && gaveUp.err.includes(NOT_JOINED) && !gaveUp.err.includes("Nothing was changed") && unjoined === `${WHOLE} undefined` && joinedLate.exit === 0 && joinedLate.out.includes("already holds this restore") && String(cfg().hidden) === "h-old",
  `a config file that another memhole edits is waited for; when it stays held the restore is exit 75 with the index on hold and no rule joined, and the next run joins them (${waitedFor.exit} ${gaveUp.exit}: ${gaveUp.err.slice(0, 80)})`);
const nc = use("nc"), bare = await go(plain);
ok(bare.exit === 0 && state(nc) === WHOLE && bytes(config()) !== "none" && JSON.stringify(cfg()) === '{"hidden":["h-old"]}', `on a machine with no config file the restore makes one with the backup's hide rules in it (${bare.exit}: ${bare.err})`);
const unhid = await backedUp("unhid", "", { syncClocks: { hidden: { h3: [9, 0, "old"] } } });
machine("uh", false, { hidden: ["h3", "h4"], syncClocks: { hidden: { h3: [5, 0, "new"], h4: [5, 0, "new"] } } });
const shownAgain = await go(unhid);
ok(shownAgain.exit === 0 && JSON.stringify(cfg()) === JSON.stringify({ hidden: ["h4"], syncClocks: { hidden: { h3: [9, 0, "old"], h4: [5, 0, "new"] } } }) && shownAgain.out.includes(`Joined into ${config()}: 0 hidden, 0 private`) && !shownAgain.out.includes("holds no rules"),
  `a backup that holds only the stamp of a newer unhide takes this machine's older hide of that message away, and says that rules were joined (${shownAgain.exit}: ${JSON.stringify(cfg())})`);
sql(use("pre"), "INSERT INTO docs (source, project, path, hash, text) VALUES ('transcript', 'p', '/old/f', 'more', 'one more message')");
mkdirSync(join(dir, "pre-twin"));
await backupTo(join(dir, "pre-twin"));
const twin = await chooseBackup(join(dir, "pre-twin")), same = await chooseBackup(pre);
use("k");
const asTwin = await go(join(dir, "pre-twin"));
sql(k, "UPDATE meta SET value = json_remove(value, '$.hash') WHERE key = 'restore_hold'");
const unhashed = await go(pre);
ok(twin.machine === same.machine && twin.list.number === same.list.number && twin.list.writer.host === same.list.writer.host && [asTwin, unhashed].every((r) => r.exit === 1 && !r.out.includes("already holds") && /holds \d+ rows in its table docs\..* Nothing was changed\.$/.test(r.err)) && ask(k, "SELECT count(*) FROM docs") === ROWS,
  `a second backup with the folder, the number and the host of the restored one is not taken for it, nor is a mark with no hash: both are refused as an index with messages (${asTwin.err.slice(0, 90)})`);

const b = machine("b", true), was = id(b), held2 = new Database(b, { readonly: true });
open.push(held2);
const copied = await go(pre), cfgB = readFileSync(config(), "utf8");
ok(copied.exit === 0 && copied.out.includes("Copied into an index that held no messages") && id(b) === was && held2.prepare("SELECT count(*) FROM docs").pluck().get() === ROWS && !copied.out.includes("This index was synced") && copied.out.includes(`${chat(7)}`) === false && JSON.parse(cfgB).forget === undefined,
  `a fresh index is copied into, and the line says so: the file is the same file, and a reader that never reopened reads the restored messages (${copied.exit}: ${copied.err})`);
held2.close();

const NAMES: [string, (index: string) => void, RegExp][] = [
  ["an index with one message", (i) => { openDb(i).close(); sql(i, ROW); }, /holds 1 row in its table docs/],
  ["no message but one tomb", (i) => { openDb(i).close(); sql(i, "INSERT INTO sync_tomb (hash) VALUES ('x')"); }, /in its table sync_tomb/],
  ["no message but a sync login", (i) => { openDb(i).close(); sql(i, "INSERT INTO meta (key, value) VALUES ('sync_machine', 'm')"); }, /holds sync_machine/],
  ["a file that is no index", (i) => writeFileSync(i, "notes of the person's own ".repeat(40)), /cannot be read as a memhole index/],
  ["no file but a log", (i) => writeFileSync(i + "-wal", "what an index that is gone left"), /left beside it/],
  ["an empty index in DELETE mode", (i) => { openDb(i).close(); sql(i, "PRAGMA journal_mode = DELETE"); }, /journal mode delete/],
];
for (const [n, [what, prepare, word]] of NAMES.entries()) {
  const index = machine(`n${n}`);
  prepare(index);
  const kept = () => bytes(index) + (existsSync(index) ? "" : bytes(index + "-wal")) + bytes(config()), before = kept(), got = await go(plain);
  ok(got.exit === 1 && word.test(got.err) && got.err.endsWith("Nothing was changed.") && got.out === "" && kept() === before && left(index) === "" && !existsSync(index + ".backup-id"), `${what}: exit 1 before any line of a build, with the words that nothing was changed, and the name and the config file as they were (${got.err.slice(0, 90)})`);
}
const rolled = machine("rolled", true);
sql(rolled, "PRAGMA journal_mode = DELETE");
const sitting = new Database(rolled, { readonly: true });
open.push(sitting);
sitting.exec("BEGIN"); sitting.prepare("SELECT count(*) FROM docs").get();
const shut = await go(plain), cfgRolled = bytes(config());
sitting.close();
const paged = machine("paged");
sql(paged, "PRAGMA page_size = 8192; CREATE TABLE t (x); DROP TABLE t"); openDb(paged).close();
const beforePaged = bytes(paged) + bytes(config()), sized = await go(plain);
ok(shut.exit === 1 && /journal mode delete/.test(shut.err) && cfgRolled === bytes(join(dir, "n0", "config.json")) && sized.exit === 1 && /of the page size 8192/.test(sized.err) && sized.err.endsWith("Nothing was changed.") && bytes(paged) + bytes(config()) === beforePaged && left(paged) === "",
  `an empty index in DELETE mode under a reader, and one of another page size, are refused before the rules are joined, and the built file goes (${sized.err.slice(0, 80)})`);

const stored = async (name: string, moment: string) => { const index = machine(name, true), before = bytes(config()); const got = await go(plain, { at: (m) => { if (m === moment) sql(index, ROW); } }); return { index, got, same: bytes(config()) === before }; };
const early = await stored("s1", "built");
ok(early.got.exit === 1 && /holds 1 row in its table docs/.test(early.got.err) && early.got.err.endsWith("Nothing was changed.") && early.same && state(early.index) === "1 no mark ok" && left(early.index) === "", `a message stored while the build ran: exit 1 under the index lock, nothing changed and no built file left (${early.got.err.slice(-60)})`);
const mid = await stored("s2", "checked");
ok(mid.got.exit === 1 && /holds 1 row in its table docs/.test(mid.got.err) && mid.got.err.endsWith("Nothing was changed.") && mid.same && state(mid.index) === "1 no mark ok" && left(mid.index) === "" && !existsSync(mid.index + ".backup-id"), `a message stored after the last check before the placement: exit 1, the index holds that one message and no row of the backup, and the config file is as it was (${mid.got.err.slice(-110)})`);
const last = await stored("s3", "copy");
ok(last.got.exit === 1 && state(last.index) === "1 no mark ok" && last.same && last.got.err.endsWith("Nothing was changed."), "a message stored as the last thing before the copy's call is not copied over: exit 1, the index holds that one message, and no rule was joined");
const j = machine("s4", true), other = new Database(j, { timeout: 0 }), tried: string[] = [];
open.push(other);
const judged = await go(plain, { at: (m) => { if (m === "judge") { try { other.exec(ROW); tried.push("stored"); } catch (e) { tried.push(String((e as { code?: string }).code)); } } } });
other.close();
ok(tried.join() === "SQLITE_BUSY" && judged.exit === 0 && state(j) === WHOLE, `at the last judging another connection's insert is refused, as the copy holds the write lock by then (${tried.join() || "the hook was never called"})`);

const w = machine("w", true), waited = await go(plain, { at: (m) => { if (m === "built") markForgotten({ session: chat(1) }); } }), cfgW = JSON.parse(readFileSync(config(), "utf8"));
ok(waited.exit === 1 && waited.err.startsWith(`memhole: 1 forgotten chat with rows left: ${chat(1)}`) && waited.err.endsWith("Nothing was changed.") && cfgW.forget.length === 1 && cfgW.hidden === undefined && state(w) === "0 no mark ok" && left(w) === "", "a chat of the backup forgotten here during the wait: exit 1, the config file holds that forget and nothing of the backup's, and the index is not placed");

const l = machine("l", true), cfgL = bytes(config()), holdBackup = tryLock(l + ".backup-lock")!, running = await go(plain);
holdBackup();
const sweeping = acquireIngestLock(l, () => {}), outwaited = await go(plain, { waitMs: 300 }), leftL = left(l);
setTimeout(sweeping, 400);
const patient = await go(plain, { waitMs: 20_000 });
ok(running.exit === 75 && /A backup or a restore of .* is running/.test(running.err) && outwaited.exit === 75 && /still indexing.*Try the restore again later\./.test(outwaited.err) && leftL === "" && patient.exit === 0 && state(l) === WHOLE, `a restore beside a backup or a restore of the index is busy, one that outwaits a sweep is busy and leaves nothing, and one that waits it out finishes (${running.exit} ${outwaited.exit} ${patient.exit})`);
const c = machine("c", true), cfgC = bytes(config()), holdConfig = tryLock(config() + ".lock")!, noConfig = await go(plain);
holdConfig();
ok(cfgC === cfgL && noConfig.exit === 75 && /another mem is changing .*Nothing was changed\.$/.test(noConfig.err) && bytes(config()) === cfgC && state(c) === "0 no mark ok" && left(c) === "", `a held config lock is exit 75, with the config file and the index as they were (${noConfig.exit}: ${noConfig.err.slice(0, 80)})`);
writeFileSync(config(), "{ not json");
const broken = await go(plain);
writeFileSync(config(), "{}");
const breaks = await go(plain, { at: (m) => { if (m === "built") writeFileSync(config(), "{ bad"); } });
ok(broken.exit === 1 && broken.out === "" && /does not parse/.test(broken.err) && breaks.exit === 1 && /does not parse.*Nothing was changed/.test(breaks.err) && readFileSync(config(), "utf8") === "{ bad" && state(c) === "0 no mark ok" && left(c) === "", "a config file that does not parse stops the restore at its start, and one that stops parsing during the build stops it before anything is written");

const t = machine("t", true), cfgT = bytes(config()), keeper = new Database(t, { timeout: 0 });
open.push(keeper);
keeper.exec("BEGIN IMMEDIATE");
const stuck = await go(pre, { placeMs: 600 });
keeper.exec("ROLLBACK"); keeper.close();
ok(stuck.exit === 75 && stuck.err.includes("The index is as it was.") && !stuck.err.includes("rules") && state(t) === "0 no mark ok" && left(t) === "" && !existsSync(t + ".backup-id") && bytes(config()) === cfgT,
  `a write lock held through every try: exit 75, the index with no message and no mark, and no rule of the backup in the config file (${stuck.err.slice(0, 60)})`);
const swept = sweep(), tabled = ask(t, "SELECT count(*) FROM forgotten"), again = await go(pre);
ok(swept.status === 0 && tabled === 0 && again.exit === 0 && ask(t, "SELECT count(*) FROM docs") === ROWS && cfg().forget === undefined, `a sweep of the empty index then finds no forget to write into it, so the next try places the index (${swept.status}: ${(swept.stderr ?? "").slice(-200)} | ${again.err.slice(0, 100)})`);
const gone = chat(8), log = join(away("projects"), "p", `${gone}.jsonl`), old = new Date(Date.now() - 3_600_000);
const lay = () => { mkdirSync(dirname(log), { recursive: true }); writeFileSync(log, '{"type":"summary","summary":"a closed chat"}\n'); utimesSync(log, old, old); };
mkdirSync(away("sessions"), { recursive: true });
lay();
const forgets = await backedUp("forgets", "", { forget: [{ session: gone }] }), fates: string[] = [];
for (const moment of ["built", "checked", "link", "copy", "judge", "placed", "joined"]) {
  const index = machine(`f-${moment}`, moment === "copy" || moment === "judge"), failed = await go(forgets, { at: (m) => { if (m === moment) throw new Error("fails here"); } });
  sweep();
  fates.push(`${moment} ${failed.exit} ${existsSync(log) ? "kept" : "deleted"} ${holdOf(index) ? "held" : cfg().forget ? "forgets" : "plain"}`);
  lay();
}
machine("f-none", true, { forget: [{ session: gone }] });
const control = sweep();
ok(fates.join() === "built 1 kept plain,checked 1 kept plain,link 1 kept plain,copy 1 kept plain,judge 1 kept plain,placed 1 kept held,joined 1 kept held" && control.status === 0 && !existsSync(log),
  `a restore that fails at any of its moments leaves the config file without the backup's forget or the index on hold, so a sweep keeps the chat's file, which the same sweep deletes on a machine that forgets the chat with no hold (${fates.join()} | ${control.status})`);

const prev = await backedUp("prev");
sql(use("prev"), "INSERT INTO docs (source, project, path, hash, text) VALUES ('transcript', 'p', '/old/f', 'late', 'a later message'); UPDATE meta SET value = '50' WHERE key = 'last_doc_id'");
await backupTo(prev);
const lists = await (await chooseBackup(prev)).store.lists(), [one, two] = lists.map((x) => (x.state === "reads" ? x.list.blobs.map((b) => b.hash) : [])), only = two.find((h) => !one.includes(h))!;
rmSync(join(prev, "memhole-backup", machineOf(prev), "blobs", only.slice(0, 2), `${only}.gz`));
const p = machine("p"), late = await go(prev), older = await go(prev, {}, true);
const unhold = (index: string) => sql(index, "DELETE FROM meta WHERE key = 'restore_hold'");
unhold(p);
const alone = await thrown(() => backupTo(prev, { takeOver: true })), both = await printed(older.out);
ok(late.exit === 1 && late.err.includes("--previous restores backup 1") && older.exit === 0 && older.out.includes(`memhole backup to "${prev}" --take-over --replace.`) && older.out.includes(`Backup 2 had not fully arrived and is given up: this index ends at message ${ROWS + 5} and backup 2 at 50.`) && ask(p, "SELECT count(*) FROM docs") === ROWS,
  `a newest backup that has not fully arrived is refused with --previous named, and with it the one before is restored and the line gives the newer one up (${late.exit} ${older.exit}: ${older.err})`);
ok(alone instanceof BackupRefused && alone.message.includes("--replace") && both === null && (await (await chooseBackup(prev)).store.lists()).some((x) => x.number === 3), "after --previous the take-over alone is refused by the highest-id rule, and the printed command, run as it stands, writes backup 3");
const three = await (await chooseBackup(prev)).store.lists(), [base, top] = three.map((x) => (x.state === "reads" ? x.list.blobs.map((b) => b.hash) : [])), newer = top.find((h) => !base.includes(h))!;
rmSync(join(prev, "memhole-backup", machineOf(prev), "blobs", newer.slice(0, 2), `${newer}.gz`));
const backAt = machine("back");
cpSync(join(dir, "prev", "backup-writer-id"), join(dir, "back", "backup-writer-id"));
const back = await go(prev, {}, true), ran = await (unhold(backAt), printed(back.out));
ok(three.map((x) => x.number).join() === "1,3" && back.exit === 0 && back.out.includes(`memhole backup to "${prev}" --take-over.`) && !back.out.includes("this copy of memhole wrote") && ran === null && (await (await chooseBackup(prev)).store.lists()).some((x) => x.number === 4),
  `after another writer's backup that has not fully arrived, the first writer's --previous prints a command with the take-over, and that command writes backup 4 (${back.exit}: ${back.out.split("\n").find((l) => l.includes("backup to"))} | ${ran?.message})`);
const mineHome = machine("mine");
cpSync(join(dir, "pre", "backup-writer-id"), join(dir, "mine", "backup-writer-id"));
const mine = await go(pre), loose = join(dir, "loose", preMark);
cpSync(join(pre, "memhole-backup", preMark), loose, { recursive: true });
const o = machine("o"), outside = await go(loose);
ok(mine.exit === 0 && mine.out.includes(`which this copy of memhole wrote. To go on backing up once the hold has ended: memhole backup to "${pre}".`) && !mine.out.includes("--take-over") && state(mineHome).startsWith(`${ROWS} `) && outside.exit === 0 && outside.out.includes("which no backup writes into again: it is not in a folder named memhole-backup") && nameAt(o) === preMark,
  "the data folder that wrote the backup is told no take-over, and a machine folder outside a memhole-backup folder is said to be one no backup goes on in");

use("a");
const cfgHeld = bytes(config()), inDrive = () => readdirSync(join(plain, "memhole-backup", mark.folder, "lists")).join(), drivenWas = inDrive(), refusedHere = await thrown(() => backupTo(plain)), tookOver = await thrown(() => backupTo(plain, { takeOver: true }));
ok([refusedHere, tookOver].every((no) => no instanceof BackupRefused && no.message === `${a} is on hold after a restore. Nothing was changed. End the hold with memhole restore finish --without-files, then back up.`) && bytes(config()) === cfgHeld && inDrive() === drivenWas && state(a) === WHOLE,
  "a backup from the restored index is refused while it is on hold, with the take-over too, and the config file and the backup folder are as they were");

let sweeps = 0;
const launch = () => { sweeps++; }, unflagged = await finish(false, { launch }), heldStill = state(a);
const sweepsNow = acquireIngestLock(a, () => {}), underSweep = await finish(true, { launch, waitMs: 300 });
sweepsNow();
const sealed = new Database(a);
open.push(sealed);
sealed.pragma("locking_mode = EXCLUSIVE"); sealed.exec("BEGIN IMMEDIATE; COMMIT");
const underLock = await finish(true, { launch });
sealed.close();
writeFileSync(a + ".backup-id", STALE);
const writer = new Database(a, { timeout: 0 });
open.push(writer);
writer.exec("BEGIN IMMEDIATE");
const underWrite = await finish(true, { launch });
writer.exec("ROLLBACK"); writer.close();
const idUnderWrite = nameAt(a);
const editing = tryLock(config() + ".lock")!, underEdit = await finish(true, { launch });
editing();
const idUnderEdit = nameAt(a), cfgWas = readFileSync(config(), "utf8");
writeFileSync(config(), "{ not json");
const noRules = await finish(true, { launch }), noPreview = await finish(false, { launch });
writeFileSync(config(), cfgWas);
ok(idUnderWrite === STALE && idUnderEdit === STALE && nameAt(a) === STALE, `a restore finish that is refused leaves the file with the backup folder's name as it was (${idUnderWrite} ${idUnderEdit})`);
ok([noRules, noPreview].every((got) => got.exit === 1 && got.out === "" && /does not parse.*Nothing was changed\. Repair it, then run memhole restore finish again\.$/.test(got.err)) && sweeps === 0 && state(a) === WHOLE, `restore finish with a config file that does not parse is refused before it names an index or counts a forget list (${noRules.exit}: ${noRules.err} ${noRules.out})`);
ok(underWrite.exit === 75 && /^memhole: Another program holds .*Try the restore finish again later\.$/.test(underWrite.err) && underEdit.exit === 75 && underEdit.err.endsWith("No rule was joined and the hold stays. Run memhole restore finish again.") && !underEdit.err.includes("Nothing was changed") && sweeps === 0 && state(a) === WHOLE,
  `restore finish under a writer that holds the index, or while the config file is being edited, is busy and leaves the hold (${underWrite.exit}: ${underWrite.err} | ${underEdit.exit}: ${underEdit.err})`);
ok(underSweep.exit === 75 && /still indexing.*Try the restore finish again later\./.test(underSweep.err) && underLock.exit === 75 && underLock.out === "" && /^memhole: Another program holds .*Nothing was changed\. Try the restore finish again later\.$/.test(underLock.err) && sweeps === 0 && state(a) === WHOLE,
  `restore finish waits for a sweep and is busy when it outwaits it, and an index that a program holds is busy too and never "not on hold" (${underSweep.exit} ${underLock.exit}: ${underLock.err}${underLock.out})`);
const done = await finish(true, { launch }), after = await thrown(() => runIngest({ log: () => {} })), none2 = await finish(true, { launch });
const needsWord = await thrown(() => backupTo(plain)), afterHold = await thrown(() => backupTo(plain, { takeOver: true }));
ok(JSON.stringify(cfg().partCuts) === JSON.stringify({ [chat(9)]: ["pc"] }) && needsWord instanceof BackupRefused && needsWord.message.includes("--take-over") && afterHold === null && inDrive().split(",").length === 2,
  `the end of the hold joins the cut parts that waited in the mark, and from then on the printed command backs the index up into the same machine folder (${JSON.stringify(cfg().partCuts)}: ${afterHold?.message})`);
ok(unflagged.exit === 1 && unflagged.out === "" && unflagged.err.includes("needs --without-files") && unflagged.err.includes("2 rows of notes and their documents leave the index") && unflagged.err.includes("1 tool rows are older") && unflagged.err.includes("Nothing was changed.") && [unflagged.err, done.out].every((text) => text.includes("\nCopies of a forgotten chat's text in other chats and in notes on this machine are removed too, as with any forget, and a note that holds such a copy is deleted\n")) && heldStill === WHOLE,
  `restore finish without its flag is exit 1 with what the flag gives up, the copies of a forgotten chat's text among it, and the mark stays (${unflagged.err.split("\n").slice(1, 3).join(" | ")})`);
ok(done.exit === 0 && sweeps === 1 && done.out.includes("are the old machine's and are not mapped") && done.out.includes(`Joined into ${config()}: 1 hidden, 0 private, 0 forgotten chats, 0 cut`) && done.out.includes("The hold is over") && nameAt(a) === mark.folder && !existsSync(a + ".sweep-held") && !(after instanceof RestoreHold) && holdOf(a) === null,
  `with --without-files the mark goes, the folder's name is written over the one the file held, the sweep is asked for once, and the next sweep runs (${done.exit}: ${done.err} ${after?.message ?? ""})`);
ok(none2.exit === 0 && sweeps === 1 && none2.out.includes("nothing to finish"), "on an index with no hold there is nothing to finish: exit 0, and no sweep is asked for");

const hides = await backedUp("hides", "", { hidden: ["h3"], forget: [{ session: gone }] });
const shows = (index: string) => { const db = new Database(index, { readonly: true }); try { const id = Number(db.prepare("SELECT id FROM docs WHERE hash = 'h3'").pluck().get()); return makeGate(new SqliteBackend(db), readRules()!, false).visible([id]).has(id); } finally { db.close(); } };
const moved = machine("moved");
lay();
const before = await go(hides);
for (const end of ["", "-wal", "-shm"]) if (existsSync(moved + end)) renameSync(moved + end, join(dir, "moved", `away.db${end}`));
const between = sweep();
ok(before.exit === 0 && before.out.includes("1 forget rule of the backup waits in the index") && between.status === 0 && existsSync(moved) && holdOf(moved) === null && existsSync(log) && cfg().forget === undefined && !shows(join(dir, "moved", "away.db")),
  `after a restore the index is moved away and a sweep makes a new one with no hold: the forgotten chat's file stays, as the forget rule is in the index that was moved (${before.exit} ${between.status}: ${existsSync(log)} ${JSON.stringify(cfg().forget)})`);
const shared = machine("shared"), sharing = await go(hides);
process.env.MEMHOLE_DB = join(dir, "shared", "other.db");
const elsewhere = sweep();
process.env.MEMHOLE_DB = shared;
ok(sharing.exit === 0 && elsewhere.status === 0 && existsSync(join(dir, "shared", "other.db")) && existsSync(log) && holdOf(shared)?.rules?.forget !== undefined, `a sweep of another index under the same config file finds no forget rule of the restore and keeps the chat's file (${elsewhere.status}: ${existsSync(log)})`);
const k4 = machine("k4"), cut4 = await go(hides, { at: (m) => { if (m === "placed") throw new Error("killed here"); } }), shown4 = shows(k4), asked4 = await finish(false, { launch }), ended4 = await finish(true, { launch });
ok(cut4.exit === 1 && shown4 && String(cfg().hidden) === "h3" && cfg().forget?.[0]?.session === gone && asked4.err.includes("1 forgotten chat") && ended4.exit === 0 && ended4.out.includes(`Joined into ${config()}: 1 hidden, 0 private, 1 forgotten chats, 0 cut`) && holdOf(k4) === null && !shows(k4),
  `a restore killed before its join shows the hidden message, and restore finish joins the hide rule and the forget list from the index's mark, so a search no longer finds it (${cut4.exit} ${shown4} ${ended4.exit}: ${ended4.err} | ${asked4.err.split("\n").find((l) => l.includes("forgotten"))})`);
const carried = await backedUp("carried", "", { forget: [{ session: gone, transcript: "/old/p/x.jsonl", plans: ["shared-plan"] }, { session: chat(5), cleaned: "2026-01-01T00:00:00Z" }] });
const plan = join(away("plans"), "shared-plan.md"), typed = join(away(""), "history.jsonl"), mineLine = JSON.stringify({ display: "another chat", timestamp: 2, sessionId: chat(4) });
mkdirSync(dirname(plan), { recursive: true });
writeFileSync(plan, "a plan that a chat of this machine names too");
writeFileSync(join(dirname(log), `${chat(4)}.jsonl`), '{"type":"summary","summary":"another closed chat","slug":"shared-plan"}\n');
writeFileSync(typed, `${JSON.stringify({ display: "a prompt to forget", timestamp: 1, sessionId: chat(5) })}\n${mineLine}\n`);
machine("freshly");
lay();
const brought = await go(carried), ended = await finish(true, { launch }), cleaning = sweep(), entries = cfg().forget ?? [];
ok(brought.exit === 0 && ended.exit === 0 && cleaning.status === 0 && !existsSync(log) && existsSync(plan) && readFileSync(typed, "utf8").trim() === mineLine && JSON.stringify(entries.map((e: Record<string, unknown>) => Object.keys(e).filter((k) => k !== "cleaned"))) === '[["session"],["session"]]' && entries.every((e: { cleaned?: string }) => e.cleaned && e.cleaned !== "2026-01-01T00:00:00Z"),
  `a forget from a backup is a fresh forget here: after restore finish a sweep deletes the chat's file and scrubs its prompts from this machine's history, and leaves the plan file that only the other machine's entry named (${brought.exit} ${ended.exit} ${cleaning.status}: plan ${existsSync(plan)}, history ${readFileSync(typed, "utf8").trim()}, ${JSON.stringify(entries)})`);

{
  const { BACKUP_DAYS, dayAt, keptInBackups } = await import("../core/backup-days.ts");
  const DAY = 86400000, t0 = new Date().setHours(12, 0, 0, 0), hist = join(dir, "hist-drive"), index = use("hist");
  mkdirSync(hist);
  seed(index);
  const more = async (hash: string, id: number, days: number) => { use("hist"); sql(index, `INSERT INTO docs (source, project, path, hash, text) VALUES ('transcript', 'p', '/old/f', '${hash}', 'a message of a later day'); UPDATE meta SET value = '${id}' WHERE key = 'last_doc_id'`); await backupTo(hist, { now: t0 + days * DAY }); };
  await backupTo(hist, { now: t0 });
  await more("day1", 60, 1);
  await more("day2", 70, 2);
  const numbers = async () => (await (await chooseBackup(hist)).store.lists()).map((l) => l.number).join();
  const three = await numbers(), h = machine("h");
  const run = async (at: string) => { const out: string[] = [], err: string[] = []; const exit = await runRestoreCommand({ cmd: "restore", verb: "from", folder: hist, previous: false, at }, (l) => out.push(l), (l) => err.push(l)); return { exit, out: out.join("\n"), err: err.join("\n") }; };
  const days = await run("list"), listed = existsSync(h), back = await run(dayAt(t0));
  ok(three === "1,2,3" && days.exit === 0 && days.out.split("\n").length === 4 && days.out.includes(`${dayAt(t0)}: backup 1, messages up to ${ROWS + 5}`) && !listed, `three backups on three days all stay, and --at list names the three days and restores nothing (${three}: ${days.out} ${days.err})`);
  ok(back.exit === 0 && ask(h, "SELECT count(*) FROM docs") === ROWS && /memhole backup to "[^"]+"( --take-over)? --replace\./.test(back.out) && back.out.includes("Backup 3 is newer, and this restore left it in the folder."),
    `--at with the first day restores that day's index, with ${ROWS} messages, and the line names the newer backup and the command that goes on from here (${back.exit}: ${back.err})`);
  const f = machine("f", false, { forget: [{ session: chat(1), at: "2026-12-30T00:00:00Z" }] }), stopped = await run(dayAt(t0)), untouched = !existsSync(f);
  writeFileSync(config(), JSON.stringify({ forget: [] }));
  const lifted = await run(dayAt(t0));
  ok(stopped.exit === 1 && untouched && stopped.err.includes(chat(1)) && stopped.err.includes(`This machine forgot them after this backup was written, in the forget rules of ${config()}.`) && !stopped.err.includes("not finished") && lifted.exit === 0 && Number(ask(f, `SELECT count(*) FROM docs WHERE session_id = '${chat(1)}'`)) === ROWS / 3,
    `a day from before a forget here is refused with the rule that stops it, and comes back whole once its entry is out of the config file (${stopped.err}; ${lifted.exit}: ${lifted.err})`);
  const g = machine("g", false, { partCuts: { [chat(1)]: ["h1", "written-later"] } }), part = await run(dayAt(t0));
  writeFileSync(config(), JSON.stringify({ partCuts: { [chat(1)]: ["written-later"] } }));
  const again = await run(dayAt(t0));
  ok(part.exit === 1 && part.err.includes(`1 part cut out of a chat with a row left: ${chat(1)}: h1\n`) && !part.err.includes("written-later") && again.exit === 0 && ask(g, "SELECT count(*) FROM docs WHERE hash = 'h1'") === 1 && cfg().partCuts[chat(1)].join() === "written-later",
    `a day from before a part was cut here names the chat and that part alone, and taking it out brings the part back while the later cut stays (${part.err}; ${again.exit}: ${again.err})`);
  await more("day8", 80, 6 + BACKUP_DAYS);
  const late = await numbers();
  ok(late === "3,4", `a backup written once the first two days are more than ${BACKUP_DAYS} days back drops their backups (${late})`);
  writeFileSync(`${index}.backup-folder`, JSON.stringify(hist));
  ok(keptInBackups(index).includes(`for ${BACKUP_DAYS} days, and longer while`) && keptInBackups(h) === "", "a removal names the days its text stays in the backups only for an index that backs up by itself");
}

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
