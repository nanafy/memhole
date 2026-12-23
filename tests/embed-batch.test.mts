import { embedBatch, DOC_PREFIX, MAX_CHARS } from "../core/ingest.ts";

const LIMIT = 1000 + DOC_PREFIX.length;
let calls = 0;
const seen: number[][] = [];

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  calls++;
  const inputs: string[] = JSON.parse(init.body).input;
  seen.push(inputs.map((s) => s.length - DOC_PREFIX.length));
  if (inputs.some((s) => s.length > LIMIT)) {
    return { ok: false, status: 500, text: async () => "input is too large to process. increase the physical batch size" } as Response;
  }
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: [s.length - DOC_PREFIX.length] })) }) } as unknown as Response;
};

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const texts = Array.from({ length: 8 }, (_, i) => (i === 5 ? "x".repeat(3000) : `passage ${i} `.repeat(40)));
const vecs = await embedBatch(texts);

ok(vecs.length === texts.length, `one vector per input (${vecs.length}/${texts.length})`);
const fullKept = texts.every((t, i) => i === 5 || vecs[i][0] === Math.min(t.length, MAX_CHARS));
ok(fullKept, "every non-overflowing input embedded at its full length (not halved with the batch)");
ok(vecs[5][0] < 3000 && vecs[5][0] <= LIMIT - DOC_PREFIX.length, `only the offender shrank: ${vecs[5][0]} chars (was 3000)`);
ok(vecs.map((v) => v[0]).join(",") === texts.map((t, i) => (i === 5 ? vecs[5][0] : t.length)).join(","), "vectors come back in input order after bisecting");
ok(calls < 20, `bounded retries: ${calls} fetch calls for an 8-input batch with one offender`);

const fake = (globalThis as any).fetch;
let open = 0, most = 0;
(globalThis as any).fetch = async (url: string, init: { body: string }) => {
  most = Math.max(most, ++open);
  await new Promise((r) => setTimeout(r, JSON.parse(init.body).input[0].length < DOC_PREFIX.length + 50 ? 60 : 5));
  open--;
  return fake(url, init);
};
const many = Array.from({ length: 300 }, (_, i) => "y".repeat(i + 1));
ok((await embedBatch(many)).every((v, i) => v[0] === i + 1), "300 texts keep their order across requests");
ok(most > 1 && most <= 4, `several requests are open at once, at most 4 (${most})`);

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
