export function excerpt(message: string, passage: string | undefined, width: number): string {
  const at = passage === undefined ? 0 : message.indexOf(passage), from = Math.max(0, Math.min(at, message.length - width));
  if (at < 0) return `…${passage!.slice(0, width)}…`;
  return (from ? "…" : "") + message.slice(from, from + width) + (from + width < message.length ? "…" : "");
}

const FIRST = 0.6;

export function gather(message: string, ranked: [number, number][], width: number): string {
  const line: { a: number; b: number; rank: number }[] = [];
  for (const s of ranked.map(([a, b], rank) => ({ a, b, rank })).sort((x, y) => x.a - y.a || x.rank - y.rank)) {
    const last = line.at(-1);
    if (!last || s.a >= last.b) line.push(s); else if (s.rank < last.rank) line[line.length - 1] = s;
  }
  const taken = new Set<number>(), size = (i: number) => line[i].b - line[i].a;
  let left = width;
  for (const share of [FIRST, 1]) {
    let best = -1;
    line.forEach((s, i) => { if (!taken.has(i) && (best < 0 || s.rank < line[best].rank)) best = i; });
    if (best < 0 || (taken.size && size(best) > left)) break;
    let room = Math.round(left * share) - size(best), before = best - 1, after = best + 1;
    taken.add(best); left -= size(best);
    for (;;) {
      const back = before >= 0 && !taken.has(before) && size(before) <= room, on = after < line.length && !taken.has(after) && size(after) <= room;
      if (!back && !on) break;
      const next = back && (!on || line[before].rank < line[after].rank) ? before-- : after++;
      taken.add(next); room -= size(next); left -= size(next);
    }
  }
  let out = "", end = 0;
  for (const i of [...taken].sort((x, y) => x - y)) {
    const a = line[i].a, b = Math.min(line[i].b, a + width), gap = message.slice(end, a);
    out += (gap.trim() ? (out ? " … " : "…") : gap) + message.slice(a, b);
    end = b;
  }
  return out + (message.slice(end).trim() ? "…" : "");
}
