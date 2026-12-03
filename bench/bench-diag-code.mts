import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { readFileSync } from "node:fs";
import { hybridSearch } from "../core/search.ts";

const DBP = process.argv[2];
const gold = process.argv[3].replace(/\\/g, "/");
let query = process.argv.slice(4).join(" ").trim();
if (query.startsWith("@")) query = readFileSync(query.slice(1), "utf8").trim();

const db = new Database(DBP, { readonly: true });
sqliteVec.load(db);
const hits = await hybridSearch(db, query, 200);
const gi = hits.findIndex((h) => h.path.replace(/\\/g, "/").endsWith(gold));

if (gi < 0) {
  console.log(`  DENSE: absent   BM25: absent   FINAL: NOT RETRIEVED (neither arm's top-60 had it)`);
} else {
  const h = hits[gi];
  console.log(`  DENSE arm rank: ${h.dense_rank ?? "absent"}   BM25 arm rank: ${h.bm25_rank ?? "absent"}   FINAL (after rerank): #${gi + 1}   ${gi < 10 ? "IN top-10" : "OUTSIDE top-10"}`);
}
console.log(`  top-10 winners: ${hits.slice(0, 10).map((h) => h.path.split("/").pop()).join(", ")}`);
db.close();
