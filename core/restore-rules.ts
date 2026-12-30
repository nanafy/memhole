import { forgetCuts, forgottenChats, isChatId, isSessionId, nativeCodex, partCuts } from "./forget-list.mjs";
import { forgetAsk, pendingCodes } from "./forget.ts";
import { strings, validPairs } from "./index-values.mjs";
import { after, type Stamp } from "./mark.ts";
import { RestoreRefused } from "./restore-rows.ts";
import { configPath, readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";

type Config = Record<string, any>;
type Entry = Record<string, any>;
export type Joined = { patch: Config; config: Config; holds: { hidden: number; private: number; forgotten: string[]; files: string[]; cuts: number; more: number } };

export type RulePart = "atRestore" | "atHoldEnd";
const PARTS: Record<RulePart, string[]> = { atRestore: ["hidden", "private", "syncClocks", "aliasPairs"], atHoldEnd: ["forget", "partCuts"] };

export function rulePart(back: Config, part?: RulePart): Config {
  const keys = part ? PARTS[part] : [...PARTS.atRestore, ...PARTS.atHoldEnd];
  return Object.fromEntries(keys.filter((k) => back[k] !== undefined).map((k) => [k, back[k]]));
}

const STAMPED = ["hidden", "private.turns", "private.sessions", "private.projects"];
const obj = (v: unknown): Config => (v && typeof v === "object" && !Array.isArray(v) ? (v as Config) : {});
const listOf = (c: Config, list: string) => strings(list === "hidden" ? c.hidden : obj(c.private)[list.slice(8)]);
const stampOf = (c: Config, list: string, value: string): Stamp | undefined => {
  const s = obj(obj(c.syncClocks)[list])[value];
  return Array.isArray(s) && typeof s[0] === "number" && typeof s[1] === "number" && typeof s[2] === "string" ? (s as Stamp) : undefined;
};

function joinList(here: Config, back: Config, list: string) {
  const mine = listOf(here, list), theirs = new Set(listOf(back, list)), out = new Set(mine), stamps: Record<string, Stamp> = {};
  let changed = false;
  for (const v of theirs) {
    const h = stampOf(here, list, v), b = stampOf(back, list, v);
    if (!out.has(v) && h && b && after(h, b)) continue;
    if (!out.has(v)) changed = true;
    out.add(v);
    if (b && (h ? after(b, h) : !mine.includes(v))) stamps[v] = b;
  }
  for (const v of Object.keys(obj(obj(back.syncClocks)[list]))) {
    const h = stampOf(here, list, v), b = stampOf(back, list, v);
    if (theirs.has(v) || !out.has(v) || !h || !b || !after(b, h)) continue;
    out.delete(v);
    stamps[v] = b;
    changed = true;
  }
  return { values: [...out], stamps, changed };
}

const chat = (e: Entry) => !!e && typeof e === "object" && isChatId(e.session);
const startOf = (e: Entry) => { const t = Date.parse(forgetCuts({ forget: [e] }).get(e.session) as string); return Number.isNaN(t) ? -Infinity : t; };
const earlier = (a: Entry, b: Entry) => startOf(a) < startOf(b);
const gain = (e: Entry, from: Entry) => ({ ...e, ...Object.fromEntries(Object.entries(from).filter(([k]) => !(k in e))) });

function joinForget(here: Config, back: Config): Entry[] | null {
  const mine: Entry[] = Array.isArray(here.forget) ? here.forget : [], theirs: Entry[] = (Array.isArray(back.forget) ? back.forget : []).map(forgetAsk);
  const best = new Map<string, Entry>();
  for (const e of theirs.filter(chat)) {
    const b = best.get(e.session);
    if (!b || (b.from !== undefined && (e.from === undefined || earlier(e, b)))) best.set(e.session, e);
  }
  const out = mine.map((e) => {
    const b = chat(e) ? best.get(e.session) : undefined;
    if (!b || (b.from !== undefined && (e.from === undefined || !earlier(b, e)))) return e;
    if (b.from !== undefined) return { ...e, from: b.from };
    const { from: _from, ...rest } = e, whole = gain(rest, b);
    return e.from === undefined && Object.keys(whole).length === Object.keys(e).length ? e : whole;
  });
  const known = new Set(mine.filter(chat).map((e) => e.session)), codes = new Set(mine.map((e) => e?.call));
  for (const e of best.values()) if (!known.has(e.session)) out.push(e);
  for (const e of theirs) if (e && !e.session && pendingCodes({ forget: [e] }).length && !codes.has(e.call)) { codes.add(e.call); out.push(e); }
  return out.length !== mine.length || out.some((e, i) => e !== mine[i]) ? out : null;
}

export function joinRules(here: Config, back: Config): Joined {
  const patch: Config = {};
  let priv = obj(here.private), clocks = obj(here.syncClocks);
  for (const list of STAMPED) {
    const j = joinList(here, back, list);
    if (j.changed && list === "hidden") patch.hidden = j.values.length ? j.values : undefined;
    else if (j.changed) patch.private = priv = { ...priv, [list.slice(8)]: j.values };
    if (Object.keys(j.stamps).length) patch.syncClocks = clocks = { ...clocks, [list]: { ...obj(clocks[list]), ...j.stamps } };
  }
  const forget = joinForget(here, back);
  if (forget) patch.forget = forget;
  const parts = partCuts(here), theirParts = partCuts(back);
  let cut = obj(here.partCuts);
  for (const [id, hashes] of theirParts) {
    const have = [...(parts.get(id) ?? [])], more = [...hashes].filter((h) => typeof h === "string" && !have.includes(h));
    if (more.length) patch.partCuts = cut = { ...cut, [id]: [...have, ...more] };
  }
  const pairs: unknown[] = Array.isArray(here.aliasPairs) ? here.aliasPairs : [], theirPairs = validPairs(back.aliasPairs), seen = new Set(pairs.map((p) => JSON.stringify(p)));
  const fresh = theirPairs.filter((p) => !seen.has(JSON.stringify(p)) && seen.add(JSON.stringify(p)));
  if (fresh.length) patch.aliasPairs = [...pairs, ...fresh];
  const folders = strings(priv.folders), theirFolders = strings(obj(back.private).folders), added = [...new Set(theirFolders)].filter((f) => !folders.includes(f));
  if (added.length) patch.private = priv = { ...priv, folders: [...folders, ...added] };
  const config: Config = { ...here, ...patch };
  for (const key of Object.keys(config)) if (config[key] === undefined) delete config[key];
  const files = new Set([...forgottenChats(config).filter((c) => (!c.agent || c.agent === "claude" ? isSessionId(c.session) : c.agent === "agy")), ...nativeCodex(config)].map((c) => c.session));
  const backCuts = forgetCuts(back), chats = [...new Set((Array.isArray(back.forget) ? back.forget : []).filter((e: Entry) => chat(e) && e.from === undefined).map((e: Entry) => e.session as string))];
  const marks = STAMPED.map((list) => listOf(back, list).length), unmarks = STAMPED.reduce((n, list) => n + Object.keys(obj(obj(back.syncClocks)[list])).length, 0);
  return { patch, config, holds: { hidden: marks[0], private: marks[1] + marks[2] + marks[3] + theirFolders.length, forgotten: chats, files: chats.filter((s) => files.has(s)), cuts: backCuts.size, more: pendingCodes(back).length + theirParts.size + theirPairs.length + unmarks } };
}

export function backupRules(bytes: Uint8Array | null): Config {
  if (bytes === null) return {};
  let parsed: unknown = null;
  try { parsed = JSON.parse(Buffer.from(bytes).toString("utf8")); } catch {  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new RestoreRefused("The backup's config file does not parse, and its hide and forget rules are in it. Nothing was changed.");
  return parsed as Config;
}

export function joinInto(back: Config, judge: (joined: Config, here: Config) => void = () => {}, home?: string): Joined {
  return withConfigLock(() => {
    const here = readUserConfigOrNull(home);
    if (here === null) throw new RestoreRefused(`${configPath(home)} does not parse, and the hide and forget rules are in it. Nothing was changed. Repair it, then restore again.`);
    const joined = joinRules(here, back);
    judge(joined.config, here);
    if (Object.keys(joined.patch).length) writeUserConfig(joined.patch, home);
    return joined;
  }, home);
}

export function ruleLines(j: Joined, file = configPath(), waiting?: Joined): string[] {
  const { hidden, private: p, forgotten, files, cuts, more } = j.holds;
  if (waiting) {
    const w = waiting.holds, n = w.forgotten.length + w.cuts + w.more;
    if (!hidden && !p && !more && !n) return ["The backup holds no rules"];
    return [`Joined into ${file}: ${hidden} hidden, ${p} private`, ...(n ? [`${n} forget rule${n === 1 ? "" : "s"} of the backup wait${n === 1 ? "s" : ""} in the index and ${n === 1 ? "is" : "are"} joined when the hold ends`] : [])];
  }
  if (!hidden && !p && !forgotten.length && !cuts && !more) return ["The backup holds no rules"];
  const chats = files.length ? [files.join(", "), "When indexing starts again, memhole deletes the files of these chats on this machine too, where it finds copies"] : [];
  return [`Joined into ${file}: ${hidden} hidden, ${p} private, ${forgotten.length} forgotten chats, ${cuts} cut`, ...chats];
}
