import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-pull-"));
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "a.db");
const { makeBackend } = await import("../core/backend.ts");
const { embedBacklog } = await import("../core/ingest.ts");
const { addUser, serve } = await import("../server/main.ts");
const { SyncClient, tokenFile } = await import("../integrations/sync/client.ts");
const { pushOutbox } = await import("../integrations/sync/push.ts");
const { pullLog, replayRules, startRepull } = await import("../integrations/sync/pull.ts");
const { scrubWaiting } = await import("../core/remove.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const srv = await serve({ data: join(root, "srv"), port: 0 });
const { accountToken } = addUser(join(root, "srv"), "alice");
const machine = async (name: string, db: string) => {
  const login = await SyncClient.login(srv.url, accountToken, name);
  const tokens = tokenFile(join(root, `${name}.token`));
  tokens.write(login.token);
  const be = makeBackend(join(root, db));
  be.setSyncMeta("sync_machine", login.machine);
  return { id: login.machine, vault: login.vault, be, client: new SyncClient(srv.url, tokens) };
};
const A = await machine("laptop", "a.db");
const B = await machine("desktop", "b.db");
const soon = () => Date.now() + 30_000;
const row = (hash: string, source = "transcript", text = `text of ${hash}`) =>
  ({ source, project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/x/${hash}`, text, hash, kind: "conversation", agent: "claude", tool: null, key: `k-${hash}` });
const write = (m: typeof A, ...rows: ReturnType<typeof row>[]) => m.be.writeRows(rows, rows.map(() => []), [], { queue: true });
const q = (m: { be: unknown }, sql: string, ...a: unknown[]) => (m.be as any).db.prepare(sql).all(...a) as any[];
const idOf = (m: typeof A, hash: string) => q(m, "SELECT id FROM docs WHERE hash = ? AND machine IS NULL", hash)[0]?.id as number;
const sync = async (m: typeof A) => { await pushOutbox(m.be, m.client, m.vault, soon()); return pullLog(m.be, m.client, m.vault, m.id, soon()); };
const pick = async () => async (texts: string[]) => texts.map((t) => Array.from(fakeEmbed(t)));

write(A, row("c1"), row("t1"), row("n1", "memory"));
await sync(A);
const first = await sync(B);
const got = q(B, "SELECT hash, machine FROM docs ORDER BY hash");
ok(first.done && first.stored === 3 && got.map((r) => `${r.hash}:${r.machine === A.id}`).join() === "c1:true,n1:true,t1:true", "machine B stores A's turns and note, marked as A's");
ok(q(B, "SELECT COUNT(*) n FROM chunks")[0].n === 0 && B.be.backlogCount() === 3, "pulled rows land as text, waiting for the backlog pass");
const embedded = await embedBacklog(B.be, pick, () => {});
ok(embedded === 3 && B.be.backlogCount() === 0 && q(B, "SELECT COUNT(*) n FROM chunks")[0].n === 3 && q(B, "SELECT COUNT(*) n FROM vec")[0].n === 3,
  "the backlog pass gives each pulled row its passages and vectors");
const firstCursor = Number(B.be.syncMeta("sync_cursor"));
const afters: number[] = [];
const realPull = B.client.pull.bind(B.client);
B.client.pull = (vault, after, ops) => { afters.push(after); return realPull(vault, after, ops); };
const again = await sync(B);
B.client.pull = realPull;
ok(again.stored === 0 && firstCursor > 0 && afters[0] === firstCursor && B.be.syncMeta("sync_cursor") === String((await B.client.status(B.vault)).highest),
  "a second pull starts after the last record the first one read");

(B.be as any).db.prepare("INSERT INTO sync_tomb(hash, key) VALUES ('t3', NULL)").run();
write(A, row("t3"));
await sync(A);
await sync(B);
ok(q(B, "SELECT COUNT(*) n FROM docs WHERE hash = 't3'")[0].n === 0, "a turn this machine removed with rm is not stored again from another machine");

const E = { be: makeBackend(join(root, "e.db")) };
E.be.writeRows([row("e1"), { ...row("e2"), kind: "injected" }, row("e3")], [["e1 passage"], [], []], [Array.from(fakeEmbed("e1 passage"))], {});
const eid = (hash: string) => q(E, "SELECT id FROM docs WHERE hash = ?", hash)[0].id as number;
(E.be as any).db.prepare("INSERT INTO sync_backlog(id) VALUES (?), (?), (?), (999999)").run(eid("e1"), eid("e2"), eid("e3"));
E.be.purgeDocs([eid("e3")], "local");
ok(E.be.backlogCount() === 3, "deleting a waiting row takes it off the backlog");
await embedBacklog(E.be, pick, () => {});
ok(E.be.backlogCount() === 0 && q(E, "SELECT d.hash, COUNT(c.id) n FROM docs d LEFT JOIN chunks c ON c.doc_id = d.id GROUP BY d.id ORDER BY d.hash").map((r) => `${r.hash}:${r.n}`).join() === "e1:1,e2:0",
  "the backlog pass drops ids whose row is gone, is not a conversation row, or already has passages");

write(A, row("t2"));
await sync(A);
await sync(B);
A.be.purgeDocs([idOf(A, "t1"), idOf(A, "t2")], "rm");
const before = q(A, "SELECT hash FROM docs WHERE hash = 'n1'").length;
A.be.purgeDocs([idOf(A, "n1")], "replace");
write(A, row("n2", "memory"));
await sync(A);
await sync(B);
ok(q(B, "SELECT COUNT(*) n FROM docs WHERE hash IN ('t1', 't2')")[0].n === 0 && q(B, "SELECT key FROM sync_tomb WHERE hash = 't1'")[0]?.key === "k-t1",
  "A's rm deletes the turn on B and tombs it there");
ok(before === 1 && q(B, "SELECT hash FROM docs WHERE source = 'memory' ORDER BY hash").map((r) => r.hash).join() === "n2", "A's edited note replaces B's copy");

A.be.purgeDocs([idOf(A, "n2")], "replace");
write(A, row("n2", "memory"));
await sync(A);
const kept = q(B, "SELECT id FROM docs WHERE hash = 'n2'")[0]?.id;
const back = await sync(B);
ok(kept !== undefined && back.stored === 0 && q(B, "SELECT id FROM docs WHERE hash = 'n2'")[0]?.id === kept, "a note edited back to its old text reaches the other machine as nothing new");

A.be.purgeDocs([idOf(A, "n2")], "replace");
await sync(A);
A.be.writeRows([row("n2", "memory")], [[]], [], {});
A.be.setSyncMeta("sync_cursor", "0");
await pullLog(A.be, A.client, A.vault, A.id, soon());
ok(q(A, "SELECT COUNT(*) n FROM docs WHERE hash = 'n2' AND machine IS NULL")[0].n === 1, "a repull keeps a note whose own earlier replace it reads again");
A.be.resendKept();
const sentOf = (hash: string) => q(A, "SELECT sent FROM sync_out WHERE op = 'del' AND hash = ?", hash).map((r) => r.sent).join();
ok(sentOf("n2") === "1,1" && sentOf("n1") === "0" && sentOf("t1") === "0", "a reset sends no replace again for a note this machine holds again");

write(B, row("shared", "memory"));
write(A, row("shared", "memory"));
await sync(B); await sync(A); await sync(B);
ok(q(B, "SELECT COUNT(*) n FROM docs WHERE hash = 'shared'")[0].n === 2, "a note both machines hold at one path is kept once for each");

const rule = { v: 1, op: "rule", opid: "u-9", list: "hidden", action: "add", value: "zz", hlc: [1, 0] };
(B.be as any).db.prepare("INSERT INTO sync_out(opid, op, body) VALUES ('u-9', 'rule', ?)").run(JSON.stringify(rule));
await sync(B);
const sentBefore = q(B, "SELECT COUNT(*) n FROM sync_out WHERE sent = 1")[0].n;
B.be.setSyncMeta("sync_log_id", "a-log-from-before-a-restore");
const reset = await pullLog(B.be, B.client, B.vault, B.id, soon());
ok(reset.reset && B.be.syncMeta("sync_cursor") === "0" && sentBefore > 0 && q(B, "SELECT COUNT(*) n FROM sync_out WHERE sent = 1")[0].n === 0 && B.be.syncMeta("sync_reoffer_due") === "reset",
  "a changed log_id resets the cursor, queues the kept rules and deletes again, and asks for a re-offer");
B.be.setSyncMeta("sync_cursor", "999999");
ok((await pullLog(B.be, B.client, B.vault, B.id, soon())).reset && B.be.syncMeta("sync_cursor") === "0", "a log shorter than the cursor also resets it");
const whole = await pullLog(B.be, B.client, B.vault, B.id, soon());
ok(whole.done && whole.stored === 0, "pulling the whole log again from 0 stores nothing the index already holds");

write(A, row("t9"));
await sync(A);
const retired = await fetch(`${srv.url}/v1/vaults/${A.vault}/retire/${A.id}`, { method: "POST", headers: { authorization: `Bearer ${accountToken}` } });
await sync(B);
ok(retired.status === 200 && q(B, "SELECT COUNT(*) n FROM docs WHERE machine = ? AND source = 'memory'", A.id)[0].n === 0 && q(B, "SELECT COUNT(*) n FROM docs WHERE hash = 't9'")[0].n === 1,
  "retiring A removes A's notes on B and keeps A's turns");
const offered = (every: boolean) => B.be.ownOffers({ notes: false, tools: false }, every).map((o) => o.hash).sort().join();
ok(offered(false) === "shared" && offered(true) === "c1,shared,t9" && B.be.ownRows(["c1", "t9"]).length === 2,
  "after a restore, machine B can offer and send the turns of retired machine A");

const C = { ...B, be: makeBackend(join(root, "c.db")) };
C.be.setSyncMeta("sync_machine", B.id);
const rebuilt = await pullLog(C.be, C.client, C.vault, C.id, soon());
const rows = q(C, "SELECT hash, machine FROM docs ORDER BY hash").map((r) => `${r.hash}:${r.machine === null ? "own" : r.machine === A.id ? "A" : r.machine}`).join();
ok(rebuilt.done && rows === "c1:A,t3:A,t9:A" && q(C, "SELECT hash FROM sync_tomb ORDER BY hash").map((r) => r.hash).join() === "t1,t2",
  "a rebuilt index gets the other machine's turns as theirs and every tomb, and fetches none of its own notes");

const stuck = { deadline: 0, status: async () => ({ log_id: "x", highest: 9, versions: [1], machine: "m", machines: [] }), fetch: async () => ({ entries: [], more: false }),
  pull: async () => ({ entries: [{ seq: 1, machine: "z", at: "t", v: 1, op: "rule", opid: "o", list: "hidden", action: "add", value: "v", hlc: [1, 0] }, { seq: 2, machine: "z", at: "t", v: 2, op: "put" }], more: false, log_id: "x", highest: 9 }) };
const D = makeBackend(join(root, "d.db"));
const stop = await pullLog(D, stuck as any, "v", "me", soon());
ok(!!stop.stopped && D.syncMeta("sync_cursor") === "1", "a record of a version this mem cannot read stops the pull, with the cursor before it");

const unclocked = { deadline: 0, status: async () => ({ log_id: "u", highest: 9, versions: [1], machine: "m", machines: [] }), fetch: async () => ({ entries: [], more: false }),
  pull: async () => ({ entries: [{ seq: 1, machine: "z", at: "t", v: 1, op: "rule", opid: "o1", list: "hidden", action: "add", value: "v1", hlc: [1, 0] },
    { seq: 2, machine: "z", at: "t", v: 1, op: "rule", opid: "o2", list: "hidden", action: "add", value: "v2" }], more: false, log_id: "u", highest: 9 }) };
const clockless = makeBackend(join(root, "clockless.db"));
const noClock = await pullLog(clockless, unclocked as any, "v", "me", soon());
ok(/^record 2 cannot be read: .*hlc/.test(noClock.stopped ?? "") && clockless.syncMeta("sync_cursor") === "1",
  `a mark without its clock stops the pull, with the cursor before it (${noClock.stopped})`);
ok(await replayRules(clockless, unclocked as any, "v", soon()) === 1, "a replay of the rules leaves out a mark without its clock and applies the rest");
clockless.close();

let served = 0;
const realNow = Date.now;
const endless = { deadline: 0, status: async () => ({ log_id: "y", highest: 1e9, versions: [1], machine: "m", machines: [] }), fetch: async () => ({ entries: [], more: false }),
  pull: async (_vault: string, after: number) => {
    served++;
    if (served === 3) Date.now = () => realNow() + 120_000;
    return { entries: [{ seq: after + 1, machine: "z", at: "t", v: 1, op: "rule", opid: `o${after}`, list: "hidden", action: "add", value: "v", hlc: [1, 0] }], more: true, log_id: "y", highest: 1e9 };
  } };
const F = makeBackend(join(root, "f.db"));
let timed;
try { timed = await pullLog(F, endless as any, "v", "me", realNow() + 60_000); } finally { Date.now = realNow; }
ok(!timed.done && served === 3 && F.syncMeta("sync_cursor") === "3",
  `a pull stops at its deadline between pages, with the cursor after the last page it stored (served ${served}, cursor ${F.syncMeta("sync_cursor")})`);

D.applyPulled([{ op: "put", hash: "x", key: null, machine: "z", row: { ...row("x", "memory") } }, { op: "put", hash: "y", key: null, machine: "z", row: { ...row("y") } }], 2);
ok(!D.holdsOwn("x") && D.holdsOwn("y"), "another machine's copy of a note is not this machine's own; its turn counts for every machine");

write(B, row("dup", "memory"));
await pushOutbox(B.be, B.client, B.vault, soon());
const G = await machine("big", "g.db");
const many = [...Array.from({ length: 5001 }, (_, i) => row(`big${i}`)), row("dup", "memory")];
G.be.writeRows(many, many.map(() => []), [], { queue: true });
await pushOutbox(G.be, G.client, G.vault, soon());
const H = { ...G, be: makeBackend(join(root, "h.db")) };
const big = await pullLog(H.be, H.client, H.vault, H.id, soon());
ok(big.done && q(H, "SELECT COUNT(*) n FROM docs WHERE machine IS NULL AND hash LIKE 'big%'")[0].n === 5001, "a rebuilt index fetches more of its own rows than one fetch may ask for");
ok(q(H, "SELECT COUNT(*) n FROM docs WHERE hash = 'dup' AND machine IS NULL")[0].n === 0, "a rebuilt index fetches no note of its own, though another machine holds a copy");

const R = await machine("repuller", "r.db");
const S = await machine("sender", "s.db");
write(S, row("sn", "memory"), row("st"));
write(R, row("rt"));
await sync(S);
await sync(R);
const held = q(R, "SELECT hash FROM docs WHERE hash IN ('sn', 'st', 'rt') ORDER BY hash").map((r) => r.hash).join();
R.be.purgeDocs(q(R, "SELECT id FROM docs WHERE hash IN ('sn', 'st', 'rt')").map((r) => r.id), "local");
startRepull(R.be);
const repulled = await pullLog(R.be, R.client, R.vault, R.id, soon());
const restored = q(R, "SELECT hash, machine FROM docs WHERE hash IN ('sn', 'st', 'rt') ORDER BY hash").map((r) => `${r.hash}:${r.machine === S.id ? "S" : r.machine}`).join();
ok(held === "rt,sn,st" && repulled.done && restored === "sn:S", `a repull gives back another machine's note and no turn an older rm removed (${restored})`);
ok(R.be.syncMeta("sync_repull_until") === null && R.be.syncMeta("sync_cursor") === String((await R.client.status(R.vault)).highest), "a finished repull ends where the log ends");

const RM1 = "11111111-2222-4333-8444-555555555551", NK1 = "11111111-2222-4333-8444-555555555552";
const rHome = mkdtempSync(join(tmpdir(), "ms-pull-home-"));
const rProjects = join(rHome, "projects");
mkdirSync(join(rProjects, "p"), { recursive: true });
const heldFile = join(rProjects, "p", "S7.jsonl").replace(/\\/g, "/");
const line = (uuid: string, content: string) => JSON.stringify({ type: "user", uuid, sessionId: "S7", message: { role: "user", content } });
writeFileSync(heldFile, [line(RM1, "a turn S removes"), line(NK1, "a turn S stored before keys"), line("u-3", "a turn nobody removed")].join("\n") + "\n");
write(S, { ...row("rm1"), key: RM1 }, { ...row("nk1"), key: null as unknown as string }, { ...row("bad1"), key: "message" }, { ...row("bad2"), key: "not a key" });
write(R, { ...row("nk1"), key: NK1 });
await sync(S);
await sync(R);
const rmRow = q(R, "SELECT id FROM docs WHERE hash = 'rm1'")[0].id;
writeFileSync(join(rHome, "recall.jsonl"), JSON.stringify({ kind: "fire", fire: "f1", at: "t", session: "s", top: rmRow, fill: 0, match: { top: 0, fill: 0, next: 0, session: "" }, score: 1, topCos: 1, fillCos: 1, situation: [], sessions: 0, block: "a turn S removes" }) + "\n");
const verdict = { verdict: "dismissed", at: "2026-11-01T00:00:00.000Z" };
writeFileSync(join(rHome, "repeats.json"), JSON.stringify({ v: 1, marks: { rm1: verdict, elsewhere: verdict } }));
S.be.purgeDocs(q(S, "SELECT id FROM docs WHERE hash IN ('rm1', 'nk1', 'bad1', 'bad2')").map((r) => r.id), "rm");
await sync(S);
await pullLog(R.be, R.client, R.vault, R.id, soon(), rHome);
const recallLeft = existsSync(join(rHome, "recall.jsonl"));
ok(Object.keys(JSON.parse(readFileSync(join(rHome, "repeats.json"), "utf8")).marks).join() === "elsewhere", "a turn another machine removed leaves no verdict under its hash, and no other verdict goes");
const searchFor = (be: typeof R.be, key: string) => be.scrubsWaiting().filter((s) => s.key === key).map((s) => s.file.replace(/\\/g, "/")).sort();
const waits = (key: string, ...files: string[]) => JSON.stringify(searchFor(R.be, key)) === JSON.stringify(files.sort());
ok(waits(RM1, "") && waits(NK1, "") && waits("message", "") && waits("not a key", "") && q(R, "SELECT 1 FROM docs WHERE hash IN ('rm1', 'nk1', 'bad1', 'bad2')").length === 0 && !recallLeft,
  "a turn another machine removed with rm leaves this index, the old recall log is deleted, and the turn waits to be searched for under the record's key or its row's own");
const sWaits = S.be.scrubsWaiting().filter((s) => [RM1, NK1, "message", "not a key"].includes(s.key));
ok(sWaits.length === 0, `the machine that ran the rm does not search its files again for its own deletes (${sWaits.map((s) => s.key).join()})`);
const S2 = makeBackend(join(root, "s-restored.db"));
S2.setSyncMeta("sync_machine", S.id);
await pullLog(S2, S.client, S.vault, S.id, soon(), root);
ok(JSON.stringify(searchFor(S2, RM1)) === JSON.stringify([""]), "an index with no tomb for its own machine's rm searches its files for the turn");
S2.close();

await scrubWaiting(R.be, join(rHome, "unplugged"), Date.now() + 120_000);
ok(waits(RM1, "") && waits(NK1, "") && waits("message", "") && waits("not a key"), "a missing folder keeps the keys waiting, and a key no line could have leaves unsearched");
symlinkSync(join(rHome, "nowhere"), join(rProjects, "broken"), "junction");
const broken = join(rProjects, "broken").replace(/\\/g, "/");
await scrubWaiting(R.be, rProjects, Date.now());
ok(waits(RM1, "", broken, heldFile) && waits(NK1, "", broken, heldFile) && !searchFor(R.be, "message").includes(""),
  `a file still being written keeps the search going for the turns it holds, not for a word it merely contains, and a place that cannot be read waits as itself (${searchFor(R.be, RM1)})`);
const forkFile = join(rProjects, "p", "S9.jsonl").replace(/\\/g, "/");
writeFileSync(forkFile, line(RM1, "a turn S removes") + "\n");
mkdirSync(join(rHome, "nowhere"));
const backFile = join(rHome, "nowhere", "S12.jsonl");
writeFileSync(backFile, line(RM1, "a turn S removes") + "\n");
await scrubWaiting(R.be, rProjects, Date.now() + 120_000);
const scrubbedText = readFileSync(heldFile, "utf8");
ok(R.be.scrubsWaiting().length === 0 && scrubbedText.split("[removed]").length === 3 && !/S removes|before keys/.test(scrubbedText) && scrubbedText.includes("a turn nobody removed")
  && scrubbedText.split("\n").filter(Boolean).every((l) => JSON.parse(l).message?.role === "user")
  && !readFileSync(forkFile, "utf8").includes("S removes") && !readFileSync(backFile, "utf8").includes("S removes"),
  "once quiet, both turns leave the session file, the copy made meanwhile and the folder that came back, and the key \"message\" empties no line");
const old = new Date(Date.now() - 3_600_000);
utimesSync(heldFile, old, old);
const stamped = statSync(heldFile).mtimeMs;
R.be.scrubsFound([], [{ key: RM1, file: heldFile }]);
const copyAt = `${heldFile}.${process.pid}.rm-tmp`;
mkdirSync(copyAt);
await scrubWaiting(R.be, rProjects, Date.now());
rmSync(copyAt, { recursive: true });
ok(statSync(heldFile).mtimeMs === stamped && R.be.scrubsWaiting().length === 0, "a file with nothing left to scrub is only read, not written or copied");
rmSync(rHome, { recursive: true, force: true });

const deny = (dir: string, what: "list" | "check"): (() => void) | null => {
  let undo: () => void;
  if (process.platform === "win32") {
    if (what === "check") return null;
    const who = execFileSync("whoami", { encoding: "utf8" }).trim();
    execFileSync("icacls", [dir, "/deny", `${who}:(RD)`]);
    undo = () => { execFileSync("icacls", [dir, "/remove:d", who]); };
  } else {
    const mode = statSync(dir).mode & 0o777;
    chmodSync(dir, what === "list" ? 0o300 : 0o600);
    undo = () => chmodSync(dir, mode);
  }
  const refused = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
  if (refused(what === "list" ? () => readdirSync(dir) : () => statSync(join(dir, readdirSync(dir)[0])))) return undo;
  undo();
  return null;
};
const pHome = mkdtempSync(join(tmpdir(), "ms-pull-places-"));
const pProjects = join(pHome, "projects");
const K3 = "11111111-2222-4333-8444-555555555553", K4 = "11111111-2222-4333-8444-555555555554", K5 = "11111111-2222-4333-8444-555555555555";
const slash = (p: string) => p.replace(/\\/g, "/");

const lockedDir = join(pProjects, "locked");
mkdirSync(lockedDir, { recursive: true });
const lockedFile = join(lockedDir, "S13.jsonl");
writeFileSync(lockedFile, line(K3, "a turn in a folder that cannot be listed") + "\n");
utimesSync(lockedFile, old, old);
R.be.recordRemoval([], [{ key: K3, file: lockedDir }]);
const unlist = deny(lockedDir, "list");
if (!unlist) console.log("skip  a folder that cannot be listed: this user cannot be refused here");
else {
  await scrubWaiting(R.be, pProjects, Date.now() + 120_000);
  const stays = JSON.stringify(searchFor(R.be, K3)) === JSON.stringify([slash(lockedDir)]);
  unlist();
  await scrubWaiting(R.be, pProjects, Date.now() + 120_000);
  ok(stays && searchFor(R.be, K3).length === 0 && !readFileSync(lockedFile, "utf8").includes("cannot be listed"),
    "a folder that cannot be listed waits as itself, and once it can be, the turn in it is scrubbed in that same sweep");
}

const drive = join(pHome, "drive"), linked = join(pProjects, "linked");
symlinkSync(drive, linked, "junction");
R.be.recordRemoval([], [{ key: K4, file: "" }]);
await scrubWaiting(R.be, pProjects, Date.now() + 120_000);
const onLink = JSON.stringify(searchFor(R.be, K4)) === JSON.stringify([slash(linked)]);
mkdirSync(drive);
writeFileSync(join(drive, "F.jsonl"), line(K4, "a turn on a drive that came back") + "\n");
await scrubWaiting(R.be, pProjects, Date.now());
writeFileSync(join(drive, "F2.jsonl"), line(K4, "a turn on a drive that came back") + "\n");
await scrubWaiting(R.be, pProjects, Date.now() + 120_000);
ok(onLink && searchFor(R.be, K4).length === 0 && ["F.jsonl", "F2.jsonl"].every((f) => !readFileSync(join(drive, f), "utf8").includes("came back")),
  `a folder that comes back with a running file keeps its search going, so a copy resumed beside it is scrubbed too (${onLink})`);

const noCheck = join(pProjects, "nocheck");
mkdirSync(noCheck);
const checkFile = join(noCheck, "S14.jsonl");
writeFileSync(checkFile, line(K5, "a turn in a folder that refuses checks") + "\n");
utimesSync(checkFile, old, old);
R.be.recordRemoval([], [{ key: K5, file: checkFile }]);
const uncheck = deny(noCheck, "check");
if (!uncheck) console.log("skip  a file that cannot be checked: this user cannot be refused here");
else {
  await scrubWaiting(R.be, pProjects, Date.now() + 120_000);
  const kept = searchFor(R.be, K5).length === 1;
  uncheck();
  await scrubWaiting(R.be, pProjects, Date.now() + 120_000);
  ok(kept && searchFor(R.be, K5).length === 0 && !readFileSync(checkFile, "utf8").includes("refuses checks"),
    "a file that cannot be checked waits instead of counting as gone, and is scrubbed once it can be");
}
rmSync(pHome, { recursive: true, force: true });

for (const m of [A.be, B.be, C.be, D, E.be, F, G.be, H.be, R.be, S.be]) m.close();
srv.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
