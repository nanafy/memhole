import { realpath } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { dayOf } from "../../core/backup-days.ts";
import { homePath } from "../../core/user-config.mjs";
import { diskIo, folderPlace, type FolderIo } from "./folder.ts";
import { validName, type Place } from "./place.ts";
import { BackupRefused, isListName, openStore, type Found, type List } from "./store.ts";

export type Chosen = {
  root: string;
  machine: string | null;
  store: ReturnType<typeof openStore>;
  name: string;
  list: List;
  givenUp: Found | null;
  past: Found | null;
};

export class BackupDays extends Error {}

const UNCHANGED = "Nothing was changed.", SCANS = 5;
const gone = (e: unknown) => { if (!["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException | null)?.code ?? "")) throw e; return null; };
const about = (lists: Found[]) => {
  const l = lists.at(-1), times = lists.filter((other) => other.number === l?.number).length;
  return !l ? "no backup"
    : times > 1 ? `backup ${l.number}, which is there ${times} times`
    : l.state !== "reads" ? `backup ${l.number}, ${l.state === "newer" ? "written by a newer memhole" : "which cannot be read"}`
    : `backup ${l.number} from ${l.list.writer.host}, messages up to ${l.list.highestId}, ${l.resolves ? "whole" : "not fully arrived"}`;
};
const seen = (lists: Found[]) => JSON.stringify(lists);

export async function chooseBackup(folder: string, opts: { previous?: boolean; at?: string; io?: FolderIo; open?: (place: Place) => Promise<ReturnType<typeof openStore>> } = {}): Promise<Chosen> {
  const io = opts.io ?? diskIo, named = resolve(homePath(folder));
  const inNamed = await io.readdir(named).catch(gone);
  if (!inNamed) throw new BackupRefused(`There is no folder ${named}. ${UNCHANGED}`);
  const holds = (root: string) => io.readdir(join(root, "lists")).then((files) => files.some((f) => isListName(`lists/${f.name.toLowerCase()}`)), () => false);
  const machinesIn = async (dir: string, entries: { name: string; isFile(): boolean }[]) => {
    const found: { root: string; machine: string }[] = [];
    for (const entry of entries) if (!entry.isFile() && (await holds(join(dir, entry.name)))) found.push({ root: join(dir, entry.name), machine: entry.name });
    return found.sort((a, b) => (a.root < b.root ? -1 : 1));
  };
  let found = (await holds(named)) ? [{ root: named, machine: basename(await realpath(named).catch(() => "")) }] : [];
  const home = join(named, "memhole-backup");
  if (!found.length) found = await machinesIn(home, (await io.readdir(home).catch(gone)) ?? []);
  if (!found.length) found = await machinesIn(named, inNamed);
  const stores = found.length === 1 && opts.open ? [{ ...found[0], store: await opts.open(folderPlace(found[0].root, io)) }] : found.map((f) => ({ ...f, store: openStore(folderPlace(f.root, io)) }));
  if (stores.length > 1) {
    const lines = [`${named} holds the backups of ${stores.length} machines. ${UNCHANGED} Run the restore again with one of these folders:`];
    for (const { root, store } of stores) lines.push(`${root}: ${about(await store.lists())}`);
    throw new BackupRefused(lines.join("\n"));
  }
  if (!stores.length) throw new BackupRefused(`The folder ${named} holds no memhole backup. ${UNCHANGED}`);
  const { root, store } = stores[0], machine = validName(stores[0].machine) ? stores[0].machine : null;
  let lists = await store.lists();
  for (let scan = 2, was = ""; was !== seen(lists); scan++) {
    if (scan > SCANS) throw new BackupRefused(`${root} is being written right now, by a backup or by the drive's own program. ${UNCHANGED} Wait until it is done, then restore.`);
    was = seen(lists);
    lists = await store.lists();
  }
  if (!lists.length) throw new BackupRefused(`The folder ${named} holds no memhole backup. ${UNCHANGED}`);
  const newer = lists.find((l) => l.state === "newer");
  if (newer) throw new BackupRefused(`${join(root, newer.name)} was written by a newer memhole. ${UNCHANGED} Update memhole, then restore.`);
  const top = lists.at(-1)!, tops = lists.filter((l) => l.number === top.number);
  if (tops.length > 1) {
    const each = tops.map((l) => `${l.name} ${l.state === "reads" ? `from ${l.list.writer.host}` : "which cannot be read"}`).join(" and ");
    throw new BackupRefused(`Backup ${top.number} is there ${tops.length} times: ${each}. ${UNCHANGED} Two machines wrote at once, and the restore does not guess.`);
  }
  if (opts.at !== undefined) {
    const days = new Map<string, Found & { state: "reads" }>();
    for (const l of lists) { const d = l.state === "reads" && l.resolves ? dayOf(l.list.content) : null; if (l.state === "reads" && d) days.set(d, l); }
    const taken = days.get(opts.at);
    if (taken) return { root, machine, store, name: taken.name, list: taken.list, givenUp: null, past: taken.number < top.number ? top : null };
    const each = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, l]) => `${d}: backup ${l.number}, messages up to ${l.list.highestId}`);
    const none = `${root} holds no whole backup with a day. ${UNCHANGED}`;
    if (opts.at === "list") throw each.length ? new BackupDays([`The days ${root} has a backup of:`, ...each].join("\n")) : new BackupRefused(none);
    throw new BackupRefused(each.length ? [`${root} has no whole backup of ${opts.at}. ${UNCHANGED} It has:`, ...each].join("\n") : none);
  }
  const below = lists.filter((l) => l.number < top.number), before = below.filter((l) => l.number === below.at(-1)!.number);
  const prior = before.length === 1 && before[0].state === "reads" && before[0].resolves ? before[0] : null;
  if (top.state === "reads" && top.resolves) {
    if (opts.previous) throw new BackupRefused(`Backup ${top.number} is whole, so --previous is refused: it is only for a newest backup that has not fully arrived. ${UNCHANGED} --at <day> takes the backup of an earlier day, and --at list names the days.`);
    return { root, machine, store, name: top.name, list: top.list, givenUp: null, past: null };
  }
  const late = `backup ${top.number} has not fully arrived: ${top.state === "reads" ? `${top.missing} of its ${top.list.blobs.length} files are missing or of another size` : "its list cannot be read"}.`;
  if (!prior) throw new BackupRefused(`${late} ${UNCHANGED}${opts.previous ? ` --previous takes only the backup before it, and ${before.length ? `backup ${before[0].number} is not whole either` : "there is none"}.` : ""}`);
  if (!opts.previous) throw new BackupRefused(`${late} ${UNCHANGED} --previous restores backup ${prior.number}.`);
  return { root, machine, store, name: prior.name, list: prior.list, givenUp: top, past: null };
}
