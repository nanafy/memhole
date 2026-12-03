import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, extname } from "node:path";
import { pdfText } from "../pdf.ts";
import { rowsForMemory } from "./memory-notes.ts";
import type { Reader } from "./types.ts";

export function noteText(fp: string): string {
  const buf = readFileSync(fp);
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString("utf16le");
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    return Buffer.from(buf.subarray(2, 2 + ((buf.length - 2) & ~1))).swap16().toString("utf16le");
  }
  return buf.subarray(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf ? 3 : 0).toString("utf8");
}

export const NOTE_MAX_BYTES = 256 * 1024;

type NoteType = { read: (fp: string) => string | Promise<string>; maxBytes: number; text: boolean; source: "memory" | "document" };
const TEXT_NOTE: NoteType = { read: noteText, maxBytes: NOTE_MAX_BYTES, text: true, source: "memory" };

export const NOTE_TYPES: Record<string, NoteType> = {
  ".md": TEXT_NOTE, ".markdown": TEXT_NOTE, ".txt": TEXT_NOTE,
  ".pdf": { read: pdfText, maxBytes: 50 * 1024 * 1024, text: false, source: "document" },
};
const noteType = (fp: string) => NOTE_TYPES[extname(fp).toLowerCase()];

function looksBinary(fp: string): boolean {
  const fd = openSync(fp, "r");
  try {
    const head = Buffer.alloc(8192);
    const b = head.subarray(0, readSync(fd, head, 0, head.length, 0));
    if ((b[0] === 0xff && b[1] === 0xfe && !(b[2] === 0 && b[3] === 0)) || (b[0] === 0xfe && b[1] === 0xff)) return false;
    return b.includes(0);
  } finally {
    closeSync(fd);
  }
}

const depth = (p: string) => p.split(/[\\/]+/).filter(Boolean).length;

export const notes: Reader = {
  id: "notes", kind: "notes", agent: "notes", keep: "mirror", skipHidden: true, skipNames: ["node_modules", "site-packages", "tool-results"],
  roots: (_cfg, s) => [...(s.folders ?? [])].sort((a, b) => depth(b) - depth(a)),
  match: (fp) => Object.hasOwn(NOTE_TYPES, extname(fp).toLowerCase()),
  leaveOut: (fp, size) => {
    const t = noteType(fp);
    const limit = t.maxBytes >= 1048576 ? `${t.maxBytes / 1048576} MB` : `${t.maxBytes / 1024} KB`;
    return size > t.maxBytes ? `over ${limit}` : t.text && looksBinary(fp) ? "that are not text" : null;
  },
  rows: async (fp, o) => {
    const t = noteType(fp);
    return rowsForMemory(fp, o.mtime ?? statSync(fp).mtime, o.root ?? dirname(fp), await t.read(fp), t.source);
  },
};
