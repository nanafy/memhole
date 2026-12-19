import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-client-"));
const home = join(root, "home");
mkdirSync(home);
mkdirSync(join(root, "claude", "projects"), { recursive: true });
process.env.MEMHOLE_HOME = home;
process.env.CLAUDE_HOME = join(root, "claude");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
delete process.env.MEMHOLE_CONFIG; delete process.env.MEMORY_SEARCH_CONFIG;
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;
delete process.env.MEMHOLE_SYNC_SERVER; delete process.env.MEMORY_SYNC_SERVER;
const embed = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const input: string[] = JSON.parse(body).input;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: input.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }));
  });
});
await new Promise<void>((done) => embed.listen(0, "127.0.0.1", done));
process.env.EMBED_URL = `http://127.0.0.1:${(embed.address() as AddressInfo).port}/v1/embeddings`;
process.env.EMBED_BACKEND = "server";

const { parseArgs } = await import("../core/cli.ts");
const { makeBackend } = await import("../core/backend.ts");
const { getConfig } = await import("../core/config.ts");
const { readUserConfig, writeUserConfig } = await import("../core/user-config.mjs");
const { addUser, serve } = await import("../server/main.ts");
const { SyncClient, tokenFile } = await import("../integrations/sync/client.ts");
const { runSyncCommand } = await import("../integrations/sync/commands.ts");
const { applyMark } = await import("../core/mark.ts");
const { adoptStep, syncStep } = await import("../integrations/sync/run.ts");
const { syncSection } = await import("../core/tool-run.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const quiet = () => {};
const srv = await serve({ data: join(root, "srv"), port: 0, rmPerDay: 1 });
const { accountToken } = addUser(join(root, "srv"), "bob");
const cmd = async (...argv: string[]) => {
  const said: string[] = [];
  const cli = parseArgs(argv);
  if (cli.cmd !== "sync") throw new Error(`${argv.join(" ")} parsed as ${cli.cmd}`);
  const code = await runSyncCommand(cli, (s) => said.push(s));
  return { code, said, json: () => JSON.parse(said[said.length - 1]) };
};
const fails = (...argv: string[]) => cmd(...argv).then(() => "", (e: Error) => e.message);
const index = () => makeBackend(getConfig().dbPath);
const stateLine = async () => (await cmd("sync", "status")).said.join("\n").split("\n").find((l) => l.startsWith("state")) ?? "";
const turn =(hash: string) =>
  ({ source: "transcript", project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/x/${hash}`, text: `text of ${hash}`, hash, kind: "conversation", agent: "claude", tool: null, key: `k-${hash}` });
const machineOf = (hash: string) => { const be = index(); try { return (be as any).db.prepare("SELECT machine FROM docs WHERE hash = ?").pluck().get(hash); } finally { be.close(); } };

const now = parseArgs(["sync"]);
ok(now.cmd === "sync" && now.verb === "now" && parseArgs(["sync", "status"]).cmd === "sync" && parseArgs(["sync", "status", "now"]).cmd === "search",
  "sync alone syncs now, sync status is a command, and other words after it are a search");
ok(parseArgs(["sync", "--k", "5"]).cmd === "search" && parseArgs(["sync", "login", "flow", "broken"]).cmd === "search",
  "sync with a search's flags, or a verb with the wrong number of words, is a search");
const parseError = (...argv: string[]) => { try { parseArgs(argv); return ""; } catch (e) { return (e as Error).message; } };
ok(parseError("sync", "login").includes("needs the server's address"), "sync login with no server says what it needs");
ok(/go with memhole sync/.test(parseError("sync", "--account-token", "msa_X")) && /go with memhole sync/.test(parseError("hello", "--token", "msa_X")),
  "a search refuses the account token, so a token typed after --account-token is never searched for and printed");

ok((await cmd("sync", "status", "--json")).json().loggedIn === false && (await fails("sync")).includes("not logged in"), "a machine that is not logged in says how to log in");
const before = index();
const offStats = syncSection(before);
before.close();
ok(typeof offStats === "string" && offStats.startsWith("off") && offStats.includes("memhole sync login"), "memory_stats says sync is off and how to turn it on");

writeFileSync(getConfig().lockPath, `pid ${process.pid}`);
ok((await fails("sync", "login", srv.url, "--token", accountToken)).includes("a sweep is using the index"), "login waits for no sweep: it refuses while one runs");
rmSync(getConfig().lockPath);

const pre = index();
pre.writeRows([turn("w1")], [[]], [], {});
applyMark(pre, { verb: "hide", ids: [(pre as any).db.prepare("SELECT id FROM docs WHERE hash = 'w1'").pluck().get()], session: false });
pre.close();
const logged = (await cmd("sync", "login", srv.url, "--token", accountToken, "--name", "work", "--json")).json();
const saved = readUserConfig().sync;
const meta = index();
ok(existsSync(join(home, "sync.token")) && saved.machine === logged.machine && saved.index === getConfig().dbPath && readUserConfig().syncServer === srv.url
  && meta.syncMeta("sync_machine") === logged.machine && !!meta.syncMeta("sync_reoffer_due") && machineOf("w1") === null,
  "login saves the token and the identity, binds this index, and keeps this machine's rows its own");
ok(meta.outboxWaiting().rule === 1, "login queues the marks made before it, so their turns stay hidden on the other machines");
meta.close();

const bHome = join(root, "b");
mkdirSync(bHome);
const b = await SyncClient.login(srv.url, accountToken, "laptop");
tokenFile(join(bHome, "sync.token")).write(b.token);
writeUserConfig({ sync: { machine: b.machine, vault: b.vault, index: join(bHome, "memory.db") } }, bHome);
const bBe = makeBackend(join(bHome, "memory.db"));
await adoptStep(bBe, quiet, bHome);
bBe.writeRows([turn("b1"), { ...turn("bn"), source: "memory" }], [[], []], [], { queue: true });
process.env.MEMHOLE_SYNC_SERVER = srv.url;
await syncStep(bBe, quiet, bHome);
delete process.env.MEMHOLE_SYNC_SERVER; delete process.env.MEMORY_SYNC_SERVER;

const synced = (await cmd("sync", "--json")).json();
ok(synced.pushed === 2 && synced.pulled === 2 && synced.embedded === 2 && !synced.error, `memsearch sync sends, receives and embeds now (${JSON.stringify(synced)})`);
const st = (await cmd("sync", "status", "--json")).json();
ok(st.loggedIn && st.backlog === 0 && st.last.pulled === 2 && st.machines.map((m: any) => m.name).sort().join() === "laptop,work", "sync status shows the index, the last sync and every machine");
ok(st.upToDate === true && st.unread === false && st.restored === false && (await stateLine()).startsWith("state    up to date"),
  `after a sync, status says this machine is up to date (${JSON.stringify({ u: st.upToDate, r: st.unread, x: st.restored, w: st.waiting, c: st.cursor })})`);
const named = index();
const names = [...named.machineNames().values()].sort().join();
const stats = syncSection(named) as Record<string, any>;
named.close();
ok(names === "laptop,work", `a sync saves the names of the vault's machines, which hits from them show (${names})`);
ok(stats.server === srv.url && stats.machine === "work" && stats.machines.join() === "laptop,work" && stats.last?.pulled === 2 && !stats.last?.error
  && Object.keys(stats.waiting).length === 0 && stats.backlog === 0 && stats.scrubs_waiting === 0,
  `memory_stats shows this machine, the vault's machines and the last sync, without asking the server (${JSON.stringify(stats).slice(0, 160)})`);

bBe.writeRows([turn("b2")], [[]], [], { queue: true });
process.env.MEMHOLE_SYNC_SERVER = srv.url;
await syncStep(bBe, quiet, bHome);
delete process.env.MEMHOLE_SYNC_SERVER; delete process.env.MEMORY_SYNC_SERVER;
const unreadSt = (await cmd("sync", "status", "--json")).json();
const unreadLine = await stateLine();
ok(unreadSt.upToDate === false && unreadSt.unread === true && unreadLine.includes("the server holds changes this machine has not read; memhole sync catches up"),
  `status says the server holds a change this machine has not read (${unreadLine})`);
await cmd("sync");
const readSt = (await cmd("sync", "status", "--json")).json();
ok(readSt.upToDate === true && readSt.unread === false, "after the next sync it is up to date again");
const waits = index();
waits.writeRows([turn("w-wait")], [[]], [], { queue: true });
waits.close();
ok((await stateLine()).includes("not up to date: this machine has records waiting to be sent"), "a record waiting to be sent keeps status from saying up to date");
await cmd("sync");
const forgot = index();
const realLog = forgot.syncMeta("sync_log_id");
forgot.setSyncMeta("sync_log_id", "a-log-before-the-restore");
forgot.close();
const restoredSt = (await cmd("sync", "status", "--json")).json();
ok(restoredSt.restored === true && restoredSt.upToDate === false && (await stateLine()).includes("restored from a backup"), "a log with another id reads as a server restored from a backup");
const fixed = index();
fixed.setSyncMeta("sync_log_id", realLog);
fixed.setSyncMeta("sync_reoffer_due", "login");
fixed.close();
const owedSt = (await cmd("sync", "status", "--json")).json();
ok(owedSt.offerDue === true && owedSt.upToDate === false && Object.keys(owedSt.waiting).length === 0 && (await stateLine()).includes("has not yet offered its rows"),
  "a machine that still owes the server an offer of its rows is not up to date, with nothing waiting");
await cmd("sync");
ok((await cmd("sync", "status", "--json")).json().upToDate === true, "the sync that makes the offer leaves it up to date");

const capped = index();
capped.writeRows([turn("x1"), turn("x2")], [[], []], [], { queue: true });
capped.purgeDocs((capped as any).db.prepare("SELECT id FROM docs WHERE hash IN ('x1', 'x2')").pluck().all(), "rm");
capped.close();
const over = (await cmd("sync", "--json")).json();
const lifted = (await cmd("sync", "--account-token", "--token", accountToken, "--json")).json();
const drained = index();
ok(/refused 1 record\(s\): over the daily limit/.test(over.error ?? "") && !lifted.error && lifted.pushed === 1 && !drained.outboxWaiting().del,
  `a delete past the daily limit waits, and memsearch sync --account-token sends it (${over.error}; ${JSON.stringify(lifted)})`);
drained.close();
const third = index();
third.writeRows([turn("x3")], [[]], [], { queue: true });
third.purgeDocs((third as any).db.prepare("SELECT id FROM docs WHERE hash = 'x3'").pluck().all(), "rm");
third.close();
const given = (await cmd("sync", "--token", accountToken, "--json")).json();
ok(!given.error && given.pushed === 1, `memsearch sync --token sends the account token too (${JSON.stringify(given)})`);

const swept = index();
swept.purgeDocs((swept as any).db.prepare("SELECT id FROM docs WHERE hash IN ('b1', 'bn')").pluck().all(), "local");
swept.close();
const repulled = (await cmd("sync", "--repull", "--json")).json();
ok(!repulled.error && machineOf("bn") === b.machine && machineOf("b1") === undefined, "memsearch sync --repull gives back another machine's note and not its turn");
writeFileSync(getConfig().lockPath, `pid ${process.pid}`);
const busy = (await cmd("sync", "status", "--json")).json();
const busyRetire = await fails("sync", "retire", "laptop", "--token", accountToken);
rmSync(getConfig().lockPath);
ok(/a sweep is using/.test(busy.serverError) && busy.machines.length === 0 && busyRetire.includes("a sweep is using"),
  "status and retire send no machine token while a sweep holds the index lock");

ok((await fails("sync", "retire", "work", "--token", accountToken)).includes("that is this machine"), "a machine cannot retire itself");
ok((await fails("sync", "retire", "nowhere", "--token", accountToken)).includes("no machine named nowhere"), "retiring an unknown machine says so");
const retired = await cmd("sync", "retire", "laptop", "--token", accountToken);
const after = (await cmd("sync", "status", "--json")).json().machines.find((m: any) => m.name === "laptop");
ok(retired.code === 0 && after?.active === false, "sync retire stops another machine with the account token");

const copy = index();
copy.setSyncMeta("sync_machine", b.machine);
copy.close();
await cmd("sync", "login", srv.url, "--token", accountToken, "--name", "work");
ok(machineOf("w1") === b.machine, "logging in over an index copied from another machine hands that machine its rows");
const own = index();
own.writeRows([turn("w2")], [[]], [], {});
own.close();
const renamed = (await cmd("sync", "login", srv.url, "--token", accountToken, "--name", "work-renamed", "--json")).json();
const relabeled = index();
ok(machineOf("w2") === null && relabeled.syncMeta("sync_machine") === renamed.machine, "logging in again under a new name keeps this machine's rows its own");
relabeled.close();

writeUserConfig({ sync: undefined });
const lost = index();
lost.writeRows([turn("w3")], [[]], [], {});
lost.close();
await cmd("sync", "login", srv.url, "--token", accountToken, "--name", "work-third");
ok(machineOf("w3") === null && machineOf("w2") === null, "a login after the settings were lost keeps this machine's rows its own");

const otherPath = join(home, "other.db");
const bindOther = () => {
  const other = makeBackend(otherPath);
  other.setSyncMeta("sync_machine", readUserConfig().sync.machine);
  other.close();
  writeUserConfig({ sync: { ...readUserConfig().sync, index: otherPath } });
};
bindOther();
const opened = index();
opened.setSyncMeta("sync_machine", null);
opened.close();
writeFileSync(`${otherPath}.lock`, `pid ${process.pid}`);
const otherBusy = (await cmd("sync", "status", "--json")).json();
rmSync(`${otherPath}.lock`);
ok(otherBusy.index === otherPath && /a sweep is using/.test(otherBusy.serverError), "status locks the index this machine logged in with, not the one this process opened");

await cmd("sync", "logout");
const out = makeBackend(otherPath);
out.writeRows([turn("after-logout")], [[]], [], { queue: true });
const queuedAfter = (out as any).db.prepare("SELECT COUNT(*) FROM sync_out WHERE hash = 'after-logout'").pluck().get();
ok(!existsSync(join(home, "sync.token")) && readUserConfig().sync === undefined && out.syncMeta("sync_machine") === null && queuedAfter === 0 && (await fails("sync")).includes("not logged in"),
  "sync logout removes the token and the identity, and the index it logged in with queues nothing more");
out.close();

await cmd("sync", "login", srv.url, "--token", accountToken, "--name", "work-fourth");
bindOther();
await cmd("sync", "login", srv.url, "--token", accountToken, "--name", "work-fourth");
const moved = makeBackend(otherPath);
ok(moved.syncMeta("sync_machine") === null && readUserConfig().sync.index === getConfig().dbPath, "a login that binds another index stops the old one queueing");
moved.close();
await cmd("sync", "logout");

const login = async (name: string) => {
  const pHome = join(root, `piped-${name}`);
  const child = spawn(process.execPath, [join(import.meta.dirname, "..", "dist", "memhole.mjs"), "sync", "login", srv.url, "--name", name, "--json"],
    { env: { ...process.env, MEMHOLE_HOME: pHome }, stdio: ["pipe", "pipe", "pipe"] });
  let said = "", told = "";
  child.stdout.on("data", (d) => (said += d));
  child.stderr.on("data", (d) => (told += d));
  child.stdin.write(accountToken + "\n");
  const code = await new Promise<number>((done) => {
    const late = setTimeout(() => { child.kill(); done(-1); }, 30_000);
    child.on("exit", (c) => { clearTimeout(late); done(c ?? 1); });
  });
  child.stdin.destroy();
  return { code, said: said.trim(), told, home: pHome };
};
const second = await login("work");
ok(second.code === 1 && second.told.includes("--replace"), `another machine that names itself after a live one is refused (${second.told.trim().slice(-90)})`);
const piped = await login("piped");
ok(piped.code === 0 && existsSync(join(piped.home, "sync.token")) && JSON.parse(piped.said).name === "piped",
  `the built command reads the account token from a pipe that stays open (${piped.said.slice(0, 80)})`);

bBe.close();
srv.close();
embed.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
