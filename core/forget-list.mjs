export const STAGING = ".memhole-forget";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isSessionId = (s) => typeof s === "string" && UUID.test(s);

const entries = (config) => (config && Array.isArray(config.forget) ? config.forget : [])
  .filter((e) => e && typeof e === "object" && isSessionId(e.session));
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;
const cutStart = (e) => (typeof e.from === "string" && ISO.test(e.from) ? e.from : "");

export function forgottenSessions(config) {
  return entries(config).filter((e) => e.from === undefined).map((e) => e.session);
}

export function forgetCuts(config) {
  return new Map(entries(config).filter((e) => e.from !== undefined).map((e) => [e.session, cutStart(e)]));
}

export function sealedSessions(config) {
  return entries(config).map((e) => e.session);
}

export function inCut(cuts, session, ts) {
  const from = session ? cuts.get(session) : undefined;
  return from !== undefined && (!ts || !(Date.parse(ts) < Date.parse(from)));
}
