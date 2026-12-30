import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Backend, RemovalRow } from "./backend.ts";
import type { Row } from "./readers/types.ts";
import { walkSources } from "./ingest.ts";
import { planRemoval, removeTurns } from "./remove.ts";
import { readTrail } from "./trail.ts";
import { READERS } from "./harnesses.ts";
import { RUN, runsOf, words } from "./runs.mjs";
import { liveSessions } from "./live-sessions.ts";
import { IN_CALL } from "./markers.mjs";
import { liveDropDir, recordLiveDrops } from "./live-drop.mjs";

export { RUN };
const PROBE = Math.ceil(RUN / 2);
const TRAIL_SLACK_MS = 120_000;

export function chatFiles(projectsDir: string, sid: string): string[] {
  let projects: string[] = [];
  try { projects = readdirSync(projectsDir); } catch { return []; }
  const out: string[] = [];
  for (const p of projects) {
    const main = join(projectsDir, p, `${sid}.jsonl`).replace(/\\/g, "/");
    if (existsSync(main)) out.push(main);
    const dir = join(projectsDir, p, sid);
    if (existsSync(dir) && statSync(dir).isDirectory()) out.push(...walkSources(dir).filter((f) => f.endsWith(".jsonl")));
  }
  return out;
}

export type ChatText = { sources: { text: string; ts: number }[]; foreign: { text: string; ts: number }[] };

export function chatText(rows: Row[], goes: (r: Row) => boolean): ChatText {
  const sources: ChatText["sources"] = [], foreign: ChatText["foreign"] = [];
  const answered = new Set(rows.flatMap((r) => (r.tool === IN_CALL ? [r.key] : [])));
  for (const r of rows) {
    const ts = Date.parse(String(r.ts));
    if (r.kind === "tool" && r.key && answered.has(r.key)) continue;
    if (r.kind !== "conversation") { foreign.push({ text: r.kind === "tool" ? r.text.split("\n").slice(2).join("\n") : r.text, ts: ts || 0 }); continue; }
    if (goes(r) && r.source === "transcript" && (r.role === "user" || r.role === "assistant") && Number.isFinite(ts)) sources.push({ text: r.text, ts });
  }
  return { sources, foreign };
}

function written(r: RemovalRow): { began: number; ended: number } {
  const ts = Date.parse(String(r.ts));
  if (r.source !== "memory" || r.agent !== "claude") return { began: ts, ended: ts };
  try { const s = statSync(r.path); return { began: s.birthtimeMs || NaN, ended: s.mtimeMs }; } catch { return { began: NaN, ended: NaN }; }
}

export function copyRows(be: Backend, text: ChatText, skip: Set<number>): { id: number; runs: string[] }[] {
  const foreign = new Map<string, number>();
  for (const f of text.foreign) for (const run of runsOf(f.text)) foreign.set(run, Math.min(f.ts, foreign.get(run) ?? Infinity));
  const first = new Map<string, number>(), probes = new Set<string>();
  for (const s of text.sources) {
    const w = words(s.text);
    for (const run of runsOf(s.text)) {
      const seen = first.get(run);
      if (!((foreign.get(run) ?? Infinity) <= s.ts) && (seen === undefined || s.ts < seen)) first.set(run, s.ts);
    }
    if (w.length >= RUN) for (let i = 0; i + PROBE <= w.length; i += PROBE) probes.add(w.slice(i, i + PROBE).join(" "));
  }
  if (!first.size) return [];
  const candidates = new Set<number>();
  for (const p of probes) for (const id of be.phraseDocs(p.split(" "))) if (!skip.has(id)) candidates.add(id);
  const ids = [...candidates], held: { id: number; began: number; runs: string[] }[] = [];
  const stock = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) for (const r of be.removalRows(ids.slice(i, i + 500))) {
    const runs = runsOf(r.text).filter((run) => first.has(run));
    if (!runs.length) continue;
    const { began, ended } = written(r);
    for (const run of runs) if (ended < first.get(run)!) stock.add(run);
    const eligible = r.source === "transcript" ? r.kind === "conversation" && (r.role === "user" || r.role === "assistant")
      : r.source === "memory" && r.agent === "claude";
    if (eligible) held.push({ id: r.id, began, runs });
  }
  return held.map((h) => ({ id: h.id, runs: h.runs.filter((run) => !stock.has(run) && h.began > first.get(run)!) }))
    .filter((h) => h.runs.length);
}

const textOf = (c: unknown): string => typeof c === "string" ? c : Array.isArray(c) ? c.map((b) => (typeof b?.text === "string" ? b.text : "")).join("\n") : "";

export function trailCalls(be: Backend, projectsDir: string, dataDir: string, hashes: Set<string>, skipChats: Set<string>): { key: string; file: string; chat: string }[] {
  const byChat = new Map<string, { at: number; id: RegExp }[]>();
  for (const t of readTrail(dataDir)) {
    if (skipChats.has(t.chat) || !t.hashes.some((h) => hashes.has(h))) continue;
    const ids = be.idsOfHashes(t.hashes.filter((h) => hashes.has(h)));
    if (!ids.length) continue;
    const list = byChat.get(t.chat) ?? [];
    const alt = ids.join("|");
    list.push({ at: Date.parse(t.ts), id: new RegExp(`"id"\\s*:\\s*(?:${alt})(?!\\d)|\\[\\s*(?:${alt})\\s*,\\s*"(?:user|assistant|agent-prompt|note)"|\\bid (?:${alt}) ·|^## Chat \\d+, id (?:${alt}), |^(?:${alt}) (?:\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d|no date) [\\w-]+: `, "m") });
    byChat.set(t.chat, list);
  }
  const out = new Map<string, { key: string; file: string; chat: string }>();
  for (const [chat, lines] of byChat) for (const fp of chatFiles(projectsDir, chat)) {
    let text = "";
    try { text = readFileSync(fp, "utf8"); } catch { continue; }
    for (const line of text.split("\n")) {
      if (!line.includes('"tool_result"')) continue;
      let ev: { timestamp?: unknown; message?: { content?: unknown } };
      try { ev = JSON.parse(line); } catch { continue; }
      const at = Date.parse(String(ev.timestamp));
      const near = lines.filter((l) => Math.abs(at - l.at) <= TRAIL_SLACK_MS);
      const content = ev.message?.content;
      if (!near.length || !Array.isArray(content)) continue;
      for (const b of content) {
        if (b?.type !== "tool_result" || typeof b.tool_use_id !== "string") continue;
        const said = textOf(b.content);
        if (near.some((l) => l.id.test(said))) out.set(`${fp}\n${b.tool_use_id}`, { key: b.tool_use_id, file: fp, chat });
      }
    }
  }
  return [...out.values()];
}

export type CascadeFound = { rows: number[]; notes: { id: number; path: string }[]; calls: { key: string; file: string; chat: string }[]; chats: number; drops: Map<string, { runs: string[]; calls: string[] }> };

export function findCascade(be: Backend, projectsDir: string, dataDir: string, text: ChatText, hashes: string[], skip: Set<number>, skipChats: Set<string>): CascadeFound {
  const found = copyRows(be, text, skip);
  const runsOfRow = new Map(found.map((c) => [c.id, c.runs]));
  const meta = be.removalRows(found.map((c) => c.id));
  const notes = meta.filter((r) => r.source === "memory").map((r) => ({ id: r.id, path: r.path }));
  const copies = meta.filter((r) => r.source !== "memory" && !(r.session_id && skipChats.has(r.session_id)));
  const calls = trailCalls(be, projectsDir, dataDir, new Set([...hashes, ...copies.map((r) => r.hash)]), skipChats);
  const answers = new Set(calls.map((c) => c.key));
  const toolRows = [...new Set(calls.map((c) => c.chat))].flatMap((chat) => be.sessionRows(chat).filter((r) => r.key && answers.has(r.key) && !skip.has(r.id)).map((r) => r.id));
  const rows = [...new Set([...copies.map((r) => r.id), ...toolRows])];
  const chats = new Set([...copies.map((r) => r.session_id ?? r.path), ...calls.map((c) => c.chat)]).size;
  const drops = new Map<string, { runs: string[]; calls: string[] }>();
  const dropOf = (chat: string) => drops.get(chat) ?? drops.set(chat, { runs: [], calls: [] }).get(chat)!;
  for (const r of copies) if (r.session_id) dropOf(r.session_id).runs.push(...(runsOfRow.get(r.id) ?? []));
  for (const c of calls) dropOf(c.chat).calls.push(c.key);
  return { rows, notes, calls, chats, drops };
}

export function cascadeSummary(f: CascadeFound): string {
  const parts = [`${f.rows.length} message(s) and ${f.calls.length} search answer(s) in ${f.chats} other chat(s)`];
  if (f.notes.length) parts.push(`${f.notes.length} note(s)`);
  return parts.join(" and ");
}

function unlist(note: string): void {
  const index = join(dirname(note), "MEMORY.md"), link = `](${basename(note)})`;
  if (!existsSync(index)) return;
  const text = readFileSync(index, "utf8"), kept = text.split("\n").filter((l) => !l.includes(link)).join("\n");
  if (kept !== text) writeFileSync(index, kept);
}

export async function runCascade(be: Backend, f: CascadeFound, opts: { projectsDir: string; redactSecrets: boolean; dataDir: string }, log: (s: string) => void = () => {}): Promise<CascadeFound> {
  if (f.rows.length) {
    const plan = await planRemoval(be, f.rows, { projectsDir: opts.projectsDir, redactSecrets: opts.redactSecrets, syncing: true });
    for (const r of plan.refused) log(`\nforget: a copy (row ${r.id}) stays: ${r.reason}\n`);
    await removeTurns(be, plan, opts.dataDir, dirname(opts.projectsDir));
  }
  for (const n of f.notes) {
    try { rmSync(n.path, { force: true }); be.forgetRows([], [n.id], []); unlist(n.path); }
    catch (e) { log(`\nforget: the note ${n.path} holds a copy and stays: ${(e as Error).message}\n`); }
  }
  if (f.calls.length) be.recordRemoval([], f.calls.map(({ key, file }) => ({ key, file })));
  if (f.drops.size) {
    try { recordLiveDrops(liveDropDir(opts.dataDir), f.drops, liveSessions(opts.projectsDir)); }
    catch (e) { log(`\nforget: an open chat keeps its copy in memory until it closes: ${(e as Error).message}\n`); }
  }
  if (f.rows.length || f.notes.length || f.calls.length) log(`\nforget: the cascade deleted ${cascadeSummary(f)}\n`);
  return f;
}

export async function previewForget(be: Backend, projectsDir: string, dataDir: string, sid: string, redactSecrets: boolean): Promise<CascadeFound> {
  const claude = READERS.find((r) => r.id === "claude")!;
  const rows: Row[] = [];
  for (const fp of chatFiles(projectsDir, sid)) rows.push(...await claude.rows(fp, { redactSecrets }));
  const elsewhere = be.hashesElsewhere(rows.map((r) => r.hash), sid);
  const goes = new Set(rows.filter((r) => !elsewhere.has(r.hash)).map((r) => r.hash));
  const own = new Set(be.sessionRows(sid).map((r) => r.id));
  return findCascade(be, projectsDir, dataDir, chatText(rows, (r) => goes.has(r.hash)), [...goes], own, new Set([sid]));
}
