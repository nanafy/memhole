import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ms-encoder-cache-"));
process.env.MEMHOLE_HOME = home;
process.env.MEMHOLE_CONFIG = join(home, "config.json");
process.env.ONNX_CACHE_DIR = join(home, "models");
writeFileSync(process.env.MEMHOLE_CONFIG, "{}");
const { EMBED, RERANK, onnxTokenizerPath, onnxWeightPath } = await import("../core/models.ts");
const { AutoModel, AutoModelForSequenceClassification, env } = await import("@huggingface/transformers");
const { OnnxEncoder, onnxIntraOpThreads } = await import("../core/encoder.ts");
let requests = 0;
env.fetch = async () => { requests++; throw new Error("network forbidden in cached-tokenizer regression"); };

for (const [id, revision] of [[EMBED.onnxId, EMBED.revision], [RERANK.onnxId, RERANK.revision]]) {
  const file = onnxTokenizerPath(process.env.ONNX_CACHE_DIR, id!, revision);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ version: "1.0", added_tokens: [], normalizer: null,
    pre_tokenizer: { type: "Whitespace" }, post_processor: null, decoder: null,
    model: { type: "WordLevel", vocab: { "[UNK]": 0, hello: 1 }, unk_token: "[UNK]" } }));
  writeFileSync(join(dirname(file), "tokenizer_config.json"), JSON.stringify({
    tokenizer_class: "PreTrainedTokenizer", unk_token: "[UNK]", pad_token: "[UNK]", model_max_length: 100,
  }));
  const weight = onnxWeightPath(process.env.ONNX_CACHE_DIR, id!, "q8", revision);
  mkdirSync(dirname(weight), { recursive: true }); writeFileSync(weight, "");
}

let seenSessionOpts: Record<string, unknown> | undefined;
const originalEmbed = AutoModel.from_pretrained;
const originalRerank = AutoModelForSequenceClassification.from_pretrained;
(AutoModel as any).from_pretrained = async (_id: string, opts?: any) => {
  seenSessionOpts = opts?.session_options;
  return async (inputs: any) => ({
    sentence_embedding: { tolist: () => Array.from({ length: inputs.input_ids.dims[0] }, () => Array.from({ length: EMBED.dim }, (_, i) => i === 0 ? 1 : 0)) },
  });
};
(AutoModelForSequenceClassification as any).from_pretrained = async () => async () => ({ logits: { data: [1] } });
try {
  assert.equal(onnxIntraOpThreads(0, 16), 4, "auto caps ONNX threads at 4 on high-core machines");
  assert.equal(onnxIntraOpThreads(0, 4), 2, "auto picks half of logical cores");
  assert.equal(onnxIntraOpThreads(0, 1), 1, "auto never returns 0 threads");
  assert.equal(onnxIntraOpThreads(6, 16), 6, "explicit embedThreads overrides auto");
  const encoder = new OnnxEncoder();
  assert.equal((await encoder.embedDocs(["hello"]))[0].length, EMBED.dim);
  assert.equal(seenSessionOpts?.intraOpNumThreads, onnxIntraOpThreads(), "embedder passes intraOpNumThreads to ONNX session_options");
  assert.deepEqual(await encoder.rerank("hello", ["hello"]), [0]);
  assert.equal(requests, 0, "pinned cached tokenizers must never probe unpinned remote metadata");
  console.log("PASS cached embedder and reranker tokenizers work with network forbidden and no main cache");
} finally {
  AutoModel.from_pretrained = originalEmbed;
  AutoModelForSequenceClassification.from_pretrained = originalRerank;
  rmSync(home, { recursive: true, force: true });
}
