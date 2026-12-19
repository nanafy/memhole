import { MARKER_TOOL } from "./visibility.ts";
import { settingFlag } from "./settings.ts";
import { readIndexSettings } from "./config.ts";
import { forgetCuts, forgottenSessions, inCut, partCuts } from "./forget-list.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";

export type SyncScope = { notes: boolean; tools: boolean; forgotten?: ReadonlySet<string>; cuts?: ReadonlyMap<string, string>; parts?: ReadonlyMap<string, ReadonlySet<string>> };

export function syncScope(): SyncScope {
  const config = readUserConfigOrNull();
  return { notes: settingFlag("syncNotes"), tools: settingFlag("syncTools") && readIndexSettings().redactSecrets, forgotten: new Set(forgottenSessions(config)), cuts: forgetCuts(config), parts: partCuts(config) };
}

export function syncs(r: { source: string; agent: string; hash?: string; tool?: string | null; session_id?: string | null; ts?: string | null }, scope: SyncScope): boolean {
  if (r.session_id && scope.forgotten?.has(r.session_id)) return false;
  if (r.session_id && r.hash && scope.parts?.get(r.session_id)?.has(r.hash)) return false;
  if (scope.cuts && inCut(scope.cuts, r.session_id, r.ts)) return false;
  if (r.tool?.endsWith(MARKER_TOOL)) return true;
  if (r.source === "tool") return scope.tools;
  if (r.source === "document" || r.agent === "notes") return scope.notes;
  return true;
}
