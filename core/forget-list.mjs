export const STAGING = ".memhole-forget";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAT_ID = /^(?=[^\d]*\d)[A-Za-z0-9][A-Za-z0-9_-]{15,127}$/;

export const isSessionId = (s) => typeof s === "string" && UUID.test(s);

export const isChatId = (s) => typeof s === "string" && (UUID.test(s) || CHAT_ID.test(s));

const entries = (config) => (config && Array.isArray(config.forget) ? config.forget : [])
  .filter((e) => e && typeof e === "object" && isChatId(e.session));
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const cutStart = (e) => (typeof e.from === "string" && ISO.test(e.from) ? e.from : "");

export function forgottenSessions(config) {
  return entries(config).filter((e) => e.from === undefined).map((e) => e.session);
}

export function forgetCuts(config) {
  return new Map(entries(config).filter((e) => e.from !== undefined).map((e) => [e.session, cutStart(e)]));
}

/** @returns {{ session: string, agent: string | null, scope: string | null }[]} */
export function forgottenChats(config) {
  return entries(config).filter((e) => e.from === undefined)
    .map((e) => ({ session: e.session, agent: typeof e.agent === "string" ? e.agent : null, scope: typeof e.scope === "string" ? e.scope : null }));
}

/** @returns {{ session: string, native: string }[]} */
export function nativeCodex(config) {
  const all = entries(config);
  const seen = new Set(), duplicate = new Set();
  for (const { session } of all) {
    if (seen.has(session)) duplicate.add(session);
    seen.add(session);
  }
  return all.filter((e) => !duplicate.has(e.session) && e.agent === "codex" && e.scope === "agent" && e.from === undefined &&
    isSessionId(e.session) && typeof e.native === "string" && /^[a-f0-9]{16}$/.test(e.native))
    .map((e) => ({ session: e.session, native: e.native }));
}

export function partCuts(config) {
  const cuts = new Map();
  for (const [id, hashes] of Object.entries(config?.partCuts ?? {})) {
    if (isChatId(id) && Array.isArray(hashes)) cuts.set(id, new Set(hashes));
  }
  return cuts;
}

export function sealedSessions(config) {
  return entries(config).map((e) => e.session);
}

export function inCut(cuts, session, ts) {
  const from = session ? cuts.get(session) : undefined;
  return from !== undefined && (!ts || !(Date.parse(ts) < Date.parse(from)));
}
