import { join } from "node:path";
import { settingText } from "./settings.ts";

export type EmbedSpec = {
  id: string;
  onnxId: string;
  onnxDtype: "q8" | "fp16" | "fp32";
  revision?: string;
  ggufFile: string;
  gguf?: { repo: string; revision: string; sha256: string };
  dim: number;
  pooling: "sentence_embedding" | "mean" | "last";
  llamaPooling: "mean" | "last" | "cls" | null;
  normalize: boolean;
  queryPrefix: string;
  docPrefix: string;
  ctx: number;
  repeatCut?: number;
};

export const EMBED_MODELS: Record<string, EmbedSpec> = {
  "embeddinggemma-300m": {
    id: "embeddinggemma-300m",
    onnxId: "onnx-community/embeddinggemma-300m-ONNX",
    onnxDtype: "q8",
    revision: "5090578d9565bb06545b4552f76e6bc2c93e4a66",
    ggufFile: "embeddinggemma-300M-Q8_0.gguf",
    gguf: { repo: "ggml-org/embeddinggemma-300M-GGUF", revision: "0f741b5a6585bd53aeb15cd1372c56f2a0f65e12", sha256: "b5ce9d77a3fc4b3b39ccb5643c36777911cc4eb46a66962eadfa3f5f60490d63" },
    dim: 768,
    pooling: "sentence_embedding",
    llamaPooling: null,
    normalize: false,
    queryPrefix: "task: search result | query: ",
    docPrefix: "title: none | text: ",
    ctx: 2048,
    repeatCut: 0.7,
  },
  "nomic-embed-text-v1.5": {
    id: "nomic-embed-text-v1.5",
    onnxId: "nomic-ai/nomic-embed-text-v1.5",
    onnxDtype: "fp32",
    ggufFile: "nomic-embed-text-v1.5.Q8_0.gguf",
    dim: 768,
    pooling: "mean",
    llamaPooling: "mean",
    normalize: true,
    queryPrefix: "search_query: ",
    docPrefix: "search_document: ",
    ctx: 2048,
  },
  "qwen3-embedding-0.6b": {
    id: "qwen3-embedding-0.6b",
    onnxId: "onnx-community/Qwen3-Embedding-0.6B-ONNX",
    onnxDtype: "fp32",
    ggufFile: "Qwen3-Embedding-0.6B-Q8_0.gguf",
    dim: 1024,
    pooling: "last",
    llamaPooling: "last",
    normalize: true,
    queryPrefix: "Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery:",
    docPrefix: "",
    ctx: 4096,
  },
};

const DEFAULT_EMBED = "embeddinggemma-300m";

function pickEmbed(): EmbedSpec {
  const want = settingText("embedModel") ?? DEFAULT_EMBED;
  const spec = EMBED_MODELS[want];
  if (!spec) {
    throw new Error(`[models] embedModel ${JSON.stringify(want)} (MEMHOLE_EMBED_MODEL, or config.json) is not registered; known: ${Object.keys(EMBED_MODELS).join(", ")}`);
  }
  return spec;
}

export const EMBED: EmbedSpec = pickEmbed();

export const RERANK = {
  onnxId: "jinaai/jina-reranker-v1-tiny-en",
  maxChars: 3500,
  revision: "aca45de6945b5dc6399abcd2a9c55ded5dc9111f",
} as const;

function modelDir(cacheDir: string, id: string, revision?: string): string {
  return revision && revision !== "main" ? join(cacheDir, id, revision) : join(cacheDir, id);
}

export function onnxWeightPath(cacheDir: string, id: string, dtype: "q8" | "fp16" | "fp32", revision?: string): string {
  const file = dtype === "q8" ? "model_quantized.onnx" : dtype === "fp16" ? "model_fp16.onnx" : "model.onnx";
  return join(modelDir(cacheDir, id, revision), "onnx", file);
}

export function onnxTokenizerPath(cacheDir: string, id: string, revision?: string): string {
  return join(modelDir(cacheDir, id, revision), "tokenizer.json");
}
