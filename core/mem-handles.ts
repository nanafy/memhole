export const HANDLE = /@mem:(?:(\d+)\b|"([^"]+)")/g;
export const MAX_HANDLES = 3;

export type Handle = { kind: "zoom"; id: string } | { kind: "search"; query: string };

export function handles(text: string): Handle[] {
  const found = new Map<string, Handle>();
  for (const [whole, id, query] of text.matchAll(HANDLE)) {
    if (found.size === MAX_HANDLES) break;
    found.set(whole, id ? { kind: "zoom", id } : { kind: "search", query: (query ?? "").trim() });
  }
  return [...found.values()].filter((h) => h.kind === "zoom" || h.query);
}
