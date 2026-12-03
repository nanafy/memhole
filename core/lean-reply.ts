const SHARED_KEYS = ["source", "agent", "project", "machine"] as const;

type Hit = Record<string, unknown>;

function sharedFolder(paths: string[]): string {
  let prefix = paths[0];
  for (const p of paths) while (!p.startsWith(prefix)) prefix = prefix.slice(0, -1);
  return prefix.slice(0, Math.max(prefix.lastIndexOf("/"), prefix.lastIndexOf("\\")) + 1);
}

function hoist(hits: Hit[]): { same: Hit; hits: Hit[] } | null {
  if (hits.length < 2) return null;
  const same: Hit = {};
  for (const k of SHARED_KEYS) {
    const v = hits[0][k];
    if (v !== undefined && hits.every((h) => h[k] === v)) same[k] = v;
  }
  const paths = hits.map((h) => h.path);
  const folder = paths.every((p): p is string => typeof p === "string") ? sharedFolder(paths) : "";
  if (folder) same.folder = folder;
  if (Object.keys(same).length === 0) return null;
  return {
    same,
    hits: hits.map((h) => {
      const out: Hit = {};
      for (const [k, v] of Object.entries(h)) {
        if (k in same && k !== "path") continue;
        out[k] = k === "path" && folder ? (v as string).slice(folder.length) : v;
      }
      return out;
    }),
  };
}

export function leanReply(value: unknown): string {
  let shaped = value;
  if (value && typeof value === "object" && !Array.isArray(value) && Array.isArray((value as { results?: unknown }).results)) {
    const v = value as { results: Hit[] };
    const h = hoist(v.results);
    if (h) {
      const { results: _drop, ...rest } = v;
      shaped = { ...rest, same_for_every_hit: h.same, results: h.hits };
    }
  }
  return JSON.stringify(shaped, (key, v) => (key === "identifiers" && Array.isArray(v) && v.length === 0 ? undefined : v));
}
