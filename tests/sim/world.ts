import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import type { MachineView, ServerView, Row } from "./invariants.ts";
import type { MarkList } from "./model.ts";

const START = Date.parse("2027-01-01T00:00:00.000Z");
const RealDate = Date;
const realFetch = globalThis.fetch;
const noop = () => {};
function noise(seed: string, bytes: number): string {
  let out = "", h = createHash("sha256").update(seed).digest();
  while (out.length < bytes) { out += h.toString("base64"); h = createHash("sha256").update(h).digest(); }
  return out.slice(0, bytes);
}
const WRITES = ["outboxAccepted", "setSyncMeta", "queueRules", "queuePuts", "resendKept", "adoptMachine", "applyPulled", "purgeDocs", "writeRows", "recordRemoval", "purgeTombed"];
const BAD_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
const ENV = ["MEMHOLE_HOME", "CLAUDE_HOME", "CODEX_HOME", "PI_CODING_AGENT_SESSION_DIR", "MEMHOLE_ANTIGRAVITY_HOME", "HERMES_HOME", "OPENCODE_DB", "EMBED_BACKEND", "MEMHOLE_SYNC_SERVER", "MEMHOLE_CONFIG", "MEMHOLE_DB", "MEMORY_SEARCH_HOME", "MEMORY_SYNC_SERVER", "MEMORY_SEARCH_CONFIG", "MEMORY_DB"];

type Parked = { url: string; init: RequestInit | undefined; resolve: (r: Response) => void; reject: (e: unknown) => void };
export type Sim = {
  name: string; home: string; id: string; skew: number;
  be: any; task: Promise<unknown> | null; parked: Parked | null; done: boolean; waiter: (() => void) | null;
  result?: { error?: string } | null;
  retired?: boolean; loggedOut?: boolean;
  crashed?: boolean;
  stale?: boolean;
  logged?: string[];
  nreq?: number;
};
export type WorldOptions = { machines: number; skew?: number[]; rmPerDay?: number };

let elapsed = 0;
let current: Sim | null = null;
const clock = () => START + elapsed + (current?.skew ?? 0);

export class World {
  machines: Sim[] = [];
  trace: string[] = [];
  root = "";
  data = "";
  vault = "";
  accountToken = "";
  limit = Infinity;
  slow = 0;
  lose: { i: number; after: number } | null = null;
  rmPerDay: number | undefined;
  backups: string[] = [];
  url = "";
  private srv: { close: () => void } | null = null;
  mods: Record<string, any> = {};

  static lost = 0;
  static crashes = 0;

  static async create(o: WorldOptions): Promise<World> {
    const w = new World();
    try { await w.build(o); } catch (e) { await w.close(); throw e; }
    return w;
  }

  private saved: Record<string, string | undefined> = {};

  private async build(o: WorldOptions) {
    const w = this;
    elapsed = 0;
    current = null;
    for (const k of ENV) w.saved[k] = process.env[k];
    w.root = mkdtempSync(join(tmpdir(), "ms-sim-"));
    w.data = join(w.root, "srv");
    const scratch = join(w.root, "scratch");
    mkdirSync(scratch, { recursive: true });
    process.env.MEMHOLE_HOME = scratch;
    process.env.CLAUDE_HOME = join(w.root, "claude");
    process.env.CODEX_HOME = join(w.root, "codex");
    process.env.MEMHOLE_ANTIGRAVITY_HOME = join(w.root, "agy");
process.env.HERMES_HOME = join(w.root, "hermes");
    process.env.PI_CODING_AGENT_SESSION_DIR = join(w.root, "pi");
    process.env.OPENCODE_DB = join(w.root, "opencode.db");
    process.env.EMBED_BACKEND = "onnx";
    delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
    delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;
    const imp = (p: string) => import(new URL(`../../${p}`, import.meta.url).href);
    w.mods = {
      backend: await imp("core/backend.ts"), config: await imp("core/user-config.mjs"), server: await imp("server/main.ts"),
      client: await imp("integrations/sync/client.ts"), run: await imp("integrations/sync/run.ts"), visibility: await imp("core/visibility.ts"), mark: await imp("core/mark.ts"), harnesses: await imp("core/harnesses.ts"), removal: await imp("core/remove.ts"),
    };
    w.srv = await w.serveOnGoodPort(o.rmPerDay);
    w.url = (w.srv as any).url;
    process.env.MEMHOLE_SYNC_SERVER = w.url;
    const { accountToken, vault } = w.mods.server.addUser(w.data, "sim");
    w.vault = vault;
    w.accountToken = accountToken;
    w.rmPerDay = o.rmPerDay;
    for (let i = 0; i < o.machines; i++) {
      const name = `m${i}`;
      const home = join(w.root, name);
      mkdirSync(home, { recursive: true });
      const l = await w.mods.client.SyncClient.login(w.url, accountToken, name, null);
      w.mods.client.tokenFile(join(home, "sync.token")).write(l.token);
      w.mods.config.writeUserConfig({ sync: { machine: l.machine, vault: l.vault, index: join(home, "memory.db") } }, home);
      w.machines.push({ name, home, id: l.machine, skew: o.skew?.[i] ?? 0, be: w.mods.backend.makeBackend(join(home, "memory.db")), task: null, parked: null, done: true, waiter: null });
    }
    w.install();
  }

  private install() {
    class FakeDate extends RealDate {
      constructor(...a: any[]) { super(); return Reflect.construct(RealDate, a.length ? a : [clock()], new.target); }
      static now() { return clock(); }
    }
    globalThis.Date = FakeDate as unknown as DateConstructor;
    globalThis.fetch = ((url: any, init?: RequestInit) => {
      const m = current;
      if (!m) return realFetch(url, init);
      if (m.crashed) return Promise.reject(new Error("simulated crash"));
      return new Promise<Response>((resolve, reject) => { m.parked = { url: String(url), init, resolve, reject }; m.waiter?.(); });
    }) as typeof fetch;
  }

  async close() {
    globalThis.Date = RealDate;
    globalThis.fetch = realFetch;
    elapsed = 0;
    current = null;
    for (const m of this.machines) m.be.close();
    this.srv?.close();
    if (this.root) rmSync(this.root, { recursive: true, force: true });
    for (const k of ENV) if (k in this.saved) { if (this.saved[k] === undefined) delete process.env[k]; else process.env[k] = this.saved[k]; }
  }

  moveClock(i: number, ms: number) { this.machines[i].skew += ms; this.machines[i].stale = true; }

  tick(ms = 1) { elapsed += ms; }

  private async settle(m: Sim) {
    if (!m.parked && !m.done) await new Promise<void>((r) => { m.waiter = r; });
    m.waiter = null;
    current = null;
  }

  async startSync(i: number, account?: string) {
    const m = this.machines[i];
    if (!m.done) throw new Error(`${m.name} is still syncing`);
    this.tick();
    process.env.MEMHOLE_HOME = m.home;
    current = m;
    m.done = false;
    m.result = undefined;
    m.logged = [];
    m.nreq = 0;
    m.task = this.mods.run.syncStep(m.be, (line: string) => m.logged!.push(line), m.home, account).then((r: any) => { m.result = r; }, (e: unknown) => { m.result = { error: String(e) }; })
      .finally(() => { m.done = true; m.waiter?.(); });
    await this.settle(m);
  }

  async release(i: number) {
    const m = this.machines[i];
    const p = m.parked;
    if (!p) throw new Error(`${m.name} holds no request`);
    m.parked = null;
    const status = /\/status$/.test(new URL(p.url).pathname);
    this.trace.push(`${this.machines.indexOf(m)}${new URL(p.url).pathname.replace(/^\/v1\/vaults\/[^/]+/, "")}`);
    this.tick();
    current = null;
    if (this.slow) this.tick(this.slow);
    let res: Response | undefined, err: unknown;
    const size = (p.init?.body as Uint8Array | undefined)?.length ?? 0;
    if (size > this.limit) res = new Response(JSON.stringify({ error: "request too large" }), { status: 413, headers: { "content-type": "application/json" } });
    else try { res = await realFetch(p.url, { ...p.init, signal: undefined }); } catch (e) { err = e; }
    if (status && res?.ok) m.stale = false;
    const nth = m.nreq ?? 0;
    m.nreq = nth + 1;
    if (res && size <= this.limit && this.lose && this.lose.i === this.machines.indexOf(m) && this.lose.after === nth) { this.lose = null; World.lost++; res = undefined; err = new TypeError("fetch failed", { cause: new Error("sim: reply lost") }); }
    this.tick();
    current = m;
    process.env.MEMHOLE_HOME = m.home;
    if (res) p.resolve(res); else p.reject(err);
    await this.settle(m);
  }

  async sync(i: number, expect: RegExp | null = null, account?: string) {
    await this.startSync(i, account);
    while (!this.machines[i].done) await this.release(i);
    this.checkResult(i, expect);
  }

  checkResult(i: number, expect: RegExp | null = null) {
    const m = this.machines[i], r = m.result;
    if (r == null) throw new Error(`${m.name} did not sync: its index is not the one it logged in with`);
    const said = [r.error, ...(m.logged ?? []).map((l) => l.replace(/^\s*sync:\s*/, "").trim())].filter((x): x is string => !!x);
    for (const text of said) if (!text.split("; ").every((part) => expect?.test(part))) throw new Error(`${m.name} sync ended with: ${text}`);
  }

  held(i: number): string | null { return this.machines[i].parked ? new URL(this.machines[i].parked!.url).pathname.replace(/^\/v1\/vaults\/[^/]+/, "") : null; }

  write(i: number, hash: string, o: { session?: string; project?: string; source?: string; bytes?: number } = {}) {
    const m = this.machines[i];
    this.tick();
    const row = { source: o.source ?? "transcript", project: o.project ?? "p", session_id: o.session ?? "s", role: "user", ts: "2027-01-01T00:00:00.000Z", path: `/x/${hash}`, text: o.bytes ? noise(hash, o.bytes) : `text of ${hash}`, hash, kind: "conversation", agent: "claude", tool: null, key: `k-${hash}` };
    m.be.writeRows([row], [[]], [], { queue: true });
  }

  async remove(i: number, hash: string): Promise<boolean> {
    const m = this.machines[i];
    if (m.be.syncMeta("sync_machine") === null) return false;
    const row = m.be.db.prepare("SELECT id, key FROM docs WHERE hash = ? AND source NOT IN ('memory', 'document') LIMIT 1").get(hash) as { id: number; key: string | null } | undefined;
    if (!row) return false;
    this.tick();
    process.env.MEMHOLE_HOME = m.home;
    await this.mods.removal.applyRemoval(m.be, { remove: [{ id: row.id, role: null, ts: null, preview: "", key: row.key, files: [] }], refused: [], stamps: {} });
    return true;
  }

  folderPath(i: number, name: string): string { return join("/sim", "proj", `m${i}-${name}`); }

  folderKey(i: number, name: string): string { return this.mods.harnesses.projectKey(resolve(this.folderPath(i, name))); }

  handFolder(i: number, name: string): string {
    const m = this.machines[i];
    this.tick();
    const dir = this.folderPath(i, name);
    const cfg = this.mods.config.readUserConfig(m.home);
    const p = cfg.private ?? {};
    this.mods.config.writeUserConfig({ private: { ...p, folders: [...(p.folders ?? []), dir] } }, m.home);
    return this.folderKey(i, name);
  }

  mark(i: number, verb: "hide" | "unhide" | "private" | "unprivate", hash: string) {
    const m = this.machines[i];
    this.tick();
    if (m.be.syncMeta("sync_clock_offset") === null || m.stale) throw new Error(`${m.name} marks before its first status call since its clock moved`);
    this.tick(1000);
    process.env.MEMHOLE_HOME = m.home;
    const id = m.be.db.prepare("SELECT id FROM docs WHERE hash = ?").pluck().get(hash);
    if (id === undefined) throw new Error(`${m.name} has no row ${hash}`);
    current = m;
    try { return this.mods.mark.applyMark(m.be, { verb, ids: [id] }); } finally { current = null; }
  }

  canMark(i: number, hash: string): boolean {
    const m = this.machines[i];
    return !m.stale && m.be.syncMeta("sync_clock_offset") !== null && m.be.db.prepare("SELECT 1 FROM docs WHERE hash = ?").get(hash) !== undefined;
  }

  view(i: number): MachineView {
    const m = this.machines[i];
    const q = (sql: string, ...a: unknown[]) => m.be.db.prepare(sql).all(...a) as any[];
    const rules = this.mods.visibility.readRules(m.home);
    const mirror = "source IN ('memory', 'document')";
    const gate = this.mods.visibility.makeGate(m.be, rules, false);
    const rows: Row[] = q("SELECT id, hash, session_id, project FROM docs").map((r) => ({ hash: r.hash, session: r.session_id ?? "", project: r.project, visible: gate.visible([r.id]).has(r.id) }));
    return {
      id: m.id,
      chats: q(`SELECT hash FROM docs WHERE NOT ${mirror}`).map((r) => r.hash),
      notes: q(`SELECT hash, machine FROM docs WHERE ${mirror}`).map((r) => ({ owner: r.machine ?? null, hash: r.hash })),
      folderKeys: (rules.private.folders as string[]).map((f) => this.mods.harnesses.projectKey(resolve(f))),
      rules: { hidden: rules.hidden, "private.turns": rules.private.turns, "private.sessions": rules.private.sessions, "private.projects": rules.private.projects } as Record<MarkList, string[]>,
      files: [], tombs: q("SELECT hash FROM sync_tomb").map((r) => r.hash),
      rows, outboxWaiting: q("SELECT COUNT(*) n FROM sync_out WHERE sent = 0")[0].n,
      unknownVersion: false, cursor: Number(m.be.syncMeta("sync_cursor") ?? 0), stopped: false,
    };
  }

  serverView(): ServerView { return this.fileView(join(this.data, "vaults", `${this.vault}.db`)); }

  backupView(dir: string): ServerView {
    return this.fileView(join(dir, "vaults", `${this.vault}.db`));
  }

  private fileView(file: string): ServerView {
    return existsSync(file) ? this.readVault(file) : { puts: [], tombs: [], rules: { hidden: [], "private.turns": [], "private.sessions": [], "private.projects": [] }, maxSeq: 0 };
  }

  private readVault(file: string): ServerView {
    const db = new Database(file, { readonly: true });
    try {
      const puts = db.prepare("SELECT hash, machine, mirror FROM log WHERE op = 'put'").all() as any[];
      const stamp = new Map<string, { s: [number, number, string]; add: boolean }>();
      const after = (a: [number, number, string], b: [number, number, string]) => (a[0] !== b[0] ? a[0] > b[0] : a[1] !== b[1] ? a[1] > b[1] : a[2] > b[2]);
      for (const r of db.prepare("SELECT machine, body FROM log WHERE op = 'rule' ORDER BY seq").all() as any[]) {
        const b = JSON.parse(gunzipSync(r.body).toString("utf8"));
        const s: [number, number, string] = [b.hlc[0], b.hlc[1], r.machine];
        const k = `${b.list}\n${b.value}`;
        const was = stamp.get(k);
        if (!was || after(s, was.s)) stamp.set(k, { s, add: b.action === "add" });
      }
      const rules: Record<MarkList, string[]> = { hidden: [], "private.turns": [], "private.sessions": [], "private.projects": [] };
      for (const [k, v] of stamp) if (v.add) { const [list, value] = k.split("\n"); rules[list as MarkList].push(value); }
      const marks: Record<string, { s: [number, number, string]; add: boolean }> = {};
      for (const [k, v] of stamp) marks[k] = v;
      return {
        puts: puts.map((p) => ({ hash: p.hash, machine: p.mirror ? p.machine : null })),
        tombs: (db.prepare("SELECT hash FROM tomb").all() as any[]).map((r) => r.hash),
        rules, marks, maxSeq: db.prepare("SELECT COALESCE(MAX(seq), 0) FROM log").pluck().get() as number,
      };
    } finally { db.close(); }
  }

  armCrash(i: number, after: number) {
    const be = this.machines[i].be;
    let left = after, dead = false;
    for (const name of WRITES) {
      const orig = be[name].bind(be);
      be[name] = (...a: unknown[]) => {
        if (dead || left-- === 0) {
          if (!dead) World.crashes++;
          dead = true;
          this.machines[i].crashed = true;
          throw new Error("simulated crash");
        }
        return orig(...a);
      };
    }
  }

  reopen(i: number) {
    const m = this.machines[i];
    m.be.close();
    m.crashed = false;
    m.be = this.mods.backend.makeBackend(join(m.home, "memory.db"));
  }

  private async serveOnGoodPort(rmPerDay: number | undefined): Promise<{ url: string; close: () => void }> {
    for (let n = 0; ; n++) {
      const srv = await this.mods.server.serve({ data: this.data, port: 0, rmPerDay });
      if (!BAD_PORTS.has(Number(new URL(srv.url).port))) return srv;
      srv.close();
      if (n >= 50) throw new Error("the OS gave a port fetch refuses 50 times in a row");
    }
  }

  async backup(): Promise<string> {
    const dir = join(this.root, `bak${this.backups.length}`);
    await this.mods.server.backup(this.data, dir);
    this.backups.push(dir);
    return dir;
  }

  async restore(dir: string, withAccounts: boolean) {
    this.srv!.close();
    const kept = new Set(readdirSync(join(dir, "vaults")));
    for (const f of readdirSync(join(this.data, "vaults"))) if (f.endsWith(".db") && !kept.has(f)) for (const side of ["", "-wal", "-shm"]) rmSync(join(this.data, "vaults", f + side), { force: true });
    for (const f of [...(withAccounts ? ["accounts.db"] : []), ...readdirSync(join(dir, "vaults")).map((v) => join("vaults", v))]) {
      for (const side of ["-wal", "-shm"]) rmSync(join(this.data, f + side), { force: true });
      copyFileSync(join(dir, f), join(this.data, f));
    }
    this.srv = await this.serveOnGoodPort(this.rmPerDay);
    this.url = (this.srv as any).url;
    process.env.MEMHOLE_SYNC_SERVER = this.url;
    if (withAccounts) for (const m of this.machines) m.loggedOut = true;
  }

  inject(record: object, machine = 0): number {
    const accounts = new Database(join(this.data, "accounts.db"), { readonly: true });
    const person = accounts.prepare("SELECT person FROM machines WHERE id = ?").pluck().get(this.machines[machine].id);
    accounts.close();
    const db = new Database(join(this.data, "vaults", `${this.vault}.db`));
    try {
      return Number(db.prepare("INSERT INTO log(person, machine, opid, op, hash, mirror, why, body, at) VALUES (?, ?, ?, ?, NULL, 0, NULL, ?, ?)")
        .run(person, this.machines[machine].id, (record as { opid?: string }).opid ?? `inj-${this.machines.length}`, (record as { op: string }).op, gzipSync(JSON.stringify(record)), new Date().toISOString()).lastInsertRowid);
    } finally { db.close(); }
  }

  uninject(seq: number) {
    const db = new Database(join(this.data, "vaults", `${this.vault}.db`));
    try { db.prepare("DELETE FROM log WHERE seq = ?").run(seq); } finally { db.close(); }
  }

  stampOf(i: number, list: string, value: string): [number, number, string] | null {
    const s = this.mods.config.readUserConfig(this.machines[i].home).syncClocks?.[list]?.[value];
    return Array.isArray(s) ? (s as [number, number, string]) : null;
  }

  async copyHome(i: number): Promise<number> {
    const src = this.machines[i];
    const name = `${src.name}-copy`;
    const home = join(this.root, name);
    mkdirSync(home, { recursive: true });
    await src.be.db.backup(join(home, "memory.db"));
    copyFileSync(join(src.home, "sync.token"), join(home, "sync.token"));
    copyFileSync(join(src.home, "config.json"), join(home, "config.json"));
    const cfg = this.mods.config.readUserConfig(src.home);
    this.mods.config.writeUserConfig({ sync: { ...cfg.sync, index: join(home, "memory.db") } }, home);
    this.machines.push({ name, home, id: src.id, skew: src.skew, be: this.mods.backend.makeBackend(join(home, "memory.db")), task: null, parked: null, done: true, waiter: null });
    return this.machines.length - 1;
  }

  async loginAs(i: number, name: string) {
    const m = this.machines[i];
    const cfg = this.mods.config.readUserConfig(m.home);
    const previous = cfg.sync?.machine ?? null, was = m.be.syncMeta("sync_machine");
    const l = await this.mods.client.SyncClient.login(this.url, this.accountToken, name, previous);
    this.mods.config.writeUserConfig({ sync: { ...cfg.sync, machine: l.machine } }, m.home);
    this.mods.client.tokenFile(join(m.home, "sync.token")).write(l.token);
    m.be.adoptMachine(was !== null && was !== previous && was !== l.machine ? was : null, l.machine);
    this.mods.mark.queueMarksDue(m.be, m.home);
    m.id = l.machine;
    m.name = name;
    m.loggedOut = false;
  }

  loseIndex(i: number) {
    const m = this.machines[i];
    m.be.close();
    for (const side of ["", "-wal", "-shm"]) rmSync(join(m.home, "memory.db" + side), { force: true });
    m.be = this.mods.backend.makeBackend(join(m.home, "memory.db"));
  }

  async saveIndex(i: number): Promise<string> {
    const file = join(this.root, `index-${i}-${this.backups.length}-${Date.now()}.db`);
    await this.machines[i].be.db.backup(file);
    return file;
  }

  rollBack(i: number, copy: string) {
    const m = this.machines[i];
    m.be.close();
    for (const side of ["", "-wal", "-shm"]) rmSync(join(m.home, "memory.db" + side), { force: true });
    copyFileSync(copy, join(m.home, "memory.db"));
    m.be = this.mods.backend.makeBackend(join(m.home, "memory.db"));
  }

  loseConfig(i: number) { rmSync(join(this.machines[i].home, "config.json"), { force: true }); }

  relogin(i: number) {
    const m = this.machines[i];
    this.mods.config.writeUserConfig({ syncServer: this.url, sync: { machine: m.id, vault: this.vault, index: join(m.home, "memory.db") } }, m.home);
  }

  async login(i: number) {
    const m = this.machines[i];
    const l = await this.mods.client.SyncClient.login(this.url, this.accountToken, m.name, m.id);
    this.mods.client.tokenFile(join(m.home, "sync.token")).write(l.token);
    m.loggedOut = false;
  }

  async retire(i: number) {
    await this.mods.client.SyncClient.retire(this.url, this.accountToken, this.vault, this.machines[i].id);
    this.machines[i].retired = true;
  }

  private idx(id: string) { const i = this.machines.findIndex((m) => m.id === id); return i < 0 ? id : i; }

  digest(stable = false): string { return createHash("sha256").update(this.digestParts(stable).join("\n")).digest("hex"); }

  digestParts(stable = false): string[] {
    const parts: string[] = [];
    const h = { update: (x: string) => { parts.push(x); } };
    const sv = this.serverView();
    h.update(JSON.stringify({ trace: stable ? null : this.trace, puts: sv.puts.map((p) => `${p.hash}/${p.machine === null ? "" : this.idx(p.machine)}`).sort(), tombs: sv.tombs, rules: sv.rules, maxSeq: sv.maxSeq }));
    const db = new Database(join(this.data, "vaults", `${this.vault}.db`), { readonly: true });
    try { h.update(JSON.stringify((db.prepare("SELECT seq, machine, op, hash, why FROM log ORDER BY seq").all() as any[]).map((r) => [r.seq, this.idx(r.machine), r.op, r.hash, r.why]))); } finally { db.close(); }
    for (let i = 0; i < this.machines.length; i++) {
      const v = this.view(i), m = this.machines[i];
      const clocks = JSON.stringify(this.mods.config.readUserConfig(m.home).syncClocks ?? {}, (_k, x) => (Array.isArray(x) && x.length === 3 && typeof x[2] === "string" ? [x[0], x[1]] : x));
      h.update(JSON.stringify({ c: [...v.chats].sort(), n: v.notes.map((n) => [n.hash, n.owner === null ? null : this.idx(n.owner)]).sort(), r: v.rules, t: v.tombs, o: v.outboxWaiting, u: v.cursor, clocks, status: stable ? null : m.result ?? null, flags: ["sync_marks_due", "sync_reoffer_due", "sync_repull_until", "sync_rules_at"].map((k) => m.be.syncMeta(k)) }));
    }
    return parts;
  }
}
