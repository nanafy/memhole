import { Worker } from "node:worker_threads";
import type { Encoder } from "./encoder.ts";

type Job = { op: "embed"; q: string } | { op: "rerank"; q: string; docs: string[] };
type Reply = { id: number; value?: unknown; error?: string };

let worker: Worker | null = null;
let dead = false;
let seq = 0;
const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

const local = async (): Promise<Encoder> => (await import("./encoder.ts")).defaultEncoder;

function start(): Worker {
  const file = import.meta.url.endsWith(".ts") ? "./onnx-worker-boot.mjs" : "./onnx-worker.mjs";
  const w = new Worker(new URL(file, import.meta.url));
  w.on("message", ({ id, value, error }: Reply) => {
    const p = waiting.get(id);
    waiting.delete(id);
    if (waiting.size === 0) w.unref();
    if (error === undefined) p?.resolve(value); else p?.reject(new Error(error));
  });
  const fail = (e: Error) => {
    dead = true;
    worker = null;
    for (const p of waiting.values()) p.reject(e);
    waiting.clear();
  };
  w.on("error", fail);
  w.on("exit", (code) => fail(new Error(`model worker exited with code ${code}`)));
  w.unref();
  return w;
}

function call<T>(job: Job): Promise<T> {
  const w = (worker ??= start());
  const id = seq++;
  w.ref();
  return new Promise<T>((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
    w.postMessage({ id, ...job });
  });
}

export const searchEncoder: Encoder = {
  async embedQuery(q) {
    if (!dead) try { return await call<Float32Array>({ op: "embed", q }); } catch { dead = true; }
    return (await local()).embedQuery(q);
  },
  async rerank(q, docs) {
    if (!dead) try { return await call<number[] | null>({ op: "rerank", q, docs }); } catch { dead = true; }
    return (await local()).rerank(q, docs);
  },
  async embedDocs(docs) {
    return (await local()).embedDocs(docs);
  },
};
