import { AutoTokenizer, AutoModel, AutoModelForSequenceClassification, env } from "@huggingface/transformers";
import { existsSync } from "node:fs";
import { getConfig } from "../core/config.ts";
import { EMBED, RERANK, onnxWeightPath, onnxTokenizerPath } from "../core/models.ts";

env.cacheDir = getConfig().onnxCacheDir;
const dir = env.cacheDir;
const log = (s) => process.stderr.write(`[memhole] ${s}\n`);

async function ensure(id, dtype, revision, load) {
  if (existsSync(onnxWeightPath(dir, id, dtype, revision)) && existsSync(onnxTokenizerPath(dir, id, revision))) return;
  log(`prefetching ${id}${revision ? `@${revision.slice(0, 8)}` : ""}...`);
  await load();
}

try {
  await ensure(EMBED.onnxId, EMBED.onnxDtype, EMBED.revision, async () => {
    await AutoTokenizer.from_pretrained(EMBED.onnxId, { revision: EMBED.revision });
    await AutoModel.from_pretrained(EMBED.onnxId, { revision: EMBED.revision, dtype: EMBED.onnxDtype });
  });
  await ensure(RERANK.onnxId, "q8", RERANK.revision, async () => {
    await AutoTokenizer.from_pretrained(RERANK.onnxId, { revision: RERANK.revision });
    await AutoModelForSequenceClassification.from_pretrained(RERANK.onnxId, { revision: RERANK.revision, dtype: "q8" });
  });
  log("model prefetch done");
} catch (e) {
  log(`model prefetch failed (harmless, the first search downloads them instead): ${e?.message ?? e}`);
}
