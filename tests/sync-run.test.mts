import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-run-"));
const home = (name: string) => { const h = join(root, name); mkdirSync(h, { recursive: true }); return h; };
const W = home("work");
mkdirSync(join(root, "claude", "projects"), { recursive: true });
process.env.MEMHOLE_HOME = W;
process.env.CLAUDE_HOME = join(root, "claude");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.EMBED_BACKEND = "onnx";
delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;

const { makeBackend } = await import("../core/backend.ts");
const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { writeUserConfig } = await import("../core/user-config.mjs");
const { addUser, backup, serve } = await import("../server/main.ts");
const { SyncClient, tokenFile } = await import("../integrations/sync/client.ts");
const { pullLog } = await import("../integrations/sync/pull.ts");
const { adoptStep, syncStep } = await import("../integrations/sync/run.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const quiet = () => {};
const data = join(root, "srv");
let srv = await serve({ data, port: 0, rmPerDay: 1 });
const { accountToken, vault } = addUser(data, "alice");
process.env.MEMHOLE_SYNC_SERVER = srv.url;

const login = async (name: string, h: string, previous: string | null = null) => {
  const l = await SyncClient.login(srv.url, accountToken, name, previous);
  tokenFile(join(h, "sync.token")).write(l.token);
  writeUserConfig({ sync: { machine: l.machine, vault: l.vault, index: join(h, "memory.db") } }, h);
  return l;
};
const machine = async (name: string) => {
  const h = home(name);
  const l = await login(name, h);
  return { h, id: l.machine, vault: l.vault, be: makeBackend(join(h, "memory.db")) };
};
const row = (hash: string, source = "transcript") =>
  ({ source, project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/x/${hash}`, text: `text of ${hash}`, hash, kind: "conversation", agent: "claude", tool: null, key: `k-${hash}` });
const write = (m: { be: ReturnType<typeof makeBackend> }, hash: string, source?: string) => m.be.writeRows([row(hash, source)], [[]], [], { queue: true });
const q = (m: { be: unknown }, sql: string, ...a: unknown[]) => (m.be as any).db.prepare(sql).all(...a) as any[];
const rule = (m: { be: unknown }, opid: string, action: "add" | "remove") =>
  (m.be as any).db.prepare("INSERT INTO sync_out(opid, op, body) VALUES (?, 'rule', ?)").run(opid, JSON.stringify({ v: 1, op: "rule", opid, list: "hidden", action, value: "x", hlc: [1, 0] }));

const lone = { h: home("lone"), be: makeBackend(join(root, "lone", "memory.db")) };
ok(await syncStep(lone.be, quiet, lone.h) === null && lone.be.syncMeta("sync_machine") === null, "a machine that never logged in does not sync");

const A = await machine("laptop");
const B = await machine("desktop");
delete process.env.MEMHOLE_SYNC_SERVER; delete process.env.MEMORY_SYNC_SERVER;
ok(await syncStep(A.be, quiet, A.h) === null, "a logged-in machine with no sync server set does not sync");
process.env.MEMHOLE_SYNC_SERVER = srv.url;

write(A, "a1");
write(A, "nA", "memory");
const first = await syncStep(A.be, quiet, A.h);
ok(first?.pushed === 2 && A.be.syncMeta("sync_machine") === A.id && !!A.be.syncMeta("sync_reoffer_at"), "a first sync takes this machine's id and sends the rows stored before it");
const got = await syncStep(B.be, quiet, B.h);
ok(got?.pulled === 2 && B.be.hasHash("a1") && JSON.parse(B.be.syncMeta("sync_status")!).pulled === 2, "the next machine's sync stores the rows and saves what it did");

const bench = makeBackend(join(B.h, "bench.db"));
const told: string[] = [];
ok(await syncStep(bench, (s) => told.push(s), B.h) === null && told.length === 1 && bench.syncMeta("sync_machine") === null && !bench.hasHash("a1"),
  "another index on the same machine, such as a bench copy, does not sync and says why");
bench.close();

const workId = (await login("work", W)).machine;
let lockHeld = false;
const swept = await runIngest({ encoder: fakeEncoder, log: quiet, before: adoptStep, after: async (b, log) => { lockHeld = existsSync(getConfig().lockPath); return syncStep(b, log); } });
const wdb = makeBackend(join(W, "memory.db"));
ok(lockHeld && swept.backlogEmbedded === 2 && q({ be: wdb }, "SELECT COUNT(*) n FROM chunks")[0].n === 2 && wdb.backlogCount() === 0,
  "a sweep syncs under its lock and embeds the pulled rows in the same run");
wdb.close();
const lines: string[] = [];
const kept = await runIngest({ encoder: fakeEncoder, log: (s) => lines.push(s), after: async () => { throw new Error("the sync step broke"); } });
ok(kept.found >= 0 && lines.some((l) => l.includes("the sync step broke")), "a step after the sweep that throws costs a log line, never the sweep");

write(B, "nB", "memory");
await syncStep(B.be, quiet, B.h);
const wOwn = makeBackend(join(W, "memory.db"));
write({ be: wOwn }, "nW", "memory");
await syncStep(wOwn, quiet);
wOwn.close();
await syncStep(A.be, quiet, A.h);
for (const side of ["", "-wal", "-shm"]) rmSync(join(W, "memory.db" + side), { force: true });
await (A.be as any).db.backup(join(W, "memory.db"));
const owner = (m: string | null) => (m === null ? "own" : m === A.id ? "A" : m === B.id ? "B" : m === workId ? "W" : m);
const notes = (be: ReturnType<typeof makeBackend>) => q({ be }, "SELECT hash, machine FROM docs WHERE source = 'memory' ORDER BY hash").map((r) => `${r.hash}:${owner(r.machine)}`).join();
const adopted = makeBackend(join(W, "memory.db"));
await adoptStep(adopted, quiet);
const handed = notes(adopted);
adopted.close();
ok(handed === "nA:A,nB:B,nW:own", `a copied index hands the other machine its rows and takes back its own (${handed})`);
for (const side of ["", "-wal", "-shm"]) rmSync(join(W, "memory.db" + side), { force: true });
await (A.be as any).db.backup(join(W, "memory.db"));
await runIngest({ encoder: fakeEncoder, log: quiet, before: adoptStep, after: syncStep });
const copied = makeBackend(join(W, "memory.db"));
const swept2 = notes(copied);
ok(copied.syncMeta("sync_machine") === workId && swept2.includes("nA:A") && swept2.includes("nB:B"), `a sweep of a copied index keeps the other machines' notes (${swept2})`);
copied.close();

process.env.MEMHOLE_SYNC_SERVER = "http://127.0.0.1:1";
const said: string[] = [];
const down = await syncStep(B.be, (s) => said.push(s), B.h);
process.env.MEMHOLE_SYNC_SERVER = srv.url;
ok(!!down?.error && said.length === 1 && JSON.parse(B.be.syncMeta("sync_status")!).error === down.error, "a server that cannot be reached costs one log line and is saved in the status");

const recent = String(Date.now() - 1000);
B.be.setSyncMeta("sync_reoffer_at", recent);
await syncStep(B.be, quiet, B.h);
ok(B.be.syncMeta("sync_reoffer_at") === recent, "the re-offer waits a day");
B.be.setSyncMeta("sync_reoffer_at", String(Date.now() - 2 * 86_400_000));
await syncStep(B.be, quiet, B.h);
ok(Number(B.be.syncMeta("sync_reoffer_at")) > Date.now() - 60_000, "a day later the re-offer runs again");

const saved = join(root, "backup");
await backup(data, saved);
rule(B, "u-hide", "add");
write(A, "late");
await syncStep(A.be, quiet, A.h);
await syncStep(B.be, quiet, B.h);
rule(B, "u-unhide", "remove");
srv.close();
for (const f of ["accounts.db", ...readdirSync(join(saved, "vaults")).map((v) => join("vaults", v))]) {
  for (const side of ["-wal", "-shm"]) rmSync(join(data, f + side), { force: true });
  copyFileSync(join(saved, f), join(data, f));
}
srv = await serve({ data, port: 0, rmPerDay: 1 });
process.env.MEMHOLE_SYNC_SERVER = srv.url;
await login("desktop", B.h, B.id);
B.be.purgeDocs([q(B, "SELECT id FROM docs WHERE hash = 'a1'")[0].id], "local");
const back = await syncStep(B.be, quiet, B.h);
const C = await machine("fresh");
const cClient = new SyncClient(srv.url, tokenFile(join(C.h, "sync.token")));
await pullLog(C.be, cClient, C.vault, C.id, Date.now() + 30_000);
ok(!!back?.reset && !back.error && C.be.hasHash("late"), "after a restore, a machine gives back the turns of a machine that is gone");
ok(B.be.hasHash("a1"), "after a restore, the same sync reads the restored log from the start");
const rules = (await cClient.pull(C.vault, 0, ["rule"])).entries.map((e: any) => e.action).join();
ok(rules.startsWith("add,remove"), `after a restore, the kept rules reach the server in the order they were made (${rules})`);

await adoptStep(C.be, quiet, C.h);
write(C, "c1");
write(C, "c2");
const cRows = q(C, "SELECT id FROM docs WHERE hash IN ('c1', 'c2')").map((r) => r.id);
C.be.purgeDocs(cRows, "rm");
const vaultDb = new Database(join(data, "vaults", `${vault}.db`));
vaultDb.prepare("INSERT INTO log(person, machine, op, hash, mirror, body, at) VALUES ('p', 'z', 'put', 'v2', 0, ?, 't')").run(gzipSync(JSON.stringify({ v: 2, op: "put", hash: "v2" })));
vaultDb.close();
const stuck: string[] = [];
const cStatus = await syncStep(C.be, (s) => stuck.push(s), C.h);
ok(cStatus?.error?.split("refused 1 record").length === 2 && cStatus.error.includes("update mem") && stuck.length === 1,
  `refused records and an unreadable record are logged once and saved (${cStatus?.error})`);

for (const m of [lone.be, A.be, B.be, C.be]) m.close();
srv.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
