import Database from "better-sqlite3";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";

const dir = mkdtempSync(join(tmpdir(), "memhole-backup-seal-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
Object.assign(process.env, { CLAUDE_HOME: join(dir, "claude"), CLAUDE_CONFIG_DIR: join(dir, "claude"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved") });
const use = (name: string) => { const home = join(dir, name); mkdirSync(home, { recursive: true }); Object.assign(process.env, { MEMHOLE_HOME: home, MEMHOLE_DB: join(home, "memory.db"), MEMHOLE_CONFIG: join(home, "config.json") }); return join(home, "memory.db"); };
const index = use("first");

const { EMBED_DIM, openDb } = await import("../core/db.ts");
const { configHome } = await import("../core/user-config.mjs");
const { backupTo } = await import("../integrations/backup/commands.ts");
const { memoryPlace } = await import("../integrations/backup/place.ts");
const { restoreFrom } = await import("../integrations/backup/restore.ts");
const { OVERHEAD, newKey, sealedPlace } = await import("../integrations/backup/seal.ts");
const { BackupRefused } = await import("../integrations/backup/store.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const thrown = async (run: () => unknown) => { try { await run(); return null; } catch (e) { return e as Error; } };
const refused = (e: Error | null, words: RegExp) => e instanceof BackupRefused && words.test(e.message) && e.message.includes("Nothing was changed.");
const ROWS = 30, WORD = "walrus";
function seed(path: string) {
  const db = openDb(path), v = Buffer.from(new Float32Array(EMBED_DIM).fill(0.1).buffer);
  for (let i = 1; i <= ROWS; i++) {
    const text = `${WORD} number ${i} of the old machine`;
    const doc = db.prepare("INSERT INTO docs(source, project, session_id, role, path, hash, text) VALUES ('transcript', 'p', 's', 'user', '/old/f', ?, ?)").run(`h${i}`, text).lastInsertRowid;
    const id = BigInt(db.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)").run(doc, text).lastInsertRowid);
    db.prepare("INSERT INTO vec(rowid, embedding, project, source, agent) VALUES (?, ?, 'p', 'transcript', 'claude')").run(id, v);
    db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)").run(id, text);
  }
  db.close();
}
const drive = (name: string) => { const d = join(dir, name); mkdirSync(d); return d; };
const filesOf = (folder: string) => {
  const root = join(folder, "memhole-backup"), machine = existsSync(root) ? readdirSync(root)[0] : undefined, out = new Map<string, Buffer>();
  const walk = (at: string, prefix: string) => { for (const n of readdirSync(at)) statSync(join(at, n)).isDirectory() ? walk(join(at, n), `${prefix}${n}/`) : out.set(prefix + n, readFileSync(join(at, n))); };
  if (machine) for (const part of ["blobs", "lists"]) if (existsSync(join(root, machine, part))) walk(join(root, machine, part), `${part}/`);
  return out;
};
const shows = (files: Map<string, Buffer>) => [...files.values()].some((b) => { let plain = b; try { plain = gunzipSync(b); } catch {  } return plain.includes(WORD); });
const state = (files: Map<string, Buffer>) => [...files].map(([n, b]) => `${n} ${createHash("sha256").update(b).digest("hex")}`).sort().join("\n");
const keyFile = () => join(configHome(), "backup-key");
const count = (path: string) => { const db = new Database(path, { readonly: true, fileMustExist: true }); try { return db.prepare("SELECT count(*) FROM docs WHERE text LIKE ?").pluck().get(`${WORD} number %`); } finally { db.close(); } };

const raw = memoryPlace(), key = newKey(), shut = sealedPlace(raw, key), secret = Buffer.from(`${WORD} text `.repeat(40));
await shut.write("blobs/ab/x", secret);
const file = (await raw.read("blobs/ab/x"))!;
ok(Buffer.from((await shut.read("blobs/ab/x"))!).equals(secret) && !Buffer.from(file).includes(WORD) && file.length === secret.length + OVERHEAD && (await shut.list())[0].size === secret.length,
  "a sealed file reads back, shows no word of what it holds, and is listed with the size of what was sealed");
await shut.write("blobs/ab/z", secret);
const once = Buffer.from((await raw.read("blobs/ab/z"))!);
await shut.write("blobs/ab/z", secret);
const real = `blobs/ab/ab${"c".repeat(62)}.gz`;
await shut.write(real, secret);
ok((await raw.read(real)) === null && Buffer.from((await shut.read(real))!).equals(secret) && (await shut.list()).some((e) => e.name === real) && !(await raw.list()).some((e) => e.name.includes("c".repeat(20))),
  "a blob lies in the folder under another name than the store gives it, and the listing gives the store its own name back");
ok(!once.equals(Buffer.from((await raw.read("blobs/ab/z"))!)) && Buffer.from((await shut.read("blobs/ab/z"))!).equals(secret), "the same bytes sealed twice under one name are two different files");
await raw.write("blobs/ab/y", file);
const bent = Uint8Array.from(file);
bent[bent.length - 20] ^= 1;
await raw.write("blobs/ab/w", file);
await raw.write("blobs/ab/x", bent);
ok((await shut.read("blobs/ab/y")) === null && (await shut.read("blobs/ab/x")) === null && (await shut.read("blobs/ab/none")) === null, "a sealed file moved to another name, or with one bit changed, does not open");
ok((await sealedPlace(raw, newKey()).read("blobs/ab/z")) === null && (await sealedPlace(raw, { ...key, seal: newKey().seal }).read("blobs/ab/z")) === null, "another key, also one with the same salt, opens nothing");

seed(index);
const open = drive("open"), shutDrive = drive("shut");
await backupTo(open);
ok(!existsSync(keyFile()), "a backup that was not asked to encrypt makes no key");
const lines: string[] = [];
await backupTo(shutDrive, { encrypt: true }, (l) => lines.push(l));
const plain = filesOf(open), sealed = filesOf(shutDrive);
ok(shows(plain) && sealed.size === plain.size && !shows(sealed) && [...sealed.values()].every((b) => b.subarray(0, 8).toString() === "mhseal1\n"),
  "a plain backup shows the index's words to whoever has the folder, and an encrypted one of the same index shows none in any file");
ok([...sealed.keys()].filter((n) => n.startsWith("blobs/")).every((n) => !plain.has(n)), "no file of the encrypted backup has the name the same bytes get without a key");
const saved = existsSync(keyFile()) ? readFileSync(keyFile()) : Buffer.alloc(0);
ok(saved.length > 0 && lines.some((l) => /encrypted/.test(l) && l.includes(keyFile()) && /Keep a copy/.test(l)), "--encrypt asks nobody: it makes a key file, and the backup says where the file is and to keep a copy");
const again: string[] = [];
await backupTo(shutDrive, {}, (l) => again.push(l));
ok(readFileSync(keyFile()).equals(saved) && again.some((l) => l.includes(keyFile())) && !shows(filesOf(shutDrive)), "the next backup of this machine is encrypted with the same key, with no flag, and names the file again");

rmSync(keyFile());
const before = state(filesOf(shutDrive));
ok(refused(await thrown(() => backupTo(shutDrive)), /does not have its key file/) && state(filesOf(shutDrive)) === before && !existsSync(keyFile()), "an encrypted folder is not written by a machine without its key file, plain or under a new key");
ok(refused(await thrown(() => backupTo(shutDrive, { encrypt: true })), /does not have its key file/) && state(filesOf(shutDrive)) === before && !existsSync(keyFile()), "also not when it is asked to encrypt: no new key is made for a folder that has one");
const gone = drive("gone");
await backupTo(gone);
const second = existsSync(keyFile()) ? readFileSync(keyFile()) : Buffer.alloc(0);
ok(filesOf(gone).size > 0 && !shows(filesOf(gone)) && second.length > 0 && !second.equals(saved), "the index that was backed up encrypted once is never backed up plain: with its key file deleted, a new folder gets a new key");
ok(refused(await thrown(() => backupTo(shutDrive)), /that of another backup/) && state(filesOf(shutDrive)) === before && readFileSync(keyFile()).equals(second), "the key of another backup writes nothing into the folder and stays as it is");
writeFileSync(keyFile(), saved);
ok(refused(await thrown(() => backupTo(open)), /not encrypted/) && state(filesOf(open)) === state(plain), "a machine with a key writes into no folder that holds a plain backup");
writeFileSync(keyFile(), "{");
const fresh = drive("fresh");
ok(refused(await thrown(() => backupTo(fresh)), /does not hold a backup key/) && filesOf(fresh).size === 0 && readFileSync(keyFile(), "utf8") === "{", "a damaged key file stops the backup, which would else be one anybody can read, and is not written over");
const bit = JSON.parse(saved.toString());
writeFileSync(keyFile(), JSON.stringify({ ...bit, key: (bit.key[0] === "0" ? "1" : "0") + bit.key.slice(1) }));
ok(refused(await thrown(() => backupTo(fresh)), /does not hold a backup key/) && filesOf(fresh).size === 0, "a key file with one changed digit is refused, as it would seal a backup that no copy of the key opens");
writeFileSync(keyFile(), saved);
const half = use("half"), halfDrive = drive("half-drive");
seed(half);
const failedRun = await thrown(() => backupTo(halfDrive, { encrypt: true, atCopy: () => { throw new Error("stopped here"); } }));
const halfKey = existsSync(keyFile()) ? readFileSync(keyFile()) : Buffer.alloc(0);
await backupTo(halfDrive);
ok(failedRun?.message.includes("stopped here") === true && halfKey.length > 0 && readFileSync(keyFile()).equals(halfKey) && filesOf(halfDrive).size > 0 && !shows(filesOf(halfDrive)), "a backup that fails after making its key has kept the key, and the next run goes on with it");

const bare = use("bare");
ok(refused(await thrown(() => restoreFrom(shutDrive)), /does not have its key file/) && !existsSync(bare) && !existsSync(keyFile()), "a machine without the key file restores nothing of an encrypted backup, and no key is made");
writeFileSync(keyFile(), halfKey);
ok(refused(await thrown(() => restoreFrom(shutDrive)), /that of another backup/) && !existsSync(bare) && readFileSync(keyFile()).equals(halfKey), "the key file of another backup restores nothing and stays as it is");
writeFileSync(keyFile(), saved);
await restoreFrom(shutDrive);
ok(count(bare) === ROWS && readFileSync(keyFile()).equals(saved), "with a copy of the key file in its place the restore asks nobody and brings every message back");
const { finishRestore } = await import("../integrations/backup/restore.ts");
await finishRestore({ withoutFiles: true, launch: () => {} });
const on: string[] = [];
await backupTo(shutDrive, { takeOver: true }, (l) => on.push(l));
ok(on.some((l) => /encrypted/.test(l)) && !shows(filesOf(shutDrive)), "the restored machine's next backup into the folder is encrypted");
rmSync(keyFile());
const lost = drive("lost");
await backupTo(lost);
ok(filesOf(lost).size > 0 && !shows(filesOf(lost)) && existsSync(keyFile()), "an index restored from an encrypted backup is never backed up plain, also with its key file gone and into a new folder");
const third = use("third");
writeFileSync(keyFile(), saved);
await restoreFrom(open);
ok(count(third) === ROWS && readFileSync(keyFile()).equals(saved), "a machine with a key still restores a backup that is not encrypted");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
