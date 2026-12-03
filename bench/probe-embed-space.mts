import { openLive } from "../tests/safe-db.ts";
import { pipeline } from "@huggingface/transformers";

const URL = "http://127.0.0.1:8090";
const DOC_PREFIX = "title: none | text: ";
const cos = (a: Float32Array | number[], b: Float32Array | number[]) => {
  let s = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { s += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return s / (Math.sqrt(na) * Math.sqrt(nb));
};

for (const ep of ["/props", "/v1/models"]) {
  try {
    const r = await fetch(URL + ep);
    const j: any = await r.json();
    const s = JSON.stringify(j);
    console.log(`${ep}: ${s.length > 600 ? s.slice(0, 600) + "…" : s}`);
  } catch (e: any) { console.log(`${ep}: unavailable (${e.message})`); }
}

const db = openLive();
const doc = db.prepare(
  `SELECT d.id, d.text, v.embedding FROM docs d JOIN vec v ON v.rowid = d.id
    WHERE LENGTH(d.text) BETWEEN 400 AND 900 ORDER BY d.id LIMIT 1`,
).get() as { id: number; text: string; embedding: Buffer };
const stored = new Float32Array(doc.embedding.buffer, doc.embedding.byteOffset, doc.embedding.byteLength / 4);
console.log(`\nreference: doc ${doc.id}, ${doc.text.length} chars, stored dim ${stored.length}`);

const res = await fetch(`${URL}/v1/embeddings`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ input: [DOC_PREFIX + doc.text], model: "embeddinggemma", encoding_format: "float" }),
});
if (!res.ok) { console.error(`server ${res.status}: ${await res.text()}`); process.exit(1); }
const json: any = await res.json();
const raw = json.data[0].embedding;
const nested = Array.isArray(raw[0]);
console.log(`server returned: ${nested ? `NESTED ${raw.length} x ${raw[0].length} (per-token — pooling is NOT applied)` : `flat ${raw.length}`}`);
const gpu: number[] = nested ? raw[0] : raw;
console.log(`gpu vector L2 norm: ${Math.sqrt(gpu.reduce((a, b) => a + b * b, 0)).toFixed(4)}`);

console.log(`\ncos(server-now, stored-in-index) = ${cos(gpu, stored).toFixed(4)}`);
console.log("  ~1.0  -> index matches this server; the ONNX query side is the odd one out");
console.log("  ~0.0  -> the server no longer reproduces its own index (config/model changed)");

console.log();
for (const pooling of ["mean", "cls", "last"] as const) {
  try {
    const p = await pipeline("feature-extraction", "onnx-community/embeddinggemma-300m-ONNX", { dtype: "q8" });
    const v = (await p([DOC_PREFIX + doc.text], { pooling, normalize: true })).tolist()[0] as number[];
    console.log(`cos(gpu, onnx-${pooling.padEnd(4)}) = ${cos(gpu, v).toFixed(4)}   cos(stored, onnx-${pooling.padEnd(4)}) = ${cos(stored, v).toFixed(4)}`);
  } catch (e: any) { console.log(`onnx-${pooling}: ${e.message}`); }
}
db.close();
