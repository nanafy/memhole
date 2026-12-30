import Database from "better-sqlite3";
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "memhole-restore-place-"));
const open: Database.Database[] = [];
process.on("exit", () => { for (const db of open) if (db.open) db.close(); rmSync(dir, { recursive: true, force: true }); });
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
const swept = join(dir, "home", "memory.db"), away = (part: string) => join(dir, "agents", part);
Object.assign(process.env, { MEMHOLE_HOME: join(dir, "home"), MEMHOLE_DB: swept, MEMHOLE_CONFIG: join(dir, "home", "config.json"), CLAUDE_HOME: join(dir, "claude"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved"),
  CLAUDE_PROJECTS_DIR: away("projects"), CODEX_HOME: away("codex"), MEMHOLE_ANTIGRAVITY_HOME: away("agy"), HERMES_HOME: away("hermes"), PI_CODING_AGENT_SESSION_DIR: away("pi"), OPENCODE_DB: away("opencode.db") });
for (const d of ["home", "claude", "moved", "agents/projects/p", "agents/codex", "agents/agy", "agents/hermes", "agents/pi", "agents/vault"]) mkdirSync(join(dir, d), { recursive: true });
writeFileSync(join(dir, "home", "config.json"), JSON.stringify({ index: { folders: [away("vault")] } }));
(globalThis as { fetch: unknown }).fetch = async () => { throw new Error("this test has no embed server"); };

const { openDb } = await import("../core/db.ts");
const { runIngest } = await import("../core/ingest.ts");
const { BackupBusy } = await import("../integrations/backup/commands.ts");
const { judgeName, placeIndex } = await import("../integrations/backup/place-index.ts");
const { BackupRefused } = await import("../integrations/backup/store.ts");
type Opts = import("../integrations/backup/place-index.ts").PlaceOpts;

let failed = 0, files = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const ROWS = 400, MARK = JSON.stringify({ folder: "desk-1a2b3c4d", list: 3, host: "desk" });
const ROW = "INSERT INTO docs (source, project, path, hash, text) VALUES ('transcript', 'p', 'f', 'h', 'a message of this machine')";
const sql = (path: string, text: string) => { const db = new Database(path); try { db.exec(text); } finally { db.close(); } };
const sql2 = (path: string, text: string) => { const db = new Database(path, { readonly: true }); try { return String(db.prepare(text).pluck().get()); } finally { db.close(); } };
const conn = (path: string, readonly = false) => { const db = new Database(path, { fileMustExist: true, readonly, timeout: 0 }); open.push(db); return db; };
const counts = (db: Database.Database) => db.prepare("SELECT count(*) FROM docs").pluck();
const name = (folder: string, fresh = true) => { const index = join(dir, folder, "memory.db"); mkdirSync(dirname(index)); if (fresh) openDb(index).close(); return index; };

const made = join(dir, "built.db");
openDb(made).close();
sql(made, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${ROWS}) INSERT INTO docs (source, project, path, hash, text) SELECT 'transcript', 'p', 'f', 'h' || i, 'restored ' || hex(randomblob(2000)) FROM n; INSERT INTO meta (key, value) VALUES ('restore_hold', '${MARK}')`);
const judged = (index: string, built = made, waitMs?: number) => { try { return judgeName(index, built, waitMs); } catch (e) { return e as Error; } };

ok(judgeName(join(dir, "nowhere.db")) === "free", "a name that holds no file is free");
const orphans = ["-wal", "-shm", "-journal"].filter((side) => { const logged = name(`logged${side}`, false); writeFileSync(logged + side, "what an index that is gone left"); const got = judged(logged); return got instanceof BackupRefused && got.message.includes(logged + side) && !existsSync(logged); });
ok(orphans.length === 3, `a free name with a log or a journal beside it is refused, the file named, and the name stays free (${orphans.join()})`);
ok(["", ":memory:", ` ${made}`, `${made} `].every((bad) => judged(bad) instanceof BackupRefused), "an empty path, :memory: and a path with a space at an end are refused before anything is opened");
const fresh = name("fresh");
ok(judged(fresh) === "empty" && statSync(fresh).nlink === 1, "an index as a fresh install makes it has no messages, and one name");
openDb(swept).close();
const sweep = await runIngest({ log: () => {} }), keys = sql2(swept, "SELECT group_concat(key) FROM (SELECT key FROM meta ORDER BY key)");
ok(sweep.full && sweep.found === 0 && judged(swept) === "empty", `an index after a sweep that found nothing is still one with no messages (meta: ${keys})`);
writeFileSync(away("projects/p/0b1c2d3e-0000-4000-8000-000000000001.jsonl"), `${JSON.stringify({ type: "summary", summary: "A new chat", leafUuid: "x" })}\n`);
writeFileSync(away("vault/empty.md"), "");
const marks = (await runIngest({ log: () => {} })).found === 0 ? sql2(swept, "SELECT count(*) FROM file_marks") : "messages";
ok(marks === "2" && judged(swept) === "empty", `and so is one after a sweep that read files with no message in them (${marks} rows in file_marks)`);
const behind = name("behind"), by = join(dir, "by-link.db"), canLink = (() => { try { symlinkSync(behind, by, "file"); return true; } catch { return false; } })();
if (canLink) ok(judged(by) === "empty", "an index behind a symbolic link is one with no messages too");
const hollow = name("hollow", false), LEFT = ["", "-wal", "-journal"], left = () => LEFT.map((f) => (existsSync(hollow + f) ? readFileSync(hollow + f, "utf8") : "gone")).join();
for (const f of LEFT) writeFileSync(hollow + f, f && "what a program left");
const none = judged(hollow);
ok(none instanceof BackupRefused && /cannot be read as a memhole index of this version.* Move the file away, then restore again\./.test(none.message) && left() === ",what a program left,what a program left", `a file of no bytes is refused and stays so, with what lies beside it untouched (${left()})`);

const NAMES: [string, (index: string) => void, RegExp][] = [
  ["one message", (i) => sql(i, ROW), /holds 1 row in its table docs\. A restore never replaces such an index\. Move the file away/],
  ["no message left, but a higher id was given", (i) => sql(i, "INSERT INTO meta (key, value) VALUES ('last_doc_id', '7')"), /holds last_doc_id in its table meta/],
  ["no message but one tomb", (i) => sql(i, "INSERT INTO sync_tomb (hash) VALUES ('x')"), /holds 1 row in its table sync_tomb\./],
  ["no message but a forgotten chat", (i) => sql(i, "INSERT INTO forgotten (session) VALUES ('s')"), /holds 1 row in its table forgotten\./],
  ["no message but a file to scrub", (i) => sql(i, "INSERT INTO sync_scrub (key, file) VALUES ('k', 'f')"), /in its table sync_scrub\./],
  ["no message but a record to send", (i) => sql(i, "INSERT INTO sync_out (op) VALUES ('rm')"), /in its table sync_out\./],
  ["no message but a sync login", (i) => sql(i, "INSERT INTO meta (key, value) VALUES ('sync_machine', 'm')"), /holds sync_machine in its table meta/],
  ["an empty index in DELETE mode", (i) => sql(i, "PRAGMA journal_mode = DELETE"), /holds no messages, but it is in the journal mode delete/],
  ["an empty index of another page size", (i) => { rmSync(i); sql(i, "PRAGMA page_size = 8192; CREATE TABLE t (x); DROP TABLE t"); openDb(i).close(); }, /of the page size 8192 and the backup's index of 4096/],
  ["a file that is no index", (i) => writeFileSync(i, "notes of the person's own ".repeat(40)), /cannot be read as a memhole index of this version/],
];
for (const [what, prepare, said] of NAMES) {
  const index = name(`refused-${files++}`);
  prepare(index);
  const before = readFileSync(index), got = judged(index);
  ok(got instanceof BackupRefused && said.test(got.message) && readFileSync(index).equals(before), `${what}: refused, and the file's bytes are as before${got instanceof BackupRefused ? "" : ` (${got instanceof Error ? got.message : got})`}`);
}
const rolled = name("rolled");
sql(rolled, "PRAGMA journal_mode = DELETE");
const sitting = conn(rolled, true);
sitting.exec("BEGIN");
counts(sitting).get();
const shut = judged(rolled);
ok(shut instanceof BackupRefused && /journal mode delete/.test(shut.message) && counts(sitting).get() === 0, "an empty index in DELETE mode with a reader inside a read is refused the same way");
sitting.close();
conn(rolled).exec("BEGIN EXCLUSIVE");
const locked = judged(rolled, made, 300);
ok(locked instanceof BackupBusy && locked.message.startsWith(`A program holds ${rolled}.`), "an index that a program holds against every reader is busy, and is not told to be moved away");
const logLeft = name("log-left"), early = conn(logLeft, true), bytes = () => ["", "-wal"].map((side) => (existsSync(logLeft + side) ? readFileSync(logLeft + side).toString("base64") : "gone")).join();
early.exec("BEGIN");
counts(early).get();
sql(logLeft, ROW);
early.close();
const kept = bytes(), spared = judged(logLeft);
ok(spared instanceof BackupRefused && /holds 1 row in its table docs/.test(spared.message) && !kept.endsWith(",gone") && bytes() === kept && existsSync(logLeft + "-shm"), "the judging of a refused index with a log beside it changes no byte of the file or of its log");

const strays: string[] = [];
let wipe = "", held = "";
const hold = (db: Database.Database) => { if (db.name === held) throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" }); if (db.name === wipe) sql(wipe, "DELETE FROM meta WHERE key = 'restore_hold'"); return db.prepare("SELECT value FROM meta WHERE key = 'restore_hold'").pluck().get() ?? null; };
const state = (index: string) => { const db = new Database(index, { readonly: true, fileMustExist: true }); try { return `${counts(db).get()} ${hold(db) === MARK ? "marked" : "no mark"} ${db.pragma("quick_check", { simple: true })}`; } finally { db.close(); } };
const WHOLE = `${ROWS} marked ok`;
const id = (path: string) => statSync(path, { bigint: true }).ino;
async function place(index: string, opts: Opts = {}, change = "", open = false, stray = "") {
  const built = `${index}.restore-${files++}`;
  copyFileSync(made, built);
  if (change) sql(built, change);
  if (stray) writeFileSync(built + stray, "left beside the built file");
  if (open) { const holder = conn(built); counts(holder).get(); setTimeout(() => holder.close(), 20); }
  const late = new Promise<Error>((r) => setTimeout(() => r(new Error("the placement did not end")), 20_000).unref());
  const got = await Promise.race([placeIndex(built, index, hold, { waitMs: 1500, ...opts }).catch((e: Error) => e), late]);
  strays.push(...readdirSync(dirname(index)).filter((f) => f.includes(".restore-")));
  return got;
}
const done = (got: Awaited<ReturnType<typeof place>>, copied: boolean, tries: number, logged = false) => !(got instanceof Error) && got.copied === copied && got.tries === tries && got.log > 0 === logged && got.left.length === 0 && got.flushed;

const free = name("free", false), linked = await place(free), beside = readdirSync(dirname(free)).join();
ok(done(linked, false, 0) && beside === "memory.db" && statSync(free).nlink === 1 && state(free) === WHOLE, `a free name is taken by a link: the index is the built file, with no side file and no second name (${beside})`);
const spare = join(dir, "spare.db");
ok((copyFileSync(made, spare), await placeIndex(spare, `${join(dir, "spaced.db")} `, hold).catch((e) => e)) instanceof BackupRefused && readdirSync(dir).every((f) => !f.startsWith("spa")), "a name with a space at its end is refused, and the built file removed");
const linkless = name("linkless", false), unlinked = await place(linkless, { at: (m) => { if (m === "link") throw Object.assign(new Error("the link failed"), { code: "EISDIR" }); } });
ok(unlinked instanceof BackupRefused && unlinked.message === `${linkless} could not be linked to the restored index on this drive (EISDIR); the drive may have no hard links. Nothing was placed. This version cannot restore onto such a drive.` && readdirSync(dirname(linkless)).length === 0, "a link that fails with the name still free is refused with its code, and no file is left at the name");
ok(done(await place(swept), true, 1) && state(swept) === WHOLE, "the index a sweep left is copied into");
if (canLink) ok(done(await place(by), true, 1) && state(behind) === WHOLE, "an index behind a symbolic link is copied into through the link");
const unmarked = name("unmarked", false), bare = await place(unmarked, {}, "DELETE FROM meta WHERE key = 'restore_hold'");
ok(bare instanceof Error && !(bare instanceof BackupRefused) && /carries no mark/.test(bare.message) && !existsSync(unmarked), "a built file with no mark is never placed");
const halved = await place(unmarked, {}, "", true), strayed = await place(unmarked, {}, "", false, "-journal");
ok(halved instanceof Error && /left .*-wal behind/.test(halved.message) && strayed instanceof Error && /left .*-journal behind/.test(strayed.message) && !existsSync(unmarked), "nor is a built file with a log or a journal beside it, held or not, which a link would leave behind");
const raced = name("raced", false);
let racer: ReturnType<typeof counts> | undefined, racedId = 0n;
const late = await place(raced, { at: (m) => { if (m === "link") { openDb(raced).close(); racer = counts(conn(raced, true)); racedId = id(raced); } } });
ok(done(late, true, 1) && racer?.get() === ROWS && id(raced) === racedId && state(raced) === WHOLE, "a name taken just before the link keeps its file, and the built index is copied into it");
const sudden = name("sudden", false), stored = await place(sudden, { at: (m) => { if (m === "link") { openDb(sudden).close(); sql(sudden, ROW); } } });
ok(stored instanceof BackupRefused && state(sudden) === "1 no mark ok", "and one that holds a message by then is refused, with its message in it");

const reader = conn(fresh, true), seen = counts(reader), writer2 = conn(fresh), judgings: string[] = [];
const was = { rows: seen.get(), id: id(fresh), schema: Number(reader.pragma("schema_version", { simple: true })) };
const copied = await place(fresh, { at: (m) => { if (m === "judge") { try { writer2.exec(ROW); judgings.push("stored"); } catch (e) { judgings.push(String((e as { code?: string }).code)); } } } }, "CREATE TABLE filler (x); INSERT INTO filler VALUES (randomblob(20000000))");
ok(judgings.join() === "SQLITE_BUSY", `the judging runs once, at the copy's first step and at no later one, inside the copy's write lock: another connection's insert there is refused (${judgings.join() || "never called"})`);
ok(done(copied, true, 1) && was.rows === 0 && seen.get() === ROWS && id(fresh) === was.id && Number(reader.pragma("schema_version", { simple: true })) === was.schema + 1 && state(fresh) === WHOLE,
  "the copy leaves the file in place: a reader that never reopened reads the restored messages from its old statement, and the schema number is one higher");
ok(statSync(fresh + "-wal").size === 0, `with the readers idle the log is emptied (${statSync(fresh + "-wal").size} bytes)`);
const during = name("during"), inside = conn(during, true), within = counts(inside);
inside.exec("BEGIN");
within.get();
const slow = await place(during, { waitMs: 400 }), log = statSync(during + "-wal").size, still = within.get();
inside.exec("COMMIT");
ok(done(slow, true, 1, true) && !(slow instanceof Error) && slow.log === log && log > 1_000_000 && still === 0 && within.get() === ROWS, `a reader inside a read still counts no message, and the placement says how much the log holds (${log} bytes)`);

const busy = name("busy"), holder = conn(busy);
let calls = 0, asks = 0, turns = 0;
holder.exec("BEGIN IMMEDIATE");
const third = await place(busy, { at: (m) => { if (m === "copy" && ++calls === 3) holder.exec("ROLLBACK"); } });
ok(done(third, true, 3) && state(busy) === WHOLE, "a write lock that is let go before the third try: placed at the third try, with every message and the mark");
const stuck = name("stuck"), keeper = conn(stuck), began = Date.now();
keeper.exec("BEGIN IMMEDIATE");
const never = await place(stuck, { waitMs: 800, at: (m) => { if (m === "copy") asks++; } }), took = Date.now() - began;
keeper.exec("ROLLBACK");
ok(never instanceof BackupBusy && never.message === `A program holds ${stuck}. The index is as it was. Run the restore again.` && asks > 2 && took >= 800 && state(stuck) === "0 no mark ok", `a write lock held through every try: busy after ${asks} tries in ${took} ms, the index with no message and no mark`);
wipe = name("wiped");
const wiped = await place(wipe);
ok(wiped instanceof BackupRefused && state(wipe) === `${ROWS} no mark ok`, "a copy counts as done only by the mark read back: with the mark gone the copy is tried again, and refused over the messages");
held = name("held");
const unread = await place(held);
ok(unread instanceof BackupBusy && /could not be read back/.test(unread.message) && !/as it was/.test(unread.message), "an index held at the read-back is busy, and is not said to be as it was");
const wrote = name("wrote"), writer = conn(wrote);
writer.exec("BEGIN IMMEDIATE");
const lost = await place(wrote, { at: (m) => { if (m === "copy" && ++turns === 2) writer.exec(`${ROW}; COMMIT`); } });
ok(lost instanceof BackupRefused && /holds 1 row in its table docs\./.test(lost.message) && state(wrote) === "1 no mark ok", "a holder of the lock that stores a message before it lets go: refused, and the index holds that one message");
const last = name("last"), over = await place(last, { at: (m) => { if (m === "copy") sql(last, ROW); } });
ok(over instanceof BackupRefused && state(last) === "1 no mark ok", "a message stored right before the copy's call is not copied over: refused, and the index holds that one message");
ok(strays.length === 0, `after every placement, also a refused one, no file of the built index is left (${strays.join(", ") || "none"})`);

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
