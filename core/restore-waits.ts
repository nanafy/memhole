import Database from "better-sqlite3";
import { forgetCuts, forgottenSessions, partCuts } from "./forget-list.mjs";
import { pendingCodes } from "./forget.ts";

export type Waits = { scrubs: number; tombed: number; forgotten: string[]; cuts: string[]; parts: number; pending: number; cutParts?: string[] };

export function readWaits(path: string, config: Record<string, unknown>): Waits {
  const db = new Database(path, { fileMustExist: true });
  try {
    db.pragma("query_only = ON");
    const count = (sql: string) => Number(db.prepare(sql).pluck().get());
    const rows = db.prepare("SELECT 1 FROM docs WHERE session_id = ? LIMIT 1"), holds = db.prepare("SELECT 1 FROM docs WHERE session_id = ? AND hash = ? LIMIT 1");
    const chats = new Set([...forgottenSessions(config), ...(db.prepare("SELECT session FROM forgotten").pluck().all() as string[])]);
    const held = [...partCuts(config)].map(([id, hashes]) => ({ id, hashes: [...hashes].filter((h) => typeof h === "string" && holds.get(id, h)) })).filter((c) => c.hashes.length);
    return {
      scrubs: count("SELECT count(*) FROM sync_scrub"),
      tombed: count("SELECT count(*) FROM docs WHERE hash IN (SELECT hash FROM sync_tomb)"),
      forgotten: [...chats].filter((s) => rows.get(s)),
      cuts: [...forgetCuts(config).keys()],
      parts: held.reduce((n, c) => n + c.hashes.length, 0),
      cutParts: held.map((c) => `${c.id}: ${c.hashes.join(", ")}`),
      pending: pendingCodes(config).length,
    };
  } finally {
    db.close();
  }
}

export function waitLines(w: Waits, file?: string): string[] {
  const s = (n: number) => (n === 1 ? "" : "s");
  const kinds = [
    w.tombed ? `${w.tombed} removed turn${s(w.tombed)} still in the index` : "",
    w.forgotten.length ? `${w.forgotten.length} forgotten chat${s(w.forgotten.length)} with rows left: ${w.forgotten.join(", ")}` : "",
    w.cuts.length ? `${w.cuts.length} chat${s(w.cuts.length)} cut from a time on: ${w.cuts.join(", ")}` : "",
    w.parts ? `${w.parts} part${s(w.parts)} cut out of a chat with a row left${file && w.cutParts?.length ? `: ${w.cutParts.join("; ")}` : ""}` : "",
    w.pending ? `${w.pending} forget${s(w.pending)} that name${w.pending === 1 ? "s" : ""} no chat yet` : "",
  ].filter(Boolean);
  if (kinds.length && file) return [...kinds, `This machine forgot them after this backup was written, in the forget rules of ${file}. To bring them back, take these chats out of "forget" and only these parts out of their chat's list in "partCuts" in that file, then restore again. To leave them forgotten, restore a backup from after the forget. Nothing was changed.`];
  return kinds.length ? [...kinds, "These deletes were not finished when the backup was written. They need the chat files, which this version cannot restore. Nothing was changed."] : [];
}
