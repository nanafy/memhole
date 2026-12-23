export function excerpt(message: string, passage: string | undefined, width: number): string {
  const at = passage === undefined ? 0 : message.indexOf(passage), from = Math.max(0, Math.min(at, message.length - width));
  if (at < 0) return `…${passage!.slice(0, width)}…`;
  return (from ? "…" : "") + message.slice(from, from + width) + (from + width < message.length ? "…" : "");
}

export function gather(message: string, ranked: [number, number][], width: number): string {
  const kept: [number, number][] = [];
  let used = 0;
  for (const [a, b] of ranked) {
    if (kept.some(([x, y]) => a < y && x < b)) continue;
    if (used + b - a > width) { if (!kept.length) kept.push([a, a + width]); break; }
    kept.push([a, b]); used += b - a;
  }
  let out = "", end = 0;
  for (const [a, b] of kept.sort((x, y) => x[0] - y[0])) {
    const gap = message.slice(end, a);
    out += (gap.trim() ? (out ? " … " : "…") : gap) + message.slice(a, b);
    end = b;
  }
  return out + (message.slice(end).trim() ? "…" : "");
}
