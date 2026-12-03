import type { PulledChange, SqliteBackend } from "../../core/backend.ts";
import { applyRules, type RuleChange } from "../../core/mark.ts";
import { dropRecallLog } from "../../core/migrations/recall-log.ts";
import { forgetMarks } from "../../core/repeat-marks.ts";
import { MAX_LIST, WIRE_VERSIONS, isMirror, parseRecord, type LogEntry } from "./wire.ts";
import type { SyncClient } from "./client.ts";

const unreadable = (e: LogEntry): string | null => {
  if (!WIRE_VERSIONS.includes(e.v)) return `has version ${e.v}, which this mem cannot read; update mem`;
  if ("header" in e) return null;
  try { parseRecord(e); return null; } catch (err) { return `cannot be read: ${(err as Error).message}`; }
};

export type PullResult = { pages: number; stored: number; rules: number; reset: boolean; done: boolean; stopped?: string };

type ServerState = { log_id: string; highest: number; versions: number[] };

export function checkVersions(state: ServerState): void {
  if (!WIRE_VERSIONS.some((v) => state.versions.includes(v))) {
    throw new Error(`the sync server reads record versions ${state.versions.join(", ")} and this mem writes ${WIRE_VERSIONS.join(", ")}; update the older one`);
  }
}

export const restoredFrom = (known: string | null, cursor: number, state: Pick<ServerState, "log_id" | "highest">): boolean =>
  (known !== null && known !== state.log_id) || state.highest < cursor;

export function noticeReset(be: SqliteBackend, state: ServerState): boolean {
  const reset = restoredFrom(be.syncMeta("sync_log_id"), Number(be.syncMeta("sync_cursor") ?? 0), state);
  if (reset) {
    be.resendKept();
    be.setSyncMeta("sync_marks_due", "reset");
    be.setSyncMeta("sync_cursor", "0");
    be.setSyncMeta("sync_reoffer_due", "reset");
  }
  be.setSyncMeta("sync_log_id", state.log_id);
  return reset;
}

export function startRepull(be: SqliteBackend): void {
  const until = Math.max(Number(be.syncMeta("sync_cursor") ?? 0), Number(be.syncMeta("sync_repull_until") ?? 0));
  if (until > 0) be.setSyncMeta("sync_repull_until", String(until));
  be.setSyncMeta("sync_cursor", "0");
}

export async function replayRules(be: SqliteBackend, client: SyncClient, vault: string, deadline: number, home?: string): Promise<number> {
  client.deadline = deadline;
  const all: RuleChange[] = [];
  let at = 0, more = true;
  for (let after = 0; more && Date.now() < deadline;) {
    const page = await client.pull(vault, after, ["rule"]);
    for (const e of page.entries) if (e.op === "rule" && !unreadable(e)) { all.push({ list: e.list, action: e.action, value: e.value, stamp: [e.hlc[0], e.hlc[1], e.machine] }); at = e.seq; }
    after = page.entries.at(-1)?.seq ?? after;
    more = page.more && page.entries.length > 0;
  }
  if (more || !at) return 0;
  applyRules(all, at, home);
  be.setSyncMeta("sync_rules_at", String(Math.max(at, Number(be.syncMeta("sync_rules_at") ?? 0))));
  return all.length;
}

export async function pullLog(be: SqliteBackend, client: SyncClient, vault: string, me: string, deadline: number, home?: string): Promise<PullResult> {
  client.deadline = deadline;
  const out: PullResult = { pages: 0, stored: 0, rules: 0, reset: false, done: false };
  const state = await client.status(vault);
  checkVersions(state);
  if (noticeReset(be, state)) return { ...out, reset: true };
  let cursor = Number(be.syncMeta("sync_cursor") ?? 0);
  const until = Number(be.syncMeta("sync_repull_until") ?? 0);

  while (Date.now() < deadline) {
    const page = await client.pull(vault, cursor);
    let changes: PulledChange[] = [];
    let ownMissing: number[] = [];
    let rules: RuleChange[] = [];
    let ruleAt = 0;
    let last = cursor;
    const store = async () => {
      for (let rest = ownMissing; rest.length;) {
        const got = await client.fetch(vault, rest);
        for (const e of got.entries) if (e.op === "put" && "row" in e) changes.push({ op: "put", hash: e.hash, key: e.key, machine: null, row: e.row });
        const have = new Set(got.entries.map((e) => e.seq));
        rest = got.more && got.entries.length ? rest.filter((s) => !have.has(s)) : [];
      }
      if (rules.length) {
        applyRules(rules, ruleAt, home);
        be.setSyncMeta("sync_rules_at", String(ruleAt));
      }
      const removed = changes.flatMap((c) => (c.op === "del" && c.why === "rm" ? [c.hash] : []));
      if (removed.length && home) dropRecallLog(home);
      out.stored += be.applyPulled(changes, last);
      if (removed.length) forgetMarks(removed, (h) => be.idsOfHashes([h]).length > 0, home);
      cursor = last;
      if (until && cursor >= until) be.setSyncMeta("sync_repull_until", null);
      changes = [];
      ownMissing = [];
      rules = [];
    };
    for (const e of page.entries) {
      const bad = unreadable(e);
      if (bad) { out.stopped = `record ${e.seq} ${bad}`; break; }
      const mine = e.machine === me;
      const again = e.seq <= until;
      if (e.op === "put" && "header" in e) {
        if (!again && !e.mirror && !be.holdsOwn(e.hash)) ownMissing.push(e.seq);
      } else if (e.op === "put") {
        if (!again || isMirror(e.row.source)) changes.push({ op: "put", hash: e.hash, key: e.key, machine: mine ? null : e.machine, row: e.row });
      } else if (e.op === "del") {
        if (!(mine && e.why === "replace")) changes.push({ op: "del", hash: e.hash, why: e.why, key: e.key, machine: mine ? null : e.machine });
      } else if (e.op === "retire") {
        changes.push({ op: "retire", machine: e.retired });
      } else {
        rules.push({ list: e.list, action: e.action, value: e.value, stamp: [e.hlc[0], e.hlc[1], e.machine] });
        ruleAt = e.seq;
        out.rules++;
      }
      last = e.seq;
      if (ownMissing.length === MAX_LIST) {
        await store();
        if (Date.now() >= deadline) return out;
      }
    }
    await store();
    out.pages++;
    if (out.stopped) return out;
    if (!page.more) return { ...out, done: true };
  }
  return out;
}
