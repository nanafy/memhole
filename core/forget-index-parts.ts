import { dirname } from "node:path";
import { makeBackend, type Backend } from "./backend.ts";
import { cascadeSummary } from "./cascade.ts";
import { getConfig, readIndexSettings } from "./config.ts";
import { applyIndexed, planIndexed } from "./forget-index.ts";
import { partCuts } from "./forget-list.mjs";
import { lockIndex } from "./forget-parts.ts";
import { sha } from "./readers/shared.ts";
import { openBackend } from "./tool-run.ts";
import { readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";
import { currentGate, MARKER_TOOL } from "./visibility.ts";

type Selection = { preview?: boolean; about?: string[]; minutes?: number; parts?: string[] };
type Docs = ReturnType<Backend["sessionDocs"]>;

function partsOf(be: Backend, agent: string, sessions: string[]) {
  const gate = currentGate(be);
  if (!gate) throw new Error("config.json does not parse");
  return sessions.flatMap((session) => {
    const rows = be.sessionDocs(session).filter((r) => r.agent === agent && r.kind !== "injected" && !r.tool?.endsWith(MARKER_TOOL))
      .sort((a, b) => (a.ts ?? "").localeCompare(b.ts ?? "") || a.id - b.id);
    const visible = gate.visible(rows.map((r) => r.id));
    const groups: Docs[] = [];
    for (const row of rows) {
      if (!groups.length || row.role === "user") groups.push([]);
      groups.at(-1)!.push(row);
    }
    return groups.filter((group) => group.every((r) => visible.has(r.id))).map((group) => ({
      id: sha(JSON.stringify([agent, session, group.map((r) => r.hash)])), group, session,
    }));
  });
}

export async function indexedParts(agent: string, sessions: string[], args: Selection, tool: string): Promise<string> {
  const { projectsDir, dbPath } = getConfig();
  const opts = { projectsDir, dataDir: dirname(dbPath), redactSecrets: readIndexSettings().redactSecrets };
  const commit = !!args.parts && !args.preview;
  let release = () => {}, be: Backend | undefined;
  try { if (commit) release = await lockIndex(dbPath); }
  catch (e) { return `Nothing was forgotten: ${(e as Error).message} Try again in a few minutes.`; }
  try {
    be = commit ? makeBackend() : openBackend();
    const all = partsOf(be, agent, sessions);
    if (!args.parts) {
      const terms = (args.about ?? []).map((s) => s.toLowerCase()).filter((s) => s.trim());
      const since = Date.now() - (args.minutes ?? 0) * 60_000;
      const matches = all.filter(({ group }) =>
        (!args.minutes || group.some((r) => r.ts && Date.parse(r.ts) >= since)) &&
        (!args.about?.length || group.some((r) => terms.some((t) => r.text.toLowerCase().includes(t)))));
      if (!matches.length) return "No part of this chat matches in the visible index. Nothing was forgotten.";
      return `Nothing was forgotten yet. ${matches.length} part(s) in the visible index. Pick the ids the user means and call ${tool} with parts and preview: true.\n` +
        matches.map(({ id, group }) => `- ${id} ${group[0].ts ?? "undated"} (${group.length} rows)`).join("\n");
    }
    const ids = new Set(args.parts);
    const picked = all.filter((p) => ids.has(p.id));
    if (!ids.size || picked.length !== ids.size || args.about || args.minutes) {
      return `Nothing was forgotten: this chat has no part matching that selection. List again with ${tool} and about, then pass only parts.`;
    }
    const variants = new Map<string, string>();
    const plan = await planIndexed(be, projectsDir, opts.dataDir, sessions, agent, {
      ids: new Set(picked.flatMap((p) => p.group.map((r) => r.id))), variants,
    });
    const count = `${picked.length} part(s) with ${plan.purge.length} indexed row(s), plus ${cascadeSummary(plan.found)}`;
    const scope = "The agent keeps its own copy. Shared messages stay with their fork. The chat stays open.";
    if (args.preview) return `Nothing was forgotten yet. This would remove ${count}. ${scope} It cannot be undone. Call ${tool} with the same parts without preview only after the user says yes.`;
    await applyIndexed(be, opts, plan, undefined, () => withConfigLock(() => {
      const cuts = partCuts(readUserConfigOrNull());
      for (const { session, group } of picked) {
        const hashes = cuts.get(session) ?? new Set();
        for (const { hash } of group) { hashes.add(hash); hashes.add(variants.get(hash) ?? hash); }
        cuts.set(session, hashes);
      }
      writeUserConfig({ partCuts: Object.fromEntries([...cuts].map(([s, hashes]) => [s, [...hashes]])) });
    }));
    return `Removed ${count} from memhole. ${scope} Do not repeat what was forgotten.`;
  } finally {
    if (commit) be?.close();
    release();
  }
}
