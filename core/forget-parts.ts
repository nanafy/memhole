import { basename, dirname } from "node:path";
import type { Backend } from "./backend.ts";
import { READERS, REMOVED, type Row } from "./harnesses.ts";
import { cascadeSummary, chatFiles, chatText, findCascade, runCascade } from "./cascade.ts";
import { eachLine } from "./forget-cut.ts";
import { NO_CALLER, isForgetCall } from "./forget.ts";
import { IngestBusyError, acquireIngestLock } from "./ingest-lock.ts";
import { liveDropDir, recordLiveDrops } from "./live-drop.mjs";
import { messageText, typedMidTurn } from "./markers.mjs";
import { CHAT_ATTACHMENT, isLineKey, removeTurns } from "./remove.ts";
import { HELD_SCRUB, onHold } from "./restore-hold.ts";
import { thisChat } from "./this-chat.ts";
import { MARKER_TOOL } from "./visibility.ts";

const claude = READERS.find((r) => r.id === "claude")!;
const FOLLOWS = /^(<(local-command|bash)-(stdout|stderr)>|\[Request interrupted)/;
const LOCK_WAIT_MS = 120_000;

type Part = { id: string; at: string; until: string; said: string; hit: string; keys: Map<string, string>; listed: string; calls: Set<string>; texts: string[] };
export type PartsOpts = { projectsDir: string; dataDir: string; dbPath: string; redactSecrets: boolean; pid?: string };

const oneLine = (t: string, max: number) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > max ? `${s.slice(0, max)}...` : s; };
const textOf = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => b?.text ?? b?.thinking ?? "").join("\n") : "";
const blocks = (ev: any): any[] => (Array.isArray(ev.message?.content) ? ev.message.content : []);

const marksOf = (ev: any): string[] => (typeof ev.message?.content === "string" ? [{ text: ev.message.content }] : blocks(ev))
  .map((b: any) => b?.type === "tool_use" ? b.id : b?.type === "tool_result" ? `of ${b.tool_use_id}` : `${ev.type} ${ev.timestamp} ${b?.text ?? b?.thinking ?? b?.source?.data?.length}`);

function opener(ev: any): string | null {
  if (ev.type === "attachment") return typedMidTurn(ev);
  if (ev.type !== "user" || ev.isMeta || blocks(ev).some((b) => b?.type === "tool_result")) return null;
  const said = messageText(ev.message).trim();
  return FOLLOWS.test(said) ? null : ev.isCompactSummary ? `(summary of the earlier chat) ${said}` : said;
}

export function readParts(projectsDir: string, sid: string, gone: Set<string>, about: string[] = []): Part[] {
  const parts: Part[] = [], terms = about.map((t) => t.toLowerCase()).filter((t) => t.trim());
  const listing = new Set<string>(), files = chatFiles(projectsDir, sid);
  const take = (ev: any, fp: string, part: Part) => {
    part.keys.set(ev.uuid, fp);
    if (ev.timestamp > part.until) part.until = ev.timestamp;
    const heard = [textOf(ev.message?.content), CHAT_ATTACHMENT.test(ev.attachment?.type) ? JSON.stringify(ev.attachment) : ""];
    const text = messageText(ev.message).trim() || textOf(ev.attachment?.prompt);
    if (text) part.texts.push(text);
    for (const b of blocks(ev)) {
      if (b?.type === "tool_use" && isLineKey(b.id)) {
        if (String(b.name).endsWith(MARKER_TOOL)) continue;
        part.keys.set(b.id, fp);
        part.calls.add(b.id);
        if (isForgetCall(b.name)) listing.add(b.id);
        heard.push(JSON.stringify(b.input ?? {}));
      }
      if (b?.type !== "tool_result") continue;
      const said = textOf(b.content);
      if (listing.has(b.tool_use_id)) part.listed += said;
      heard.push(said);
    }
    for (const h of part.hit ? [] : heard) {
      const low = h.toLowerCase(), i = Math.min(...terms.map((t) => low.indexOf(t)).filter((n) => n >= 0));
      if (Number.isFinite(i)) { part.hit = oneLine(h.slice(Math.max(0, i - 40), i + 80), 120); break; }
    }
  };
  const read = (fp: string, each: (ev: any) => void) => eachLine(fp, (line) => {
    let ev: any = null;
    try { ev = JSON.parse(line); } catch { return; }
    if (isLineKey(ev?.uuid)) each(ev);
  });
  for (const fp of files.filter((f) => basename(f) === `${sid}.jsonl`)) {
    let part: Part | undefined;
    const homes = new Map<string, Part>();
    read(fp, (ev) => {
      const marks = marksOf(ev), home = marks.map((m) => homes.get(m)).find(Boolean), said = home ? null : opener(ev);
      const spent = gone.has(ev.uuid) || messageText(ev.message).trim() === REMOVED;
      if (spent && (home || ev.origin?.kind === "plugin")) return;
      if (home) return take(ev, fp, home);
      if (said !== null || !part) parts.push(part = { id: ev.uuid.slice(0, 8), at: String(ev.timestamp ?? ""), until: "", said: spent ? "(deleted)" : said ?? "(before the first message)", hit: "", keys: new Map(), listed: "", calls: new Set(), texts: [] });
      if (spent) return;
      take(ev, fp, part);
      for (const m of marks) homes.set(m, part);
    });
  }
  for (const fp of files.filter((f) => basename(f) !== `${sid}.jsonl`)) {
    let part: Part | undefined;
    read(fp, (ev) => {
      if (gone.has(ev.uuid)) return;
      part ??= parts.filter((p) => p.at <= String(ev.timestamp)).at(-1) ?? parts[0];
      if (part) take(ev, fp, part);
    });
  }
  return parts.filter((p) => p.keys.size);
}

export function listParts(open: () => Backend, opts: PartsOpts, about: string[] = [], minutes?: number, now = Date.now()): string {
  const chat = thisChat(opts.projectsDir, opts.pid);
  if ("error" in chat) return `Nothing to list: ${chat.error}. ${NO_CALLER}.`;
  const found = readParts(opts.projectsDir, chat.session, open().keysWaiting(), about)
    .filter((p) => (!about.length || p.hit) && (!minutes || p.until >= new Date(now - minutes * 60_000).toISOString()));
  if (!found.length) return "No part of this chat matches. Nothing was forgotten.";
  return `Nothing was forgotten yet. ${found.length} part(s) of this chat, each one message the user typed and everything until the next one. ` +
    "Pick the ones the user means, and call memory_forget with their ids in `parts` and preview: true. This list and the request go with them.\n" +
    found.map((p) => `- ${p.id} ${p.at.slice(0, 16).replace("T", " ")} "${oneLine(p.said, 100)}"${p.hit ? ` ... "${p.hit}"` : ""}`).join("\n");
}

export async function lockIndex(dbPath: string): Promise<() => void> {
  for (const until = Date.now() + LOCK_WAIT_MS; ;) {
    try { return acquireIngestLock(dbPath, () => {}); }
    catch (e) { if (!(e instanceof IngestBusyError) || Date.now() > until) throw e; }
    await new Promise((next) => setTimeout(next, 500));
  }
}

export async function forgetParts(open: () => Backend, opts: PartsOpts, ids: string[], preview: boolean): Promise<string> {
  const chat = thisChat(opts.projectsDir, opts.pid);
  if ("error" in chat) return `Nothing was forgotten: ${chat.error}. ${NO_CALLER}.`;
  const { session } = chat;
  let release = () => {}, be: Backend | undefined;
  try { if (!preview) release = await lockIndex(opts.dbPath); }
  catch (e) { return `Nothing was forgotten: ${(e as Error).message} Try again in a few minutes.`; }
  try {
    be = open();
    const all = readParts(opts.projectsDir, session, be.keysWaiting());
    const unknown = ids.filter((id) => !all.some((p) => p.id === id));
    if (unknown.length) return `Nothing was forgotten: this chat has no part ${unknown.join(", ")}. Call memory_forget with \`about\` to list its parts.`;
    const picked = all.filter((p) => ids.includes(p.id) || ids.some((id) => p.listed.includes(id)));
    const keys = new Map(picked.flatMap((p) => [...p.keys]));
    const rows: Row[] = [], hashes = new Set<string>();
    for (const fp of chatFiles(opts.projectsDir, session)) for (const redactSecrets of [opts.redactSecrets, !opts.redactSecrets]) for (const r of await claude.rows(fp, { redactSecrets })) {
      if (r.key && keys.has(r.key)) hashes.add(r.hash);
      if (redactSecrets === opts.redactSecrets) rows.push(r);
    }
    const stored = be.idsOfHashes([...hashes]);
    const copies = findCascade(be, opts.projectsDir, opts.dataDir, chatText(rows, (r) => hashes.has(r.hash)), [...hashes], new Set(stored), new Set([session]));
    const count = `${picked.length} part(s) of this chat with ${stored.length} stored message(s), and every copy memhole can find: ${cascadeSummary(copies)}`;
    const held = onHold(opts.dbPath);
    if (preview) return `Nothing was forgotten yet. This would delete ${count}. The rest of the chat stays.${held ? ` ${HELD_SCRUB}` : ""} It cannot be undone. Tell the user this, and call memory_forget again without preview only after they say yes.`;
    await runCascade(be, copies, opts);
    be.recordRemoval([], [...keys].flatMap(([key, file]) => [{ key, file }, { key, file: "" }]));
    const remove = be.removalRows(stored).map((r) => ({ id: r.id, role: r.role, ts: r.ts, preview: "", key: r.key, files: [] }));
    await removeTurns(be, { remove, refused: [], stamps: {} }, opts.dataDir, dirname(opts.projectsDir));
    recordLiveDrops(liveDropDir(opts.dataDir), new Map([[session, { runs: [], calls: picked.flatMap((p) => [...p.calls]), texts: picked.flatMap((p) => p.texts) }]]), new Set([session]));
    return `Deleted ${count}. Search no longer shows them. Their text leaves this chat's memory after this turn${held ? `. ${HELD_SCRUB}` : " and its file when the chat closes."} The chat stays open. Do not repeat or describe what was deleted.`;
  } finally {
    if (!preview) be?.close();
    release();
  }
}
