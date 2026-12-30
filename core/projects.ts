import { getConfig } from "./config.ts";
import { aliasNames, validPairs } from "./index-values.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { isInside } from "./names.mjs";

export const REPO_ROOTS: Record<string, string> = getConfig().repoRoots;

const pairsNow = (): [string, string][] => readUserConfigOrNull()?.aliasPairs ?? [];

export function projectGroup(project: string, pairs = pairsNow()): string[] {
  const names = aliasNames([project], pairs);
  const group = new Set(validPairs(pairs).flat().filter(k => names.has(k.toLowerCase())));
  return group.size ? [...group] : [project];
}

export function resolveProjectKeys(distinctKeys: string[], project: string, pairs = pairsNow()): { keys: string[]; suggestions: string[] } {
  const cf = (s: string) => s.toLowerCase();
  const group = aliasNames([project], pairs);
  const keys = distinctKeys.filter((k) => group.has(cf(k)));
  if (keys.length) return { keys, suggestions: [] };

  const seg = cf(project).split("-").filter(Boolean).pop() ?? "";
  const near = seg ? distinctKeys.filter((k) => cf(k).includes(seg)) : [];
  return { keys: [], suggestions: near.length ? near : distinctKeys };
}

const REPO_ROOTS_FOLDED: Record<string, string> = Object.fromEntries(
  Object.entries(REPO_ROOTS).map(([k, v]) => [k.toLowerCase(), v]),
);

export function repoRootFor(project: string, pairs = pairsNow()): string | null {
  for (const key of projectGroup(project, pairs)) {
    const root = REPO_ROOTS[key] ?? REPO_ROOTS_FOLDED[key.toLowerCase()];
    if (root) return root;
  }
  return null;
}

export function projectScope(known: string[], project: string, pairs = pairsNow()): { keys: string[]; suggestions: string[] } {
  const { keys, suggestions } = resolveProjectKeys(known, project, pairs);
  const names = [...aliasNames([project], pairs)], own = new Set(keys);
  return { keys: known.filter((k) => own.has(k) || names.some((n) => isInside(k, n))), suggestions };
}
