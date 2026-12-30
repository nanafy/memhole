import { closeSync, createReadStream, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, unlinkSync, writeSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Backend, RemovalRow } from "./backend.ts";
import { READERS, REMOVED, type Row } from "./harnesses.ts";
import { IN_CALL } from "./markers.mjs";
import { walkSources } from "./ingest.ts";
import { linesOf } from "./lines.mjs";
import { renameRetryingAsync } from "./rename.mjs";
import { liveSessions } from "./live-sessions.ts";
import { SETTLE_MS, closedChats, quietFor } from "./closed-chats.mjs";
import { forgetCuts, forgottenSessions } from "./forget-list.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { COPY_LINE, isTyped, newTraces, scrubCopy, traceLine, traceText, type Traces } from "./line-traces.ts";
import { dropTyped, dumpsOf } from "./forget-clean.ts";
import { dropRecallLog } from "./migrations/recall-log.ts";
import { forgetMarks } from "./repeat-marks.ts";
import { liveDropDir, recordLiveDrops } from "./live-drop.mjs";
import { MARKER_TOOL } from "./visibility.ts";

export type RemovalPlan = { id: number; role: string | null; ts: string | null; preview: string; key: string | null; files: string[]; waits?: string[]; indexOnly?: boolean };
export type Refusal = { id: number; reason: string };
export type Plan = { remove: RemovalPlan[]; refused: Refusal[]; stamps: Record<string, string> };
export type RemoveOpts = { projectsDir: string; redactSecrets: boolean; now?: number; syncing?: boolean; codexIndexOnly?: boolean };

const claude = READERS.find((r) => r.id === "claude")!;
const QUIET_MS = 60_000;

export { liveSessions };

const stampOf = (fp: string) => { const st = statSync(fp); return `${st.size}:${st.mtimeMs}`; };

const sessionOf = (fp: string) => (basename(dirname(fp)) === "subagents" ? basename(dirname(dirname(fp))) : basename(fp, ".jsonl"));

const inUse = (fp: string, live: Set<string>, closed: Map<string, number>, now: number) => {
  const sid = sessionOf(fp), written = statSync(fp).mtimeMs;
  return live.has(sid) || now - written < quietFor(closed, sid, written, QUIET_MS);
};

export function scrubDue(be: Backend, projectsDir: string, now = Date.now()): boolean {
  const closed = closedChats();
  if (!closed.size) return false;
  const live = liveSessions(projectsDir);
  return be.scrubsWaiting().some(({ file }) => {
    const sid = sessionOf(file), at = closed.get(sid);
    if (at === undefined || (live.has(sid) && now - at > QUIET_MS)) return false;
    try { return quietFor(closed, sid, statSync(file).mtimeMs, QUIET_MS) < QUIET_MS; } catch { return false; }
  });
}

export async function settleClosed(be: Backend, projectsDir: string, timeoutMs = 20_000): Promise<void> {
  const started = Date.now(), config = readUserConfigOrNull();
  const due = new Set([...forgottenSessions(config), ...forgetCuts(config).keys(), ...be.scrubsWaiting().map((s) => sessionOf(s.file))]);
  const chats = [...closedChats()].filter(([sid, at]) => due.has(sid) && started - at < QUIET_MS).map(([sid]) => sid);
  if (!chats.length) return;
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  while (Date.now() - started < timeoutMs && chats.some((sid) => liveSessions(projectsDir).has(sid))) await wait(250);
  await wait(SETTLE_MS);
}

export const isLineKey = (key: unknown): key is string => typeof key === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(key);

export const PIECE = 16 * 1024 * 1024;

function kindAt(p: string): "folder" | "file" | "dangling" | "gone" | "unknown" {
  const missing = (e: unknown) => ["ENOENT", "ENOTDIR"].includes((e as NodeJS.ErrnoException)?.code ?? "");
  try {
    return statSync(p).isDirectory() ? "folder" : "file";
  } catch (e) {
    if (!missing(e)) return "unknown";
    try { return lstatSync(p).isSymbolicLink() ? "dangling" : "gone"; } catch (e2) { return missing(e2) ? "gone" : "unknown"; }
  }
}

const MANY_KEYS = 32;
const ID = Buffer.from('id":"');

function filesHolding(root: string, keys: string[], unread: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const usable = keys.filter(isLineKey);
  if (!usable.length) return out;
  const at = kindAt(root);
  if (at === "gone") return out;
  if (at !== "folder") { unread.push(root); return out; }
  const needles = usable.map((k) => Buffer.from(k));
  const index = usable.length >= MANY_KEYS ? new Map(usable.map((k, i) => [k, i])) : null;
  const overlap = needles.reduce((most, n) => Math.max(most, n.length), 1) + ID.length;
  const buf = Buffer.alloc(PIECE + overlap);
  for (const fp of walkSources(root, false, unread)) {
    if (!fp.endsWith(".jsonl")) continue;
    const found = new Set<number>();
    let fd: number | null = null;
    try {
      fd = openSync(fp, "r");
      for (let pos = 0, kept = 0; ;) {
        const n = readSync(fd, buf, kept, PIECE, pos);
        if (!n) break;
        pos += n;
        const piece = buf.subarray(0, kept + n);
        if (!index) needles.forEach((needle, i) => { if (!found.has(i) && piece.includes(needle)) found.add(i); });
        else for (let at = piece.indexOf(ID); at >= 0; at = piece.indexOf(ID, at + ID.length)) {
          const from = at + ID.length, end = piece.indexOf(0x22, from);
          const i = end < 0 || end - from > 200 ? undefined : index.get(piece.toString("latin1", from, end));
          if (i !== undefined) found.add(i);
        }
        kept = Math.min(overlap, piece.length);
        buf.copyWithin(0, piece.length - kept, piece.length);
      }
    } catch {
      unread.push(fp);
      continue;
    } finally {
      if (fd !== null) closeSync(fd);
    }
    if (found.size) out.set(fp, usable.filter((_, i) => found.has(i)));
  }
  return out;
}

export async function planRemoval(be: Backend, named: number[], opts: RemoveOpts): Promise<Plan> {
  const ids = be.withTwins(named), rows = new Map(be.removalRows(ids).map((r) => [r.id, r]));
  const remove: RemovalPlan[] = [], refused: Refusal[] = [];
  const located: { row: RemovalRow; key: string | null }[] = [];
  const preview = (row: RemovalRow) => row.text.slice(0, 120).replace(/\s+/g, " ");
  const read = new Map<string, Promise<Row[]>>();
  const rowsOf = (fp: string, redactSecrets: boolean) => {
    const k = `${redactSecrets}:${fp}`;
    if (!read.has(k)) read.set(k, claude.rows(fp, { redactSecrets }));
    return read.get(k)!;
  };
  const todo = [...ids];
  for (const id of todo) {
    const row = rows.get(id);
    if (!row) { refused.push({ id, reason: "no row with this id" }); continue; }
    if (row.tool?.endsWith(MARKER_TOOL)) { refused.push({ id, reason: "a private mark stays: without it, the private messages it covers would show in every search" }); continue; }
    if (opts.codexIndexOnly && row.agent !== "codex") { refused.push({ id, reason: "--codex-index-only only accepts Codex turns; no source files are changed" }); continue; }
    if (opts.codexIndexOnly && row.agent === "codex") { remove.push({ id, role: row.role, ts: row.ts, preview: preview(row), key: null, files: [], indexOnly: true }); continue; }
    if (row.source === "memory" || row.source === "document") { refused.push({ id, reason: `a note mirrors its file; edit or delete ${row.path}` }); continue; }
    const unwritable = row.agent === "codex" ? "codex turns cannot be removed from their file: each one's identity chains every turn before it"
      : row.agent !== "claude" ? `${row.agent} turns cannot be removed from their file yet`
      : row.source !== "transcript" && row.source !== "tool" ? `${row.source} rows cannot be removed from their file` : null;
    if (unwritable && opts.syncing) { remove.push({ id, role: row.role, ts: row.ts, preview: preview(row), key: null, files: [], indexOnly: true }); continue; }
    const codexOnly = row.agent === "codex" ? "; --codex-index-only removes a Codex turn locally without rewriting its rollout" : "";
    if (unwritable) { refused.push({ id, reason: `${unwritable}; with sync on, rm removes it from the index and the other machines${codexOnly}` }); continue; }
    if (!existsSync(row.path)) { located.push({ row, key: row.key }); continue; }
    let key: string | null | undefined;
    for (const redactSecrets of [opts.redactSecrets, !opts.redactSecrets]) {
      const all = await rowsOf(row.path, redactSecrets);
      key = all.find((r) => r.hash === row.hash)?.key;
      if (!key) continue;
      const again = row.ts ? all.filter((r) => r.key !== key && r.ts === row.ts && r.role === row.role && r.text === row.text).map((r) => r.hash) : [];
      for (const r of again.length ? be.removalRows(be.idsOfHashes(again)) : []) if (!rows.has(r.id)) { rows.set(r.id, r); todo.push(r.id); }
      break;
    }
    if (!key && be.isTombed(row.hash)) { located.push({ row, key: null }); continue; }
    if (!key) { refused.push({ id, reason: `could not find this turn in ${row.path}` }); continue; }
    located.push({ row, key });
  }

  const keys = located.flatMap((l) => (l.key ? [l.key] : []));
  const unread: string[] = [];
  const holding = keys.length ? filesHolding(opts.projectsDir, keys, unread) : new Map<string, string[]>();
  if (unread.length) throw new Error(`could not read ${unread.join(", ")}, so rm cannot tell whether it holds these turns; make it readable or move it, then run rm again`);
  const live = liveSessions(opts.projectsDir), closed = closedChats();
  const now = opts.now ?? Date.now();
  const left = new Map<string, Set<string>>();
  for (const [fp, held] of holding) left.set(fp, await scrubbable(fp, held));
  for (const { row, key } of located) {
    const held = key ? [...left].filter(([, ks]) => ks.has(key)).map(([fp]) => fp) : [];
    const waits = held.filter((fp) => inUse(fp, live, closed, now));
    remove.push({ id: row.id, role: row.role, ts: row.ts, preview: preview(row), key, files: held.filter((fp) => !waits.includes(fp)), waits });
  }
  const stamps: Record<string, string> = {};
  for (const p of remove) for (const fp of p.files) stamps[fp] ??= stampOf(fp);
  return { remove, refused, stamps };
}

const RESULT_COPIES = ["toolUseResult", "classifierMetaLines", "userFeedback"];

export const CHAT_ATTACHMENT = /^(queued_command|file|edited_text_file|compact_file_reference|plan_file_reference|task_reminder|task_status|goal_status|hook_\w+)$/;
const NAMES = new Set(["type", "kind", "role", "id", "status", "taskId", "taskType", "hookName", "hookEvent", "toolUseID", "commandMode", "source_uuid", "delivery_id", "timestamp"]);

const blanked = (o: any): any => typeof o === "string" ? REMOVED : Array.isArray(o) ? o.map(blanked)
  : o && typeof o === "object" ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, NAMES.has(k) && typeof v === "string" ? v : blanked(v)])) : o;

export function scrubEvent(ev: unknown, key: string): boolean {
  let changed = false;
  let ownsCall = false;
  const find = (o: any): void => {
    if (ownsCall || !o || typeof o !== "object") return;
    if (Array.isArray(o)) { o.forEach(find); return; }
    if ((o.type === "tool_use" && o.id === key) || (o.type === "tool_result" && o.tool_use_id === key)) { ownsCall = true; return; }
    for (const v of Object.values(o)) find(v);
  };
  find(ev);
  const visit = (o: any): void => {
    if (Array.isArray(o)) { o.forEach(visit); return; }
    if (!o || typeof o !== "object") return;
    if (o.uuid === key && o.message && typeof o.message === "object") {
      const c = o.message.content;
      if (typeof c === "string") o.message.content = REMOVED;
      else if (Array.isArray(c) && c.some((b) => ["text", "thinking", "redacted_thinking", "image", "document"].includes(b?.type))) {
        o.message.content = [{ type: "text", text: REMOVED }, ...c.filter((b) => b?.type === "tool_use" || b?.type === "tool_result")];
      }
      changed = true;
    }
    if (o.uuid === key && CHAT_ATTACHMENT.test(o.attachment?.type)) {
      o.attachment = blanked(o.attachment);
      if (Array.isArray(o.attachment.prompt)) o.attachment.prompt = REMOVED;
      if (o.rendered) o.rendered = blanked(o.rendered);
      changed = true;
    }
    if (o.uuid === key && o.type === "system" && typeof o.content === "string" && o.subtype !== "compact_boundary") { o.content = REMOVED; changed = true; }
    if (o.type === "tool_use" && o.id === key) { o.input = {}; changed = true; }
    if (ownsCall && Object.hasOwn(o, key)) { o[key] = {}; changed = true; }
    if (o.type === "tool_result" && o.tool_use_id === key) { o.content = REMOVED; changed = true; }
    if (o.message && (RESULT_COPIES.some((f) => f in o) || o.mcpMeta) && JSON.stringify(o.message).includes(`"tool_use_id":"${key}"`)) {
      for (const f of RESULT_COPIES) if (f in o) { o[f] = REMOVED; changed = true; }
      if (o.mcpMeta && typeof o.mcpMeta === "object" && "structuredContent" in o.mcpMeta) { o.mcpMeta.structuredContent = REMOVED; changed = true; }
    }
    for (const v of Object.values(o)) visit(v);
  };
  visit(ev);
  return changed;
}

const closed = async (s: ReturnType<typeof createReadStream> | null) => {
  if (!s || s.closed) return;
  s.on("error", () => {});
  s.destroy();
  await new Promise((done) => s.once("close", done));
};

async function scrubbable(fp: string, keys: string[], traces?: Traces): Promise<Set<string>> {
  const left = new Set<string>();
  const input = createReadStream(fp);
  try {
    for await (const line of linesOf(input)) {
      for (const k of keys) {
        if ((!traces && left.has(k)) || !line.includes(k)) continue;
        let ev: unknown;
        try { ev = JSON.parse(line); } catch { break; }
        if (traces) traceLine(ev, k, traces);
        const was = JSON.stringify(ev);
        scrubEvent(ev, k);
        if (JSON.stringify(ev) !== was) left.add(k);
      }
      if (!traces && left.size === keys.length) break;
    }
    return left;
  } finally {
    await closed(input);
  }
}

async function scrubFile(fp: string, keys: string[], stamp: string, traces: Traces): Promise<void> {
  const tmp = `${fp}.${process.pid}.rm-tmp`;
  const fd = openSync(tmp, "w");
  let input: ReturnType<typeof createReadStream> | null = null;
  try {
    const size = statSync(fp).size;
    const last = Buffer.alloc(1);
    if (size) { const rfd = openSync(fp, "r"); try { readSync(rfd, last, 0, 1, size - 1); } finally { closeSync(rfd); } }
    const endsWithNewline = size > 0 && last[0] === 0x0a;
    input = createReadStream(fp);
    let first = true, rewrote = false;
    for await (const line of linesOf(input)) {
      let out = line;
      const held = keys.filter((k) => line.includes(k));
      const copy = COPY_LINE.test(line);
      if (held.length || copy) {
        try {
          const ev = JSON.parse(line);
          const was = JSON.stringify(ev);
          for (const k of held) scrubEvent(ev, k);
          if (copy) scrubCopy(ev, traces);
          const now = JSON.stringify(ev);
          if (now !== was) { out = now; rewrote = true; }
        } catch {  }
      }
      writeSync(fd, (first ? "" : "\n") + out);
      first = false;
    }
    if (endsWithNewline) writeSync(fd, "\n");
    closeSync(fd);
    await closed(input);
    if (!rewrote) { unlinkSync(tmp); return; }
    if (stampOf(fp) !== stamp) throw new Error(`${fp} changed while rm rewrote it; the next sweep scrubs it once it is quiet`);
    await renameRetryingAsync(tmp, fp);
  } catch (e) {
    try { closeSync(fd); } catch {  }
    await closed(input);
    try { unlinkSync(tmp); } catch {  }
    throw e;
  }
}

const sessionDirOf = (fp: string) => (basename(dirname(fp)) === "subagents" ? dirname(dirname(fp)) : fp.replace(/\.jsonl$/, ""));

const claudeHomeOf = (fp: string) => dirname(dirname(dirname(sessionDirOf(fp))));

export function savedOutputs(files: string[], keys: string[], saved = new Set<string>()): string[] {
  const out = new Set<string>(), ids = new Set(keys);
  for (const fp of files) {
    const dir = join(sessionDirOf(fp), "tool-results");
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) if (saved.has(f) || ids.has(f.split(".")[0])) out.add(join(dir, f));
  }
  return [...out];
}

export const dropOutput = (path: string) => rmSync(path, { recursive: basename(path).startsWith("pdf-"), force: true });

export type RemovalResult = { removed: number[]; files: string[]; outputs: string[]; waiting: string[] };

const stampNow = (fp: string) => { try { return stampOf(fp); } catch { return null; } };

async function finishFile(be: Backend, fp: string, keys: string[], stamp: string): Promise<{ rewrote: boolean; outputs: string[] }> {
  const traces = newTraces();
  const rewrote = (await scrubbable(fp, keys, traces)).size > 0;
  const outputs = savedOutputs([fp], keys, traces.saved);
  outputs.forEach(dropOutput);
  if (traces.texts.size && !dropTyped(claudeHomeOf(fp), sessionOf(fp), (h) => isTyped(h, traces, claudeHomeOf(fp)))) throw new Error("history.jsonl is locked");
  if (rewrote) await scrubFile(fp, keys, stamp, traces);
  for (const k of keys) be.scrubbed(k, fp);
  return { rewrote, outputs };
}

export async function applyRemoval(be: Backend, plan: Plan): Promise<RemovalResult> {
  const byFile = new Map<string, string[]>(), later = new Map<string, string[]>();
  const add = (to: Map<string, string[]>, fp: string, keys: string[]) => to.set(fp, [...(to.get(fp) ?? []), ...keys]);
  for (const p of plan.remove) {
    for (const fp of p.files) add(byFile, fp, [p.key!]);
    for (const fp of p.waits ?? []) add(later, fp, [p.key!]);
  }
  for (const [fp, keys] of byFile) if (stampNow(fp) !== plan.stamps[fp]) { add(later, fp, keys); byFile.delete(fp); }
  const entries = (m: Map<string, string[]>) => [...m].flatMap(([file, keys]) => keys.map((key) => ({ key, file })));
  const search = [...new Set([...later.values()].flat())].map((key) => ({ key, file: "" }));
  be.recordRemoval(plan.remove.map((p) => ({ id: p.id, key: p.key })), [...entries(byFile), ...entries(later), ...search]);
  const files: string[] = [], outputs = new Set<string>(), waiting: string[] = [...later.keys()];
  for (const [fp, keys] of byFile) {
    try {
      const done = await finishFile(be, fp, keys, plan.stamps[fp]);
      for (const f of done.outputs) outputs.add(f);
      if (done.rewrote) files.push(fp);
    } catch {
      waiting.push(fp);
    }
  }
  be.purgeDocs(plan.remove.map((p) => p.id), "local");
  be.purgeTombed();
  return { removed: plan.remove.map((p) => p.id), files, outputs: [...outputs], waiting };
}

export async function removeTurns(be: Backend, plan: Plan, dataDir: string, claudeHome: string): Promise<RemovalResult & { saved: string[]; logStays: boolean; keywordsStay: string | null; historyStays: boolean }> {
  const ids = plan.remove.map((p) => p.id), hashes = [...be.docHashes(ids).values()];
  const typed = new Map<string, Traces>(), rows = be.removalRows(ids);
  for (const r of rows) {
    if (r.agent !== "claude" || r.role !== "user" || !r.session_id) continue;
    if (!typed.has(r.session_id)) typed.set(r.session_id, newTraces());
    traceText(r.text, Date.parse(r.ts ?? "") || 0, typed.get(r.session_id)!);
  }
  const res = await applyRemoval(be, plan);
  let historyStays = false;
  for (const [sid, t] of typed) {
    let done = false;
    try { for (let i = 0; !(done = dropTyped(claudeHome, sid, (h) => isTyped(h, t, claudeHome))) && i < 110; i++) await new Promise((next) => setTimeout(next, 100)); } catch {  }
    historyStays ||= !done;
  }
  dropRecallLog(dataDir);
  for (const f of dumpsOf([...new Set(rows.map((r) => r.project))])) try { rmSync(f, { force: true }); } catch {  }
  const drops = new Map<string, { runs: string[]; calls: string[]; texts: string[] }>();
  for (const r of rows) {
    if (r.agent !== "claude" || !r.session_id) continue;
    if (!drops.has(r.session_id)) drops.set(r.session_id, { runs: [], calls: [], texts: [] });
    if ((r.source === "tool" || r.tool === IN_CALL) && r.key) drops.get(r.session_id)!.calls.push(r.key);
    else drops.get(r.session_id)!.texts.push(r.text);
  }
  try { recordLiveDrops(liveDropDir(dataDir), drops, liveSessions(join(claudeHome, "projects"))); } catch {  }
  const saved = forgetMarks(hashes, (h) => be.idsOfHashes([h]).length > 0);
  let keywordsStay: string | null = null;
  try { be.optimizeKeywords(); } catch (e) { keywordsStay = (e as Error).message; }
  const logStays = !be.checkpointTruncate();
  return { ...res, saved, logStays, keywordsStay, historyStays };
}

function search(root: string, keys: string[]): { entries: { key: string; file: string }[]; read: boolean } {
  const unread: string[] = [];
  const found = [...filesHolding(root, keys, unread)].flatMap(([file, held]) => held.map((key) => ({ key, file })));
  const below = unread.filter((p) => p !== root);
  return { entries: [...found, ...below.flatMap((file) => keys.map((key) => ({ key, file })))], read: below.length === unread.length };
}

export async function scrubWaiting(be: Backend, projectsDir: string, now = Date.now(), log: (s: string) => void = () => {}): Promise<number> {
  const waiting = () => {
    const byPath = new Map<string, string[]>();
    for (const s of be.scrubsWaiting()) byPath.set(s.file, [...(byPath.get(s.file) ?? []), s.key]);
    return byPath;
  };
  let live: Set<string> | null = null;
  const closed = closedChats();
  const busy = (fp: string) => inUse(fp, (live ??= liveSessions(projectsDir)), closed, now);
  const first = waiting();
  const held = new Set<string>();
  for (const [path, keys] of first) {
    try { if (path !== "" && kindAt(path) === "file" && busy(path)) for (const k of keys) held.add(k); } catch {  }
  }
  const searches: { root: string; entry: string; keys: string[] }[] = [];
  for (const [path, keys] of first) {
    if (path === "") {
      const usable = keys.filter(isLineKey);
      if (usable.length < keys.length) be.scrubsFound(keys.filter((k) => !isLineKey(k)), []);
      const due = usable.filter((k) => !held.has(k));
      if (due.length && kindAt(projectsDir) === "folder") searches.push({ root: projectsDir, entry: "", keys: due });
    } else if (kindAt(path) === "folder") {
      const due = keys.filter((k) => !held.has(k));
      if (due.length) searches.push({ root: path, entry: path, keys: due });
    }
  }
  const searched: typeof searches = [];
  for (const s of searches) {
    try {
      const { entries, read } = search(s.root, s.keys);
      be.scrubsFound([], entries);
      if (read) searched.push(s);
    } catch (e) {
      log(`\nscrub: the search of ${s.root} waits for the next sweep: ${(e as Error).message}\n`);
    }
  }
  const byFile = waiting();
  byFile.delete("");
  const asked = new Set(searched.flatMap((s) => s.keys));
  const running = new Set<string>();
  let done = 0;
  for (const [fp, keys] of byFile) {
    try {
      const at = kindAt(fp);
      if (at === "file") {
        if (busy(fp)) {
          const open = keys.filter((k) => asked.has(k));
          if (open.length) for (const k of await scrubbable(fp, open)) running.add(k);
          continue;
        }
        await finishFile(be, fp, keys, stampOf(fp));
      } else if (at === "gone" && kindAt(dirname(fp)) === "folder") {
        savedOutputs([fp], keys).forEach(dropOutput);
        for (const k of keys) be.scrubbed(k, fp);
      } else {
        if (at === "unknown") log(`\nscrub: ${fp} cannot be checked and waits for the next sweep\n`);
        continue;
      }
      done++;
    } catch (e) {
      log(`\nscrub: ${fp} waits for the next sweep: ${(e as Error).message}\n`);
    }
  }
  for (const s of searched) for (const k of s.keys) if (!running.has(k)) be.scrubbed(k, s.entry);
  return done;
}
