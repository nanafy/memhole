import { parentPort } from "node:worker_threads";
import { defaultEncoder } from "./encoder.ts";

type Job = { id: number; op: "embed"; q: string } | { id: number; op: "rerank"; q: string; docs: string[] };

parentPort!.on("message", async (job: Job) => {
  try {
    if (job.op === "embed") {
      const v = await defaultEncoder.embedQuery(job.q);
      parentPort!.postMessage({ id: job.id, value: v }, [v.buffer as ArrayBuffer]);
    } else {
      parentPort!.postMessage({ id: job.id, value: await defaultEncoder.rerank(job.q, job.docs) });
    }
  } catch (e) {
    parentPort!.postMessage({ id: job.id, error: (e as Error).message ?? String(e) });
  }
});
