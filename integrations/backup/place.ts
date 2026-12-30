export type Entry = { name: string; size: number };

export interface Place {
  read(name: string): Promise<Uint8Array | null>;
  write(name: string, bytes: Uint8Array): Promise<void>;
  list(): Promise<Entry[]>;
  remove(name: string): Promise<void>;
}

const PART = /^[a-z0-9_-]([a-z0-9._-]{0,198}[a-z0-9_-])?$/;
const DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/;

export const validName = (name: string) => name.split("/").every((part) => PART.test(part) && !DEVICE.test(part));

export function checkName(name: string): string {
  if (!validName(name)) throw new Error(`${JSON.stringify(name)} is not a name a backup place takes`);
  return name;
}

export const byName = (a: Entry, b: Entry) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

export function memoryPlace(): Place {
  const files = new Map<string, Uint8Array>();
  const copy = (bytes: Uint8Array) => Uint8Array.from(bytes);
  const folders = new Set<string>();
  const above = (name: string) => name.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
  const clash = (name: string) => (folders.has(name) ? name : above(name).find((dir) => files.has(dir)));
  return {
    read: async (name) => { const had = files.get(checkName(name)); return had ? copy(had) : null; },
    async write(name, bytes) {
      const other = clash(checkName(name));
      if (other) throw new Error(`${JSON.stringify(name)} cannot be a file, because ${JSON.stringify(other)} is a ${other === name ? "folder" : "file"}`);
      for (const dir of above(name)) folders.add(dir);
      files.set(name, copy(bytes));
    },
    list: async () => [...files].map(([name, bytes]) => ({ name, size: bytes.length })).sort(byName),
    remove: async (name) => { files.delete(checkName(name)); },
  };
}
