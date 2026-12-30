import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LEAD } from "./live-drop.mjs";
import { REMOVED } from "./readers/shared.ts";

export const COPY_LINE = /^\{"type":"(api-request-blob|queue-operation|last-prompt)"/;
const MEDIA = "\u0000";
const HEAD = 200;
const headKey = (t: string) => `\u0001${t.slice(0, HEAD)}`;
const CHANCE = 50;
const SAVED = /(?:saved to:? |\[Image: source: )[^"\n]*?tool-results[\\/]+([\w.-]+)/g;
const PASTED = /\[(Pasted text|Image|\.\.\.Truncated text) #\d+/;
const PASTE_GAP_MS = 5000;

export type Traces = { texts: Set<string>; inside: Set<string>; saved: Set<string>; typedAt: number[]; lines: Set<string> };
export const newTraces = (): Traces => ({ texts: new Set(), inside: new Set(), saved: new Set(), typedAt: [], lines: new Set() });

const blockText = (b: any): string | null => {
  if (b?.type === "text" && typeof b.text === "string") return b.text;
  if (b?.type === "thinking" && typeof b.thinking === "string") return b.thinking;
  return (b?.type === "image" || b?.type === "document") && b.source ? MEDIA + JSON.stringify(b.source) : null;
};

export function traceText(text: string, at: number, into: Traces): void {
  if (!text.trim() || text === REMOVED) return;
  into.texts.add(text);
  if (text.length >= HEAD && !text.startsWith(MEDIA)) into.texts.add(headKey(text));
  if (at) into.typedAt.push(at);
}

export function traceLine(ev: any, key: string, into: Traces): void {
  if (!ev || typeof ev !== "object") return;
  const c = ev.message?.content;
  const result = Array.isArray(c) ? c.find((b: any) => b?.type === "tool_result" && b.tool_use_id === key) : null;
  if (result) {
    for (const t of typeof result.content === "string" ? [result.content] : (result.content ?? []).map((b: any) => b?.text ?? "")) for (const m of String(t).matchAll(SAVED)) into.saved.add(m[1]);
    const dir = /tool-results[\\/]+([\w.-]+)/.exec(String(ev.toolUseResult?.file?.outputDir ?? ""));
    if (dir) into.saved.add(dir[1]);
  }
  if (ev.uuid !== key) return;
  const queued = ev.attachment?.type === "queued_command" ? ev.attachment.prompt : null;
  const typed = ev.type === "user" && !(Array.isArray(c) && c.some((b: any) => b?.type === "tool_result")) ? Date.parse(ev.timestamp) || 0 : 0;
  for (const t of typeof c === "string" ? [c] : Array.isArray(c) ? c.map(blockText) : []) if (t) traceText(t, typed, into);
  for (const b of typeof queued === "string" ? [{ type: "text", text: queued }] : Array.isArray(queued) ? queued : []) {
    const t = blockText(b);
    if (t) traceText(t, Date.parse(ev.timestamp) || 0, into);
    if (b?.type === "text" && t?.trim() && t !== REMOVED) into.inside.add(`${LEAD}${t}\n\n`);
  }
  for (const r of Array.isArray(ev.rendered) ? ev.rendered : []) for (const t of typeof r?.content === "string" ? [r.content] : (r?.content ?? []).map((b: any) => b?.text)) if (t?.length > CHANCE) into.inside.add(t);
  const name = typeof c === "string" ? /<command-name>([^<]*)<\/command-name>/.exec(c)?.[1] : undefined;
  if (name) traceText(`${name} ${/<command-args>([\s\S]*?)<\/command-args>/.exec(c)?.[1] ?? ""}`.trim(), 0, into);
}

const isCopy = (t: unknown, of: Traces) => typeof t === "string" &&
  (of.texts.has(t) || (t.length >= HEAD && of.texts.has(headKey(t))) || [...of.inside].some((s) => t.includes(s)));

export function scrubCopy(ev: any, of: Traces): boolean {
  const field = ev?.type === "queue-operation" ? "content" : ev?.type === "last-prompt" ? "lastPrompt" : null;
  if (field) { if (!isCopy(ev[field], of)) return false; ev[field] = REMOVED; return true; }
  const m = ev?.type === "api-request-blob" ? ev.message : null;
  if (!m || typeof m !== "object") return false;
  if (typeof m.content === "string") { if (!isCopy(m.content, of)) return false; m.content = REMOVED; return true; }
  if (!Array.isArray(m.content)) return false;
  let changed = false;
  m.content = m.content.map((b: any) => {
    if (!isCopy(blockText(b), of)) return b;
    changed = true;
    return { type: "text", text: REMOVED };
  });
  return changed;
}

const withPastes = (h: any, claudeHome: string): string => h.display.replace(/\[Pasted text #(\d+)[^\]]*\]/g, (marker: string, n: string) => {
  const p = h.pastedContents?.[n];
  if (typeof p?.content === "string") return p.content;
  try { return readFileSync(join(claudeHome, "paste-cache", `${/^[0-9a-f]+$/.exec(p.contentHash)![0]}.txt`), "utf8"); } catch { return marker; }
});

export function isTyped(h: any, of: Traces, claudeHome: string): boolean {
  if (typeof h?.display !== "string") return false;
  const line = `${h.timestamp} ${h.display}`;
  const same = (t: string) => isCopy(t, of) || isCopy(t.trim(), of);
  if (!of.lines.has(line) && !same(h.display) && !(PASTED.test(h.display) && (of.typedAt.some((t) => Math.abs(t - h.timestamp) < PASTE_GAP_MS) || same(withPastes(h, claudeHome))))) return false;
  of.lines.add(line);
  return true;
}
