import { readFileSync, readdirSync, statSync, rmSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { createHash } from "node:crypto";
import { openDb } from "../core/db.ts";
import { chunkText } from "../core/chunk.ts";
import { chunkAuto, chunkCode, codeSummary, CODE_EXT } from "./chunk-code.mts";
import { AutoModel, AutoTokenizer } from "@huggingface/transformers";

const ROOT = process.argv[2];
const DBP = process.argv[3];
const PROJECT = process.argv[4] ?? "code";
const MODE = process.argv[5] ?? "auto";
const chunkFn = MODE === "prose" ? (b: string) => chunkText(b) : MODE === "code" ? (b: string) => chunkCode(b) : (b: string, p: string) => chunkAuto(b, p);
const SUMMARY = process.argv[6] === "sum";
const NOTEST = process.argv.includes("notest");
const DOC_PREFIX = "title: none | text: ";
const EMBED_MODEL = "onnx-community/embeddinggemma-300m-ONNX";
if (!ROOT || !DBP) { console.error("usage: tsx bench-ingest-code.mts <srcRoot> <dbPath> [project]"); process.exit(1); }

const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);

function* walk(dir: string): Generator<string> {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    let isDir: boolean; try { isDir = statSync(p).isDirectory(); } catch { continue; }
    if (isDir) {
      if (/(^|[\\/])(node_modules|\.git|dist|build|\.venv|__pycache__|\.mypy_cache)([\\/]|$)/.test(p)) continue;
      if (NOTEST && /(^|[\\/])(__tests__|tests|test-support)([\\/]|$)/.test(p)) continue;
      yield* walk(p);
    } else if (/\.(ts|tsx|js|jsx|py|go|rs|java|rb|cpp|cc|c|cs|php)$/.test(p)) {
      if (NOTEST && /\.(test|spec)\.\w+$/.test(p)) continue;
      yield p;
    }
  }
}

if (existsSync(DBP)) rmSync(DBP);
console.error(`loading ${EMBED_MODEL} (CPU q8)…`);
const tok = await AutoTokenizer.from_pretrained(EMBED_MODEL);
const model = await AutoModel.from_pretrained(EMBED_MODEL, { dtype: "q8" });
async function embed(texts: string[]): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += 32) {
    const batch = texts.slice(i, i + 32).map((t) => DOC_PREFIX + t.slice(0, 4000));
    const o: any = await model(await tok(batch, { padding: true }));
    out.push(...(o.sentence_embedding.tolist() as number[][]));
  }
  return out;
}

const db = openDb(DBP);
const insDoc = db.prepare("INSERT INTO docs(source,project,session_id,role,ts,path,hash,text,kind) VALUES (@source,@project,@session_id,@role,@ts,@path,@hash,@text,@kind)");
const insChunk = db.prepare("INSERT INTO chunks(doc_id, text) VALUES (?, ?)");
const insVec = db.prepare("INSERT INTO vec(rowid, embedding, project, source) VALUES (?, ?, ?, ?)");
const insFts = db.prepare("INSERT INTO fts(rowid, text) VALUES (?, ?)");

const files = [...walk(ROOT)];
console.error(`indexing ${files.length} files from ${ROOT}`);
let nchunks = 0, i = 0;
for (const fp of files) {
  i++;
  let body: string; try { body = readFileSync(fp, "utf8"); } catch { continue; }
  if (!body.trim()) continue;
  const rel = relative(ROOT, fp).replace(/\\/g, "/");
  let chunks = chunkFn(body, fp);
  if (SUMMARY && CODE_EXT.test(fp)) chunks = [codeSummary(rel, body), ...chunks];
  if (!chunks.length) continue;
  const vecs = await embed(chunks);
  db.transaction(() => {
    const docId = insDoc.run({ source: "code", project: PROJECT, session_id: null, role: null, ts: null, path: rel, hash: sha(body), text: body, kind: "conversation" }).lastInsertRowid as number | bigint;
    chunks.forEach((c, k) => {
      const cid = insChunk.run(BigInt(docId), c).lastInsertRowid as number | bigint;
      insVec.run(BigInt(cid), new Float32Array(vecs[k]), PROJECT, "code");
      insFts.run(BigInt(cid), c);
    });
  })();
  nchunks += chunks.length;
  if (i % 40 === 0) console.error(`  ${i}/${files.length} files · ${nchunks} chunks`);
}
console.error(`DONE: ${files.length} files, ${nchunks} chunks -> ${DBP}`);
db.close();
