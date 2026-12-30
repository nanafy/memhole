import { readFileSync, statSync } from "node:fs";
import { readUserConfigOrNull, withConfigLock, writeUserConfig } from "./user-config.mjs";
import { isChatId, isSessionId } from "./forget-list.mjs";
import { HELD_DELETE } from "./restore-hold.ts";
import { thisChat } from "./this-chat.ts";
import type { Backend } from "./backend.ts";

export const FORGET_TOOL = "memory_forget";
export const NO_CALLER = "memhole can tell which chat called only in Claude Code, Antigravity, Codex and Hermes; in pi and opencode, memhole's add-on (memhole hooks add pi or opencode) gives a memhole_forget tool that forgets the chat it runs in";
const CODE = /memhole-forget-[0-9a-f-]{36}/;
const MTIME_SLACK_MS = 5_000;

export type ForgetHolder = { session: string; file: string };

export const isForgetCall = (name: unknown) => typeof name === "string" && (name === FORGET_TOOL || name.endsWith(`__${FORGET_TOOL}`));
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

type Entry = { session?: unknown; agent?: unknown; scope?: unknown; native?: string; call?: unknown; at?: unknown; transcript?: unknown; from?: unknown };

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

const ASKED = ["session", "from", "agent", "scope", "native", "call", "at"];
export const forgetAsk = <T>(e: T): T => (e && typeof e === "object" && !Array.isArray(e) ? Object.fromEntries(ASKED.filter((k) => k in e).map((k) => [k, (e as Record<string, unknown>)[k]])) as T : e);

export function pendingCodes(config: { forget?: unknown } | null): { code: string; at: number }[] {
  const list: Entry[] = config && Array.isArray(config.forget) ? config.forget : [];
  return list.filter((e) => !e?.session && typeof e?.call === "string" && CODE.test(e.call as string))
    .map((e) => ({ code: e.call as string, at: Date.parse(String(e.at)) || 0 }));
}

export function markForgotten(holder: { session: string; transcript?: string; agent?: string; scope?: "index" | "agent"; native?: string }, home?: string): void {
  if (!(holder.agent ? isChatId : isSessionId)(holder.session)) throw new Error(`not a session id: ${holder.session}`);
  withConfigLock(() => {
    const c = readUserConfigOrNull(home);
    if (c === null) throw new Error("config.json does not parse; fix it before forgetting a chat");
    const list: Entry[] = Array.isArray(c.forget) ? c.forget : [];
    const known = list.find((e) => e?.session === holder.session);
    const fresh: Entry = { session: holder.session, ...(holder.agent ? { agent: holder.agent } : {}), ...(holder.scope ? { scope: holder.scope } : {}), at: new Date().toISOString(), ...(holder.transcript ? { transcript: holder.transcript } : {}) };
    if (holder.native) {
      if (known) throw new Error("this chat already has a forget entry and keeps its original scope");
      fresh.native = holder.native;
    }
    if (!known) { writeUserConfig({ forget: [...list, fresh] }, home); return; }
    const merged: Entry = { ...withoutFrom(known), ...(known.transcript || !holder.transcript ? {} : { transcript: holder.transcript }), ...(known.agent || !holder.agent ? {} : { agent: holder.agent }) };
    if (merged.transcript === known.transcript && merged.agent === known.agent && known.from === undefined) return;
    writeUserConfig({ forget: list.map((e) => (e === known ? merged : e)) }, home);
  }, home);
}

export function forgetThisChat(projectsDir: string, pid?: string, held = false): string {
  const chat = thisChat(projectsDir, pid);
  if ("error" in chat) return `Nothing was forgotten: ${chat.error}. ${NO_CALLER}.`;
  markForgotten(chat);
  return `This chat is forgotten. Search hides it at once, in every mode, and memhole stores nothing more from it. ${held ? HELD_DELETE : "Once it closes, a sweep deletes its transcript, the folder beside it, its rows from the index, its prompt history, the files Claude Code keeps under its id, its temp folder and every copy in other chats."} This chat is sealed: type /clear to keep working.`;
}

export async function previewThisChat(be: Backend, projectsDir: string, dataDir: string, redactSecrets: boolean, pid?: string, held = false): Promise<string> {
  const chat = thisChat(projectsDir, pid);
  if ("error" in chat) return `Nothing to preview: ${chat.error}. ${NO_CALLER}.`;
  const { previewForget, cascadeSummary } = await import("./cascade.ts");
  const found = await previewForget(be, projectsDir, dataDir, chat.session, redactSecrets);
  return `Nothing was forgotten yet. Forgetting this whole chat also deletes every copy memhole can find${held ? ", once the hold after a restore has ended" : ""}: ${cascadeSummary(found)}. ` +
    (held ? `${HELD_DELETE} ` : "") + "It cannot be undone. Tell the user this count and that it cannot be undone, and call memory_forget again without preview only after they say yes.";
}
