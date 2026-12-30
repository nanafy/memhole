import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { configHome } from "../../core/user-config.mjs";
import { byName, type Place } from "./place.ts";
import { BackupRefused, openStore } from "./store.ts";

const MAGIC = Buffer.from("mhseal1\n"), SALT = 16, NONCE = 12, TAG = 16, HEAD = MAGIC.length + SALT;
export const OVERHEAD = HEAD + NONCE + TAG;
const LOOK = 3;
const UNCHANGED = "Nothing was changed.";
export type Key = { salt: Buffer; seal: Buffer; name: Buffer };
export type Unlock = {
  encrypt?: boolean;
  reading?: boolean;
};

export const newKey = (): Key => ({ salt: randomBytes(SALT), seal: randomBytes(32), name: randomBytes(32) });

const isSealed = (file: Uint8Array) => file.length >= OVERHEAD && MAGIC.equals(file.subarray(0, MAGIC.length));
const bound = (head: Uint8Array, name: string) => Buffer.concat([head, Buffer.from(name, "utf8")]);

function seal(key: Key, name: string, bytes: Uint8Array): Buffer {
  const head = Buffer.concat([MAGIC, key.salt]), nonce = randomBytes(NONCE), cipher = createCipheriv("aes-256-gcm", key.seal, nonce);
  cipher.setAAD(bound(head, name));
  return Buffer.concat([head, nonce, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
}

function unseal(key: Key, name: string, file: Uint8Array): Uint8Array | null {
  if (!isSealed(file)) return null;
  const decipher = createDecipheriv("aes-256-gcm", key.seal, file.subarray(HEAD, HEAD + NONCE));
  decipher.setAAD(bound(file.subarray(0, HEAD), name));
  decipher.setAuthTag(file.subarray(file.length - TAG));
  try { return Uint8Array.from(Buffer.concat([decipher.update(file.subarray(HEAD + NONCE, file.length - TAG)), decipher.final()])); } catch { return null; }
}

const BLOB = /^blobs\/[0-9a-f]{2}\/([0-9a-f]{64})\.gz$/;
function turned(key: Key, name: string, toFolder: boolean): string {
  const blob = BLOB.exec(name);
  if (!blob) return name;
  const cipher = (toFolder ? createCipheriv : createDecipheriv)("aes-256-ecb", key.name, null).setAutoPadding(false);
  const hash = Buffer.concat([cipher.update(Buffer.from(blob[1], "hex")), cipher.final()]).toString("hex");
  return `blobs/${hash.slice(0, 2)}/${hash}.gz`;
}

export function sealedPlace(place: Place, key: Key): Place {
  return {
    read: async (name) => { const file = await place.read(turned(key, name, true)); return file && unseal(key, name, file); },
    write: (name, bytes) => place.write(turned(key, name, true), seal(key, name, bytes)),
    list: async () => (await place.list()).map((e) => ({ name: turned(key, e.name, false), size: Math.max(0, e.size - OVERHEAD) })).sort(byName),
    remove: (name) => place.remove(turned(key, name, true)),
  };
}

const keyPath = () => join(configHome(), "backup-key");
export const keyFile = keyPath;
const checkOf = (salt: Buffer, key: Buffer) => createHash("sha256").update(salt).update(key).digest("hex");
function savedKey(): Key | null {
  let text: string;
  try { text = readFileSync(keyPath(), "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; }
  try {
    const { salt, key, check } = JSON.parse(text), s = Buffer.from(salt, "hex"), k = Buffer.from(key, "hex");
    if (s.length === SALT && k.length === 64 && check === checkOf(s, k)) return { salt: s, seal: k.subarray(0, 32), name: k.subarray(32) };
  } catch {  }
  throw new BackupRefused(`${keyPath()} does not hold a backup key. ${UNCHANGED} Put a copy of the key file back in its place.`);
}
function saveKey(key: Key): Key {
  mkdirSync(configHome(), { recursive: true });
  const both = Buffer.concat([key.seal, key.name]);
  try { writeFileSync(keyPath(), JSON.stringify({ salt: key.salt.toString("hex"), key: both.toString("hex"), check: checkOf(key.salt, both) }) + "\n", { mode: 0o600, flag: "wx" }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e; }
  return savedKey()!;
}

export async function storeIn(place: Place, opts: Unlock = {}): Promise<{ store: ReturnType<typeof openStore>; sealed: boolean }> {
  const names = (await place.list()).map((e) => e.name).filter((n) => /^(lists|blobs)\//.test(n)).sort((a, b) => Number(b.startsWith("lists/")) - Number(a.startsWith("lists/")));
  const files: { name: string; file: Uint8Array }[] = [];
  for (const name of names.slice(0, LOOK)) { const file = await place.read(name); if (file) files.push({ name, file }); }
  const one = files.find((f) => isSealed(f.file)), salt = one ? Buffer.from(one.file.subarray(MAGIC.length, HEAD)) : null;
  const saved = opts.reading && !salt ? null : savedKey();
  if (!salt && (opts.reading || (!saved && !opts.encrypt))) return { store: openStore(place), sealed: false };
  if (!salt && files.length) throw new BackupRefused(`This folder holds a backup that is not encrypted. ${UNCHANGED} Name another folder for the encrypted one.`);
  if (salt && !saved) throw new BackupRefused(`This backup is encrypted, and this machine does not have its key file. ${UNCHANGED} Put a copy of the key file at ${keyPath()}.`);
  if (salt && !salt.equals(saved!.salt)) throw new BackupRefused(`This backup is encrypted, and the key file at ${keyPath()} is that of another backup. ${UNCHANGED} Put a copy of this backup's key file there, with the other one kept under another name.`);
  const key = saved ?? saveKey(newKey());
  if (salt && !files.some((f) => unseal(key, turned(key, f.name, false), f.file))) throw new BackupRefused(`The key file at ${keyPath()} does not open this backup. ${UNCHANGED}`);
  return { store: openStore(sealedPlace(place, key)), sealed: true };
}
