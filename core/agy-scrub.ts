import Database from "better-sqlite3";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function replace(path: string, data: string | Buffer): void {
  const tmp = `${path}.memhole-${process.pid}`;
  writeFileSync(tmp, data);
  try { renameSync(tmp, path); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}

function varint(b: Buffer, p: number): [number, number] {
  let v = 0, mul = 1;
  for (;;) {
    if (p >= b.length) throw new Error("cut off");
    const x = b[p++];
    v += (x & 127) * mul;
    if (!(x & 128)) return [v, p];
    mul *= 128;
  }
}

export function dropSummaries(buf: Buffer, sids: Set<string>): Buffer | null {
  const keep: Buffer[] = [];
  let p = 0, dropped = false;
  while (p < buf.length) {
    const start = p;
    const [key, p1] = varint(buf, p);
    if (key !== 0x0a) throw new Error(`field ${key >> 3} type ${key & 7} at byte ${start}`);
    const [len, body] = varint(buf, p1);
    const end = body + len;
    if (end > buf.length) throw new Error("an entry runs past the end");
    let id = "";
    if (buf[body] === 0x0a) { const [l, q] = varint(buf, body + 1); if (q + l <= end) id = buf.subarray(q, q + l).toString("utf8"); }
    if (sids.has(id)) dropped = true; else keep.push(buf.subarray(start, end));
    p = end;
  }
  return dropped ? Buffer.concat(keep) : null;
}

function scrubList(path: string, sids: string[]): number {
  const db = new Database(path, { fileMustExist: true, timeout: 5000 });
  try {
    db.pragma("secure_delete = ON");
    const has = (t: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(t);
    let n = 0, fts = 0;
    db.transaction(() => {
      for (const sid of sids) {
        if (has("conversation_summaries")) n += db.prepare("DELETE FROM conversation_summaries WHERE conversation_id = ?").run(sid).changes;
        if (has("conversations_fts")) fts += db.prepare("DELETE FROM conversations_fts WHERE conversation_id = ?").run(sid).changes;
        if (has("conversation_parents")) n += db.prepare("DELETE FROM conversation_parents WHERE conversation_id = ?").run(sid).changes;
      }
    })();
    if (fts) db.exec("INSERT INTO conversations_fts(conversations_fts) VALUES('optimize')");
    if (n + fts) db.pragma("wal_checkpoint(TRUNCATE)");
    return n + fts;
  } finally {
    db.close();
  }
}

export function scrubAgyShared(home: string, sids: string[]): { changed: string[]; failed: string[] } {
  const changed: string[] = [], failed: string[] = [];
  if (!sids.length) return { changed, failed };
  const ids = new Set(sids);
  const step = (name: string, run: (path: string) => boolean) => {
    const path = join(home, name);
    if (!existsSync(path)) return;
    try { if (run(path)) changed.push(name); } catch (e) { failed.push(`${name}: ${(e as Error).message}`); }
  };
  step("conversation_summaries.db", (path) => scrubList(path, sids) > 0);
  step("jetbox_summaries_proto.pb", (path) => {
    const out = dropSummaries(readFileSync(path), ids);
    if (out) replace(path, out);
    return !!out;
  });
  step(join("cache", "last_conversations.json"), (path) => {
    const map = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const gone = Object.keys(map).filter((k) => typeof map[k] === "string" && ids.has(map[k] as string));
    for (const k of gone) delete map[k];
    if (gone.length) replace(path, JSON.stringify(map, null, 2));
    return gone.length > 0;
  });
  step("history.jsonl", (path) => {
    const lines = readFileSync(path, "utf8").split("\n");
    const keep = lines.filter((l) => {
      if (!sids.some((sid) => l.includes(sid))) return true;
      try { return !ids.has(JSON.parse(l).conversationId); } catch { return true; }
    });
    if (keep.length !== lines.length) replace(path, keep.join("\n"));
    return keep.length !== lines.length;
  });
  return { changed, failed };
}
