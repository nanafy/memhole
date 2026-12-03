import { defaultEncoder } from "../core/encoder.ts";

const mb = () => Math.round(process.memoryUsage().rss / 1024 / 1024);
const row = (label: string, before: number, t: number) =>
  console.log(`${label.padEnd(26)} ${String(mb()).padStart(5)} MB   (+${mb() - before} MB, ${t} ms)`);

const start = mb();
console.log(`${"process start".padEnd(26)} ${String(start).padStart(5)} MB`);

let t = Date.now();
await defaultEncoder.encode(["what did we decide about the reranker"]);
row("after embedding a query", start, Date.now() - t);

const afterEmbed = mb();
const docs = Array.from({ length: 20 }, (_, i) => `A candidate passage number ${i} about reranking, memory search and the ONNX runtime. `.repeat(8));
t = Date.now();
await defaultEncoder.rerank("what did we decide about the reranker", docs);
row("after first rerank", afterEmbed, Date.now() - t);

const afterRerank = mb();
t = Date.now();
for (let i = 0; i < 4; i++) {
  await defaultEncoder.encode(["another query to settle the plateau"]);
  await defaultEncoder.rerank("another query", docs);
}
row("after 4 more searches", afterRerank, Date.now() - t);

console.log(`\nembedder costs ${afterEmbed - start} MB, reranker adds ${afterRerank - afterEmbed} MB, plateau ${mb()} MB`);
console.log(`SEARCH_FAST=${process.env.SEARCH_FAST ?? "unset"} (arena ${process.env.SEARCH_FAST === "1" ? "ON" : "OFF"})`);
