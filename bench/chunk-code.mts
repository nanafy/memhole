import { chunkText, CHUNK_SIZE, type ChunkOpts } from "../core/chunk.ts";

export const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|rb|cpp|cc|cxx|c|h|hpp|cs|php|kt|scala|swift)$/i;

function isDefStart(line: string): boolean {
  const indent = line.length - line.trimStart().length;
  if (indent > 8) return false;
  const s = line.trimStart();
  if (!s || /^(\/\/|\/\*|\*|#)/.test(s)) return false;
  if (/^@[A-Za-z_$]/.test(s)) return true;
  if (/^(export\s+|default\s+|public\s+|private\s+|protected\s+|static\s+|abstract\s+|readonly\s+|async\s+|final\s+)*(function|class|interface|enum|struct|impl|trait|namespace|module|def|func|fn|type|record)\b/.test(s)) return true;
  if (/^(export\s+)?(const|let|var)\s+[A-Za-z_$][\w$]*.*=>/.test(s)) return true;
  if (/^(export\s+)?(const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*(async\s+)?function\b/.test(s)) return true;
  if (/^(if|for|while|switch|catch|else|return|do|try|with|await|yield)\b/.test(s)) return false;
  if (/^(public\s+|private\s+|protected\s+|static\s+|async\s+|get\s+|set\s+|\*\s*)*[A-Za-z_$][\w$]*\s*\([^;{]*\)\s*[:{]/.test(s)) return true;
  return false;
}

export function chunkCode(text: string, opts: ChunkOpts = {}): string[] {
  const size = opts.size ?? CHUNK_SIZE;
  if (text.length <= size) { const t = text.trim(); return t ? [t] : []; }
  const lines = text.split("\n");
  const blocks: string[] = [];
  let cur: string[] = [];
  for (const line of lines) {
    if (cur.length && isDefStart(line)) { blocks.push(cur.join("\n")); cur = []; }
    cur.push(line);
  }
  if (cur.length) blocks.push(cur.join("\n"));

  const chunks: string[] = [];
  let buf = "";
  const flush = () => { const t = buf.trim(); if (t) chunks.push(t); buf = ""; };
  for (const b of blocks) {
    if (b.length > size) { flush(); for (const piece of chunkText(b, opts)) chunks.push(piece); continue; }
    if (buf && buf.length + b.length + 1 > size) flush();
    buf += (buf ? "\n" : "") + b;
  }
  flush();
  return chunks;
}

export function chunkAuto(text: string, path?: string): string[] {
  return path && CODE_EXT.test(path) ? chunkCode(text) : chunkText(text);
}

export function codeSummary(path: string, text: string): string {
  const lines = text.split("\n");
  const header: string[] = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (l === "" && header.length === 0) continue;
    if (/^(\/\/|#|\/\*|\*)/.test(l)) { header.push(l.replace(/^(\/\/+|#+|\/\*+|\*+\/?|\*)\s?/, "")); continue; }
    break;
  }
  const names = new Set<string>();
  const re = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|enum|type|const|let|var|def|func|fn|struct|trait)\s+([A-Za-z_$][\w$]*)/;
  for (const l of lines) { const m = l.match(re); if (m) names.add(m[1]); }
  return [path, header.join(" "), [...names].join(", ")].filter(Boolean).join("\n").slice(0, 1200);
}
