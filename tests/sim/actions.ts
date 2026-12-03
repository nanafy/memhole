import * as fc from "fast-check";
import { Model, type MarkList } from "./model.ts";
const LISTS: MarkList[] = ["hidden", "private.turns", "private.sessions", "private.projects"];
type Stamp = [number, number, string];
const newer = (a: Stamp, b: Stamp) => (a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]);
import * as inv from "./invariants.ts";
import type { World } from "./world.ts";

export type State = { model: Model; n: number; marks: number; retired: boolean[]; backup: string | null; folders: string[][]; removes: number };
export const freshState = (machines: number): State => ({ model: new Model(), n: 0, marks: 0, retired: Array(machines).fill(false), backup: null, folders: Array.from({ length: machines }, () => []), removes: 0 });

const PROXY = /more than the server or a proxy in front of it takes/;
const LOST = /could not reach the sync server at \S+: sim: reply lost$/;
const CRASHED = new RegExp(`${PROXY.source}|simulated crash`);
const PROXY_OR_LOST = new RegExp(`${PROXY.source}|${LOST.source}`);
export const stats = { runs: 0, removes: 0, marks: 0, folders: 0 };
type Cmd = fc.AsyncCommand<State, World, boolean>;
const live = (s: State, ...is: number[]) => is.every((i) => !s.retired[i]);

async function syncOne(w: World, s: State, i: number, allow: RegExp = PROXY) {
  if (w.machines[i].loggedOut) await w.login(i);
  await w.sync(i, allow);
  shared(w, s, i);
}
function shared(w: World, s: State, i: number) {
  const sent: string[] = JSON.parse(w.machines[i].be.syncMeta("sync_keys_sent") ?? "[]");
  const waiting: string[] = [];
  for (const key of new Set(s.folders[i])) {
    if (sent.includes(key)) { s.model.mark("private.projects", key, true, Date.now()); stats.folders++; } else waiting.push(key);
  }
  s.folders[i] = waiting;
}

class Write implements Cmd {
  constructor(readonly i: number, readonly proj: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(s: State, w: World) {
    const project = this.proj === 0 ? undefined : w.folderKey((this.proj - 1) % w.machines.length, `f${Math.floor((this.proj - 1) / 3)}`);
    const h = `c${s.n++}`;
    w.write(this.i, h, { project });
    s.model.make(h);
  }
  toString = () => `write on m${this.i}${this.proj ? ` in folder #${this.proj}` : ""}`;
}
class Big implements Cmd {
  constructor(readonly i: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(s: State, w: World) { const h = `c${s.n++}`; w.write(this.i, h, { bytes: 60_000 }); s.model.make(h); s.model.drop(h); }
  toString = () => `write a large turn on m${this.i}`;
}
class Proxy implements Cmd {
  constructor(readonly on: boolean) {}
  check = () => true;
  async run(_s: State, w: World) { w.limit = this.on ? 20_000 : Infinity; }
  toString = () => `proxy ${this.on ? "on" : "off"}`;
}
class LostReply implements Cmd {
  constructor(readonly i: number, readonly after: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(s: State, w: World) {
    w.lose = { i: this.i, after: this.after };
    try { await syncOne(w, s, this.i, PROXY_OR_LOST); } finally { w.lose = null; }
  }
  toString = () => `sync m${this.i} and lose the reply to request #${this.after}`;
}
class Crash implements Cmd {
  constructor(readonly i: number, readonly after: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(s: State, w: World) {
    w.armCrash(this.i, this.after);
    try { await syncOne(w, s, this.i, CRASHED); } finally { w.reopen(this.i); }
  }
  toString = () => `sync m${this.i} and crash at write #${this.after}`;
}
class MoveClock implements Cmd {
  constructor(readonly i: number, readonly seconds: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(_s: State, w: World) { w.moveClock(this.i, this.seconds * 1000); }
  toString = () => `set m${this.i}'s clock ${this.seconds} s`;
}
class NextDay implements Cmd {
  check = () => true;
  async run(_s: State, w: World) { w.tick(86_400_000); }
  toString = () => "a day passes";
}
class Sync implements Cmd {
  constructor(readonly i: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(s: State, w: World) { await syncOne(w, s, this.i); }
  toString = () => `sync m${this.i}`;
}
class Together implements Cmd {
  constructor(readonly i: number, readonly j: number, readonly schedule: boolean[]) {}
  check = (s: Readonly<State>) => this.i !== this.j && live(s, this.i, this.j);
  async run(s: State, w: World) {
    for (const k of [this.i, this.j]) if (w.machines[k].loggedOut) await w.login(k);
    await w.startSync(this.i); await w.startSync(this.j);
    const [x, y] = [w.machines[this.i], w.machines[this.j]];
    for (let n = 0; !(x.done && y.done); n++) {
      if (n >= 400) throw new Error(`m${this.i} and m${this.j} did not finish in 400 requests`);
      const k = x.done ? this.j : y.done ? this.i : this.schedule[n % this.schedule.length] ? this.j : this.i;
      await w.release(k);
    }
    w.checkResult(this.i, PROXY); w.checkResult(this.j, PROXY);
    shared(w, s, this.i); shared(w, s, this.j);
  }
  toString = () => `sync m${this.i} and m${this.j} together`;
}
const VERBS = { hide: ["hidden", true], unhide: ["hidden", false], private: ["private.turns", true], unprivate: ["private.turns", false] } as const;
class Mark implements Cmd {
  constructor(readonly i: number, readonly verb: keyof typeof VERBS, readonly pick: number) {}
  check = (s: Readonly<State>) => live(s, this.i) && s.model.made.size > 0;
  async run(s: State, w: World) {
    const made = [...s.model.made];
    const hash = made[this.pick % made.length];
    if (!w.canMark(this.i, hash)) return;
    w.mark(this.i, this.verb, hash);
    const [list, add] = VERBS[this.verb];
    s.model.mark(list as MarkList, hash, add, Date.now());
    s.marks++;
    stats.marks++;
  }
  toString = () => `${this.verb} on m${this.i} (#${this.pick})`;
}
class Remove implements Cmd {
  constructor(readonly i: number, readonly pick: number) {}
  check = (s: Readonly<State>) => live(s, this.i) && s.model.made.size > 0;
  async run(s: State, w: World) {
    const mine = w.view(this.i).chats.filter((h) => !s.model.removed.has(h));
    if (!mine.length) return;
    const hash = mine[this.pick % mine.length];
    if (await w.remove(this.i, hash)) { s.model.remove(hash); s.removes++; stats.removes++; }
  }
  toString = () => `rm on m${this.i} (#${this.pick})`;
}
class HandFolder implements Cmd {
  constructor(readonly i: number, readonly name: number) {}
  check = (s: Readonly<State>) => live(s, this.i);
  async run(s: State, w: World) { s.folders[this.i].push(w.handFolder(this.i, `f${this.name}`)); }
  toString = () => `make folder f${this.name} private by hand on m${this.i}`;
}
class Backup implements Cmd {
  check = () => true;
  async run(s: State, w: World) { s.backup = await w.backup(); }
  toString = () => "back up the server";
}
class Restore implements Cmd {
  constructor(readonly accounts: boolean) {}
  check = (s: Readonly<State>) => s.backup !== null;
  async run(s: State, w: World) {
    const views = w.machines.flatMap((_, i) => (live(s, i) ? [i] : [])).map((i) => ({ i, v: w.view(i) }));
    const saved = w.backupView(s.backup!);
    const held = new Set(views.flatMap(({ v }) => v.chats)), kept = new Set(saved.puts.map((p) => p.hash));
    for (const h of s.model.made) if (!held.has(h) && !kept.has(h)) s.model.attempted.add(h);
    for (const h of [...s.model.removed]) if (!views.some(({ v }) => v.tombs.includes(h)) && !saved.tombs.includes(h)) s.model.unremove(h);
    for (const list of LISTS) for (const v of s.model.values(list)) {
      const cands: { s: Stamp; add: boolean }[] = [];
      const b = saved.marks?.[`${list}\n${v}`];
      if (b) cands.push(b);
      for (const { i, v: view } of views) { const st = w.stampOf(i, list, v); if (st) cands.push({ s: st, add: view.rules[list].includes(v) }); }
      if (!cands.length) s.model.forget(list, v);
      else s.model.survive(list, v, cands.reduce((x, y) => (newer(y.s, x.s) ? y : x)).add);
    }
    await w.restore(s.backup!, this.accounts);
  }
  toString = () => `restore the server${this.accounts ? " and its accounts" : ""}`;
}
class Retire implements Cmd {
  constructor(readonly i: number) {}
  check = (s: Readonly<State>) => live(s, this.i) && s.retired.filter((r) => !r).length > 1;
  async run(s: State, w: World) {
    await syncOne(w, s, this.i);
    await w.retire(this.i);
    s.model.retire(w.machines[this.i].id);
    s.retired[this.i] = true;
  }
  toString = () => `retire m${this.i}`;
}

function watched(c: Cmd): Cmd {
  return {
    check: (s) => c.check(s),
    async run(s, w) {
      await c.run(s, w);
      const views = w.machines.map((_, i) => w.view(i));
      const bad = [...inv.nothingComesBack(s.model, views, w.serverView()).map((x) => `nothing comes back: ${x}`), ...inv.noPrivateLeak(views).map((x) => `leak: ${x}`)];
      if (bad.length) throw new Error(`after "${c}": ${bad.join("; ")}`);
    },
    toString: () => c.toString(),
  };
}

export const commands = (machines: number, maxCommands: number, replayPath?: string) => {
  const m = fc.nat({ max: machines - 1 });
  const write = fc.tuple(m, fc.nat({ max: 6 })).map(([i, p]) => new Write(i, p)), sync = m.map((i) => new Sync(i));
  const mark = fc.tuple(m, fc.constantFrom(...(Object.keys(VERBS) as (keyof typeof VERBS)[])), fc.nat({ max: 9 })).map(([i, v, p]) => new Mark(i, v, p));
  return fc.commands<State, World, boolean>([
    write, write, sync, sync, sync, mark, mark, mark,
    m.map((i) => new Big(i)), fc.tuple(m, fc.integer({ min: -600, max: 600 })).map(([i, sec]) => new MoveClock(i, sec)), fc.constant(new NextDay()), fc.tuple(m, fc.nat({ max: 8 })).map(([i, n]) => new Crash(i, n)), fc.tuple(m, fc.nat({ max: 6 })).map(([i, n]) => new LostReply(i, n)), fc.tuple(m, fc.nat({ max: 9 })).map(([i, p]) => new Remove(i, p)), fc.tuple(m, fc.nat({ max: 9 })).map(([i, p]) => new Remove(i, p)), fc.tuple(m, fc.nat({ max: 2 })).map(([i, n]) => new HandFolder(i, n)), fc.boolean().map((on) => new Proxy(on)),
    fc.tuple(m, m, fc.array(fc.boolean(), { minLength: 1, maxLength: 12 })).map(([i, j, sch]) => new Together(i, j, sch)),
    fc.constant(new Backup()),
    fc.boolean().map((a) => new Restore(a)),
    m.map((i) => new Retire(i)),
  ].map((a) => (a as fc.Arbitrary<Cmd>).map(watched)), { maxCommands, size: "max", replayPath });
};

export async function settle(w: World, s: State, rounds = 10) {
  let last = "", quiet = 0;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < w.machines.length; i++) if (live(s, i)) await syncOne(w, s, i);
    const d = w.digest(true);
    quiet = d === last ? quiet + 1 : 0;
    if (quiet === 2) return;
    last = d;
  }
  throw new Error(`stuck: the world still changed after ${rounds} rounds of syncing every machine`);
}
