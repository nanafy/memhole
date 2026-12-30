import { readFileSync, readdirSync, realpathSync, statSync, existsSync, type Dirent } from "node:fs";
import { basename, dirname, join, normalize, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { makeBackend } from "./backend.ts";
import { migrateAgent } from "./migrations/agent.ts";
import { migrateFtsContentless } from "./migrations/fts-contentless.ts";
import { repairCodexRows } from "./migrations/codex-rows.ts";
import { dropRecallLog } from "./migrations/recall-log.ts";
import { chunkText } from "./chunk.ts";
import { READERS, readerChosen, type Reader, type Row, type Unit } from "./harnesses.ts";
import { GaveUp, LeftOut, stopPdfReader } from "./pdf.ts";
import { getConfig, readIndexSettings, type GpuMode, type IndexSettings, type MemoryConfig } from "./config.ts";
import { settingText } from "./settings.ts";
import { EMBED } from "./models.ts";
import { isHardRefusal, isSoftRefusal, refusalLoopIds } from "./refusal.ts";
import { ensureGpuRuntime } from "./gpu.ts";
import { INDEX_TOOLS } from "./names.mjs";
import { acquireIngestLock, heldIngestLock } from "./ingest-lock.ts";
import { RestoreHold, holdAt } from "./restore-hold.ts";
import { stopOwnedServer } from "./embed-stop.mjs";
import { MARKER_TOOL } from "./visibility.ts";
import { forgetCuts, forgottenChats, forgottenSessions, inCut, isSessionId, partCuts } from "./forget-list.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { codexContextFiles } from "./codex-context.mjs";
import { fingerprintsAt, installedVersionAt } from "./reader-fingerprint.mjs";
import { ENTRY_ROOT, entryArgs } from "./entries.mjs";
import type { Encoder } from "./encoder.ts";

export const embedUrl = () => getConfig().embedUrl;

const BATCH = 200;
export const DOC_PREFIX = EMBED.docPrefix;

export const MAX_CHARS = 4000;

export const wellFormed = (s: string) =>
  s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const REQUEST = 64, IN_FLIGHT = 4;

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const out: number[][][] = [];
  let next = 0;
  const lane = async () => {
    while (next * REQUEST < texts.length) { const i = next++; out[i] = await request(texts.slice(i * REQUEST, (i + 1) * REQUEST)); }
  };
  await Promise.all(Array.from({ length: IN_FLIGHT }, lane));
  return out.flat();
}

async function request(texts: string[], cap = MAX_CHARS, netTries = 0): Promise<number[][]> {
  let res: Response;
  try {
    res = await fetch(embedUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: texts.map((t) => DOC_PREFIX + wellFormed(t.slice(0, cap))), model: "embeddinggemma", encoding_format: "float" }),
    });
  } catch (e) {
    if (netTries < 30) {
      if (netTries === 0) process.stdout.write(`\n  [embed server unreachable — waiting for it to come back...]`);
      await sleep(4000);
      return request(texts, cap, netTries + 1);
    }
    throw new Error(`embed server unreachable after retries: ${(e as Error).message}`);
  }
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 500 && /too large to process/.test(body)) {
      if (texts.length > 1) {
        const mid = Math.ceil(texts.length / 2);
        return [...await request(texts.slice(0, mid), cap, netTries), ...await request(texts.slice(mid), cap, netTries)];
      }
      if (cap > 500) return request(texts, Math.floor(cap / 2), netTries);
    }
    if (res.status >= 500 && netTries < 30) { await sleep(4000); return request(texts, cap, netTries + 1); }
    throw new Error(`embed server ${res.status}: ${body}`);
  }
  const json = await res.json() as { data: { embedding: number[] }[] };
  return json.data.map((d) => d.embedding);
}

type Walked = { path: string; real: string };

function* walk(dir: string, real: string, skip: (name: string) => boolean, unread: string[], linked: Set<string>): Generator<Walked> {
  let entries: Dirent[];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { unread.push(dir); return; }
  for (const e of entries) {
    if (skip(e.name)) continue;
    const p = join(dir, e.name), r = join(real, e.name);
    if (e.isDirectory()) { yield* walk(p, r, skip, unread, linked); continue; }
    if (!e.isSymbolicLink()) { yield { path: p, real: r }; continue; }
    let target: string;
    try { target = realpathSync.native(p); if (!statSync(target).isDirectory()) { yield { path: p, real: target }; continue; } } catch { unread.push(p); continue; }
    if (linked.has(target)) continue;
    linked.add(target);
    yield* walk(p, target, skip, unread, linked);
  }
}

export function passagesFor(row: { kind: string; text: string; tool?: string | null }, tools: string[]): string[] {
  if (row.kind === "conversation") return chunkText(row.text);
  return row.kind === "tool" && row.tool && toolEmbedded(row.tool, tools) ? chunkText(row.text) : [];
}

export function toolEmbedded(name: string, patterns: string[]): boolean {
  if (INDEX_TOOLS.some((t) => name.endsWith(t))) return false;
  return patterns.some((p) => patternRe(p).test(name));
}

const compiled = new Map<string, RegExp>();
const patternRe = (p: string): RegExp => {
  let re = compiled.get(p);
  if (!re) compiled.set(p, re = new RegExp("^" + p.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$"));
  return re;
};

export function agedOut(row: { kind: string; ts: string | null; tool?: string | null }, tools: string[], cutoff: string | null): boolean {
  if (row.tool?.endsWith(MARKER_TOOL)) return false;
  return !!cutoff && row.kind === "tool" && row.ts !== null && row.ts < cutoff && !(row.tool && toolEmbedded(row.tool, tools));
}

export { acquireIngestLock, IngestBusyError } from "./ingest-lock.ts";

export type EmbedProbe = { state: "ready" | "none" } | { state: "foreign"; answer: string };

export async function probeEmbedServer(url = embedUrl()): Promise<EmbedProbe> {
  let r: Response;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: ["x"], model: "e" }),
      signal: AbortSignal.timeout(2000),
    });
  } catch {
    return { state: "none" };
  }
  if (r.status === 503) return { state: "none" };
  if (r.ok) {
    const j = await r.json().catch(() => null) as { data?: { embedding?: number[] }[] } | null;
    if (Array.isArray(j?.data) && (j.data[0]?.embedding?.length ?? 0) > 0) return { state: "ready" };
    return { state: "foreign", answer: `HTTP ${r.status} with no embedding` };
  }
  const said = (await r.text().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 80);
  return { state: "foreign", answer: `HTTP ${r.status}${said ? `: ${said}` : ""}` };
}

export async function embedServerReady(url = embedUrl()): Promise<boolean> {
  return (await probeEmbedServer(url)).state === "ready";
}

export const foreignPortLine = (url: string, answer: string) =>
  `${url} answers but is not an embed server (${answer}), so memhole cannot embed there; ` +
  `point embedUrl in config.json, or EMBED_URL, at a free port to index on the GPU`;

export type Embedder = (texts: string[]) => Promise<number[][]>;

export async function embedInSlices(embed: Embedder, texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += BATCH) out.push(...await embed(texts.slice(i, i + BATCH)));
  return out;
}

async function startGpu(log: (s: string) => void, forced: boolean): Promise<boolean> {
  const cfg = getConfig();
  let bin: string | null;
  try {
    bin = forced ? cfg.llamaServerBin : await ensureGpuRuntime(log);
  } catch (e) {
    log(`GPU setup failed, indexing on CPU: ${(e as Error).message}\n`);
    return false;
  }
  if (!bin) return false;
  spawnSync(process.execPath, [...entryArgs("embed-server"), "start"], { cwd: ENTRY_ROOT, stdio: "inherit", env: { ...process.env, LLAMA_SERVER_BIN: bin } });
  const probe = await probeEmbedServer();
  if (probe.state === "ready") return true;
  log(probe.state === "foreign" ? `${foreignPortLine(embedUrl(), probe.answer)}; indexing on CPU\n` : `llama-server did not answer at ${embedUrl()}; indexing on CPU\n`);
  return false;
}

export function stopIndexServer(dbPath: string): void {
  stopOwnedServer(dbPath, basename(getConfig().embedModelPath));
}

export function releaseIndex(dbPath: string): void {
  const release = heldIngestLock(dbPath);
  if (!release) return;
  try { stopIndexServer(dbPath); } catch {  }
  release();
}

export function releaseOnSignal(dbPath: string): void {
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
    process.on(signal, () => { releaseIndex(dbPath); process.exit(code); });
  }
}

export const gpuWanted = (s: { gpu: GpuMode; gpuAbove: number }, firstIndex: boolean, passages: number): boolean =>
  s.gpu === "on" || (s.gpu === "auto" && (firstIndex || passages > s.gpuAbove));

export function embedderPicker(log: (s: string) => void, encoder?: Encoder, firstIndex: () => boolean = () => false) {
  let cpu: Embedder | null = null;
  let gpu: Promise<boolean> | null = null;
  let foreign: string | null = null;
  let ours = false;
  const sizeMatters = () => (settingText("embedBackend") ?? "auto") === "auto" && readIndexSettings().gpu === "auto" && !firstIndex() && !gpu && foreign === null;
  return Object.assign(async (job = 0): Promise<Embedder> => {
    const mode = settingText("embedBackend") ?? "auto";
    if (mode !== "auto" && mode !== "server" && mode !== "onnx") {
      throw new Error(`EMBED_BACKEND=${JSON.stringify(mode)} is not one of: auto, server, onnx`);
    }
    if (mode !== "onnx" && foreign === null) {
      const probe = await probeEmbedServer();
      if (probe.state === "ready") { ours = true; return embedBatch; }
      if (probe.state === "foreign" && ours) return embedBatch;
      if (probe.state === "foreign") {
        foreign = probe.answer;
        if (mode !== "server") log(`\n${foreignPortLine(embedUrl(), foreign)}; indexing on CPU\n`);
      }
    }
    if (mode !== "onnx" && foreign === null) {
      const s = readIndexSettings(), first = firstIndex();
      if (mode === "server" || gpuWanted(s, first, job)) {
        if (!gpu && mode === "auto" && s.gpu === "auto" && !first) log(`\nmore than ${s.gpuAbove.toLocaleString("en-US")} passages to embed (index.gpuAbove); starting the GPU\n`);
        gpu ??= startGpu(log, mode === "server");
        if (await gpu) { ours = true; return embedBatch; }
      }
    }
    if (mode === "server") {
      throw new Error(foreign === null ? `EMBED_BACKEND=server but no embed server answers at ${embedUrl()}` : `EMBED_BACKEND=server but ${foreignPortLine(embedUrl(), foreign)}`);
    }
    if (!cpu) {
      const enc = encoder ?? (await import("./encoder.ts")).defaultEncoder;
      log(`embedding in-process on CPU, about 6 rows/s (index.gpu decides when the GPU path runs)\n`);
      cpu = async (texts) => (await enc.embedDocs(texts.map((t) => wellFormed(t.slice(0, MAX_CHARS))))).map((v) => Array.from(v));
    }
    return cpu;
  }, { sizeMatters });
}

function walkFiles(root: string, skip: (name: string) => boolean, unread: string[]): Walked[] {
  let real = root;
  try { real = realpathSync.native(root); } catch {  }
  const fwd = (p: string) => p.replace(/\\/g, "/");
  if (statSync(root, { throwIfNoEntry: false })?.isFile()) return [{ path: fwd(root), real: fwd(real) }];
  return [...walk(root, real, skip, unread, new Set())].map((w) => ({ path: fwd(w.path), real: fwd(w.real) }));
}

export function walkSources(root: string, skipHidden = false, unread: string[] = []): string[] {
  return walkFiles(root, (name) => skipHidden && name.startsWith("."), unread).map((w) => w.path);
}

const slashed = (p: string) => normalize(p).replace(/\\/g, "/").replace(/\/+$/, "");

export type IngestResult = { full: boolean; found: number; written: number; memReconciled: number; orphansPurged: number; files: number; unchanged: number; toolsEmbedded: number; toolsAgedOut: number; backlogEmbedded: number };
export type IngestOpts = {
  log?: (s: string) => void;
  encoder?: Encoder;
  before?: IngestStep;
  after?: IngestStep;
  sentenceMs?: number;
  chats?: string[];
  afterChats?: IngestStep;
  needsFull?: (backend: ReturnType<typeof makeBackend>) => boolean;
};
const SENTENCE_MS = 60_000;
export type IngestStep = (backend: ReturnType<typeof makeBackend>, log: (s: string) => void) => Promise<unknown>;

const READ_AHEAD_CHARS = 64 * 1024 * 1024;

export function passagesPast(limit: number, pages: Iterable<string[]>): number {
  let n = 0;
  for (const texts of pages) {
    for (const t of texts) n += chunkText(t).length;
    if (n > limit) break;
  }
  return n;
}

export const readerKey = (fingerprint: string, s: { redactSecrets: boolean; keepToolDays: number | null }) =>
  `${fingerprint}|redact:${s.redactSecrets}|keep:${s.keepToolDays ?? "forever"}`;

declare const __MEMHOLE_READER_FINGERPRINTS__: string;

export function readerFingerprints(root = getConfig().repoRoot): Record<string, string> {
  let found: Record<string, string> = {};
  if (typeof __MEMHOLE_READER_FINGERPRINTS__ === "string") found = JSON.parse(__MEMHOLE_READER_FINGERPRINTS__);
  else found = fingerprintsAt(root, (id: string, e: Error) => console.error(`[ingest] ${id} reader fingerprint: ${e.message}`));
  const version = installedVersionAt(root);
  return Object.fromEntries(READERS.map((r) => [r.id, found[r.id] ?? version]));
}

export const installedVersion = (root = getConfig().repoRoot): string => installedVersionAt(root);

export async function embedBacklog(backend: ReturnType<typeof makeBackend>, pick: (job: number) => Promise<Embedder>, log: (s: string) => void): Promise<number> {
  let done = 0;
  backend.pruneBacklog();
  const pages = function* () {
    for (let rows = backend.backlogRows(BATCH); rows.length; rows = backend.backlogRows(BATCH, rows.at(-1)!.id)) yield rows.map((r) => r.text);
  };
  const job = passagesPast(readIndexSettings().gpuAbove, pages());
  for (;;) {
    const rows = backend.backlogRows(BATCH);
    if (!rows.length) return done;
    const perRow = rows.map((r) => chunkText(r.text));
    const flat = perRow.flat();
    const vecs = flat.length ? await embedInSlices(await pick(job), flat) : [];
    backend.finishBacklog(rows, perRow, vecs);
    done += rows.length;
    log(`\r  embedded ${done.toLocaleString()} pulled rows   `);
  }
}

async function openForSweep(dbPath: string, log: (s: string) => void): Promise<{ backend: ReturnType<typeof makeBackend>; release: () => void }> {
  const release = acquireIngestLock(dbPath, (s) => log(s + "\n"));
  try {
    if (holdAt(dbPath)) throw new RestoreHold();
    if (existsSync(dbPath)) { await migrateAgent(dbPath, log); migrateFtsContentless(dbPath, log); }
    dropRecallLog(dirname(dbPath));
    const backend = makeBackend();
    backend.respaceKeywords(log);
    return { backend, release };
  } catch (e) {
    release();
    throw e;
  }
}

const mirrorKey = (agent: string, path: string) => `${agent}\n${path}`;

type Planned = { r: Reader; fp: string; root: string; unit?: Unit };

type Plan = { files: Planned[]; missingRoots: Map<Reader, string[]>; unreadFiles: string[]; unreadPaths: Set<string>; unreadable: number };

export function planFiles(cfg: MemoryConfig, settings: IndexSettings, readers: Reader[], seenMirror: Set<string>): Plan {
  const walks = new Map<string, { files: Walked[]; unread: string[] }>();
  const walkOnce = (root: string, r: Reader) => {
    const names = r.skipNames ?? [];
    const key = `${!!r.skipHidden}|${names.join("/")}|${root}`;
    let w = walks.get(key);
    if (!w) {
      const unread: string[] = [];
      const skip = (name: string) => (!!r.skipHidden && name.startsWith(".")) || names.includes(name);
      walks.set(key, (w = { files: walkFiles(root, skip, unread), unread }));
    }
    return w;
  };
  const missingRoots = new Map<Reader, string[]>();
  const missing = (r: Reader, paths: string[]) => missingRoots.set(r, [...(missingRoots.get(r) ?? []), ...paths.map(slashed)]);
  const claimed = new Set<string>();
  const files: Planned[] = [];
  const unreadFiles: string[] = [];
  const split = (r: Reader, fp: string, root: string) => {
    if (!r.units) return [{ r, fp, root }];
    try { return r.units(fp).map((unit) => ({ r, fp, root, unit })); } catch {
      if (r.keep === "mirror") seenMirror.add(mirrorKey(r.agent, fp));
      unreadFiles.push(fp);
      return [];
    }
  };
  const unreadPaths = new Set<string>();
  let unreadable = 0;
  for (const r of readers) {
    const roots = r.roots(cfg, settings);
    const present = roots.filter((root) => existsSync(root)).map(slashed);
    for (const root of roots) {
      if (!existsSync(root)) { if (!present.some((p) => slashed(root).startsWith(p + "/"))) missing(r, [root]); continue; }
      const w = walkOnce(root, r);
      missing(r, w.unread);
      for (const p of w.unread) unreadPaths.add(p);
      const key = r.order;
      const walked = key ? [...w.files].sort((a, b) => { const x = key(a.path), y = key(b.path); return x < y ? -1 : x > y ? 1 : 0; }) : w.files;
      for (const { path: fp, real } of walked) {
        if (claimed.has(real)) continue;
        if (r.match(fp)) { claimed.add(real); files.push(...split(r, fp, root)); }
        else if (r.unreadable?.(fp)) unreadable++;
      }
    }
  }
  return { files, missingRoots, unreadFiles, unreadPaths, unreadable };
}

const ROLLOUT = /rollout-.*-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;
function besides(cfg: MemoryConfig, fp: string, now = new Date()): string[] {
  if (!ROLLOUT.test(fp)) return [fp.replace(/\.jsonl$/, "")];
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0"));
  return [...new Set([dirname(fp), join(cfg.codexHome, "sessions", ...today)])].flatMap((day) => {
    let names: string[] = [];
    try { names = readdirSync(day).filter((n) => ROLLOUT.test(n)); } catch {  }
    return names.flatMap((n) => [join(day, n), codexContextFiles(ROLLOUT.exec(n)![1], dirname(cfg.dbPath))[1]]);
  });
}

export function planChats(cfg: MemoryConfig, settings: IndexSettings, readers: Reader[], chats: string[]): Plan {
  const byId = (sid: string) => {
    try { return isSessionId(sid) ? readdirSync(cfg.projectsDir).map((p) => join(cfg.projectsDir, p, `${sid}.jsonl`)).filter((fp) => existsSync(fp)) : []; } catch { return []; }
  };
  const named = new Set(chats.flatMap((c) => (/[\\/]/.test(c) ? [c] : byId(c))).flatMap((fp) => [fp, ...besides(cfg, fp)]));
  const files: Planned[] = [], claimed = new Set<string>(), unread: string[] = [];
  const realOf = (p: string) => { try { return realpathSync.native(p); } catch { return null; } };
  for (const r of readers) {
    if (r.keep !== "append" || r.units) continue;
    for (const root of r.roots(cfg, settings)) {
      const top = realOf(root);
      for (const place of named) {
        const real = realOf(place);
        if (!top || !real?.startsWith(top + sep)) continue;
        for (const { path: fp } of walkFiles(join(root, real.slice(top.length)), () => false, unread)) {
          if (!claimed.has(fp) && r.match(fp)) { claimed.add(fp); files.push({ r, fp, root }); }
        }
      }
    }
  }
  return { files, missingRoots: new Map(), unreadFiles: [], unreadPaths: new Set(unread), unreadable: 0 };
}

type Queued = { row: Row; passages: string[] };

class BatchWriter {
  readonly queued = new Set<string>();
  readonly refusalSessions = new Set<string>();
  found = 0;
  written = 0;
  private foundPassages = 0;
  private queuedChars = 0;
  private buf: Queued[] = [];
  private bufPassages = 0;
  private ahead: boolean;

  constructor(
    private backend: ReturnType<typeof makeBackend>,
    private settings: Pick<IndexSettings, "tools" | "gpuAbove">,
    private pick: ReturnType<typeof embedderPicker>,
    private log: (s: string) => void,
    private t0: number,
  ) {
    this.ahead = pick.sizeMatters();
  }

  queue(row: Row): void {
    const r = row.kind === "conversation" && row.role === "assistant" && isHardRefusal(row.text) ? { ...row, kind: "refusal" as const } : row;
    if (r.kind === "refusal" && r.session_id) this.refusalSessions.add(r.session_id);
    const passages = passagesFor(r, this.settings.tools);
    this.queued.add(r.hash); this.buf.push({ row: r, passages }); this.bufPassages += passages.length; this.found++;
    this.foundPassages += passages.length; this.queuedChars += r.text.length;
  }

  async flush(all = false): Promise<void> {
    if (this.ahead && !all && this.foundPassages <= this.settings.gpuAbove && this.queuedChars < READ_AHEAD_CHARS) return;
    this.ahead = false;
    const buf = this.buf;
    while (buf.length >= BATCH || this.bufPassages >= BATCH || (all && buf.length)) {
      let n = 0, p = 0;
      while (n < buf.length && n < BATCH && (n === 0 || p + buf[n].passages.length <= BATCH)) p += buf[n++].passages.length;
      this.bufPassages -= p;
      await this.writeBatch(buf.splice(0, n));
    }
  }

  private async writeBatch(batch: Queued[]): Promise<void> {
    const perRowChunks = batch.map((b) => b.passages);
    const flat = perRowChunks.flat();
    let vecs: number[][] = [];
    if (flat.length) vecs = await embedInSlices(await this.pick(this.foundPassages), flat);
    const rows: Row[] = [];
    const keptChunks: string[][] = [];
    const keptVecs: number[][] = [];
    let offset = 0;
    for (let i = 0; i < batch.length; i++) {
      const chunks = perRowChunks[i];
      const rowVecs = vecs.slice(offset, offset + chunks.length);
      offset += chunks.length;
      const r = batch[i].row;
      if (r.kind === "conversation" && isSoftRefusal(r.role, r.text, rowVecs, EMBED.id)) {
        rows.push({ ...r, kind: "refusal" });
        keptChunks.push([]);
        if (r.session_id) this.refusalSessions.add(r.session_id);
      } else {
        rows.push(r);
        keptChunks.push(chunks);
        for (const v of rowVecs) keptVecs.push(v);
      }
    }
    this.backend.writeRows(rows, keptChunks, keptVecs, { queue: true });
    this.written += batch.length;
    this.log(`\r  indexed ${this.written.toLocaleString()} new msgs  ${(this.written / ((Date.now() - this.t0) / 1000)).toFixed(1)}/s   `);
  }
}

function reconcileMirrorFile(backend: ReturnType<typeof makeBackend>, writer: BatchWriter, r: Reader, fp: string, cur: Row[]): boolean {
  const existing = backend.memRowsByPath(fp, r.agent);
  const stored = new Map(existing.map((e) => [e.hash, e]));
  const hashes = (rows: { hash: string }[]) => rows.map((x) => x.hash).sort().join("\n");
  if (hashes(cur) === hashes(existing)) {
    backend.fillKeys(cur);
    for (const c of cur) { const e = stored.get(c.hash)!; if (e.ts !== c.ts) backend.setDocTs(e.id, c.ts!); }
    return false;
  }
  let replaced = false;
  if (existing.length) { backend.purgeDocs(existing.map((e) => e.id), "replace"); replaced = true; }
  for (const c of cur) writer.queue(c);
  return replaced;
}

type ReadOutcome = { unchanged: number; memReconciled: number; leftOut: Map<string, string[]>; gaveUp: string[] };

async function readFiles(
  backend: ReturnType<typeof makeBackend>, writer: BatchWriter, plan: Plan, cfg: MemoryConfig, settings: IndexSettings,
  cutoff: string | null, seenMirror: Set<string>, log: (s: string) => void, some: boolean,
): Promise<ReadOutcome> {
  const { files, unreadFiles } = plan;
  const isNew = (hash: string) => !writer.queued.has(hash) && !backend.hasHash(hash) && !backend.isTombed(hash);
  const scrubbing = backend.keysWaiting();
  const userConfig = readUserConfigOrNull();
  const forgotten = new Set([...forgottenSessions(userConfig), ...backend.forgottenTable()]);
  const promised = new Map(forgottenChats(userConfig).map((c) => [c.session, c.scope]));
  const joined = new Map<string, { session: string; agent: string; scope?: "index" | "agent" }>();
  const cuts = forgetCuts(userConfig), parts = partCuts(userConfig);
  let heldBack = 0;
  const read: string[] = [];
  const marks = backend.fileMarks(), seenMarks = new Map<string, string>();
  const fingerprints = readerFingerprints(cfg.repoRoot);
  const readerMarks = new Map(READERS.map((r) => [r.id, readerKey(fingerprints[r.id], settings)]));
  let fi = 0, unchanged = 0, memReconciled = 0;
  const leftOut = new Map<string, string[]>();
  const gaveUp: string[] = [];
  for (const { r, fp, root, unit } of files) {
    fi++;
    if (userConfig === null && r.keep === "append") { heldBack++; continue; }
    let mark = "", rows: Row[] | null = null, why: string | null = null;
    const key = unit ? `${fp}#${unit.id}` : fp;
    try {
      const st = statSync(fp);
      mark = `${unit ? unit.mark : `${st.size}:${st.mtimeMs}`}:${readerMarks.get(r.id)}:${r.id}:${root}`;
      const [prev, note] = (marks.get(key) ?? "").split("\n");
      if (prev !== mark) {
        why = r.leaveOut?.(fp, st.size) ?? null;
        if (!why) rows = await r.rows(fp, { redactSecrets: settings.redactSecrets, root, mtime: st.mtime, unit: unit?.id, mark: unit?.mark });
      } else if (note?.startsWith("out:")) why = note.slice(4);
      else if (note?.startsWith("gave up:")) throw new GaveUp(note.slice(8));
    } catch (e) {
      if (e instanceof LeftOut) why = e.message;
      else {
        if (r.keep === "mirror") seenMirror.add(mirrorKey(r.agent, fp));
        if (e instanceof GaveUp) { gaveUp.push(`${fp} (${e.message})`); seenMarks.set(key, `${mark}\ngave up:${e.message}`); }
        else if (unreadFiles.at(-1) !== fp) unreadFiles.push(fp);
        continue;
      }
    }
    if (why) { (leftOut.get(why) ?? leftOut.set(why, []).get(why)!).push(fp); seenMarks.set(key, `${mark}\nout:${why}`); continue; }
    if (r.keep === "mirror") seenMirror.add(mirrorKey(r.agent, fp));
    if (!rows) { if (r.keep === "append") unchanged++; }
    else if (r.keep === "mirror") { if (reconcileMirrorFile(backend, writer, r, fp, rows)) memReconciled++; }
    else {
      read.push(key);
      const keys: Row[] = [];
      for (const row of rows) {
        if (row.session_id && row.chat && forgotten.has(row.chat) && !forgotten.has(row.session_id)) {
          const scope = row.agent === "codex" ? "index" : promised.get(row.chat);
          forgotten.add(row.session_id);
          joined.set(row.session_id, { session: row.session_id, agent: row.agent, ...(scope === "index" || scope === "agent" ? { scope } : {}) });
        }
        if (row.session_id && (forgotten.has(row.session_id) || (inCut(cuts, row.session_id, row.ts) && !row.tool?.endsWith(MARKER_TOOL)))) continue;
        if (parts.get(row.session_id)?.has(row.hash) || (row.late && parts.has(row.session_id))) continue;
        if (row.key && scrubbing.has(row.key)) continue;
        if (isNew(row.hash)) { if (!agedOut(row, settings.tools, cutoff)) writer.queue(row); }
        else if (row.key || row.folder) keys.push(row);
      }
      backend.fillKeys(keys);
    }
    seenMarks.set(key, mark);
    await writer.flush();
    if (fi % 50 === 0) {
      const pct = files.length ? fi / files.length : 1;
      const W = 24, fill = Math.round(pct * W);
      log(`\r  [${"#".repeat(fill)}${"-".repeat(W - fill)}] ${Math.round(pct * 100)}%  file ${fi}/${files.length} · ${writer.found.toLocaleString()} new   `);
    }
  }
  await writer.flush(true);
  if (joined.size) {
    const { markForgotten } = await import("./forget.ts");
    for (const j of joined.values()) {
      try { markForgotten(j); } catch (e) { log(`\nforget: ${j.session} stays off the forget list: ${(e as Error).message}\n`); }
    }
    backend.tombChats([...joined.values()]);
    log(`\nforget: ${joined.size} session(s) a forgotten chat went on to write are forgotten too\n`);
  }
  if (heldBack) log(`
held back ${heldBack.toLocaleString()} chat file(s): config.json does not parse, so the chats to forget are unknown
`);
  const now = readUserConfigOrNull();
  if (now !== null && forgottenSessions(now).some((s: string) => !forgotten.has(s))) {
    for (const k of read) { const old = marks.get(k); if (old === undefined) seenMarks.delete(k); else seenMarks.set(k, old); }
  }
  backend.saveFileMarks(seenMarks, some);
  return { unchanged, memReconciled, leftOut, gaveUp };
}

function logSkips(plan: Plan, read: ReadOutcome, log: (s: string) => void): void {
  const { unreadable, unreadPaths, unreadFiles } = plan;
  const { unchanged, gaveUp, leftOut } = read;
  if (unchanged) log(`\nskipped ${unchanged.toLocaleString()} unchanged session(s)\n`);
  if (unreadable) log(`\nskipped ${unreadable} compressed Codex session file(s) (.jsonl.zst), which this version cannot read\n`);
  if (unreadPaths.size) log(`\nskipped ${unreadPaths.size} folder(s) or link(s) that could not be read, and kept what is indexed under them: ${[...unreadPaths].slice(0, 3).join(", ")}\n`);
  if (gaveUp.length) log(`\nskipped ${gaveUp.length} PDF(s) the reader gave up on, and kept what is indexed for them: ${gaveUp.slice(0, 3).join(", ")}\n`);
  if (unreadFiles.length) log(`\nskipped ${unreadFiles.length} file(s) that could not be read, and kept what is indexed for them: ${unreadFiles.slice(0, 3).join(", ")}\n`);
  for (const [why, fps] of leftOut) log(`\nskipped ${fps.length} file(s) ${why}, and left them out of search: ${fps.slice(0, 3).join(", ")}\n`);
}

function purgeRemoved(backend: ReturnType<typeof makeBackend>, settings: IndexSettings, cutoff: string | null, log: (s: string) => void): number {
  const tombed = backend.purgeTombed();
  if (tombed) log(`\ndeleted ${tombed} row(s) that rm had removed\n`);

  const agedIds = cutoff ? backend.toolRowsBefore(cutoff).filter((r) => agedOut({ kind: "tool", ...r }, settings.tools, cutoff)).map((r) => r.id) : [];
  if (agedIds.length) {
    backend.purgeDocs(agedIds, "local");
    log(`\ndeleted ${agedIds.length.toLocaleString()} tool row(s) older than ${settings.keepToolDays} days\n`);
  }
  return agedIds.length;
}

async function embedStoredTools(
  backend: ReturnType<typeof makeBackend>, settings: IndexSettings, pick: ReturnType<typeof embedderPicker>, log: (s: string) => void,
): Promise<number> {
  let toolsEmbedded = 0;
  if (!settings.tools.length) return toolsEmbedded;
  const pending = backend.unchunkedToolRows().filter((r) => toolEmbedded(r.tool, settings.tools)).map((r) => r.id);
  const pages = function* () {
    for (let i = 0; i < pending.length; i += BATCH) yield backend.toolDocs(pending.slice(i, i + BATCH)).map((r) => r.text);
  };
  const job = passagesPast(settings.gpuAbove, pages());
  for (let i = 0; i < pending.length; i += BATCH) {
    const tools = readIndexSettings().tools;
    const batch = backend.toolDocs(pending.slice(i, i + BATCH)).filter((r) => toolEmbedded(r.tool, tools));
    if (!batch.length) continue;
    const perRow = batch.map((r) => chunkText(r.text));
    backend.addChunks(batch, perRow, await embedInSlices(await pick(job), perRow.flat()));
    toolsEmbedded += batch.length;
    log(`\r  embedded ${toolsEmbedded.toLocaleString()} stored tool rows   `);
  }
  return toolsEmbedded;
}

function purgeOrphans(backend: ReturnType<typeof makeBackend>, readers: Reader[], seenMirror: Set<string>, missingRoots: Map<Reader, string[]>): number {
  const mirrors = READERS.filter((r) => r.keep === "mirror");
  const orphanIds = backend.allMemRows().filter((row) => {
    if (seenMirror.has(mirrorKey(row.agent, row.path))) return false;
    const r = mirrors.find((m) => m.agent === row.agent);
    return !!r && readers.includes(r) && !(missingRoots.get(r) ?? []).some((root) => row.path === root || row.path.startsWith(root + "/"));
  }).map((row) => row.id);
  if (orphanIds.length) backend.purgeDocs(orphanIds, "replace");
  return orphanIds.length;
}

export async function runIngest(opts: IngestOpts = {}): Promise<IngestResult> {
  const log = opts.log ?? ((s: string) => process.stdout.write(s));
  const cfg = getConfig();
  const { backend, release } = await openForSweep(cfg.dbPath, log);
  const t0 = Date.now();
  const step = async (run?: IngestStep) => {
    try { await run?.(backend, log); }
    catch (e) { log(`\n${(e as Error).message ?? e}\n`); }
  };
  try {
    const full = !opts.chats || !!opts.needsFull?.(backend);
    await step(opts.before);
    log(`already indexed: ${backend.total().toLocaleString()}\n`);
    const pickEmbedder = embedderPicker(log, opts.encoder, () => backend.firstIndexPending());
    const settings = readIndexSettings();
    const readers = READERS.filter((r) => readerChosen(r, settings));
    const cutoff = settings.keepToolDays ? new Date(Date.now() - settings.keepToolDays * 86_400_000).toISOString() : null;
    const writer = new BatchWriter(backend, settings, pickEmbedder, log, t0);
    const seenMirror = new Set<string>();
    const plan = full ? planFiles(cfg, settings, readers, seenMirror) : planChats(cfg, settings, readers, opts.chats!);
    const read = await readFiles(backend, writer, plan, cfg, settings, cutoff, seenMirror, log, !full);
    if (writer.refusalSessions.size) {
      const loopIds = [...writer.refusalSessions].flatMap((sid) => refusalLoopIds(backend.sessionTimeline(sid)));
      if (loopIds.length) backend.archiveRefusals(loopIds);
    }
    logSkips(plan, read, log);
    const toolsAgedOut = full ? purgeRemoved(backend, settings, cutoff, log) : 0;
    const toolsEmbedded = full ? await embedStoredTools(backend, settings, pickEmbedder, log) : 0;
    const orphansPurged = full ? purgeOrphans(backend, readers, seenMirror, plan.missingRoots) : 0;
    const { memReconciled } = read;
    if (memReconciled || orphansPurged) log(`memory reconcile: replaced ${memReconciled} changed file(s), purged ${orphansPurged} orphan row(s)\n`);
    if (full) backend.markFirstIndexDone();

    log(`\n\ndone in ${((Date.now() - t0) / 60000).toFixed(1)}m  (stored ${writer.written.toLocaleString()} new rows, embedded ${toolsEmbedded.toLocaleString()} stored tool rows)\n`);
    if (full) log(`final counts: ${JSON.stringify(backend.sourceCounts())}\n`);
    await step(full ? opts.after : opts.afterChats);
    if (full) await step(() => repairCodexRows(cfg.dbPath, async (t, job) => embedInSlices(await pickEmbedder(job), t), log).then(() => {}));
    const backlogEmbedded = await embedBacklog(backend, pickEmbedder, log);
    await step(() => backend.fillSentences(async (t, job) => embedInSlices(await pickEmbedder(job), t), opts.sentenceMs ?? SENTENCE_MS, log));
    return { full, found: writer.found, written: writer.written, memReconciled, orphansPurged, files: plan.files.length, unchanged: read.unchanged, toolsEmbedded, toolsAgedOut, backlogEmbedded };
  } finally {
    stopPdfReader();
    try { stopIndexServer(cfg.dbPath); } catch {  }
    try { backend.publishFolderFills(); }
    finally { backend.close(); release(); }
  }
}

