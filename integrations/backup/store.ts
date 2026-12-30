import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Place } from "./place.ts";

export const FORMAT = 1;
export type Writer = { id: string; host: string };
export type BlobRef = { hash: string; size: number };
export type List = { format: number; number: number; writer: Writer; highestId: number; blobs: BlobRef[]; content: unknown };
export type Found = { name: string; number: number } & ({ state: "reads"; list: List; resolves: boolean; missing: number } | { state: "newer" | "broken" });
export type Run = {
  put(bytes: Uint8Array): Promise<BlobRef>;
  finish(content: unknown, days?: Days): Promise<{ list: string; dropped: string[]; refused: string[]; repaired: string[] }>;
};

export type Days = { day: (content: unknown) => string | null; from: string; to: string };

export class BackupRefused extends Error {}

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const HASH = /^[0-9a-f]{64}$/;
const BLOB = /^blobs\/([0-9a-f]{2})\/([0-9a-f]{64})\.gz$/;
const LIST = /^lists\/(\d+)-[0-9a-f]{8}\.json$/;
export const isListName = (name: string) => LIST.test(name);
const blobName = (hash: string) => `blobs/${hash.slice(0, 2)}/${hash}.gz`;
const doesRead = (l: Found): l is Found & { state: "reads" } => l.state === "reads";
const count = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;
const plain = (s: unknown) => typeof s === "string" && s.length > 0 && s.length <= 200 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s);

const encode = (list: List) => { const body = JSON.stringify(list); return Buffer.from(`${sha(body)}\n${body}`, "utf8"); };
export const listHash = (list: List) => sha(JSON.stringify(list));

function asList(file: Uint8Array | null, number: number): List | "newer" | null {
  if (!file || file[64] !== 10 || sha(file.subarray(65)) !== Buffer.from(file.subarray(0, 64)).toString("latin1")) return null;
  try {
    const l: Partial<List> | null = JSON.parse(Buffer.from(file.subarray(65)).toString("utf8"));
    if (!l || typeof l !== "object" || !count(l.format) || l.format < 1 || !count(number)) return null;
    if (l.format > FORMAT) return "newer";
    const blobs = l.blobs;
    if (!plain(l.writer?.id) || !plain(l.writer?.host) || !count(l.highestId) || !Array.isArray(blobs)) return null;
    if (!blobs.every((b, i) => b && typeof b.hash === "string" && HASH.test(b.hash) && count(b.size) && (i === 0 || blobs[i - 1].hash < b.hash))) return null;
    const own: List = { format: l.format, number, writer: { id: l.writer!.id, host: l.writer!.host }, highestId: l.highestId!, blobs: blobs.map((b) => ({ hash: b.hash, size: b.size })), content: l.content };
    return Buffer.from(JSON.stringify(own), "utf8").equals(file.subarray(65)) ? own : null;
  } catch {
    return null;
  }
}

export function openStore(place: Place) {
  const whole = async (hash: string) => {
    const file = await place.read(blobName(hash));
    if (!file) return null;
    try {
      const bytes = gunzipSync(file);
      return sha(bytes) === hash ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : null;
    } catch (e) {
      if (!["Z_DATA_ERROR", "Z_BUF_ERROR"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      return null;
    }
  };

  const scan = async () => {
    const sizes = new Map<string, number>(), lists: Found[] = [];
    for (const entry of await place.list()) {
      const blob = BLOB.exec(entry.name), list = LIST.exec(entry.name);
      if (blob && blob[2].startsWith(blob[1])) sizes.set(blob[2], entry.size);
      if (list) lists.push({ name: entry.name, number: Number(list[1]), state: "broken" });
    }
    for (const [i, found] of lists.entries()) {
      const list = String(found.number) === LIST.exec(found.name)![1] ? asList(await place.read(found.name), found.number) : null;
      if (list === "newer") lists[i] = { ...found, state: "newer" };
      else if (list) { const missing = list.blobs.filter((b) => sizes.get(b.hash) !== b.size).length; lists[i] = { ...found, state: "reads", list, resolves: missing === 0, missing }; }
    }
    return { sizes, lists: lists.sort((a, b) => a.number - b.number || (a.name < b.name ? -1 : 1)) };
  };

  return {
    lists: async () => (await scan()).lists,

    async read(hash: string) {
      const bytes = HASH.test(hash) ? await whole(hash) : null;
      if (!bytes) throw new Error(`the backup's file for ${JSON.stringify(hash).slice(0, 80)} is missing or damaged`);
      return bytes;
    },

    async begin(source: { writer: Writer; highestId: number }, opts: { verify?: boolean; replace?: boolean; takeOver?: boolean } = {}): Promise<Run> {
      const { sizes, lists } = await scan(), { verify, replace, takeOver } = opts;
      const newer = lists.find((l) => l.state === "newer"), reads = lists.filter(doesRead);
      if (newer) throw new BackupRefused(`${newer.name} was written by a newer memhole. Nothing was changed. Update memhole, then back up again.`);
      const top = lists.reduce((n, l) => Math.max(n, l.number), 0);
      if (!count(top + 1)) throw new BackupRefused(`A list in this folder has a number too high to count past (${lists.at(-1)!.name}). Nothing was changed.`);
      const mine = { format: FORMAT, number: top + 1, writer: { id: source.writer.id, host: source.writer.host }, highestId: source.highestId };
      if (!asList(encode({ ...mine, blobs: [], content: null }), mine.number)) throw new Error("a backup needs a writer with an id and a host, and a highest message id that is a whole number");
      const newest = reads.filter((l) => l.number === reads.at(-1)!.number).map((l) => l.list);
      if (lists.length && !newest.length && !replace) throw new BackupRefused("This folder has backups and none of them can be read. Nothing was changed. --replace starts over in it.");
      for (const last of newest) {
        if (last.writer.id !== mine.writer.id && !takeOver) {
          throw new BackupRefused(`This folder's last backup was written from ${last.writer.host}, by another copy of memhole. Nothing was changed. --take-over makes this one its writer.`);
        }
        if (mine.highestId < last.highestId && !replace) {
          throw new BackupRefused(`This index ends at message ${mine.highestId} and the backup at ${last.highestId}, so it is older or was made again. Nothing was changed. memhole restore brings the backup back; --replace overwrites it.`);
        }
      }
      const recorded = new Set(newest.flatMap((l) => l.blobs).map((b) => `${b.hash} ${b.size}`)), used = new Map<string, number>(), repaired: string[] = [];
      let over = "", why: unknown, turn: Promise<void> = Promise.resolve();
      const inTurn = async <T>(last: boolean, work: () => Promise<T>): Promise<T> => {
        const before = turn;
        let done = () => {};
        turn = new Promise<void>((free) => (done = free));
        await before;
        try {
          if (over) throw new Error(`this backup ${over}, and a new one has to be begun`, { cause: why });
          if (last) over = "has written its list";
          try { return await work(); } catch (e) { over = "has failed"; why = e; throw e; }
        } finally {
          done();
        }
      };
      return {
        put: (bytes) => inTurn(false, async () => {
          const hash = sha(bytes), name = blobName(hash), there = sizes.get(hash);
          let size = used.get(hash);
          if (size === undefined && there !== undefined && ((recorded.has(`${hash} ${there}`) && !verify) || (await whole(hash)))) size = there;
          if (size === undefined) {
            if (there !== undefined) repaired.push(name);
            const file = gzipSync(bytes);
            await place.write(name, file);
            if (!(await whole(hash))) throw new Error(`${name} did not read back as it was written`);
            sizes.set(hash, (size = file.length));
          }
          used.set(hash, size);
          return { hash, size };
        }),

        finish: (content, days) => inTurn(true, async () => {
          const blobs = [...used].map(([hash, size]) => ({ hash, size })).sort((a, b) => (a.hash < b.hash ? -1 : 1));
          const file = encode({ ...mine, blobs, content }), name = `lists/${mine.number}-${file.subarray(0, 8).toString("latin1")}.json`;
          if (!asList(file, mine.number)) throw new Error("this backup's list would not read back as it is written, so it was not written");
          await place.write(name, file);

          const wholes = reads.filter((l) => l.list.blobs.every((b) => sizes.get(b.hash) === b.size)), before = wholes.at(-1);
          const stay = new Map<string, Found>();
          for (const l of days ? wholes : []) { const d = days!.day(l.list.content); if (d !== null && d >= days!.from && d <= days!.to) stay.set(d, l); }
          const stays = new Set<Found | undefined>([before, ...stay.values()]);
          const kept = new Set(blobs.map((b) => b.hash)), dropped: string[] = [], refused: string[] = [];
          const drop = (gone: string) => place.remove(gone).then(() => (dropped.push(gone), true), () => (refused.push(gone), false));
          let unknown = false;
          for (const old of lists) {
            if (!stays.has(old) && (await drop(old.name))) continue;
            if (doesRead(old)) for (const b of old.list.blobs) kept.add(b.hash);
            else unknown = true;
          }
          if (!unknown) for (const blob of sizes.keys()) if (!kept.has(blob)) await drop(blobName(blob));
          return { list: name, dropped, refused, repaired };
        }),
      };
    },
  };
}
