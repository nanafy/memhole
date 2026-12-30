import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

const dir = mkdtempSync(join(tmpdir(), "memhole-restore-choose-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
const moved = join(dir, "moved");
Object.assign(process.env, { MEMHOLE_HOME: join(dir, "home"), MEMHOLE_DB: join(dir, "home", "memory.db"), MEMHOLE_CONFIG: join(dir, "home", "config.json"), HOME: moved, USERPROFILE: moved });

const { BackupDays, chooseBackup } = await import("../integrations/backup/choose.ts");
const { dayAt, dayOf } = await import("../core/backup-days.ts");
const { diskIo, folderPlace } = await import("../integrations/backup/folder.ts");
const { BackupRefused, FORMAT, openStore } = await import("../integrations/backup/store.ts");

let failed = 0, touched = 0, wrote = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const sha = (b: string) => createHash("sha256").update(b).digest("hex");
const blobFile = (root: string, value: string) => join(root, "blobs", sha(value).slice(0, 2), `${sha(value)}.gz`);
const listFiles = (root: string) => readdirSync(join(root, "lists")).map((n) => `lists/${n}`);
const listOf = (root: string, number: number) => join(root, listFiles(root).find((n) => n.startsWith(`lists/${number}-`))!);
const machine = (drive: string, name: string) => { mkdirSync(join(dir, drive, "memhole-backup", name), { recursive: true }); return join(dir, drive, "memhole-backup", name); };
async function backup(root: string, values: string[], highestId: number, host = "desk") {
  const run = await openStore(folderPlace(root)).begin({ writer: { id: host, host }, highestId }, { takeOver: true, replace: true });
  for (const v of values) await run.put(Buffer.from(v));
  await run.finish({ rows: values });
}
function list(root: string, number: number, values: string[], host = "desk", format = FORMAT) {
  const blobs = values.map((v) => ({ hash: sha(v), size: gzipSync(v).length })).sort((a, b) => (a.hash < b.hash ? -1 : 1));
  const body = JSON.stringify({ format, number, writer: { id: host, host }, highestId: number * 10, blobs, content: null }), name = `lists/${number}-${sha(body).slice(0, 8)}.json`;
  mkdirSync(join(root, "lists"), { recursive: true });
  writeFileSync(join(root, name), `${sha(body)}\n${body}`);
  return name;
}
const snap = () => (readdirSync(dir, { recursive: true }) as string[]).map((n) => { const s = statSync(join(dir, n)); return `${n} ${s.isFile() ? s.size : "folder"} ${s.mtimeMs}`; }).sort().join("\n");
const no = () => { wrote++; throw new Error("this folder cannot be written"); };
const readOnly = { ...diskIo, mkdir: no, create: no, rename: no, unlink: no, flushDir: no };
type Io = typeof diskIo;
const backwards: Io = { ...readOnly, readdir: async (d) => (await diskIo.readdir(d)).reverse() };
const denied = (part: string): Io => ({ ...readOnly, readdir: (d) => (d.includes(part) ? Promise.reject(Object.assign(new Error("no access"), { code: "EACCES" })) : diskIo.readdir(d)) });
const meanwhile = (op: "size" | "readFile" | "readdir", part: string, act: () => void, once = true): Io => { let did = false; return { ...diskIo, [op]: (path: string) => { if (path.includes(part) && !(once && did)) { did = true; act(); } return (diskIo[op] as (p: string) => Promise<never>)(path); } }; };
async function pick(folder: string, previous = false, io: Io = readOnly, still = true) {
  const before = snap();
  try { return await chooseBackup(folder, { previous, io }); }
  catch (e) { if (!(e instanceof BackupRefused)) throw e; return e.message; }
  finally { if (still && snap() !== before) touched++; }
}
const took = (got: Awaited<ReturnType<typeof pick>>, root: string, number: number) => typeof got !== "string" && got.root === root && got.list.number === number && got.name === listFiles(root).find((n) => n.startsWith(`lists/${number}-`));

const drive = join(moved, "drive"), desk = join(drive, "memhole-backup", "desk-1a2b3c4d");
mkdirSync(desk, { recursive: true });
await backup(desk, ["a", "b"], 10);
await backup(desk, ["b", "c"], 20);
writeFileSync(join(desk, "blobs", `x~tmp-${"0".repeat(16)}`), "half a file");
list(join(drive, "stray"), 1, []);
mkdirSync(join(drive, "lists"));
for (const own of ["groceries.txt", "tasks.json"]) writeFileSync(join(drive, "lists", own), "milk");
const shapes = [await pick(drive), await pick(join(drive, "memhole-backup")), await pick(desk), await pick("~/drive")];
ok(shapes.every((got) => took(got, desk, 2) && typeof got !== "string" && got.machine === "desk-1a2b3c4d" && got.givenUp === null && got.list.highestId === 20), "the folder named for the backup, its memhole-backup folder, the machine folder and a path from ~ all give the newest list of the one machine folder");
const first = shapes[0];
ok(typeof first !== "string" && Buffer.from(await first.store.read(sha("c"))).toString() === "c", "the store that comes back reads the list's blobs");
const capitals = join(drive, "memhole-backup", "DESK-1A2B3C4D"), way = join(dir, "way-in"), linked = join(dir, "linked", "memhole-backup", "desk-9");
mkdirSync(join(linked, ".."), { recursive: true });
for (const link of [way, linked]) symlinkSync(desk, link, "junction");
const typed = existsSync(capitals) ? await pick(capitals) : null, byLink = await pick(way), asLink = await pick(join(dir, "linked"));
ok((typed === null || (took(typed, capitals, 2) && typeof typed !== "string" && typed.machine === "desk-1a2b3c4d")) && took(byLink, way, 2) && typeof byLink !== "string" && byLink.machine === "desk-1a2b3c4d" && took(asLink, linked, 2) && typeof asLink !== "string" && asLink.machine === "desk-9",
  `a machine folder named in capitals${typed ? "" : " (not on this system)"} or through a link gives its real name, and a link in memhole's folder the name it has there`);
const odd = machine("odd", "My Backup");
await backup(odd, ["a"], 10);
const inOdd = await pick(join(dir, "odd")), oddItself = await pick(odd);
ok(took(inOdd, odd, 1) && typeof inOdd !== "string" && inOdd.machine === null && typeof oddItself !== "string" && oddItself.machine === null, "a machine folder with a name no backup gives is restored from, and comes back with no name");
ok((await pick(odd, false, meanwhile("size", join("lists", "1-"), () => rmSync(listOf(odd, 1))), false)) === `The folder ${odd} holds no memhole backup. Nothing was changed.`, "a machine folder whose only list goes during the scan holds no backup");
ok((await pick(drive, true)) === "Backup 2 is whole, so --previous is refused: it is only for a newest backup that has not fully arrived. Nothing was changed. --at <day> takes the backup of an earlier day, and --at list names the days.", "--previous is refused while the newest backup is whole");
const later = new Date(Date.now() + 60_000);
utimesSync(join(desk, listFiles(desk).find((n) => n.startsWith("lists/1-"))!), later, later);
ok(took(await pick(drive), desk, 2), "the newest is the highest number, also when an older list's file was changed later");

writeFileSync(blobFile(desk, "c"), gzipSync("c", { level: 0 }));
ok((await pick(drive)) === "backup 2 has not fully arrived: 1 of its 2 files are missing or of another size. Nothing was changed. --previous restores backup 1.", "a blob of another size: the newest is refused with both counts and the way to the one before");
rmSync(blobFile(desk, "c"));
ok((await pick(desk)) === "backup 2 has not fully arrived: 1 of its 2 files are missing or of another size. Nothing was changed. --previous restores backup 1.", "a blob that is missing: the same line");
const prev = await pick(drive, true);
ok(took(prev, desk, 1) && typeof prev !== "string" && prev.givenUp?.number === 2 && prev.list.highestId === 10, "--previous then gives the backup before, and names the one given up");
rmSync(blobFile(desk, "b"));
ok((await pick(drive)) === "backup 2 has not fully arrived: 2 of its 2 files are missing or of another size. Nothing was changed.", "with the backup before not whole either, no --previous is offered");
ok((await pick(drive, true)) === "backup 2 has not fully arrived: 2 of its 2 files are missing or of another size. Nothing was changed. --previous takes only the backup before it, and backup 1 is not whole either.", "and --previous is refused");

const three = machine("three", "desk-1");
await backup(three, ["a"], 10);
mkdirSync(join(three, "..", "lost+found"));
const alone = await pick(join(dir, "three"), true, denied("lost+found")), raw = await Promise.all(["three", "memhole-backup"].map((part) => chooseBackup(join(dir, "three"), { io: denied(part) }).catch((e) => e)));
ok(alone === "Backup 1 is whole, so --previous is refused: it is only for a newest backup that has not fully arrived. Nothing was changed. --at <day> takes the backup of an earlier day, and --at list names the days." && raw.every((e) => e?.code === "EACCES" && !(e instanceof BackupRefused)), "a folder beside the machine folder that cannot be listed is passed over, --previous is refused for a whole backup with none before it, and a named folder or a memhole-backup folder that cannot be listed fails as that");
list(three, 2, ["a", "x"]);
list(three, 3, ["a", "y"]);
const noHint = await pick(three), noOlder = await pick(three, true);
ok(typeof noHint === "string" && noHint.startsWith("backup 3 has not fully arrived: 1 of its 2 files") && !noHint.includes("--previous") && typeof noOlder === "string" && noOlder.endsWith("backup 2 is not whole either."), "with backups 3 and 2 not arrived, --previous is refused and backup 1 is not taken");
writeFileSync(listOf(three, 2), "half a list");
ok(String(await pick(three, true)).endsWith("backup 2 is not whole either."), "nor is backup 1 taken when backup 2 cannot be read");

const torn = machine("torn", "desk-1");
await backup(torn, ["a"], 10);
await backup(torn, ["b"], 20);
writeFileSync(join(torn, "lists", "3-00000000.json"), "half a list");
const tornPrev = await pick(torn, true);
ok((await pick(torn)) === "backup 3 has not fully arrived: its list cannot be read. Nothing was changed. --previous restores backup 2." && took(tornPrev, torn, 2) && typeof tornPrev !== "string" && tornPrev.givenUp?.state === "broken", "a newest list that cannot be read has not arrived: the whole one before it is taken only with --previous");
for (const name of listFiles(torn).filter((n) => !n.startsWith("lists/3-"))) rmSync(join(torn, name));
ok((await pick(torn, true)) === "backup 3 has not fully arrived: its list cannot be read. Nothing was changed. --previous takes only the backup before it, and there is none.", "with no list before the newest, --previous says so");

const ahead = machine("ahead", "desk-1");
await backup(ahead, ["a"], 10);
const future = list(ahead, 0, [], "desk", FORMAT + 1);
ok((await pick(ahead)) === `${join(ahead, future)} was written by a newer memhole. Nothing was changed. Update memhole, then restore.`, "a list of a newer format stops the restore, also when it is the oldest");
ok(String(await pick(ahead, true)).includes("newer memhole"), "and with --previous");
const twins = machine("twins", "desk-1");
await backup(twins, ["a"], 10);
const two = [list(twins, 2, [], "desk"), list(twins, 2, [], "laptop")].sort();
const tie = await pick(twins);
ok(typeof tie === "string" && tie.startsWith("Backup 2 is there 2 times: ") && two.every((n) => tie.includes(n)) && tie.includes("from desk") && tie.includes("from laptop") && tie.endsWith("Nothing was changed. Two machines wrote at once, and the restore does not guess."), "two lists with the highest number are both named with their hosts, and neither is taken");
writeFileSync(join(twins, "lists", "2-00000000.json"), "half a list");
const tie3 = await pick(twins);
ok((await pick(twins, true)) === tie3 && typeof tie3 === "string" && tie3.startsWith("Backup 2 is there 3 times: lists/2-00000000.json which cannot be read and ") && two.every((n) => tie3.includes(n)), "one of them that cannot be read is named as that, and --previous changes nothing");
rmSync(join(twins, "lists", "2-00000000.json"));
list(twins, 3, ["z"]);
const overTie = await pick(twins), overTiePrev = await pick(twins, true);
ok(typeof overTie === "string" && !overTie.includes("--previous") && typeof overTiePrev === "string" && overTiePrev.endsWith("backup 2 is not whole either."), "two lists with the number before the newest are not a backup that --previous takes");

const both = join(dir, "both"), [cut, pc, laptop, ahead5, empty, twice] = ["cut-0", "desk-1", "laptop-2", "newer-5", "tablet-3", "twice-6"].map((name) => machine("both", name));
await backup(pc, ["a"], 10);
await backup(pc, ["a", "d"], 25);
await backup(laptop, ["p", "q", "r", "s"], 77, "laptop");
for (const value of ["q", "r"]) rmSync(blobFile(laptop, value));
mkdirSync(join(empty, "lists"));
writeFileSync(join(empty, "lists", `1-0a1b2c3d.json~tmp-${"0".repeat(16)}`), "half a list");
mkdirSync(join(cut, "lists"));
writeFileSync(join(cut, "lists", "3-00000000.json"), "half a list");
list(ahead5, 5, [], "desk", FORMAT + 1);
for (const host of ["desk", "laptop"]) list(twice, 2, [], host);
writeFileSync(join(twice, "lists", "2-ffffffff.json"), "half a list");
const several = await pick(both);
ok(several === [`${both} holds the backups of 5 machines. Nothing was changed. Run the restore again with one of these folders:`, `${cut}: backup 3, which cannot be read`, `${pc}: backup 2 from desk, messages up to 25, whole`, `${laptop}: backup 1 from laptop, messages up to 77, not fully arrived`, `${ahead5}: backup 5, written by a newer memhole`, `${twice}: backup 2, which is there 3 times`].join("\n")
  && (await pick(join(both, "memhole-backup"))) === several.replace(both, join(both, "memhole-backup")) && (await pick(both, true)) === several && (await pick(both, false, backwards)) === several,
  "several machine folders are refused with one line each, in the order of their names: its path, the host, the number, the highest message and whether it is whole, cannot be read, is newer or is there twice. A folder whose lists hold no list is none");
ok((await pick(both, false, meanwhile("size", join("cut-0", "lists"), () => rmSync(join(cut, "lists", "3-00000000.json"))), false)) === String(several).replace(`${cut}: backup 3, which cannot be read`, `${cut}: no backup`), "a machine folder whose only list goes while the machines are listed is said to hold no backup");
const caps = machine("caps", "desk-1");
await backup(caps, ["a"], 10);
const wasList = listOf(caps, 1);
renameSync(wasList, join(dirname(wasList), basename(wasList).toUpperCase()));
const spelled = existsSync(wasList) ? await pick(join(dir, "caps")) : null;
ok(spelled === null || (typeof spelled !== "string" && spelled.list.number === 1), `a machine folder whose list is spelled in capitals is one${spelled ? "" : " (not on this system)"}`);
const withoutIo = await chooseBackup(pc);
ok(took(await pick(pc), pc, 2) && withoutIo.list.number === 2 && (await pick(laptop)) === "backup 1 has not fully arrived: 2 of its 4 files are missing or of another size. Nothing was changed.", "one of them is picked by naming its folder, also with the disk's own calls");

const moving = machine("moving", "desk-1");
await backup(moving, ["a"], 10);
await backup(moving, ["a", "b"], 20);
const next = (number: number) => () => { list(moving, number + 1, ["a", "b"]); rmSync(listOf(moving, number)); };
const atSize2 = await pick(moving, false, meanwhile("size", join("lists", "2-"), next(2)), false), atSize3 = await pick(moving, false, meanwhile("size", join("lists", "3-"), next(3)), false);
const atRead4 = await pick(moving, true, meanwhile("readFile", join("lists", "4-"), next(4)), false);
const numberOf = (got: Awaited<ReturnType<typeof pick>>) => (typeof got === "string" ? got : got.list.number);
ok(numberOf(atSize2) === 3 && numberOf(atSize3) === 4 && atRead4 === "Backup 5 is whole, so --previous is refused: it is only for a newest backup that has not fully arrived. Nothing was changed. --at <day> takes the backup of an earlier day, and --at list names the days.", "a newest list that goes while the folder is scanned never leaves backup 1 as the answer: the one that took its place is found");
const flip = () => { const blob = blobFile(moving, "b"); if (existsSync(blob)) renameSync(blob, blob + ".away"); else renameSync(blob + ".away", blob); };
ok((await pick(moving, false, meanwhile("readdir", join(moving, "lists"), flip, false), false)) === `${moving} is being written right now, by a backup or by the drive's own program. Nothing was changed. Wait until it is done, then restore.`, "a folder in which a blob comes and goes at every scan is refused as one that is being written");
list(moving, 6, ["zz"]);
ok((await pick(moving, false, meanwhile("readdir", join(moving, "lists"), flip, false), false)) === `${moving} is being written right now, by a backup or by the drive's own program. Nothing was changed. Wait until it is done, then restore.`, "and so is one whose newest has not arrived while a blob of the backup before it comes and goes");
const until = (last: number) => { let calls = 0; return meanwhile("readdir", join(moving, "lists"), () => { if (++calls > 2 && calls <= last + 1) flip(); }, false); };
const fifth = await pick(moving, false, until(4), false), sixth = await pick(moving, false, until(5), false);
ok(String(fifth).startsWith("backup 6 has not fully arrived") && String(sixth).startsWith(`${moving} is being written right now`), "a folder that holds still for its fourth and fifth scan gives an answer, and one that would only for a sixth is refused");
const gap = machine("gap", "desk-1");
await backup(gap, ["a"], 10);
await backup(gap, ["a", "b"], 20);
const pruned = () => { for (const n of [3, 4]) list(gap, n, ["a", "b"]); for (const n of [1, 2]) rmSync(listOf(gap, n)); };
ok(numberOf(await pick(gap, false, meanwhile("size", join("lists", "1-"), pruned), false)) === 4, "a scan that finds no list because all were replaced meanwhile is no answer: the newest of the new ones is taken");
const arriving = machine("arriving", "desk-1"), parts = ["v1", "v2", "v3", "v4", "v5", "v6", "v7"];
await backup(arriving, ["a"], 10);
list(arriving, 2, parts);
const arrive = () => { const value = parts.pop()!, file = blobFile(arriving, value); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, gzipSync(value)); };
ok((await pick(arriving, false, meanwhile("readdir", join(arriving, "lists"), arrive, false), false)) === `${arriving} is being written right now, by a backup or by the drive's own program. Nothing was changed. Wait until it is done, then restore.`, "a newest backup of which one more blob has arrived at every scan is in a folder that is being written");

const bare = join(dir, "bare");
mkdirSync(bare);
writeFileSync(join(dir, "a-file"), "x");
ok((await pick(bare)) === `The folder ${bare} holds no memhole backup. Nothing was changed.` && (await pick(empty)) === `The folder ${empty} holds no memhole backup. Nothing was changed.`, "a folder with no machine folder, and a machine folder with no list, hold no backup");
ok((await pick(join(dir, "nowhere"))) === `There is no folder ${join(dir, "nowhere")}. Nothing was changed.` && (await pick(join(dir, "a-file"))) === `There is no folder ${join(dir, "a-file")}. Nothing was changed.`, "a folder that is not there, or is a file, is said to be no folder");

ok(touched === 0 && wrote === 0, `in every case the folders hold the same names, sizes and times after as before, and no call that writes was made (${touched} changed, ${wrote} calls)`);

{
  const root = machine("days", "desk-1"), drive = join(dir, "days"), at = (d: number, h = 12) => new Date(2026, 11, d, h).getTime(), wide = { day: dayOf, from: "0000-00-00", to: "9999-99-99" };
  const dated = async (value: string, id: number, ms: number | null) => { const run = await openStore(folderPlace(root)).begin({ writer: { id: "desk", host: "desk" }, highestId: id }); await run.put(Buffer.from(value)); await run.finish(ms === null ? { rows: [value] } : { rows: [value], day: dayAt(ms) }, wide); };
  await dated("n0", 5, null); await dated("d27", 10, at(27)); await dated("d28a", 20, at(28, 9)); await dated("d28b", 30, at(28, 21)); await dated("d29", 40, at(29));
  const pick = async (day?: string) => { try { const c = await chooseBackup(drive, day === undefined ? {} : { at: day }); return `${c.list.number} past ${c.past?.number ?? "none"}`; } catch (e) { return e as Error; } };
  const newest = await pick(), old = await pick(dayAt(at(27))), twice = await pick(dayAt(at(28))), same = await pick(dayAt(at(29))), none = await pick("2026-12-01"), days = await pick("list");
  ok(newest === "5 past none" && old === "2 past 5" && twice === "4 past 5" && same === "5 past none", `with no day the newest is taken, and a day takes the newest backup written on it and names the newer one it went past (${newest}; ${old}; ${twice}; ${same})`);
  ok(none instanceof BackupRefused && /has no whole backup of 2026-12-01\. Nothing was changed\. It has:\n2026-12-27: backup 2, messages up to 10\n2026-12-28: backup 4, messages up to 30\n2026-12-29: backup 5, messages up to 40$/.test(none.message), `a day with no backup is refused with the days there are, and a backup with no day is none of them (${none})`);
  ok(days instanceof BackupDays && days.message.split("\n").length === 4 && days.message.includes("2026-12-28: backup 4"), `the word list answers with the days and restores nothing (${days})`);
  rmSync(blobFile(root, "d27"));
  const lost = await pick(dayAt(at(27)));
  ok(lost instanceof BackupRefused && !lost.message.includes("2026-12-27:"), `a day whose backup lost a file is not taken and not named (${lost})`);
}

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
