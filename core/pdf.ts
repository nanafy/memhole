import { fork, type ChildProcess, type ForkOptions } from "node:child_process";
import { basename, extname } from "node:path";
import { fileURLToPath } from "node:url";

export class LeftOut extends Error {}
export class GaveUp extends Error {}

export type PdfLimits = { maxMB: number; maxCpuS: number; maxWallMs: number };
export const PDF_LIMITS: PdfLimits = { maxMB: 1024, maxCpuS: 60, maxWallMs: 600_000 };
const CHILD = fileURLToPath(new URL("./pdf-child.mjs", import.meta.url));
const CMAPS = fileURLToPath(new URL("../vendor/pdfjs-cmaps/", import.meta.url)).replace(/\\/g, "/").replace(/\/?$/, "/");

type Reply = { id: number; ready?: true; title?: string | null; text?: string; leftOut?: string; error?: string; rssMB?: number };

let child: ChildProcess | null = null;
let childLimits = "";
let ready: Promise<void> | null = null;
let lastWords = "";
let seq = 0;
let queue: Promise<unknown> = Promise.resolve();

function start(limits: PdfLimits): void {
  const opts: ForkOptions & { windowsHide: boolean } = { stdio: ["ignore", "ignore", "pipe", "ipc"], execArgv: [], windowsHide: true };
  const c = fork(CHILD, [CMAPS, String(limits.maxMB), String(limits.maxCpuS)], opts);
  let head = "";
  c.stderr!.on("data", (b: Buffer) => { const t = b.toString(); if (head.length < 400) head += t; lastWords = (lastWords + t).slice(-500); });
  c.on("error", () => { if (child === c) child = null; });
  c.on("exit", () => { if (child === c) child = null; });
  ready = new Promise((resolve, reject) => {
    c.once("message", () => resolve());
    c.once("close", (code) => reject(new Error(`the PDF reader stopped before it was ready (${code}): ${head.trim().slice(0, 300)}`)));
  });
  ready.catch(() => {});
  child = c;
  childLimits = JSON.stringify(limits);
}

const idle = (c: ChildProcess) => { c.unref(); (c as any).channel?.unref?.(); (c.stderr as any)?.unref?.(); };
const busy = (c: ChildProcess) => { c.ref(); (c as any).channel?.ref?.(); (c.stderr as any)?.ref?.(); };

export function stopPdfReader(): void {
  child?.kill();
  child = null;
}

export function pdfText(fp: string, limits: PdfLimits = PDF_LIMITS): Promise<string> {
  const next = queue.then(() => readOne(fp, limits));
  queue = next.catch(() => {});
  return next;
}

async function readOne(fp: string, limits: PdfLimits): Promise<string> {
  if (child && childLimits !== JSON.stringify(limits)) stopPdfReader();
  if (!child) start(limits);
  const c = child!;
  busy(c);
  try { await ready; } catch (e) { if (child === c) child = null; throw e; }
  const id = seq++;
  lastWords = "";
  const r = await new Promise<Reply | { died: string }>((resolve) => {
    const done = (v: Reply | { died: string }) => { clearTimeout(timer); c.off("message", onMsg); c.off("close", onExit); resolve(v); };
    const onMsg = (m: Reply) => { if (m.id === id) done(m); };
    const onExit = () => {
      const ceiling = lastWords.match(/pdf-reader: (.*)/)?.[1];
      done(ceiling ? { died: ceiling } : { id, error: "the PDF reader stopped before it answered" });
    };
    const timer = setTimeout(() => { c.kill(); done({ id, error: `the PDF reader took over ${limits.maxWallMs / 1000} s` }); }, limits.maxWallMs);
    c.on("message", onMsg);
    c.on("close", onExit);
    try { c.send({ id, fp, stem: basename(fp, extname(fp)) }); } catch { c.kill(); done({ id, error: "the PDF reader stopped before it answered" }); }
  });
  if ("died" in r) { if (child === c) child = null; throw new GaveUp(r.died); }
  if ((r.rssMB ?? 0) > limits.maxMB / 2) { c.kill(); if (child === c) child = null; }
  else idle(c);
  if (r.leftOut) throw new LeftOut(r.leftOut);
  if (r.error !== undefined) throw new Error(r.error);
  return r.title ? `${r.title}\n\n${r.text}` : r.text!;
}
