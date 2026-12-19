import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
import { walkSources } from "./ingest.ts";
import { codexPath } from "./codex-common.mjs";
import { sha } from "./readers/shared.ts";
import { codex } from "./readers/codex.ts";

const MAX_HEADER = 4 * 1024 * 1024;

function firstLine(fp: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const source = createReadStream(fp);
    const input = fp.endsWith(".zst") ? zlib.createZstdDecompress() : null;
    const parts: Buffer[] = [];
    let size = 0, settled = false;
    const done = (line: string | null, e?: Error) => {
      if (settled) return;
      settled = true;
      source.destroy(); input?.destroy();
      if (e) reject(e); else resolve(line);
    };
    const out = input ?? source;
    source.on("error", (e) => done(null, e));
    input?.on("error", (e) => done(null, e));
    out.on("data", (d: Buffer) => {
      const end = d.indexOf(10);
      parts.push(end < 0 ? d : d.subarray(0, end));
      size += d.length;
      if (end >= 0) done(Buffer.concat(parts).toString("utf8"));
      else if (size > MAX_HEADER) done(null);
    });
    out.on("end", () => done(parts.length ? Buffer.concat(parts).toString("utf8") : null));
    if (input) source.pipe(input);
  });
}

export async function codexThreads(codexHome: string) {
  const standalone = new Map<string, string>(), linked = new Set<string>();
  const home = codexPath(codexHome);
  const out = new Map<string, string>();
  const unread: string[] = [];
  for (const dir of [join(codexHome, "sessions"), join(codexHome, "archived_sessions")]) {
    if (!existsSync(dir)) continue;
    for (const fp of walkSources(dir, false, unread)) {
      if (!codex.match(fp)) continue;
      let line: string | null;
      try { line = await firstLine(fp); } catch { unread.push(fp); continue; }
      let head: any = null;
      try { head = JSON.parse(line ?? "null"); } catch {  }
      const p = head?.type === "session_meta" ? head.payload : null;
      if (p && typeof p.id === "string" && typeof p.session_id === "string") {
        if (p.forked_from_id) linked.add(p.forked_from_id);
        if (out.has(p.id)) linked.add(p.id);
        if (p.id === p.session_id) standalone.set(p.id, sha(JSON.stringify(["delete", home, line])));
        else linked.add(p.session_id);
        out.set(p.id, p.session_id);
      }
    }
  }
  for (const id of linked) standalone.delete(id);
  return { threads: out, unread, standalone };
}

export const chatThreads = (threads: Map<string, string>, root: string): string[] =>
  [root, ...[...threads].filter(([id, session]) => session === root && id !== root).map(([id]) => id)];

export async function codexChat(codexHome: string, thread: string, root: string) {
  const { threads, unread, standalone } = await codexThreads(codexHome);
  if (unread.length) throw new Error(`could not read ${unread.slice(0, 3).join(", ")}, which could hold a thread of this chat`);
  const chat = chatThreads(threads, threads.get(thread) ?? root);
  const sessions = chat.includes(thread) ? chat : [...chat, thread];
  return { sessions, native: sessions.length === 1 && thread === root ? standalone.get(thread) : undefined };
}
