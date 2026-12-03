import type { OwnRow, SqliteBackend } from "../../core/backend.ts";
import { syncScope, syncs } from "../../core/sync-rows.ts";
import { MAX_LIST, isMirror, parseRecord, type PutRecord, type SyncRecord } from "./wire.ts";
import { SyncError, type SyncClient } from "./client.ts";

const BATCH = 500;
const MAX_CHARS = 8 * 1024 * 1024;

export const putRecord = (r: OwnRow): PutRecord => ({
  v: 1, op: "put", hash: r.hash, key: r.key,
  row: { source: r.source, project: r.project, session_id: r.session_id, role: r.role, ts: r.ts, path: r.path, text: r.text, kind: r.kind, agent: r.agent, tool: r.tool },
});

export type PushResult = { sent: number; refused: Record<string, number>; dropped: Record<string, number>; done: boolean };

const tally = (t: Record<string, number>, why: string) => { t[why] = (t[why] ?? 0) + 1; };

export async function pushOutbox(be: SqliteBackend, client: SyncClient, vault: string, deadline: number, accountToken?: string): Promise<PushResult> {
  const state = { sent: 0, refused: {} as Record<string, number>, dropped: {} as Record<string, number> };
  try {
    return await pushLoop(be, client, vault, deadline, accountToken, state);
  } catch (e) {
    Object.assign(e as object, { partial: state });
    throw e;
  }
}

async function pushLoop(be: SqliteBackend, client: SyncClient, vault: string, deadline: number, accountToken: string | undefined, state: { sent: number; refused: Record<string, number>; dropped: Record<string, number> }): Promise<PushResult> {
  client.deadline = deadline;
  const scope = syncScope();
  const skip = new Set<number>();
  const { refused, dropped } = state;
  while (Date.now() < deadline) {
    const batch = be.outboxPending(BATCH + skip.size).filter((o) => !skip.has(o.seq)).slice(0, BATCH);
    if (!batch.length) return { ...state, done: true };
    const rows = new Map(be.ownRows(batch.filter((o) => o.op === "put").map((o) => o.hash!)).filter((r) => syncs(r, scope)).map((r) => [r.hash, r]));
    const deleted = new Set(batch.filter((o) => o.op === "del").map((o) => o.hash));
    const offers = [...rows.values()].filter((r) => !deleted.has(r.hash)).map((r) => ({ hash: r.hash, mirror: isMirror(r.source) }));
    const missing = new Set(offers.length ? await client.offer(vault, offers) : []);
    const done: number[] = [];
    const records: { seq: number; rec: SyncRecord }[] = [];
    let chars = 0;
    for (const o of batch) {
      let rec: SyncRecord;
      try {
        if (o.op === "put") {
          const row = rows.get(o.hash!);
          if (!row || !(missing.has(o.hash!) || deleted.has(o.hash!))) { done.push(o.seq); continue; }
          rec = putRecord(row);
        } else if (o.op === "del") {
          const b = JSON.parse(o.body!) as { why: "replace" | "rm"; key: string | null };
          rec = { v: 1, op: "del", hash: o.hash!, why: b.why, key: b.key ?? null };
        } else {
          const b = JSON.parse(o.body!) as { list: string; action: string; value: string; hlc: [number, number] };
          rec = { v: 1, op: "rule", opid: o.opid!, list: b.list, action: b.action, value: b.value, hlc: b.hlc } as SyncRecord;
        }
        rec = parseRecord(rec);
      } catch (e) {
        tally(dropped, (e as Error).message);
        done.push(o.seq);
        continue;
      }
      const size = JSON.stringify(rec).length;
      if (records.length && chars + size > MAX_CHARS) break;
      records.push({ seq: o.seq, rec });
      chars += size;
    }
    const send = async (part: typeof records): Promise<void> => {
      try {
        const res = await client.push(vault, part.map((r) => r.rec), accountToken);
        res.results.forEach((r, i) => {
          if (r.status === "refused") { skip.add(part[i].seq); tally(refused, r.reason ?? "refused"); }
          else { done.push(part[i].seq); state.sent++; }
        });
      } catch (e) {
        if (!(e instanceof SyncError) || e.status !== 413) throw e;
        if (part.length > 1) {
          const mid = part.length >> 1;
          await send(part.slice(0, mid));
          await send(part.slice(mid));
          return;
        }
        const { seq, rec } = part[0];
        if (rec.op !== "put") throw e;
        tally(dropped, `${rec.op} ${"hash" in rec ? String(rec.hash).slice(0, 12) : ""} is ${JSON.stringify(rec).length} bytes before compression, more than the server or a proxy in front of it takes`);
        done.push(seq);
      }
    };
    try { if (records.length) await send(records); } finally { be.outboxAccepted(done); done.length = 0; }
  }
  return { ...state, done: false };
}

export async function reoffer(be: SqliteBackend, client: SyncClient, vault: string, deadline: number, everyMachine = false): Promise<boolean> {
  client.deadline = deadline;
  const offers = be.ownOffers(syncScope(), everyMachine);
  for (let i = 0; i < offers.length; i += MAX_LIST) {
    if (Date.now() >= deadline) return false;
    be.queuePuts(await client.offer(vault, offers.slice(i, i + MAX_LIST)));
  }
  return true;
}
