import { MIRROR_SOURCES } from "../../core/names.mjs";

export const WIRE_VERSIONS: readonly number[] = [1];

export const MAX_LIST = 5000;

export const RULE_LISTS = ["hidden", "private.turns", "private.sessions", "private.projects"] as const;
export type RuleList = (typeof RULE_LISTS)[number];

export type WireRow = {
  source: string; project: string; session_id: string | null; role: string | null; ts: string | null;
  path: string; text: string; kind: string; agent: string; tool: string | null;
};
export type PutRecord = { v: 1; op: "put"; hash: string; key: string | null; row: WireRow };
export type DelRecord = { v: 1; op: "del"; hash: string; why: "replace" | "rm"; key: string | null };
export type RuleRecord = { v: 1; op: "rule"; opid: string; list: RuleList; action: "add" | "remove"; value: string; hlc: [number, number] };
export type RetireRecord = { v: 1; op: "retire"; retired: string };
export type SyncRecord = PutRecord | DelRecord | RuleRecord | RetireRecord;

export type PutHeader = { v: 1; op: "put"; hash: string; header: true; mirror?: boolean };
export type LogEntry = { seq: number; machine: string; at: string } & (SyncRecord | PutHeader);

export const isMirror = (source: string): boolean => (MIRROR_SOURCES as readonly string[]).includes(source);

const MAX_TEXT = 4 * 1024 * 1024;
const MAX_FIELD = 4096;

const fail = (why: string): never => { throw new Error(`bad sync record: ${why}`); };
const str = (v: unknown, name: string, max = MAX_FIELD): string =>
  typeof v === "string" && v.length > 0 && v.length <= max ? v : fail(`${name} must be a string of 1 to ${max} characters`);
const field = (v: unknown, name: string, max = MAX_FIELD): string =>
  typeof v === "string" && v.length <= max ? v : fail(`${name} must be a string of at most ${max} characters`);
const fieldOrNull = (v: unknown, name: string): string | null => (v === null || v === undefined ? null : field(v, name));
const clock = (v: unknown): [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every((n) => Number.isSafeInteger(n) && n >= 0) ? [v[0], v[1]] : fail("hlc must be two whole numbers, milliseconds and a counter");

function parseRow(x: unknown): WireRow {
  if (!x || typeof x !== "object") return fail("row must be an object");
  const r = x as Record<string, unknown>;
  return {
    source: str(r.source, "row.source"), project: field(r.project, "row.project"),
    session_id: fieldOrNull(r.session_id, "row.session_id"), role: fieldOrNull(r.role, "row.role"), ts: fieldOrNull(r.ts, "row.ts"),
    path: field(r.path, "row.path"), text: field(r.text, "row.text", MAX_TEXT), kind: str(r.kind, "row.kind"),
    agent: str(r.agent, "row.agent"), tool: fieldOrNull(r.tool, "row.tool"),
  };
}

export function parseRecord(x: unknown): SyncRecord {
  if (!x || typeof x !== "object") return fail("not an object");
  const r = x as Record<string, unknown>;
  if (!WIRE_VERSIONS.includes(r.v as number)) return fail(`version ${JSON.stringify(r.v)} is not one of ${WIRE_VERSIONS.join(", ")}`);
  switch (r.op) {
    case "put":
      return { v: 1, op: "put", hash: str(r.hash, "hash", 64), key: fieldOrNull(r.key, "key"), row: parseRow(r.row) };
    case "del":
      if (r.why !== "replace" && r.why !== "rm") return fail("why must be replace or rm");
      return { v: 1, op: "del", hash: str(r.hash, "hash", 64), why: r.why, key: fieldOrNull(r.key, "key") };
    case "rule":
      if (!RULE_LISTS.includes(r.list as RuleList)) return fail(`list must be one of ${RULE_LISTS.join(", ")}`);
      if (r.action !== "add" && r.action !== "remove") return fail("action must be add or remove");
      return { v: 1, op: "rule", opid: str(r.opid, "opid", 64), list: r.list as RuleList, action: r.action, value: str(r.value, "value"), hlc: clock(r.hlc) };
    case "retire":
      return { v: 1, op: "retire", retired: str(r.retired, "retired", 64) };
    default:
      return fail(`op ${JSON.stringify(r.op)} is not put, del, rule or retire`);
  }
}
