import type { MarkList, Model } from "./model.ts";

export type Row = { hash: string; session: string; project: string; visible: boolean };
export type MachineView = {
  id: string;
  chats: string[];
  notes: { owner: string | null; hash: string }[];
  rules: Record<MarkList, string[]>;
  folderKeys: string[];
  files: string[];
  tombs: string[];
  rows: Row[];
  outboxWaiting: number;
  unknownVersion: boolean;
  cursor: number;
  stopped: boolean;
};
export type ServerView = {
  puts: { hash: string; machine: string | null }[];
  tombs: string[];
  rules: Record<MarkList, string[]>;
  maxSeq: number;
  marks?: Record<string, { s: [number, number, string]; add: boolean }>;
};
export type Violations = string[];

const LISTS: MarkList[] = ["hidden", "private.turns", "private.sessions", "private.projects"];
const sorted = (a: string[]) => [...a].sort();
const same = (a: string[], b: string[]) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const diff = (a: string[], b: string[]) => a.filter((x) => !b.includes(x));
const live = (model: Model, ms: MachineView[]) => ms.filter((m) => !model.retired.has(m.id));

export function chats(model: Model, ms: MachineView[], server?: ServerView): Violations {
  const out: Violations = [];
  const want = model.expectedChats();
  const here = live(model, ms);
  for (const m of here) {
    const have = new Set(m.chats);
    for (const h of diff(want, [...have])) out.push(`${m.id} lost chat ${h}`);
    for (const h of have) if (!model.made.has(h) || model.removed.has(h)) out.push(`${m.id} holds unexpected chat ${h}`);
    const own = m.notes.filter((n) => n.owner === null).map((n) => n.hash);
    if (!same(own, [...(model.notes.get(m.id) ?? [])])) out.push(`${m.id} own notes differ from its last sweep`);
    for (const n of m.notes) {
      if (n.owner === null) continue;
      if (n.owner === m.id || !ms.some((x) => x.id === n.owner)) out.push(`${m.id} holds note ${n.hash} of unknown owner ${n.owner}`);
      else if (model.retired.has(n.owner)) out.push(`${m.id} holds a note of retired ${n.owner}`);
    }
    for (const o of here.filter((x) => x.id !== m.id)) {
      const theirs = m.notes.filter((n) => n.owner === o.id).map((n) => n.hash);
      if (!same(theirs, [...(model.notes.get(o.id) ?? [])])) out.push(`${m.id} notes from ${o.id} differ from its sweep`);
    }
  }
  for (const h of model.attempted) {
    const holders = here.filter((m) => m.chats.includes(h)).length + (server?.puts.some((p) => p.hash === h) ? 1 : 0);
    const all = here.length + (server ? 1 : 0);
    if (holders !== 0 && holders !== all) out.push(`attempted chat ${h} is on ${holders} of ${all} places`);
  }
  return out;
}

export function marks(model: Model, ms: MachineView[]): Violations {
  const out: Violations = [];
  for (const m of live(model, ms)) for (const list of LISTS) {
    if (!same(m.rules[list], model.marked(list))) out.push(`${m.id} ${list} is [${sorted(m.rules[list])}], the marks say [${model.marked(list)}]`);
  }
  return out;
}

export function nothingComesBack(model: Model, ms: MachineView[], server: ServerView): Violations {
  const out: Violations = [];
  for (const h of model.removed) {
    for (const m of live(model, ms)) if (m.chats.includes(h) && m.tombs.includes(h)) out.push(`${m.id} holds removed ${h} beside its tomb`);
    if (server.puts.some((p) => p.hash === h) && server.tombs.includes(h)) out.push(`removed ${h} is live on the server beside its tomb`);
  }
  return out;
}

export function deletesStick(model: Model, ms: MachineView[], server: ServerView): Violations {
  const out: Violations = [];
  const here = live(model, ms);
  for (const h of model.removed) {
    for (const m of here) if (m.chats.includes(h)) out.push(`removed ${h} is still on ${m.id}`);
    if (server.puts.some((p) => p.hash === h)) out.push(`removed ${h} is in the server log`);
    if (!model.indexOnly.has(h)) for (const m of here) if (m.files.includes(h)) out.push(`removed ${h} is still in a session file on ${m.id}`);
  }
  return out;
}

export function restoreLosesNothing(model: Model, ms: MachineView[], server: ServerView): Violations {
  const out: Violations = [];
  const onServer = new Set(server.puts.map((p) => p.hash));
  for (const m of live(model, ms)) {
    for (const h of m.chats) if (!onServer.has(h) && !model.dropped.has(h)) out.push(`turn ${h} held by ${m.id} is not on the server`);
    for (const h of m.tombs) if (!server.tombs.includes(h)) out.push(`delete ${h} held by ${m.id} is not on the server`);
  }
  for (const list of LISTS) if (!same(server.rules[list], model.marked(list))) out.push(`server ${list} is [${sorted(server.rules[list])}], the marks say [${model.marked(list)}]`);
  return out;
}

export function noDoubles(ms: MachineView[], server: ServerView): Violations {
  const out: Violations = [];
  for (const m of ms) for (const h of new Set(m.chats)) if (m.chats.filter((x) => x === h).length > 1) out.push(`${m.id} holds ${h} twice`);
  const seen = new Set<string>();
  for (const p of server.puts) {
    const k = `${p.machine}:${p.hash}`;
    if (seen.has(k)) out.push(`server holds ${p.hash} twice${p.machine ? ` for ${p.machine}` : ""}`);
    seen.add(k);
  }
  return out;
}

export function noStuck(model: Model, ms: MachineView[], server: ServerView): Violations {
  const out: Violations = [];
  for (const m of live(model, ms)) {
    if (m.outboxWaiting > 0) out.push(`${m.id} still has ${m.outboxWaiting} records waiting`);
    if (m.cursor !== server.maxSeq && !m.unknownVersion) out.push(`${m.id} cursor ${m.cursor} is not the log's end ${server.maxSeq}`);
  }
  return out;
}

export function copiedHome(a: MachineView, b: MachineView): Violations {
  return [a, b].filter((m) => !m.stopped).map((m) => `${m.id} was not stopped after both copies pushed`);
}

export function loginLosesNothing(before: MachineView, after: MachineView): Violations {
  const out = diff(before.chats, after.chats).map((h) => `${after.id} lost chat ${h} on login`);
  for (const h of diff(before.tombs, after.tombs)) out.push(`${after.id} lost delete ${h} on login`);
  return out;
}

export function noPrivateLeak(ms: MachineView[]): Violations {
  const out: Violations = [];
  for (const m of ms) for (const r of m.rows) {
    const hidden = m.rules["private.turns"].includes(r.hash) || m.rules["private.sessions"].includes(r.session) || m.rules["private.projects"].includes(r.project) || m.folderKeys.includes(r.project);
    if (hidden && r.visible) out.push(`${m.id} shows private row ${r.hash}`);
  }
  return out;
}

export function all(model: Model, ms: MachineView[], server: ServerView): Violations {
  const named = (n: string, v: Violations) => v.map((x) => `${n}: ${x}`);
  return [
    ...named("chats", chats(model, ms, server)), ...named("marks", marks(model, ms)), ...named("deletes", deletesStick(model, ms, server)),
    ...named("restore", restoreLosesNothing(model, ms, server)), ...named("doubles", noDoubles(ms, server)), ...named("stuck", noStuck(model, ms, server)),
    ...named("leak", noPrivateLeak(ms)),
  ];
}
