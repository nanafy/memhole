import { existsSync, rmSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import type { SyncCli } from "../../core/cli.ts";
import { makeBackend } from "../../core/backend.ts";
import { HELD_SYNC, RestoreHold, onHold } from "../../core/restore-hold.ts";
import { queueMarksDue } from "../../core/mark.ts";
import { getConfig } from "../../core/config.ts";
import { IngestBusyError, acquireIngestLock, releaseOnSignal, runIngest } from "../../core/ingest.ts";
import { scrubWaiting } from "../../core/remove.ts";
import { configHome, configPath, readUserConfigOrNull, writeUserConfig } from "../../core/user-config.mjs";
import { SyncClient, serverOrigin, tokenFile } from "./client.ts";
import { restoredFrom, startRepull } from "./pull.ts";
import { adoptStep, indexKey, syncIdentity, syncStep, type SyncIdentity, type SyncStatus } from "./run.ts";

type Out = (line: string) => void;
const stdout: Out = (line) => process.stdout.write(line + "\n");
const NOT_IN = "this machine is not logged in; memhole sync login <server> joins it and asks for the account token";
const MAX_TOKEN = 4096;

export async function runSyncCommand(cli: SyncCli, out: Out = stdout): Promise<number> {
  return run(cli, out).catch((e) => {
    if (!(e instanceof RestoreHold)) throw e;
    out(cli.json ? JSON.stringify({ restore_hold: HELD_SYNC }) : HELD_SYNC);
    return 0;
  });
}

async function run(cli: SyncCli, out: Out): Promise<number> {
  if (cli.verb === "login") return login(cli, out);
  if (cli.verb === "status") return status(cli, out);
  if (cli.verb === "logout") return logout(out);
  if (cli.verb === "retire") return retire(cli, out);
  if (cli.verb === "now") return syncNow(cli, out);
  throw new Error(`sync ${cli.verb} runs on the server's machine`);
}

async function locked<T>(indexes: string[], work: () => Promise<T>): Promise<T> {
  const held: (() => void)[] = [];
  try {
    const seen = new Set<string>();
    for (const index of indexes) {
      if (seen.has(indexKey(index))) continue;
      seen.add(indexKey(index));
      try {
        held.push(acquireIngestLock(index, () => {}));
      } catch (e) {
        if (e instanceof IngestBusyError) throw new Error("a sweep is using the index right now; try again when it ends");
        throw e;
      }
    }
    return await work();
  } finally {
    for (const release of held.reverse()) release();
  }
}

function settings(home: string): Record<string, any> {
  const config = readUserConfigOrNull(home);
  if (config === null) throw new Error(`${configPath(home)} does not parse; fix it first`);
  return config;
}

async function accountToken(cli: SyncCli): Promise<string> {
  if (typeof cli.flags.token === "string") return cli.flags.token;
  let token = "";
  if (!process.stdin.isTTY) {
    process.stderr.write("reading the account token from stdin\n");
    for await (const chunk of process.stdin) {
      token += chunk;
      const end = token.indexOf("\n");
      if (end !== -1) { token = token.slice(0, end); break; }
      if (token.length > MAX_TOKEN) throw new Error("the account token is one short line, and stdin sent more than that");
    }
  } else {
    const { createInterface } = await import("node:readline/promises");
    const { Writable } = await import("node:stream");
    process.stderr.write("account token: ");
    const rl = createInterface({ input: process.stdin, output: new Writable({ write: (_c, _e, next) => next() }), terminal: true });
    try { token = await rl.question(""); } finally { rl.close(); process.stderr.write("\n"); }
  }
  if (!token.trim()) throw new Error("this needs the account token that memhole sync add-user printed");
  return token.trim();
}

const identity = (): SyncIdentity => {
  const id = syncIdentity();
  if (!id) throw new Error(NOT_IN);
  return id;
};

async function login(cli: SyncCli, out: Out): Promise<number> {
  const server = serverOrigin(cli.arg);
  const home = configHome(), index = getConfig().dbPath;
  const config = settings(home);
  const token = await accountToken(cli);
  const name = typeof cli.flags.name === "string" ? cli.flags.name : hostname();
  const boundBefore = typeof config.sync?.index === "string" ? [config.sync.index] : [];
  const got = await locked([index, ...boundBefore], async () => {
    if ([index, ...boundBefore].some(onHold)) throw new RestoreHold();
    const be = makeBackend(index);
    try {
      const was = be.syncMeta("sync_machine");
      const previous: string | null = config.sync?.machine ?? (existsSync(join(home, "sync.token")) ? was : null);
      const got = await SyncClient.login(server, token, name, previous, cli.flags.replace === true);
      writeUserConfig({ syncServer: server, sync: { machine: got.machine, vault: got.vault, index } }, home);
      tokenFile(join(home, "sync.token")).write(got.token);
      be.adoptMachine(was !== null && was !== previous && was !== got.machine ? was : null, got.machine);
      queueMarksDue(be, home);
      for (const old of boundBefore) {
        if (indexKey(old) === indexKey(index) || !existsSync(old)) continue;
        const oldBe = makeBackend(old);
        try { oldBe.setSyncMeta("sync_machine", null); } finally { oldBe.close(); }
      }
      return got;
    } finally {
      be.close();
    }
  });
  out(cli.json
    ? JSON.stringify({ server, machine: got.machine, name, vault: got.vault, index })
    : `logged in to ${server} as ${name}. Every sweep now syncs this index; memhole sync does it now.`);
  return 0;
}

async function syncNow(cli: SyncCli, out: Out): Promise<number> {
  identity();
  const account = cli.flags["account-token"] === true || typeof cli.flags.token === "string" ? await accountToken(cli) : undefined;
  let synced: SyncStatus | null = null;
  releaseOnSignal(getConfig().dbPath);
  const swept = await runIngest({
    log: cli.json ? () => {} : (s) => process.stdout.write(s),
    before: async (be, log) => {
      await adoptStep(be, log);
      if (cli.flags.repull === true) startRepull(be);
    },
    after: async (be, log) => {
      try { synced = await syncStep(be, log, undefined, account); } finally { await scrubWaiting(be, getConfig().projectsDir, Date.now(), log); }
    },
  }).catch((e: Error) => {
    throw e.message.includes("held by a live ingest") ? new Error("a sweep is using the index right now, and it syncs when it ends") : e;
  });
  const done = synced as SyncStatus | null;
  if (!done) throw new Error(`this index is not the one this machine logged in with; memhole sync login again to sync ${getConfig().dbPath}`);
  const result = { ...done, embedded: swept.backlogEmbedded };
  out(cli.json
    ? JSON.stringify(result)
    : `\nsent ${result.pushed}, received ${result.pulled}, embedded ${result.embedded}${result.reset ? ", after a server restore" : ""}${result.error ? `\nsync: ${result.error}` : ""}`);
  return result.error ? 1 : 0;
}

async function status(cli: SyncCli, out: Out): Promise<number> {
  const id = syncIdentity();
  if (!id) {
    out(cli.json ? JSON.stringify({ loggedIn: false }) : NOT_IN);
    return 0;
  }
  if (!existsSync(id.index)) throw new Error(`the index this machine logged in with is gone: ${id.index}; memhole sync login again`);
  const be = makeBackend(id.index);
  let local: { cursor: number; waiting: Record<string, number>; backlog: number; last: SyncStatus | null };
  let logId: string | null, offerDue: boolean;
  try {
    local = { cursor: Number(be.syncMeta("sync_cursor") ?? 0), waiting: be.outboxWaiting(), backlog: be.backlogCount(), last: JSON.parse(be.syncMeta("sync_status") ?? "null") };
    logId = be.syncMeta("sync_log_id");
    offerDue = be.syncMeta("sync_reoffer_due") !== null;
  } finally {
    be.close();
  }
  let machines: { id: string; name: string; active: boolean }[] = [];
  let asked = "";
  let restored: boolean | null = null, unread: boolean | null = null;
  try {
    const st = await locked([id.index], () => new SyncClient(id.server, tokenFile(id.tokenPath)).status(id.vault));
    machines = st.machines;
    restored = restoredFrom(logId, local.cursor, st);
    unread = !restored && st.highest > local.cursor;
  } catch (e) {
    asked = (e as Error).message;
  }
  const unsent = Object.values(local.waiting).some((n) => n > 0);
  const upToDate = restored === null ? null : !restored && !unread && !unsent && !offerDue;
  if (cli.json) {
    out(JSON.stringify({ loggedIn: true, server: id.server, machine: id.machine, vault: id.vault, index: id.index, ...local, upToDate, unread, restored, offerDue, machines, ...(asked ? { serverError: asked } : {}) }));
    return 0;
  }
  const last = local.last;
  const left = [unread && "the server holds changes this machine has not read", unsent && "this machine has records waiting to be sent",
    offerDue && "this machine has not yet offered its rows to the server"].filter((s): s is string => !!s);
  const behind = new Intl.ListFormat("en", { type: "conjunction" }).format(left);
  const state = restored === null ? "not known without the server's answer"
    : restored ? "the server was restored from a backup; memhole sync sends this machine's rows again and reads the log from the start"
    : behind ? `not up to date: ${behind}; ${last?.error ? "the last sync's error is on the line below" : "memhole sync catches up"}`
    : "up to date: this machine has read every change on the server and has nothing left to send";
  out([
    `server   ${id.server}`,
    `index    ${id.index}`,
    `state    ${state}`,
    `waiting  ${Object.entries(local.waiting).map(([op, n]) => `${n} ${op}`).join(", ") || "nothing"}; ${local.backlog} pulled row(s) to embed`,
    `last     ${last ? `${last.at}: sent ${last.pushed}, received ${last.pulled}${last.error ? `; ${last.error}` : ""}` : "never synced"}`,
    ...(asked ? [`machines not asked: ${asked}`] : machines.map((m) => `machine  ${m.name}${m.id === id.machine ? " (this one)" : ""}${m.active ? "" : " (retired)"}`)),
  ].join("\n"));
  return 0;
}

async function logout(out: Out): Promise<number> {
  const home = configHome();
  const bound: string | null = typeof settings(home).sync?.index === "string" ? settings(home).sync.index : null;
  await locked(bound ? [bound] : [], async () => {
    if (bound && onHold(bound)) throw new RestoreHold();
    rmSync(join(home, "sync.token"), { force: true });
    writeUserConfig({ sync: undefined }, home);
    if (bound && existsSync(bound)) {
      const be = makeBackend(bound);
      try { be.setSyncMeta("sync_machine", null); } finally { be.close(); }
    }
  });
  out("logged out. The index keeps every row, and nothing is queued or sent until this machine logs in again.");
  return 0;
}

async function retire(cli: SyncCli, out: Out): Promise<number> {
  const id = identity();
  const token = await accountToken(cli);
  const machines = (await locked([id.index], () => new SyncClient(id.server, tokenFile(id.tokenPath)).status(id.vault))).machines;
  const target = machines.find((m) => m.id === cli.arg) ?? machines.find((m) => m.name === cli.arg);
  if (!target) throw new Error(`no machine named ${cli.arg} in this vault; memhole sync status lists them`);
  if (target.id === id.machine) throw new Error("that is this machine; retire it from another one, or log out here");
  await SyncClient.retire(id.server, token, id.vault, target.id);
  out(`retired ${target.name}: its notes leave every machine at their next sync, its chat turns stay, and its token stops working.`);
  return 0;
}
