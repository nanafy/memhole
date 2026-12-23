import { getConfig } from "./config.ts";
import { isInside } from "./names.mjs";

export const REPO_ROOTS: Record<string, string> = getConfig().repoRoots;

const ALIAS_PAIRS: [string, string][] = getConfig().aliasPairs;

export const PROJECT_ALIASES: Record<string, string[]> = Object.fromEntries(
  ALIAS_PAIRS.flatMap(([modern, legacy]) => [
    [modern, [modern, legacy]],
    [legacy, [modern, legacy]],
  ]),
);

export const projectGroup = (project: string): string[] => PROJECT_ALIASES[project] ?? [project];

export function resolveProjectKeys(
  distinctKeys: string[],
  project: string,
): { keys: string[]; suggestions: string[] } {
  const cf = (s: string) => s.toLowerCase();
  const realByFold = new Map<string, string>();
  for (const k of distinctKeys) realByFold.set(cf(k), k);
  const inCorpus = (k: string) => realByFold.has(cf(k));

  if (distinctKeys.includes(project)) {
    const groupFold = new Set(projectGroup(project).map(cf));
    return { keys: distinctKeys.filter((k) => groupFold.has(cf(k))), suggestions: [] };
  }

  const keptFold = new Set<string>();
  for (const cand of new Set([project, ...projectGroup(project)])) {
    const real = realByFold.get(cf(cand));
    if (!real) continue;
    for (const member of projectGroup(real)) if (inCorpus(member)) keptFold.add(cf(member));
  }
  const keys = distinctKeys.filter((k) => keptFold.has(cf(k)));
  if (keys.length) return { keys, suggestions: [] };

  const seg = cf(project).split("-").filter(Boolean).pop() ?? "";
  const near = seg ? distinctKeys.filter((k) => cf(k).includes(seg)) : [];
  return { keys: [], suggestions: near.length ? near : distinctKeys };
}

const REPO_ROOTS_FOLDED: Record<string, string> = Object.fromEntries(
  Object.entries(REPO_ROOTS).map(([k, v]) => [k.toLowerCase(), v]),
);

export function repoRootFor(project: string): string | null {
  for (const key of projectGroup(project)) {
    const root = REPO_ROOTS[key] ?? REPO_ROOTS_FOLDED[key.toLowerCase()];
    if (root) return root;
  }
  return null;
}

export function projectScope(known: string[], project: string, closed: string[] = []): { keys: string[]; suggestions: string[] } {
  const { keys, suggestions } = resolveProjectKeys(known, project), fold = (s: string) => s.toLowerCase();
  const aliases = Object.entries(PROJECT_ALIASES);
  const everyName = (k: string) => [k, ...aliases.filter(([a]) => fold(a) === fold(k)).flatMap(([, group]) => group)];
  const own = new Set(keys), names = [project, ...keys].flatMap(everyName);
  const shut = closed.flatMap(everyName).map((k) => fold(k) + "-");
  return { keys: known.filter((k) => own.has(k) || (names.some((n) => isInside(k, n)) && !shut.some((p) => (fold(k) + "-").startsWith(p)))), suggestions };
}
