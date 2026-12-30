import { folderPath } from "./index-values.mjs";
import { readUserConfig, withConfigLock, writeUserConfig } from "./user-config.mjs";
import { makeGate, readRules, type Rules } from "./visibility.ts";
import { projectKey } from "./harnesses.ts";
import type { Backend } from "./backend.ts";

export type MarkVerb = "hide" | "unhide" | "private" | "unprivate";
export type Mark = { verb: MarkVerb; ids: number[]; session: boolean; folder?: string };
export type MarkResult = { rules: Rules; changed: number; refused: { id: number; reason: string }[] };

export type Stamp = [l: number, c: number, machine: string];
export type RuleChange = { list: string; action: "add" | "remove"; value: string; stamp: Stamp };
type Clocks = Record<string, Record<string, Stamp>>;

export const after = (a: Stamp, b: Stamp) => (a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]);
const readClocks = (home?: string): Clocks => {
  const c = readUserConfig(home).syncClocks;
  return c && typeof c === "object" ? (c as Clocks) : {};
};
function nextStamp(clocks: Clocks, me: string, now = Date.now()): Stamp {
  let l = 0, c = 0;
  for (const byValue of Object.values(clocks)) for (const s of Object.values(byValue)) if (s[0] > l || (s[0] === l && s[1] > c)) [l, c] = s;
  return now > l ? [now, 0, me] : [l, c + 1, me];
}
const me = (be: Backend) => be.syncMeta("sync_machine") ?? "";
export const CLOCK_OFFSET = "sync_clock_offset";
const serverNow = (be: Backend) => {
  const offset = Number(be.syncMeta(CLOCK_OFFSET));
  return Date.now() + (Number.isSafeInteger(offset) ? offset : 0);
};
const stampOf = (clocks: Clocks, list: string, value: string): Stamp | undefined => clocks[list]?.[value];
const setStamp = (clocks: Clocks, list: string, value: string, s: Stamp) => { (clocks[list] ??= {})[value] = s; };

const edit = (list: string[], add: boolean, values: string[]) =>
  add ? [...new Set([...list, ...values])] : list.filter((v) => !values.includes(v));

const LISTS: Record<string, (r: Rules) => { get: () => string[]; set: (v: string[]) => void }> = {
  hidden: (r) => ({ get: () => r.hidden, set: (v) => { r.hidden = v; } }),
  "private.turns": (r) => ({ get: () => r.private.turns, set: (v) => { r.private.turns = v; } }),
  "private.sessions": (r) => ({ get: () => r.private.sessions, set: (v) => { r.private.sessions = v; } }),
  "private.projects": (r) => ({ get: () => r.private.projects, set: (v) => { r.private.projects = v; } }),
};

const folderKey = (folder: string) => projectKey(folderPath(folder));
const KEYS_SENT = "sync_keys_sent";
const keysSent = (be: Backend): string[] => JSON.parse(be.syncMeta(KEYS_SENT) ?? "[]");

const save = (rules: Rules, clocks: Clocks, extra: Record<string, unknown> = {}, home?: string) =>
  writeUserConfig({ hidden: rules.hidden.length ? rules.hidden : undefined, private: rules.private, syncClocks: Object.keys(clocks).length ? clocks : undefined, ...extra }, home);

export function applyMark(be: Backend, m: Mark): MarkResult {
  return withConfigLock(() => {
    const rules = readRules();
    if (!rules) throw new Error("config.json does not parse; fix it before marking turns");
    const before = JSON.stringify(rules);
    const add = m.verb === "hide" || m.verb === "private";
    const ids = m.folder || m.session ? m.ids : be.withTwins(m.ids), meta = new Map(be.docMeta(ids).map((r) => [r.id, r]));
    const refused = m.ids.filter((id) => !meta.has(id)).map((id) => ({ id, reason: "no row with this id" }));
    const rows = ids.flatMap((id) => meta.get(id) ?? []);
    let values: string[];
    if (m.folder) values = [folderPath(m.folder)];
    else if (m.session) {
      for (const r of rows) if (!r.session_id) refused.push({ id: r.id, reason: "a memory note belongs to no session" });
      values = rows.flatMap((r) => r.session_id ?? []);
    } else values = rows.map((r) => r.hash);

    const list = m.verb === "hide" || m.verb === "unhide" ? "hidden" : m.folder ? "private.folders" : m.session ? "private.sessions" : "private.turns";
    const current = list === "private.folders" ? rules.private.folders : LISTS[list](rules).get();
    const named = [...new Set(values)];
    const changing = named.filter((v) => current.includes(v) !== add);
    if (list === "private.folders") rules.private.folders = edit(rules.private.folders, add, values);
    else LISTS[list](rules).set(edit(current, add, values));
    const clocks = readClocks();
    const stamp = nextStamp(clocks, me(be), serverNow(be));
    const travel = (to: string, vals: string[]) => {
      for (const v of vals) setStamp(clocks, to, v, stamp);
      be.queueRules(to, add ? "add" : "remove", vals, [stamp[0], stamp[1]]);
    };
    if (list !== "private.folders") travel(list, named);
    else {
      const keys = named.map(folderKey);
      rules.private.projects = edit(rules.private.projects, add, keys);
      travel("private.projects", keys);
      if (be.syncMeta("sync_machine")) be.setSyncMeta(KEYS_SENT, JSON.stringify(edit(keysSent(be), add, keys)));
    }
    if (JSON.stringify(rules) !== before || named.length) save(rules, clocks);
    return { rules, changed: changing.length, refused };
  });
}

export function keepPrivate(be: Backend, ids: number[]): void {
  if (!ids.length) return;
  const rules = readRules();
  if (!rules) throw new Error("config.json does not parse, so no turn moves to another chat until it does");
  const chatOnly = { aliasPairs: rules.aliasPairs, hidden: [], forget: [], private: { ...rules.private, turns: [] } };
  const seen = makeGate(be, chatOnly, false).visible(ids);
  const held = ids.filter((id) => !seen.has(id));
  if (held.length) applyMark(be, { verb: "private", ids: held, session: false });
}

export function queueFolderKeys(be: Backend, home?: string): void {
  const sent = keysSent(be);
  const freshIn = (rules: Rules | null) => (rules ? [...new Set(rules.private.folders.map(folderKey))].filter((k) => !sent.includes(k)) : []);
  if (!freshIn(readRules(home)).length) return;
  const fresh: string[] = withConfigLock(() => {
    const rules = readRules(home);
    const keys = freshIn(rules);
    if (!rules || !keys.length) return [];
    const clocks = readClocks(home);
    const stamp = nextStamp(clocks, me(be), serverNow(be));
    rules.private.projects = edit(rules.private.projects, true, keys);
    for (const k of keys) setStamp(clocks, "private.projects", k, stamp);
    be.queueRules("private.projects", "add", keys, [stamp[0], stamp[1]]);
    save(rules, clocks, {}, home);
    return keys;
  }, home);
  if (fresh.length) be.setSyncMeta(KEYS_SENT, JSON.stringify([...sent, ...fresh]));
}

export function queueAllMarks(be: Backend, home?: string): void {
  withConfigLock(() => {
    const rules = readRules(home);
    if (!rules) throw new Error("config.json does not parse, so the hide and private marks cannot be sent; fix it first");
    const clocks = readClocks(home);
    for (const [list, of] of Object.entries(LISTS)) {
      const held = of(rules).get();
      const values = new Set([...held, ...Object.keys(clocks[list] ?? {})]);
      for (const v of values) {
        const s = stampOf(clocks, list, v);
        be.queueRules(list, held.includes(v) ? "add" : "remove", [v], s ? [s[0], s[1]] : [0, 0]);
      }
    }
  }, home);
}

export function queueMarksDue(be: Backend, home?: string): void {
  if (!be.syncMeta("sync_marks_due")) return;
  queueAllMarks(be, home);
  be.setSyncMeta("sync_marks_due", null);
}

export function applyRules(changes: RuleChange[], at: number, home?: string): void {
  withConfigLock(() => {
    const rules = readRules(home);
    if (!rules) throw new Error("config.json does not parse, so the hide and private rules from the other machines wait until it does");
    const clocks = readClocks(home);
    for (const c of changes) {
      const list = LISTS[c.list]?.(rules);
      const last = stampOf(clocks, c.list, c.value);
      if (!list || (last && after(last, c.stamp))) continue;
      list.set(edit(list.get(), c.action === "add", [c.value]));
      setStamp(clocks, c.list, c.value, c.stamp);
    }
    save(rules, clocks, { syncRulesAt: at }, home);
  }, home);
}

export function renderMark(m: Mark, res: MarkResult): string {
  const { hidden, private: p } = res.rules;
  const out = [
    ...(m.ids.length || m.folder ? [res.changed ? `${m.verb}: ${res.changed} change(s) saved to config.json.` : `${m.verb}: nothing changed.`] : []),
    ...res.refused.map((r) => `  id ${r.id} refused: ${r.reason}`),
    `hidden turns: ${hidden.length}`,
    `private folders: ${p.folders.length ? p.folders.join(", ") : "none"}`,
    `private sessions: ${p.sessions.length}  private turns: ${p.turns.length}`,
  ];
  return out.join("\n");
}
