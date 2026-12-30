import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, readdir, rename, stat, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { retryHeld } from "../../core/rename.mjs";
import { byName, checkName, validName, type Entry, type Place } from "./place.ts";

export type FolderIo = {
  mkdir(dir: string): Promise<unknown>;
  create(path: string): Promise<{ writeFile(bytes: Uint8Array): Promise<unknown>; sync(): Promise<void>; close(): Promise<void> }>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  size(path: string): Promise<number | undefined>;
  readdir(dir: string): Promise<{ name: string; isFile(): boolean; isDirectory(): boolean }[]>;
  kind(path: string): Promise<"file" | "folder" | "other">;
  flushDir(dir: string): Promise<void>;
  pause(ms: number): Promise<unknown>;
};

export const flushDirWith = (openDir: (dir: string) => Promise<{ sync(): Promise<void>; close(): Promise<void> }>) => async (dir: string) => {
  if (process.platform === "win32") return;
  const handle = await openDir(dir);
  try { await handle.sync(); } finally { await handle.close(); }
};

export const diskIo: FolderIo = {
  mkdir: (dir) => mkdir(dir),
  create: (path) => open(path, "wx"),
  rename,
  unlink,
  readFile: (path) => readFile(path),
  size: async (path) => { const s = await stat(path); return s.isFile() ? s.size : undefined; },
  readdir: (dir) => readdir(dir, { withFileTypes: true }),
  kind: async (path) => { const s = await lstat(path); return s.isFile() ? "file" : s.isDirectory() ? "folder" : "other"; },
  flushDir: flushDirWith((dir) => open(dir, "r")),
  pause: (ms) => new Promise((r) => setTimeout(r, ms)),
};

const TEMP = /~tmp-[0-9a-f]{16}$/;
const code = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code;
const NONE = ["ENOENT", "ENOTDIR", "EISDIR"];
const none = (e: unknown) => { if (!NONE.includes(code(e) ?? "")) throw e; };

export function folderPlace(folder: string, io: FolderIo = diskIo): Place & { tidy(): Promise<string[]> } {
  const root = resolve(folder);
  const at = (name: string) => join(root, ...checkName(name).split("/"));
  const isFolder = (path: string) => io.kind(path).then((kind) => kind === "folder", () => false);
  const unlessFolder = (path: string, run: () => Promise<void>) => retryHeld(() => run().catch(async (e) => {
    throw (await isFolder(path)) ? Object.assign(new Error(`${path} is a folder`), { code: "EISDIR" }) : e;
  }), io.pause);
  const files = async () => {
    const out: { path: string; name: string }[] = [], todo = [{ dir: root, prefix: "" }];
    for (let next; (next = todo.pop()); ) {
      for (const entry of await io.readdir(next.dir).catch((e) => { if (next.dir === root && code(e) !== "ENOENT") throw e; none(e); return []; })) {
        const path = join(next.dir, entry.name), name = next.prefix + entry.name, left = TEMP.test(name);
        if (!validName(left ? name.replace(TEMP, "") : name.toLowerCase())) continue;
        const kind = entry.isFile() ? "file" : entry.isDirectory() ? "folder" : await io.kind(path).catch((e) => { none(e); return "other" as const; });
        if (kind === "file") out.push({ path, name });
        else if (kind === "folder" && !left) todo.push({ dir: path, prefix: `${name}/` });
      }
    }
    return out;
  };
  return {
    read: async (name) => io.readFile(at(name)).then((b) => (b.byteLength === b.buffer.byteLength ? new Uint8Array(b.buffer) : Uint8Array.from(b)), (e) => { none(e); return null; }),
    async write(name, bytes) {
      const path = at(name), dir = dirname(path), data = Uint8Array.from(bytes);
      let made = root;
      for (const part of ["", ...name.split("/").slice(0, -1)]) {
        made = join(made, part);
        await io.mkdir(made).catch(async (e) => { if (code(e) !== "EEXIST" && !(await isFolder(made))) throw e; });
      }
      const tmp = `${path}~tmp-${randomBytes(8).toString("hex")}`;
      const file = await io.create(tmp);
      try {
        try { await file.writeFile(data); await file.sync(); } finally { await file.close(); }
        await unlessFolder(path, () => io.rename(tmp, path));
      } catch (e) {
        await retryHeld(() => io.unlink(tmp), io.pause).catch(() => {});
        throw e;
      }
      for (let d = dir; ; d = dirname(d)) {
        await io.flushDir(d);
        if (d === dirname(root)) break;
      }
    },
    async list() {
      const sizes = new Map<string, number>();
      for (const file of await files()) {
        const name = file.name.toLowerCase();
        if (!validName(name)) continue;
        const size = await io.size(at(name)).catch(none);
        if (size !== undefined) sizes.set(name, size);
      }
      return [...sizes].map(([name, size]): Entry => ({ name, size })).sort(byName);
    },
    remove: async (name) => unlessFolder(at(name), () => io.unlink(at(name))).catch(none),
    async tidy() {
      const left = (await files()).filter((file) => TEMP.test(file.name));
      for (const file of left) await retryHeld(() => io.unlink(file.path), io.pause).catch(none);
      return left.map((file) => file.name);
    },
  };
}
