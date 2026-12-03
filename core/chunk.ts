export type ChunkOpts = { size?: number; overlap?: number };
export const CHUNK_SIZE = 1800;
export const CHUNK_OVERLAP = 200;

function snapEnd(text: string, floor: number, end: number): number {
  const win = text.slice(floor, end);
  const rel = (idx: number, len: number) => (idx < 0 ? -1 : floor + idx + len);
  const para = rel(win.lastIndexOf("\n\n"), 2);
  if (para > floor) return para;
  const sent = Math.max(win.lastIndexOf(". "), win.lastIndexOf("! "), win.lastIndexOf("? "), win.lastIndexOf(".\n"));
  if (sent >= 0) return floor + sent + 1;
  const sp = win.lastIndexOf(" ");
  if (sp >= 0) return floor + sp + 1;
  return end;
}

export function chunkText(text: string, opts: ChunkOpts = {}): string[] {
  const size = opts.size ?? CHUNK_SIZE;
  const overlap = opts.overlap ?? CHUNK_OVERLAP;
  if (text.length <= size) {
    const t = text.trim();
    return t ? [t] : [];
  }
  const chunks: string[] = [];
  let start = 0;
  while (start < text.length) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      end = snapEnd(text, start + Math.floor(size * 0.6), end);
    }
    const piece = text.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= text.length) break;
    start = Math.max(end - overlap, start + 1);
  }
  return chunks;
}

