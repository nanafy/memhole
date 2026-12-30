import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { diskIo, flushDirWith, folderPlace, type FolderIo } from "../integrations/backup/folder.ts";
import { memoryPlace, type Place } from "../integrations/backup/place.ts";
import { renameRetryingAsync } from "../core/rename.mjs";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const scratch = mkdtempSync(join(tmpdir(), "backup-place-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));
const bytes = (...n: number[]) => Uint8Array.from(n);
const same = (a: Uint8Array | null, b: Uint8Array) => !!a && Buffer.compare(a, b) === 0;
const refused = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e as NodeJS.ErrnoException; } };
const fault = (code: string) => Object.assign(new Error(`${code}: made by the test`), { code });

const BAD = ["", "/x", "x/", "a//b", "../x", "a/../b", "./a", "a\\b", "C:x", "a b", "a~tmp-0123456789abcdef", "a.", ".hidden", "blobs/nul", "nul.gz", "con", "prn.gz", "blobs/aux", "com1", "lpt1.txt", "README.txt", "blobs/AB/x.gz", "x".repeat(201)];

async function contract(kind: string, place: Place) {
  ok((await place.read("lists/1-aa.json")) === null, `${kind}: a name nobody wrote reads as none`);
  ok((await place.list()).length === 0, `${kind}: a new place lists nothing`);
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  await place.write("blobs/ab/x.gz", all);
  all[0] = 99;
  const back = await place.read("blobs/ab/x.gz");
  ok(!!back && back.length === 256 && back.every((b, i) => b === i), `${kind}: every byte value comes back, and a later change to the caller's array does not reach the file`);
  back![1] = 77;
  ok((await place.read("blobs/ab/x.gz"))?.[1] === 1, `${kind}: a change to an array that was read does not reach the file either`);
  const buffer = Buffer.from([1, 2, 3]);
  await place.write("lists/1-aa.json", buffer);
  buffer[0] = 9;
  const view = await place.read("lists/1-aa.json");
  view![1] = 9;
  ok(same(await place.read("lists/1-aa.json"), bytes(1, 2, 3)), `${kind}: the same holds for a Buffer, whose slice shares its memory`);
  ok(view!.constructor === Uint8Array, `${kind}: a read gives a plain array of bytes`);
  const late = bytes(1, 2, 3), writing = place.write("lists/1-aa.json", late);
  late.fill(0);
  await writing;
  ok(same(await place.read("lists/1-aa.json"), bytes(1, 2, 3)), `${kind}: a change made while the write still runs does not reach the file`);
  const long = "x".repeat(200);
  await place.write(long, bytes(4));
  ok(same(await place.read(long), bytes(4)), `${kind}: a name of 200 characters is taken`);
  await place.remove(long);
  await Promise.all([place.write("lists/1-aa.json", bytes(6, 6)), place.write("lists/1-aa.json", bytes(7, 7))]);
  const won = await place.read("lists/1-aa.json");
  ok(same(won, bytes(6, 6)) || same(won, bytes(7, 7)), `${kind}: two writes of one name at once both end, and the name holds one of them whole`);
  await place.remove("lists/1-aa.json");
  const under = await refused(() => place.write("blobs/ab/x.gz/y", bytes(1))), over = await refused(() => place.write("blobs/ab", bytes(1)));
  ok(!!under && !!over && same(await place.read("blobs/ab/x.gz"), Uint8Array.from({ length: 256 }, (_, i) => i)), `${kind}: a name cannot be a file and a folder at once`);
  const asFolder = [await place.read("blobs/ab"), await place.read("blobs/ab/x.gz/y"), await refused(() => place.remove("blobs/ab")), await refused(() => place.remove("blobs/ab/x.gz/y"))];
  ok(asFolder.every((r) => r === null) && (await place.list()).some((e) => e.name === "blobs/ab/x.gz"), `${kind}: a name that is a folder, or lies under a file, reads as none and removes nothing`);
  await place.write("gone/f", bytes(1));
  await place.remove("gone/f");
  ok(!!(await refused(() => place.write("gone", bytes(1)))), `${kind}: a name that was a folder stays one after its file went`);
  await place.write("readme.txt", bytes());
  ok(same(await place.read("readme.txt"), bytes()) && (await place.read("readme.txt"))!.buffer.byteLength === 0, `${kind}: an empty file reads as empty and not as none, over no memory but its own`);
  await place.write("lists/2-bb.json", bytes(1, 2, 3));
  const want = [{ name: "blobs/ab/x.gz", size: 256 }, { name: "lists/2-bb.json", size: 3 }, { name: "readme.txt", size: 0 }];
  ok(JSON.stringify(await place.list()) === JSON.stringify(want), `${kind}: the list names every file with its size, in the order of the names`);
  await place.write("lists/2-bb.json", bytes(7));
  ok(same(await place.read("lists/2-bb.json"), bytes(7)) && (await place.list())[1].size === 1, `${kind}: a second write replaces the file whole`);
  await place.remove("lists/2-bb.json");
  ok((await place.read("lists/2-bb.json")) === null && (await place.list()).length === 2, `${kind}: a removed file is gone from read and from the list`);
  ok((await refused(() => place.remove("lists/2-bb.json"))) === null, `${kind}: removing a name that is not there is no error`);
  const taken: string[] = [];
  for (const bad of BAD) {
    for (const run of [() => place.read(bad), () => place.write(bad, bytes(1)), () => place.remove(bad)]) {
      if (!(await refused(run))?.message.includes("is not a name")) taken.push(bad);
    }
  }
  ok(taken.length === 0 && (await place.list()).length === 2, `${kind}: read, write and remove refuse each of ${BAD.length} names that could leave the place or mean two files (${taken.join(" ") || "all refused"})`);
}

await contract("memory", memoryPlace());
mkdirSync(join(scratch, "contract"));
await contract("folder", folderPlace(join(scratch, "contract", "root")));
ok(JSON.stringify(readdirSync(join(scratch, "contract"))) === '["root"]' && readdirSync(scratch).length === 1, "folder: a refused name made no file beside the place or above it");

const deep = folderPlace(join(scratch, "deep", "er", "root"));
ok((await deep.list()).length === 0 && (await refused(() => deep.write("a", bytes(1))))?.code === "ENOENT" && !existsSync(join(scratch, "deep")), "a root whose own folder is not there lists nothing and refuses a write, and makes no folder above itself");
const root = join(scratch, "root");
const place = folderPlace(root);
ok((await place.list()).length === 0 && !existsSync(root), "a root that is not there yet lists nothing, and looking does not make it");
await place.write("blobs/ab/x.gz", bytes(1, 2));
ok(same(readFileSync(join(root, "blobs", "ab", "x.gz")), bytes(1, 2)), "a write makes the folders it needs, and the file is on the disk under its name");
writeFileSync(join(root, "blobs", "ab", "y.gz"), bytes(5, 5, 5));
ok(same(await place.read("blobs/ab/y.gz"), bytes(5, 5, 5)) && (await place.list()).some((e) => e.name === "blobs/ab/y.gz" && e.size === 3), "a file another program put there is read and listed, so the folder is the only truth");

const leftover = "blobs/ab/x.gz~tmp-0123456789abcdef";
writeFileSync(join(root, leftover), bytes(9));
writeFileSync(join(root, "notes~1.txt"), "a stranger");
writeFileSync(join(root, "my notes.txt"), "a stranger");
writeFileSync(join(root, "my notes.txt~tmp-0123456789abcdef"), "a stranger that ends like a temporary file");
writeFileSync(join(root, "blobs", "ab", "AA~tmp-0123456789abcdef"), "another, in capitals");
mkdirSync(join(root, "lists"));
ok(JSON.stringify((await place.list()).map((e) => e.name)) === '["blobs/ab/x.gz","blobs/ab/y.gz"]', "the list shows no temporary file, no file with a name the place would not take, and no folder");
ok(JSON.stringify(await place.tidy()) === JSON.stringify([leftover]) && !existsSync(join(root, leftover)), "tidy removes the temporary file a killed write left, and names it");
ok(existsSync(join(root, "notes~1.txt")) && existsSync(join(root, "my notes.txt")) && existsSync(join(root, "my notes.txt~tmp-0123456789abcdef")) && existsSync(join(root, "blobs", "ab", "AA~tmp-0123456789abcdef")) && same(await place.read("blobs/ab/x.gz"), bytes(1, 2)), "tidy leaves the strangers and every real file");

const asFile = join(scratch, "a-file");
writeFileSync(asFile, "x");
ok(!!(await refused(() => folderPlace(asFile).list())) && !!(await refused(() => folderPlace(asFile).write("a", bytes(1)))), "a root that is a file is an error, not an empty place");

function watched(dir: string, fail: (step: string) => Error | null = () => null) {
  const log: string[] = [];
  const short = (p: string) => relative(dir, p).replaceAll("\\", "/").replace(/~tmp-[0-9a-f]{16}$/, "~tmp");
  const step = (name: string) => { log.push(name); const e = fail(name.split(" ")[0]); if (e) throw e; };
  const io: FolderIo = {
    ...diskIo,
    mkdir: async (d) => { step(`mkdir ${short(d)}`); return diskIo.mkdir(d); },
    readdir: async (d) => { step(`readdir ${short(d)}`); return diskIo.readdir(d); },
    create: async (p) => {
      step(`create ${short(p)}`);
      const file = await diskIo.create(p);
      return {
        writeFile: async (b) => { await file.writeFile(b.subarray(0, b.length >> 1)); step("writeFile"); await file.writeFile(b.subarray(b.length >> 1)); },
        sync: async () => { step("sync"); await file.sync(); },
        close: async () => { await file.close(); step("close"); },
      };
    },
    rename: async (from, to) => { step(`rename ${short(from)} ${short(to)}`); await diskIo.rename(from, to); },
    unlink: async (p) => { step(`unlink ${short(p)}`); await diskIo.unlink(p); },
    readFile: async (p) => { step(`readFile ${short(p)}`); return diskIo.readFile(p); },
    size: async (p) => { step(`size ${short(p)}`); return diskIo.size(p); },
    flushDir: async (d) => { step(`flushDir ${short(d)}`); },
    pause: async (ms) => { log.push(`pause ${ms}`); },
  };
  return { io, log };
}
async function on(platform: string, run: () => Promise<void>) {
  const real = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { ...real, value: platform });
  try { await run(); } finally { Object.defineProperty(process, "platform", real); }
}
const temps = (dir: string) => readdirSync(dir, { recursive: true }).filter((n) => String(n).includes("~tmp-"));

const spyRoot = join(scratch, "spy");
const spy = watched(spyRoot);
const spied = folderPlace(spyRoot, spy.io);
await spied.write("blobs/ab/x.gz", bytes(1, 2, 3, 4));
const first = ["mkdir ", "mkdir blobs", "mkdir blobs/ab", "create blobs/ab/x.gz~tmp", "writeFile", "sync", "close", "rename blobs/ab/x.gz~tmp blobs/ab/x.gz", "flushDir blobs/ab", "flushDir blobs", "flushDir ", "flushDir .."];
ok(JSON.stringify(spy.log) === JSON.stringify(first), `a file is written beside its name, flushed, closed and only then renamed, and then each folder up to the root's own is flushed (${spy.log.join(", ")})`);
const flushes = (log: string[]) => log.filter((s) => s.startsWith("flushDir")).join(", ");
const all4 = "flushDir blobs/ab, flushDir blobs, flushDir , flushDir ..";
spy.log.length = 0;
await folderPlace(spyRoot + "/", spy.io).write("blobs/ab/z.gz", bytes(1));
ok(flushes(spy.log) === all4, "every write flushes them all again, so none is missed after a failed write or a folder made anew, also for a root given with a slash at its end");
spy.log.length = 0;
await Promise.all([spied.write("blobs/cd/a.gz", bytes(1)), spied.write("blobs/ef/b.gz", bytes(1))]);
ok(spy.log.filter((s) => s === "flushDir blobs").length === 2 && spy.log.includes("flushDir blobs/cd") && spy.log.includes("flushDir blobs/ef"), "two writes at once each flush their own folder and the one above");

writeFileSync(join(root, "INFO.TXT"), "four");
const asRead = await place.read("info.txt"), listed = (await place.list()).find((e) => e.name === "info.txt");
ok(asRead ? listed?.size === 4 : !listed, `a file spelled INFO.TXT is ${asRead ? "listed as info.txt, since this system reads it by that name" : "not listed, since this system keeps it apart from info.txt"}`);
rmSync(join(root, "INFO.TXT"));

const entry = (name: string, kind: string) => ({ name, isFile: () => kind === "file", isDirectory: () => kind === "folder" });
const many: FolderIo = {
  ...diskIo,
  readdir: async (d) => (d.endsWith("ab") ? [...Array.from({ length: 200_000 }, (_, i) => entry(`f${i}`, "file")), entry("marked", "link"), entry("away", "link"), entry("F1", "file")] : [entry("ab", "link")]),
  kind: async (p) => (p.endsWith("marked") ? "file" : p.endsWith("ab") ? "folder" : "other"),
  size: async () => 1,
};
const big = await folderPlace(join(scratch, "many"), many).list();
ok(big.length === 200_001 && big.some((e) => e.name === "ab/marked") && !big.some((e) => e.name === "ab/away"), `a folder of 200,000 files under the root is listed, though the listing calls the folder and one file a link, and without a real link (${big.length})`);
const sick = await refused(() => folderPlace(join(scratch, "many"), { ...many, readdir: async (d) => { if (d.endsWith("ab")) throw fault("EIO"); return [entry("ab", "folder")]; } }).list());
ok(sick?.code === "EIO", "a folder under the root that the disk cannot read fails the list");
const own: FolderIo = {
  ...many,
  readdir: async (d) => { if (d.endsWith("Information") || d.endsWith("abcdef")) throw fault("EACCES"); return d.endsWith("AB") ? [entry("f", "file")] : [entry("System Volume Information", "folder"), entry("cd~tmp-0123456789abcdef", "folder"), entry("$RECYCLE.BIN", "link"), entry("AB", "folder")]; },
  kind: async (p) => { if (p.endsWith("BIN")) throw fault("EACCES"); return many.kind(p); },
};
ok(JSON.stringify(await folderPlace(join(scratch, "many"), own).list()) === '[{"name":"ab/f","size":1}]' && (await folderPlace(join(scratch, "many"), own).tidy()).length === 0, "an entry whose name the place could not have given is never opened or asked about, so one nobody may read breaks neither the list nor tidy");

const unread = await refused(() => folderPlace(join(scratch, "many"), { ...many, kind: async () => { throw fault("EIO"); } }).list());
ok(unread?.code === "EIO", "an entry the disk cannot tell the kind of fails the list, so a folder never drops out of it unseen");

const top = join(scratch, "top");
mkdirSync(top);
const topIo: FolderIo = { ...diskIo, mkdir: async (d) => { if (d === top) throw fault("EPERM"); await diskIo.mkdir(d); } };
ok((await refused(() => folderPlace(top, topIo).write("blobs/ab/x.gz", bytes(1)))) === null && existsSync(join(top, "blobs", "ab", "x.gz")), "a root that the system refuses to make, but that is a folder, takes a write");

const outside = join(scratch, "outside"), linked = join(scratch, "linked");
mkdirSync(outside);
writeFileSync(join(outside, "x.gz"), "theirs");
writeFileSync(join(outside, "x.gz~tmp-0123456789abcdef"), "theirs");
await folderPlace(linked).write("a", bytes(1));
symlinkSync(outside, join(linked, "jn"), "junction");
ok(JSON.stringify(await folderPlace(linked).list()) === '[{"name":"a","size":1}]' && (await folderPlace(linked).tidy()).length === 0 && existsSync(join(outside, "x.gz~tmp-0123456789abcdef")), "the list and tidy do not follow a link out of the root");

const sz = join(scratch, "sz");
mkdirSync(join(sz, "x"), { recursive: true });
const szIo: FolderIo = { ...diskIo, readdir: async (d) => (d === sz ? [entry("X", "file")] : []) };
ok((await folderPlace(sz, szIo).list()).length === 0, "a folder is never listed under the name of a file");

mkdirSync(join(scratch, "race"));
let mkdirs = 0;
const raceIo: FolderIo = { ...diskIo, mkdir: async (d) => { await diskIo.mkdir(d); if (mkdirs++ === 0) renameSync(join(scratch, "race"), join(scratch, "race-moved")); } };
const raced = await refused(() => folderPlace(join(scratch, "race", "root"), raceIo).write("blobs/ab/x.gz", bytes(1)));
ok(raced?.code === "ENOENT" && !existsSync(join(scratch, "race")), "a write never makes a folder above the root again, also when that folder went after the root was made");

for (let level = 0; level < 4; level++) {
  let seen = 0;
  const w = watched(spyRoot, (step) => (step === "flushDir" && seen++ === level ? fault("EIO") : null));
  ok((await refused(() => folderPlace(spyRoot, w.io).write("blobs/ab/x.gz", bytes(1))))?.code === "EIO", `a failed flush of folder ${level + 1} of 4 above the file fails the write`);
}

const opened: string[] = [];
const flush = flushDirWith(async (d) => { opened.push(`open ${d}`); return { sync: async () => { opened.push("sync"); }, close: async () => { opened.push("close"); } }; });
await on("linux", () => flush("x"));
await on("win32", () => flush("y"));
ok(opened.join() === "open x,sync,close", `a folder flush opens, flushes and closes the folder, and does nothing on Windows (${opened.join()})`);

const goneDir = watched(root, () => null);
const real = goneDir.io.readdir;
let went = 0;
goneDir.io.readdir = async (d) => { if (d.endsWith("lists")) { went++; throw fault("ENOENT"); } return real(d); };
ok(JSON.stringify((await folderPlace(root, goneDir.io).list()).map((e) => e.name)) === '["blobs/ab/x.gz","blobs/ab/y.gz"]' && went === 1, "a folder that goes while the list is read does not empty the list");

const takenRoot = join(scratch, "taken");
let theirs = "";
const taken = watched(takenRoot);
taken.io.create = async (p) => { theirs = p; writeFileSync(p, "theirs"); throw fault("EEXIST"); };
const eexist = await refused(() => folderPlace(takenRoot, taken.io).write("blobs/ab/x.gz", bytes(1)));
ok(eexist?.code === "EEXIST" && readFileSync(theirs, "utf8") === "theirs", "a temporary name that is taken fails the write and the file there is left alone");
await refused(() => diskIo.create(theirs)).then((e) => ok(e?.code === "EEXIST", "the real create refuses a path that is taken"));

const flushed = await refused(() => diskIo.flushDir(join(scratch, "no-such-folder")));
ok(process.platform === "win32" ? flushed === null : flushed?.code === "ENOENT" && (await refused(() => diskIo.flushDir(scratch))) === null, "the real folder flush opens the folder, except on Windows, which has none");
writeFileSync(join(scratch, "from"), "x");
await renameRetryingAsync(join(scratch, "from"), join(scratch, "to"));
if (process.platform === "win32") {
  writeFileSync(join(scratch, "from"), "new");
  const ps = spawn("powershell", ["-NoProfile", "-Command", `$f=[System.IO.File]::Open('${join(scratch, "to")}','Open','Read','None'); Write-Output held; Start-Sleep -Milliseconds 700; $f.Close()`], { stdio: ["ignore", "pipe", "inherit"] });
  const over = new Promise((r) => ps.once("exit", r));
  await new Promise((r) => createInterface({ input: ps.stdout! }).once("line", r));
  const e = await refused(() => renameRetryingAsync(join(scratch, "from"), join(scratch, "to")));
  await over;
  ok(e === null && readFileSync(join(scratch, "to"), "utf8") === "new", "on Windows the rename helper gets through once a program that held the target lets go");
}
ok(existsSync(join(scratch, "to")) && !existsSync(join(scratch, "from")) && (await refused(() => renameRetryingAsync(join(scratch, "from"), join(scratch, "to"))))?.code === "ENOENT", "the rename helper other code uses still renames, and still fails on a missing file");

for (const at of ["mkdir", "create", "writeFile", "sync", "close", "rename", "flushDir"]) {
  const dir = join(scratch, `fault-${at}`);
  await folderPlace(dir).write("blobs/ab/old.gz", bytes(1, 2));
  const w = watched(dir, (step) => (step === at ? fault("ENOSPC") : null));
  const broken = folderPlace(dir, w.io);
  const over = await refused(() => broken.write("blobs/ab/old.gz", bytes(8, 8, 8, 8)));
  const fresh = await refused(() => broken.write("blobs/cd/new.gz", bytes(8, 8, 8, 8)));
  const plain = folderPlace(dir);
  if (at === "writeFile" || at === "sync") ok(w.log.filter((s) => s === "close").length === 2, `a file that failed at ${at} is closed all the same`);
  const landed = at === "flushDir" || at === "mkdir";
  const kept = landed ? bytes(8, 8, 8, 8) : bytes(1, 2);
  ok((at === "mkdir" ? over === null : over?.code === "ENOSPC") && fresh?.code === "ENOSPC" && same(await plain.read("blobs/ab/old.gz"), kept) && (at === "flushDir" || (await plain.read("blobs/cd/new.gz")) === null) && temps(dir).length === 0,
    `a full disk at ${at} fails the write ${at === "mkdir" ? "that needs a new folder" : ""} with its error, the name holds ${landed ? "the new file" : "the old file"} whole, and no temporary file stays`);
}

const heldRoot = join(scratch, "held");
await folderPlace(heldRoot).write("blobs/ab/x.gz", bytes(1, 2));
const count = (log: string[], word: string) => log.filter((s) => s.startsWith(word)).length;

await on("win32", async () => {
  const full = watched(heldRoot, (step) => (step === "rename" ? fault("ENOSPC") : null));
  let denied = 2;
  const acc = watched(heldRoot, (step) => (step === "rename" && denied-- > 0 ? fault("EACCES") : null));
  ok((await refused(() => folderPlace(heldRoot, full.io).write("blobs/ab/x.gz", bytes(2))))?.code === "ENOSPC" && count(full.log, "rename") === 1 && (await refused(() => folderPlace(heldRoot, acc.io).write("blobs/ab/x.gz", bytes(1, 2)))) === null && count(acc.log, "rename") === 3,
    "on Windows a full disk is not tried again, and a rename refused with EACCES is");
  const onto = watched(heldRoot);
  const e0 = await refused(() => folderPlace(heldRoot, onto.io).write("blobs/ab", bytes(1)));
  ok(!!e0 && count(onto.log, "pause") === 0 && temps(heldRoot).length === 0, "on Windows a write onto a folder's name fails at once, with no wait");
  let left = 2;
  const w = watched(heldRoot, (step) => (step === "rename" && left-- > 0 ? fault("EBUSY") : null));
  const e = await refused(() => folderPlace(heldRoot, w.io).write("blobs/ab/x.gz", bytes(3)));
  ok(e === null && count(w.log, "rename") === 3 && same(readFileSync(join(heldRoot, "blobs", "ab", "x.gz")), bytes(3)), `on Windows a rename refused twice with EBUSY goes through on the third try (${count(w.log, "pause")} waits)`);
  ok(w.log.filter((s) => s.startsWith("pause")).join() === "pause 50,pause 100", "each wait is longer than the one before");
  let busy = 1;
  const mess = watched(heldRoot, (step) => (step === "sync" ? fault("ENOSPC") : step === "unlink" && busy-- > 0 ? fault("EBUSY") : null));
  await refused(() => folderPlace(heldRoot, mess.io).write("blobs/ab/x.gz", bytes(5)));
  ok(count(mess.log, "unlink") === 2 && temps(heldRoot).length === 0, "on Windows the temporary file of a failed write is removed on a second try when the first is refused");
  const stuck = watched(heldRoot, (step) => (step === "unlink" ? fault("EPERM") : null));
  const gave = await refused(() => folderPlace(heldRoot, stuck.io).remove("blobs/ab/x.gz"));
  ok(gave?.code === "EPERM" && count(stuck.log, "unlink") === 21 && existsSync(join(heldRoot, "blobs", "ab", "x.gz")), `on Windows a delete that stays refused is tried ${count(stuck.log, "unlink")} times, then fails with its error`);
});
await on("win32", async () => {
  writeFileSync(join(heldRoot, "blobs", "ab", "k.gz~tmp-0123456789abcdef"), "left");
  let busy = 2;
  const w = watched(heldRoot, (step) => (step === "unlink" && busy-- > 0 ? fault("EBUSY") : null));
  ok((await folderPlace(heldRoot, w.io).tidy()).length === 1 && count(w.log, "unlink") === 3 && temps(heldRoot).length === 0, "on Windows tidy tries a refused delete again");
});
for (const at of ["readFile", "size"]) {
  const sick = folderPlace(heldRoot, watched(heldRoot, (step) => (step === at ? fault("EIO") : null)).io);
  const e = await refused(() => (at === "readFile" ? sick.read("blobs/ab/x.gz") : sick.list()));
  ok(e?.code === "EIO", `a disk error at ${at} fails the ${at === "readFile" ? "read" : "list"} with its error`);
}
await on("linux", async () => {
  const w = watched(heldRoot, (step) => (step === "rename" ? fault("EBUSY") : null));
  const e = await refused(() => folderPlace(heldRoot, w.io).write("blobs/ab/x.gz", bytes(4)));
  ok(e?.code === "EBUSY" && count(w.log, "rename") === 1 && count(w.log, "pause") === 0 && same(readFileSync(join(heldRoot, "blobs", "ab", "x.gz")), bytes(3)) && temps(heldRoot).length === 0, "on another system the same refused rename fails at once, and the old file stays whole");
  const stuck = watched(heldRoot, (step) => (step === "unlink" ? fault("EPERM") : null));
  ok((await refused(() => folderPlace(heldRoot, stuck.io).remove("blobs/ab/x.gz")))?.code === "EPERM" && count(stuck.log, "unlink") === 1, "on another system a refused delete fails at once");
  const both = watched(heldRoot, (step) => (step === "sync" ? fault("ENOSPC") : step === "unlink" ? fault("EPERM") : null));
  ok((await refused(() => folderPlace(heldRoot, both.io).write("blobs/ab/x.gz", bytes(6))))?.code === "ENOSPC", "a cleanup that fails too leaves the write's own error");
  const tmpName = "blobs/ab/t.gz~tmp-0123456789abcdef";
  ok((await refused(() => folderPlace(heldRoot, watched(heldRoot, (step) => (step === "unlink" ? fault("EIO") : null)).io).tidy()))?.code === "EIO", "tidy fails with a disk's error");
  writeFileSync(join(heldRoot, tmpName), "left");
  const goneIo: FolderIo = { ...diskIo, unlink: async (p) => { await diskIo.unlink(p); throw fault("ENOENT"); } };
  ok((await folderPlace(heldRoot, goneIo).tidy()).includes(tmpName), "tidy takes a temporary file that went by itself as removed");
});

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
