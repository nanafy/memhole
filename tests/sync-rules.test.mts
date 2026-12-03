import { spawn, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "ms-rules-"));
delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;
process.env.MEMHOLE_HOME = join(root, "lone");
const { makeBackend } = await import("../core/backend.ts");
const { applyMark, applyRules, queueAllMarks, queueFolderKeys, queueMarksDue } = await import("../core/mark.ts");
const { makeGate, privateMode, readRules } = await import("../core/visibility.ts");
const { projectKey } = await import("../core/harnesses.ts");
const { configPath, readUserConfig, withConfigLock, writeUserConfig } = await import("../core/user-config.mjs");
const { addUser, backup, serve } = await import("../server/main.ts");
const { SyncClient, tokenFile } = await import("../integrations/sync/client.ts");
const { adoptStep, syncStep } = await import("../integrations/sync/run.ts");
const { pushOutbox } = await import("../integrations/sync/push.ts");
const { pullLog } = await import("../integrations/sync/pull.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const quiet = () => {};
const srv = await serve({ data: join(root, "srv"), port: 0 });
const { accountToken } = addUser(join(root, "srv"), "alice");
process.env.MEMHOLE_SYNC_SERVER = srv.url;

const machine = async (name: string) => {
  const h = join(root, name);
  mkdirSync(h, { recursive: true });
  const l = await SyncClient.login(srv.url, accountToken, name);
  tokenFile(join(h, "sync.token")).write(l.token);
  writeUserConfig({ sync: { machine: l.machine, vault: l.vault, index: join(h, "memory.db") } }, h);
  return { h, id: l.machine, be: makeBackend(join(h, "memory.db")) };
};
type M = Awaited<ReturnType<typeof machine>>;
const turn = (hash: string) =>
  ({ source: "transcript", project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/x/${hash}`, text: `text of ${hash}`, hash, kind: "conversation", agent: "claude", tool: null, key: `k-${hash}` });
const idOf = (m: M, hash: string) => (m.be as any).db.prepare("SELECT id FROM docs WHERE hash = ?").pluck().get(hash) as number;
const mark = (m: M, verb: "hide" | "unhide" | "private" | "unprivate", hash: string) => {
  process.env.MEMHOLE_HOME = m.h;
  return applyMark(m.be, { verb, ids: [idOf(m, hash)], session: false });
};
const sync = (m: M) => syncStep(m.be, quiet, m.h);
const rulesOf = (m: M) => readRules(m.h)!;

const lone = makeBackend(join(root, "lone.db"));
lone.writeRows([turn("l1")], [[]], [], {});
mkdirSync(join(root, "lone"), { recursive: true });
applyMark(lone, { verb: "hide", ids: [(lone as any).db.prepare("SELECT id FROM docs").pluck().get()], session: false });
ok(readRules()!.hidden.includes("l1") && lone.outboxWaiting().rule === undefined, "a mark on a machine that does not sync changes its lists and queues nothing");
lone.close();

const A = await machine("laptop");
const B = await machine("desktop");
await sync(A);
await sync(B);
A.be.writeRows([turn("t1"), turn("t2")], [[], []], [], { queue: true });
await sync(A);
await sync(B);

mark(A, "hide", "t1");
ok(A.be.outboxWaiting().rule === 1 && rulesOf(A).hidden.includes("t1"), "a hide on a machine that syncs is saved here and queued as a rule");
await sync(A);
await sync(B);
const at = readUserConfig(B.h).syncRulesAt;
ok(rulesOf(B).hidden.includes("t1") && typeof at === "number" && B.be.syncMeta("sync_rules_at") === String(at), "the hide reaches the other machine, which records the last rule it applied");

mark(B, "private", "t2");
await sync(B);
mark(B, "unprivate", "t2");
await sync(B);
mark(A, "private", "t2");
await sync(A);
const aPrivate = rulesOf(A).private.turns.includes("t2");
await sync(B);
ok(aPrivate && rulesOf(B).private.turns.includes("t2"), "the newest mark wins on both machines: the one that marked last pushes before it pulls");

writeUserConfig({ hidden: undefined, private: undefined, syncRulesAt: undefined }, B.h);
await sync(B);
ok(rulesOf(B).hidden.includes("t1") && rulesOf(B).private.turns.includes("t2"), "a config.json that lost its lists gets every rule back from the log");

mark(B, "unprivate", "t2");
await sync(B);
mark(A, "private", "t2");
await sync(A);
await sync(B);
ok(rulesOf(A).private.turns.includes("t2") && rulesOf(B).private.turns.includes("t2"), "a mark this machine already holds still travels, so the newest mark wins");

mark(B, "unprivate", "t2");
await sync(B);
await pushOutbox(A.be, new SyncClient(srv.url, tokenFile(join(A.h, "sync.token"))), readUserConfig(A.h).sync.vault, Date.now() + 30_000);
mark(A, "private", "t2");
await pullLog(A.be, new SyncClient(srv.url, tokenFile(join(A.h, "sync.token"))), readUserConfig(A.h).sync.vault, A.id, Date.now() + 30_000, A.h);
ok(rulesOf(A).private.turns.includes("t2"), "a mark made between a sync's push and its pull stays: its stamp is newer than the rule pulled");
await sync(A);

const cHome = join(root, "fresh");
mkdirSync(cHome);
const cBe = makeBackend(join(cHome, "memory.db"));
cBe.writeRows([turn("p1")], [[]], [], {});
const C = { h: cHome, id: "", be: cBe };
mark(C, "private", "p1");
const cl = await SyncClient.login(srv.url, accountToken, "fresh");
tokenFile(join(cHome, "sync.token")).write(cl.token);
writeUserConfig({ sync: { machine: cl.machine, vault: cl.vault, index: join(cHome, "memory.db") } }, cHome);
await sync(C);
await sync(B);
ok(rulesOf(B).private.turns.includes("p1"), "a mark made before login reaches the other machines with the first sync");
cBe.close();

const secret = join(root, "secret-project");
const secretKey = projectKey(resolve(secret));
process.env.MEMHOLE_HOME = A.h;
applyMark(A.be, { verb: "private", ids: [], session: false, folder: secret });
await sync(A);
await sync(B);
B.be.writeRows([{ ...turn("s1"), project: secretKey }], [[]], [], {});
const sId = idOf(B, "s1");
const hiddenOnB = makeGate(B.be, rulesOf(B), false).visible([sId]).size === 0;
ok(rulesOf(B).private.projects.includes(secretKey) && hiddenOnB && makeGate(B.be, rulesOf(B), true).visible([sId]).size === 1,
  "a folder made private on one machine hides its project on another, outside private mode");
ok(privateMode(rulesOf(B), false, secret) && !privateMode(rulesOf(B), false, join(root, "elsewhere")), "a session inside that folder on the other machine runs in private mode");

const byHand = join(root, "by-hand");
writeUserConfig({ private: { ...rulesOf(A).private, folders: [...rulesOf(A).private.folders, byHand] } }, A.h);
await sync(A);
await sync(B);
mark(B, "hide", "t1");
ok(rulesOf(B).private.projects.includes(projectKey(resolve(byHand))) && rulesOf(B).private.projects.includes(secretKey),
  "a folder made private by hand travels too, and a later mark on the other machine keeps the keys it holds");

writeUserConfig({ private: { ...rulesOf(A).private, projects: rulesOf(A).private.projects.filter((k) => k !== secretKey) } }, A.h);
process.env.MEMHOLE_HOME = A.h;
applyMark(A.be, { verb: "private", ids: [], session: false, folder: secret });
ok(rulesOf(A).private.projects.includes(secretKey), "marking a folder private again restores its key when only the key was missing");

applyMark(A.be, { verb: "unprivate", ids: [], session: false, folder: secret });
const goneOnA = !rulesOf(A).private.projects.includes(secretKey);
await sync(A);
await sync(B);
ok(goneOnA && !rulesOf(B).private.projects.includes(secretKey) && makeGate(B.be, rulesOf(B), false).visible([sId]).size === 1,
  "unprivate shows the folder's project again here at once, and on the other machine after a sync");

const dHome = join(root, "cli");
mkdirSync(dHome);
const dBe = makeBackend(join(dHome, "memory.db"));
dBe.writeRows([turn("d1")], [[]], [], {});
dBe.setSyncMeta("sync_machine", "some-machine");
const dId = (dBe as any).db.prepare("SELECT id FROM docs WHERE hash = 'd1'").pluck().get();
dBe.close();
const viaCli = spawnSync(process.execPath, [join(import.meta.dirname, "..", "dist", "memhole.mjs"), "private", String(dId)],
  { env: { ...process.env, MEMHOLE_HOME: dHome }, encoding: "utf8" });
const dAfter = makeBackend(join(dHome, "memory.db"));
ok(viaCli.status === 0 && dAfter.outboxWaiting().rule === 1, `memsearch private on an index that syncs queues the rule (${(viaCli.stderr || "").trim().slice(0, 100)})`);
dAfter.close();

const holdLock = (lock: string) => {
  const child = spawn(process.execPath, ["-e", `const D = require("better-sqlite3"); const d = new D(${JSON.stringify(lock)}); d.exec("BEGIN IMMEDIATE"); console.log("held"); setTimeout(() => {}, 20000);`],
    { cwd: join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "inherit"] });
  return new Promise<typeof child>((done) => child.stdout.on("data", (d) => { if (String(d).includes("held")) done(child); }));
};
const lockFile = configPath(A.h) + ".lock";
const holder = await holdLock(lockFile);
const t0 = Date.now();
let waited = "";
try { writeUserConfig({ probe: 1 }, A.h); } catch (e) { waited = (e as Error).message; }
ok(waited.includes("another mem is changing") && Date.now() - t0 >= 4500, `a settings write waits for a live writer and then says so (${Date.now() - t0} ms)`);
holder.kill();
await new Promise((done) => holder.once("exit", done));
const t1 = Date.now();
let ran = false;
withConfigLock(() => { ran = true; }, A.h);
ok(ran && Date.now() - t1 < 1000, "a writer that was killed holds nothing: the next one goes at once");

const orderHome = join(root, "order");
mkdirSync(orderHome);
type Change = Parameters<typeof applyRules>[0][number];
const onX: Change[] = [
  { list: "private.turns", action: "add", value: "x", stamp: [100, 0, "m-a"] },
  { list: "private.turns", action: "remove", value: "x", stamp: [200, 0, "m-b"] },
  { list: "private.turns", action: "add", value: "x", stamp: [200, 1, "m-a"] },
  { list: "private.turns", action: "remove", value: "x", stamp: [150, 7, "m-c"] },
];
const onY: Change[] = [
  { list: "hidden", action: "remove", value: "y", stamp: [300, 0, "m-a"] },
  { list: "hidden", action: "add", value: "y", stamp: [300, 0, "m-b"] },
];
const orders = <T,>(xs: T[]): T[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest])));
const ends = new Set<string>();
for (const order of [...orders(onX), ...orders(onY)]) {
  writeUserConfig({ hidden: undefined, private: undefined, syncClocks: undefined, syncRulesAt: undefined }, orderHome);
  applyRules(order, 1, orderHome);
  const r = readRules(orderHome)!;
  ends.add(order[0].value === "x" ? `x:${r.private.turns.includes("x")}` : `y:${r.hidden.includes("y")}`);
}
ok([...ends].sort().join() === "x:true,y:true", `marks applied in every order end at the newest stamp (${[...ends].sort().join(", ")})`);

const ahead = Date.now() + 3_600_000;
writeUserConfig({ syncClocks: { hidden: { t1: [ahead, 4, "m-fast"] } } }, A.h);
mark(A, "unhide", "t1");
const aStamp = readUserConfig(A.h).syncClocks.hidden.t1;
ok(aStamp[0] === ahead && aStamp[1] === 5 && aStamp[2] === A.id, `a mark made after seeing a stamp from a clock that runs ahead orders after it (${JSON.stringify(aStamp)})`);

const data2 = join(root, "srv-restore");
let srv2 = await serve({ data: data2, port: 0 });
const account2 = addUser(data2, "restorer").accountToken;
const machine2 = async (name: string) => {
  const h = join(root, name);
  mkdirSync(h, { recursive: true });
  const l = await SyncClient.login(srv2.url, account2, name);
  tokenFile(join(h, "sync.token")).write(l.token);
  writeUserConfig({ sync: { machine: l.machine, vault: l.vault, index: join(h, "memory.db") } }, h);
  return { h, id: l.machine, vault: l.vault, be: makeBackend(join(h, "memory.db")) };
};
process.env.MEMHOLE_SYNC_SERVER = srv2.url;
const X = await machine2("restore-x"), Y = await machine2("restore-y");
await sync(X);
await sync(Y);
X.be.writeRows([turn("r1")], [[]], [], { queue: true });
await sync(X);
await sync(Y);
mark(X, "private", "r1");
await sync(X);
await sync(Y);
await backup(data2, join(root, "srv-backup"));
mark(Y, "unprivate", "r1");
await sync(Y);
await new Promise((r) => setTimeout(r, 5));
mark(X, "private", "r1");
await sync(X);
srv2.close();
const vaultFile = `${X.vault}.db`;
for (const f of [`${vaultFile}-wal`, `${vaultFile}-shm`]) rmSync(join(data2, "vaults", f), { force: true });
copyFileSync(join(root, "srv-backup", "vaults", vaultFile), join(data2, "vaults", vaultFile));
srv2 = await serve({ data: data2, port: 0 });
process.env.MEMHOLE_SYNC_SERVER = srv2.url;
await sync(X);
await sync(Y);
await sync(X);
ok(rulesOf(X).private.turns.includes("r1") && rulesOf(Y).private.turns.includes("r1"),
  "after a restore the older unprivate is resent last in the log, and the newer private still wins on both machines");
srv2.close();
for (const f of ["accounts.db-wal", "accounts.db-shm"]) rmSync(join(data2, f), { force: true });
copyFileSync(join(root, "srv-backup", "accounts.db"), join(data2, "accounts.db"));
srv2 = await serve({ data: data2, port: 0 });
process.env.MEMHOLE_SYNC_SERVER = srv2.url;
const told = (await sync(X))?.error ?? "";
const again = await SyncClient.login(srv2.url, account2, "restore-x", X.id);
tokenFile(join(X.h, "sync.token")).write(again.token);
const resumed = await sync(X);
ok(/run memhole sync login/.test(told) && again.machine === X.id && !resumed?.error,
  `with the accounts file restored too, a machine is told to log in again, and then syncs (${told.slice(0, 90)})`);
X.be.close();
Y.be.close();
srv2.close();

const qHome = join(root, "queue-all");
mkdirSync(qHome);
const qBe = makeBackend(join(qHome, "memory.db"));
qBe.setSyncMeta("sync_machine", "m-q");
writeUserConfig({ hidden: ["kept"], syncClocks: { hidden: { kept: [111, 2, "m-q"], dropped: [222, 0, "m-z"] } } }, qHome);
queueAllMarks(qBe, qHome);
const queued = ((qBe as any).db.prepare("SELECT body FROM sync_out WHERE op = 'rule' ORDER BY seq").pluck().all() as string[]).map((b) => JSON.parse(b));
qBe.close();
ok(JSON.stringify(queued.map((b) => [b.value, b.action, b.hlc])) === JSON.stringify([["kept", "add", [111, 2]], ["dropped", "remove", [222, 0]]]),
  `taking the id queues each mark and unmark with the stamp it was made with (${JSON.stringify(queued.map((b) => [b.value, b.action, b.hlc]))})`);

const fHome = join(root, "folder-by-hand");
mkdirSync(fHome);
const fBe = makeBackend(join(fHome, "memory.db"));
fBe.setSyncMeta("sync_machine", "m-f");
const handFolder = join(root, "hand-folder");
const handKey = projectKey(resolve(handFolder));
writeUserConfig({ private: { folders: [handFolder] } }, fHome);
queueFolderKeys(fBe, fHome);
queueAllMarks(fBe, fHome);
const fRules = ((fBe as any).db.prepare("SELECT body FROM sync_out WHERE op = 'rule' ORDER BY seq").pluck().all() as string[]).map((b) => JSON.parse(b));
const fStamp = readUserConfig(fHome).syncClocks?.["private.projects"]?.[handKey];
fBe.close();
ok(readRules(fHome)!.private.projects.includes(handKey) && fRules.length === 2 && fStamp?.[0] > 0 &&
  fRules.every((b) => b.value === handKey && b.action === "add" && b.hlc[0] === fStamp[0] && b.hlc[1] === fStamp[1]),
  `a folder made private by hand is listed with its stamp, and a resend of every mark keeps it (${JSON.stringify(fRules.map((b) => [b.action, b.hlc]))})`);

const rHome = join(root, "re-mark");
mkdirSync(rHome);
const rBe = makeBackend(join(rHome, "memory.db"));
rBe.writeRows([turn("rm1")], [[]], [], {});
rBe.setSyncMeta("sync_machine", "m-r");
const R = { h: rHome, id: "m-r", be: rBe };
mark(R, "private", "rm1");
mark(R, "private", "rm1");
const rSent = JSON.parse((rBe as any).db.prepare("SELECT body FROM sync_out WHERE op = 'rule' ORDER BY seq DESC LIMIT 1").pluck().get()).hlc;
const rKept = readUserConfig(rHome).syncClocks["private.turns"].rm1;
rBe.close();
ok(rSent[0] === rKept[0] && rSent[1] === rKept[1], `a mark on a value already marked saves the stamp its rule carries (${JSON.stringify(rSent)}, ${JSON.stringify(rKept)})`);

const dueHome = join(root, "due");
mkdirSync(dueHome);
const dueDb = join(dueHome, "memory.db");
const dueBe = makeBackend(dueDb);
writeFileSync(join(dueHome, "sync.token"), "msm_unused\n");
writeFileSync(configPath(dueHome), "{ not json");
dueBe.adoptMachine(null, "m-due");
let dueErr = "";
try { queueMarksDue(dueBe, dueHome); } catch (e) { dueErr = (e as Error).message; }
writeFileSync(configPath(dueHome), JSON.stringify({ sync: { machine: "m-due", vault: "v-due", index: dueDb }, hidden: ["h1"] }));
await adoptStep(dueBe, quiet, dueHome);
const paid = dueBe.outboxWaiting().rule;
await adoptStep(dueBe, quiet, dueHome);
const paidTwice = dueBe.outboxWaiting().rule;
dueBe.close();
ok(dueErr.includes("does not parse") && paid === 1 && paidTwice === 1,
  `an index that took its id queues its marks once, at the next sweep when the first try failed (${paid}, ${paidTwice}; ${dueErr.slice(0, 50)})`);

const clockData = join(root, "srv-clock");
const clockSrv = spawn(process.execPath, [join(import.meta.dirname, "..", "dist", "memhole.mjs"), "sync", "serve", "--data", clockData, "--port", "0"],
  { env: { ...process.env, MEMHOLE_HOME: join(root, "srv-clock-home") }, stdio: ["ignore", "pipe", "inherit"] });
const clockUrl = await new Promise<string>((done, fail) => {
  let said = "";
  const late = setTimeout(() => fail(new Error(`the sync server did not start: ${said}`)), 60_000);
  clockSrv.stdout.on("data", (d) => { said += d; const m = said.match(/listening on (http:\/\/\S+)/); if (m) { clearTimeout(late); done(m[1]); } });
});
const clockAccount = addUser(clockData, "clock").accountToken;
process.env.MEMHOLE_SYNC_SERVER = clockUrl;
const onClock = async (name: string) => {
  const h = join(root, name);
  mkdirSync(h, { recursive: true });
  const l = await SyncClient.login(clockUrl, clockAccount, name);
  tokenFile(join(h, "sync.token")).write(l.token);
  writeUserConfig({ sync: { machine: l.machine, vault: l.vault, index: join(h, "memory.db") } }, h);
  return { h, id: l.machine, be: makeBackend(join(h, "memory.db")) };
};
const hourAhead = async <T,>(fn: () => T | Promise<T>): Promise<T> => {
  const real = Date.now;
  Date.now = () => real() + 3_600_000;
  try { return await fn(); } finally { Date.now = real; }
};
const F = await onClock("clock-fast"), S = await onClock("clock-right");
F.be.writeRows([turn("t9")], [[]], [], { queue: true });
await hourAhead(() => sync(F));
await sync(S);
await hourAhead(() => mark(F, "private", "t9"));
await hourAhead(() => sync(F));
const fastStamp = readUserConfig(F.h).syncClocks["private.turns"].t9;
for (const until = Date.now() + 5000; Date.now() <= fastStamp[0] && Date.now() < until;) await new Promise((r) => setTimeout(r, 20));
mark(S, "unprivate", "t9");
await sync(S);
await hourAhead(() => sync(F));
const fastOffset = Number(F.be.syncMeta("sync_clock_offset"));
ok(Math.abs(fastOffset + 3_600_000) < 5000 && Math.abs(fastStamp[0] - Date.now()) < 60_000 &&
  !rulesOf(F).private.turns.includes("t9") && !rulesOf(S).private.turns.includes("t9"),
  `a machine whose clock runs an hour ahead stamps its marks in the server's time, so a later unmark wins on both (offset ${fastOffset}, stamp ${fastStamp[0] - Date.now()} ms from now)`);
F.be.close();
S.be.close();
clockSrv.kill();
await new Promise((done) => clockSrv.once("exit", done));

A.be.close();
B.be.close();
srv.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
