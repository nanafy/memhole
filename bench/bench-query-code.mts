import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { hybridSearch } from "../core/search.ts";

import { readFileSync as _rf } from "node:fs";
const DBP = process.argv[2];
const NORERANK = process.argv.includes("norerank");
let query = process.argv.slice(3).filter((a) => a !== "norerank").join(" ").trim();
if (query.startsWith("@")) query = _rf(query.slice(1), "utf8").trim();
if (!DBP || !query) { console.error('usage: tsx bench-query-code.mts <dbPath> "<query>"  |  <dbPath> @queryfile'); process.exit(1); }

const db = new Database(DBP, { readonly: true });
sqliteVec.load(db);
const hits = await hybridSearch(db, query, 10, {}, "relevance", !NORERANK);
console.log(`\nTop ${hits.length} for: "${query}"\n`);
hits.forEach((h, i) => {
  const tag = `d${h.dense_rank ?? "-"} b${h.bm25_rank ?? "-"}`;
  console.log(`${String(i + 1).padStart(2)}. [rrf ${h.rrf.toFixed(4)} | ${tag}] ${h.path}`);
});
db.close();
