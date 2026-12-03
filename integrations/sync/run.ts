import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { SqliteBackend } from "../../core/backend.ts";
import { CLOCK_OFFSET, queueFolderKeys, queueMarksDue } from "../../core/mark.ts";
import { settingText } from "../../core/settings.ts";
import { configHome, readUserConfig } from "../../core/user-config.mjs";
import { SyncClient, tokenFile } from "./client.ts";
import { pushOutbox, reoffer, type PushResult } from "./push.ts";
import { checkVersions, noticeReset, pullLog, replayRules } from "./pull.ts";

const NETWORK_MS = 60_000;
const DAY_MS = 86_400_000;

export type SyncStatus = { at: string; pushed: number; pulled: number; reset: boolean; error?: string };

export type SyncIdentity = { server: string; machine: string; vault: string; index: string; tokenPath: string };

export function syncIdentity(home = configHome()): SyncIdentity | null {
  const server = settingText("syncServer");
  const saved = readUserConfig(home).sync;
  const tokenPath = join(home, "sync.token");
  if (!server || typeof saved?.machine !== "string" || typeof saved?.vault !== "string" || typeof saved?.index !== "string" || !existsSync(tokenPath)) return null;
  return { server, machine: saved.machine, vault: saved.vault, index: saved.index, tokenPath };
}

export const indexKey = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
const samePath = (a: string, b: string) => indexKey(a) === indexKey(b);

function boundIdentity(be: SqliteBackend, home: string): SyncIdentity | null {
  const id = syncIdentity(home);
  return id && samePath(id.index, be.file) ? id : null;
}

export async function adoptStep(be: SqliteBackend, _log: (s: string) => void, home = configHome()): Promise<void> {
  const id = boundIdentity(be, home);
  const was = be.syncMeta("sync_machine");
  if (!id) return;
  if (was !== id.machine) be.adoptMachine(was, id.machine);
  queueMarksDue(be, home);
}

export async function syncStep(be: SqliteBackend, log: (s: string) => void, home = configHome(), accountToken?: string): Promise<SyncStatus | null> {
  const id = boundIdentity(be, home);
  if (!id) {
    const other = syncIdentity(home);
    if (other) log(`\nsync: skipped, this machine syncs ${other.index}, not ${be.file}\n`);
    return null;
  }
  await adoptStep(be, log, home);
  const status: SyncStatus = { at: new Date().toISOString(), pushed: 0, pulled: 0, reset: false };
  const problems: string[] = [];
  try {
    await exchange(be, new SyncClient(id.server, tokenFile(id.tokenPath)), id, Date.now() + NETWORK_MS, status, problems, home, accountToken);
  } catch (e) {
    if (!problems.includes((e as Error).message)) problems.push((e as Error).message);
  }
  if (problems.length) {
    status.error = problems.join("; ");
    log(`\nsync: ${status.error}\n`);
  }
  be.setSyncMeta("sync_status", JSON.stringify(status));
  return status;
}

async function exchange(be: SqliteBackend, client: SyncClient, id: SyncIdentity, deadline: number, status: SyncStatus, problems: string[], home: string, accountToken?: string): Promise<void> {
  const note = (said: string) => { if (!problems.includes(said)) problems.push(said); };
  const tryPush = async () => {
    try { await push(); } catch (e) {
      const partial = (e as { partial?: PushResult }).partial;
      if (partial) account(partial);
      note((e as Error).message);
    }
  };
  const account = (sent: Pick<PushResult, "sent" | "refused" | "dropped">) => {
    status.pushed += sent.sent;
    for (const [why, n] of Object.entries(sent.refused)) note(`the server refused ${n} record(s): ${why}`);
    for (const [why, n] of Object.entries(sent.dropped)) note(`dropped ${n} record(s) that can never be sent: ${why}`);
  };
  const push = async () => { account(await pushOutbox(be, client, id.vault, deadline, accountToken)); };
  client.deadline = deadline;
  const asked = Date.now();
  const state = await client.status(id.vault);
  if (Number.isSafeInteger(state.now)) be.setSyncMeta(CLOCK_OFFSET, String(Math.round(state.now! - (asked + Date.now()) / 2)));
  checkVersions(state);
  be.setSyncMeta("sync_machines", JSON.stringify(Object.fromEntries(state.machines.map((m) => [m.id, m.name]))));
  status.reset = noticeReset(be, state);
  try { queueMarksDue(be, home); } catch (e) { problems.push((e as Error).message); }
  queueFolderKeys(be, home);
  await tryPush();
  const fileAt = readUserConfig(home).syncRulesAt;
  if (Number(be.syncMeta("sync_rules_at") ?? 0) > (typeof fileAt === "number" ? fileAt : 0)) await replayRules(be, client, id.vault, deadline, home);
  const pulled = await pullLog(be, client, id.vault, id.machine, deadline, home);
  status.pulled += pulled.stored;
  status.reset ||= pulled.reset;
  if (pulled.stopped) problems.push(pulled.stopped);
  const due = be.syncMeta("sync_reoffer_due");
  if (due || Date.now() - Number(be.syncMeta("sync_reoffer_at") ?? 0) > DAY_MS) {
    if (!(await reoffer(be, client, id.vault, deadline, due === "reset"))) return;
    const sent = status.pushed;
    await tryPush();
    be.setSyncMeta("sync_reoffer_due", null);
    be.setSyncMeta("sync_reoffer_at", String(Date.now()));
    if (status.pushed > sent && Date.now() < deadline) {
      const again = await pullLog(be, client, id.vault, id.machine, deadline, home);
      status.pulled += again.stored;
      status.reset ||= again.reset;
      if (again.stopped) note(again.stopped);
    }
  }
}
