import { readFileSync, statSync } from "node:fs";
import { readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";
import { forgetCuts, isSessionId } from "./forget-list.mjs";
import { thisChat } from "./this-chat.ts";
import type { Backend } from "./backend.ts";

export const FORGET_TOOL = "memory_forget";
const CODE = /memhole-forget-[0-9a-f-]{36}/;
const MTIME_SLACK_MS = 5_000;

export type ForgetHolder = { session: string; file: string };

const isForgetCall = (name: unknown) => typeof name === "string" && (name === FORGET_TOOL || name.endsWith(`__${FORGET_TOOL}`));
const textOf = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (typeof b?.text === "string" ? b.text : "")).join("\n") : "";

export function holderIn(file: string, code: string): ForgetHolder | null {
  const text = readFileSync(file, "utf8");
  if (!text.includes(code)) return null;
  const calls = new Set<string>();
  for (const line of text.split("\n")) {
    if (!line.includes('"tool_')) continue;
    let ev: { sessionId?: unknown; message?: { content?: unknown } };
    try { ev = JSON.parse(line); } catch { continue; }
    const content = ev?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const b of content) {
      if (b?.type === "tool_use" && isForgetCall(b.name) && typeof b.id === "string") calls.add(b.id);
      if (b?.type === "tool_result" && calls.has(b.tool_use_id) && textOf(b.content).includes(code) && isSessionId(ev.sessionId)) return { session: ev.sessionId as string, file };
    }
  }
  return null;
}

export function chatsHolding(files: string[], code: string, calledAt = -Infinity, unread: string[] = []): ForgetHolder[] {
  const out = new Map<string, ForgetHolder>();
  for (const fp of files) {
    let h: ForgetHolder | null = null;
    try {
      if (statSync(fp).mtimeMs < calledAt - MTIME_SLACK_MS) continue;
      h = holderIn(fp, code);
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") unread.push(fp); continue; }
    if (h && !out.has(h.session)) out.set(h.session, h);
  }
  return [...out.values()];
}

type Entry = { session?: unknown; call?: unknown; at?: unknown; transcript?: unknown; from?: unknown };

export function settlePending(code: string, holder: ForgetHolder | null, home?: string): void {
  if (holder && !isSessionId(holder.session)) throw new Error(`not a session id: ${holder.session}`);
  withConfigLock(() => {
    const c = readUserConfigOrNull(home);
    if (c === null) throw new Error("config.json does not parse; fix it before forgetting a chat");
    const list: Entry[] = Array.isArray(c.forget) ? c.forget : [];
    const known = holder && list.some((e) => e?.session === holder.session);
    const next = list.flatMap((e) => e?.call !== code || e?.session ? [holder && e?.session === holder.session && e.from !== undefined ? withoutFrom(e) : e]
      : holder && !known ? [{ session: holder.session, at: e.at, transcript: holder.file, call: code }] : []);
    writeUserConfig({ forget: next }, home);
  }, home);
}

const withoutFrom = ({ from: _from, ...rest }: Entry): Entry => rest;

export function pendingCodes(config: { forget?: unknown } | null): { code: string; at: number }[] {
  const list: Entry[] = config && Array.isArray(config.forget) ? config.forget : [];
  return list.filter((e) => !e?.session && typeof e?.call === "string" && CODE.test(e.call as string))
    .map((e) => ({ code: e.call as string, at: Date.parse(String(e.at)) || 0 }));
}

export function markForgotten(holder: { session: string; transcript?: string }, home?: string, from?: string): void {
  if (!isSessionId(holder.session)) throw new Error(`not a session id: ${holder.session}`);
  withConfigLock(() => {
    const c = readUserConfigOrNull(home);
    if (c === null) throw new Error("config.json does not parse; fix it before forgetting a chat");
    const list: Entry[] = Array.isArray(c.forget) ? c.forget : [];
    const known = list.find((e) => e?.session === holder.session);
    const fresh: Entry = { session: holder.session, at: new Date().toISOString(), ...(holder.transcript ? { transcript: holder.transcript } : {}), ...(from ? { from } : {}) };
    if (!known) { writeUserConfig({ forget: [...list, fresh] }, home); return; }
    const { from: oldFrom, ...rest } = known;
    const oldStart = oldFrom === undefined ? undefined : forgetCuts({ forget: [known] }).get(holder.session);
    const wider = oldStart === undefined || from === undefined ? undefined : from < oldStart ? from : oldFrom;
    const merged: Entry = { ...rest, ...(known.transcript || !holder.transcript ? {} : { transcript: holder.transcript }), ...(wider === undefined ? {} : { from: wider }) };
    if (merged.transcript === known.transcript && wider === oldFrom) return;
    writeUserConfig({ forget: list.map((e) => (e === known ? merged : e)) }, home);
  }, home);
}

export function forgetThisChat(projectsDir: string, pid?: string, minutes?: number, now = Date.now()): string {
  const chat = thisChat(projectsDir, pid);
  if ("error" in chat) return `Nothing was forgotten: ${chat.error}. memory_forget works only in a Claude Code window.`;
  markForgotten(chat, undefined, minutes ? new Date(now - minutes * 60_000).toISOString() : undefined);
  return minutes
    ? `The last ${minutes} minutes of this chat, and everything after them, are forgotten. Search hides them at once, in every mode, and memhole stores nothing more from this chat. This chat is sealed: type /clear to keep working.`
    : "This chat is forgotten. Search hides it at once, in every mode, and memhole stores nothing more from it. Once it closes, a sweep deletes its transcript, the folder beside it, its rows from the index, its prompt history, the files Claude Code keeps under its id and its temp folder. This chat is sealed: type /clear to keep working.";
}

export async function previewThisChat(be: Backend, projectsDir: string, dataDir: string, redactSecrets: boolean, pid?: string, minutes?: number, now = Date.now()): Promise<string> {
  const chat = thisChat(projectsDir, pid);
  if ("error" in chat) return `Nothing to preview: ${chat.error}. memory_forget works only in a Claude Code window.`;
  const { previewForget, cascadeSummary } = await import("./cascade.ts");
  const found = await previewForget(be, projectsDir, dataDir, chat.session, redactSecrets, minutes ? now - minutes * 60_000 : undefined);
  const part = minutes ? `the last ${minutes} minutes of this chat` : "this whole chat";
  return `Nothing was forgotten yet. Forgetting ${part} also deletes every copy memhole can find: ${cascadeSummary(found)}. ` +
    "It cannot be undone. Tell the user this count and that it cannot be undone, and call memory_forget again without preview only after they say yes.";
}
