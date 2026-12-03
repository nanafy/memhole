import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { getConfig } from "../core/config.ts";
import { SqliteBackend } from "../core/backend.ts";
import { hybridSearch } from "../core/search.ts";
import { defaultEncoder } from "../core/encoder.ts";

const db = new Database(getConfig().dbPath, { readonly: true });
sqliteVec.load(db);
const be = new SqliteBackend(db);

console.log("rows   :", (db.prepare("select count(*) n from docs").get() as any).n);
console.log("chunks :", (db.prepare("select count(*) n from chunks").get() as any).n);

const q = "what did we decide about the reranker";
await hybridSearch(be, q, 8);

const time = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
  const runs: number[] = [];
  let out!: T;
  for (let i = 0; i < 5; i++) { const t = Date.now(); out = await fn(); runs.push(Date.now() - t); }
  runs.sort((a, b) => a - b);
  console.log(`${label.padEnd(24)} median ${String(runs[2]).padStart(5)} ms   (${runs[0]}-${runs[4]})`);
  return out;
};

const vec = await time("embed the query", async () => defaultEncoder.encode([q]));
await time("dense scan only", async () => be.denseKnn(vec[0], 180, {}));
await time("full search, rerank off", async () => hybridSearch(be, q, 8, {}, "relevance", false));
await time("full search, rerank on", async () => hybridSearch(be, q, 8));

db.close();
