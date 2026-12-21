import { AutoModel, AutoTokenizer, AutoModelForSequenceClassification, Tensor, env } from "@huggingface/transformers";
import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { EMBED, RERANK, onnxWeightPath, onnxTokenizerPath } from "./models.ts";
import { getConfig } from "./config.ts";
import { settingFlag, settingNumber } from "./settings.ts";
import { ensureRewritten, REWRITTEN_FILE_NAME } from "./onnx-rewrite.ts";

const primeCache = () => { env.cacheDir = getConfig().onnxCacheDir; };

const tokenizerSource = (id: string, revision?: string) => {
  const file = onnxTokenizerPath(getConfig().onnxCacheDir, id, revision);
  return existsSync(file) && existsSync(join(dirname(file), "tokenizer_config.json")) ? dirname(file) : id;
};

const seen = new Map<string, number>();
const progress = (p: { status: string; name?: string; file?: string; progress?: number }) => {
  if (p.status !== "progress" || !p.file || p.progress == null) return;
  const key = `${p.name}/${p.file}`;
  const step = Math.floor(p.progress / 10);
  if (seen.get(key) === step) return;
  seen.set(key, step);
  process.stderr.write(`[memhole] downloading ${key} ${step * 10}%\n`);
};
const loadOpts = (id: string, dtype: "q8" | "fp16" | "fp32", revision?: string) => {
  const dir = getConfig().onnxCacheDir;
  const cached = existsSync(onnxWeightPath(dir, id, dtype, revision)) && existsSync(onnxTokenizerPath(dir, id, revision));
  return { ...(revision ? { revision } : {}), ...(cached ? {} : { progress_callback: progress }) };
};
const rewritten = (id: string, revision?: string) =>
  ensureRewritten(onnxWeightPath(getConfig().onnxCacheDir, id, "q8", revision))
    ? { model_file_name: REWRITTEN_FILE_NAME, use_external_data_format: false } : {};

export interface Encoder {
  embedQuery(q: string): Promise<Float32Array>;
  embedDocs(docs: string[]): Promise<Float32Array[]>;
  rerank(query: string, docs: string[]): Promise<number[] | null>;
}

const SEARCH_FAST = settingFlag("searchFast");
const SESSION_OPTS = { enableCpuMemArena: SEARCH_FAST, enableMemPattern: SEARCH_FAST };
const RERANK_OPTS = { enableCpuMemArena: true, enableMemPattern: true };
const DOC_BATCH = 16;

export function onnxIntraOpThreads(configured = settingNumber("embedThreads", 0), cores = availableParallelism()): number {
  if (configured > 0) return configured;
  return Math.max(1, Math.min(4, Math.floor(cores / 2)));
}

type Tokenizer = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
type Model = Awaited<ReturnType<typeof AutoModel.from_pretrained>>;
type Classifier = Awaited<ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>>;

export class OnnxEncoder implements Encoder {
  private emb: { tok: Tokenizer; model: Model } | null = null;
  private rr: { tok: Tokenizer; model: Classifier } | null = null;

  async embedQuery(q: string): Promise<Float32Array> {
    return (await this.encode([EMBED.queryPrefix + q]))[0];
  }

  async embedDocs(docs: string[]): Promise<Float32Array[]> {
    const order = docs.map((_, i) => i).sort((a, b) => docs[a].length - docs[b].length);
    const out = new Array<Float32Array>(docs.length);
    for (let i = 0; i < order.length; i += DOC_BATCH) {
      const idx = order.slice(i, i + DOC_BATCH);
      const vecs = await this.encode(idx.map((j) => EMBED.docPrefix + docs[j]));
      idx.forEach((j, k) => { out[j] = vecs[k]; });
    }
    return out;
  }

  private async encode(texts: string[]): Promise<Float32Array[]> {
    if (!this.emb) {
      primeCache();
      const tok = await AutoTokenizer.from_pretrained(tokenizerSource(EMBED.onnxId, EMBED.revision), loadOpts(EMBED.onnxId, EMBED.onnxDtype, EMBED.revision));
      const model = await AutoModel.from_pretrained(EMBED.onnxId, {
        ...loadOpts(EMBED.onnxId, EMBED.onnxDtype, EMBED.revision), dtype: EMBED.onnxDtype,
        session_options: { ...SESSION_OPTS, intraOpNumThreads: onnxIntraOpThreads() },
        ...(EMBED.onnxDtype === "q8" ? rewritten(EMBED.onnxId, EMBED.revision) : {}),
      });
      this.emb = { tok, model };
    }
    const inputs = await this.emb.tok(texts, { padding: true, truncation: true, max_length: EMBED.ctx });
    const out = await this.emb.model(inputs);
    let rows: number[][];
    if (EMBED.pooling === "sentence_embedding") {
      rows = out.sentence_embedding.tolist();
    } else {
      const h = out.last_hidden_state;
      const [B, T, D] = h.dims as number[];
      const hd = h.data as ArrayLike<number>;
      const md = inputs.attention_mask.data as ArrayLike<number | bigint>;
      rows = [];
      for (let b = 0; b < B; b++) {
        const v = new Array<number>(D).fill(0);
        let kept = 0, lastT = -1;
        for (let t = 0; t < T; t++) {
          if (Number(md[b * T + t]) !== 1) continue;
          kept++; lastT = t;
          if (EMBED.pooling === "mean") { const o = (b * T + t) * D; for (let i = 0; i < D; i++) v[i] += hd[o + i]; }
        }
        if (EMBED.pooling === "last") { const o = (b * T + lastT) * D; for (let i = 0; i < D; i++) v[i] = hd[o + i]; }
        else for (let i = 0; i < D; i++) v[i] /= kept || 1;
        rows.push(v);
      }
    }
    return rows.map((v) => {
      if (EMBED.normalize) {
        let n = 0; for (const x of v) n += x * x; n = Math.sqrt(n) || 1;
        v = v.map((x) => x / n);
      }
      if (v.length !== EMBED.dim) throw new Error(`[encoder] ${EMBED.id} produced ${v.length}-d, registry says ${EMBED.dim}-d`);
      return new Float32Array(v);
    });
  }

  async rerank(query: string, docs: string[]): Promise<number[] | null> {
    try {
      if (!this.rr) {
        primeCache();
        const tok = await AutoTokenizer.from_pretrained(tokenizerSource(RERANK.onnxId, RERANK.revision), loadOpts(RERANK.onnxId, "q8", RERANK.revision));
        const model = await AutoModelForSequenceClassification.from_pretrained(RERANK.onnxId, {
          ...loadOpts(RERANK.onnxId, "q8", RERANK.revision), dtype: "q8", session_options: RERANK_OPTS, ...rewritten(RERANK.onnxId, RERANK.revision),
        });
        this.rr = { tok, model };
      }
      const rr = this.rr;
      if (docs.length === 0) return [];
      const enc = rr.tok(docs.map(() => query), { text_pair: docs.map((d) => d.slice(0, RERANK.maxChars)), padding: true, truncation: true });
      const [, T] = enc.attention_mask.dims as number[];
      const mask = enc.attention_mask.data as BigInt64Array;
      const scores: number[] = [];
      for (let r = 0; r < docs.length; r++) {
        const keep: number[] = [];
        for (let c = 0; c < T; c++) if (mask[r * T + c] === 1n) keep.push(r * T + c);
        const inputs: Record<string, Tensor> = {};
        for (const [name, t] of Object.entries(enc) as [string, Tensor][]) {
          const src = t.data as BigInt64Array;
          inputs[name] = new Tensor("int64", BigInt64Array.from(keep, (i) => src[i]), [1, keep.length]);
        }
        const { logits } = await rr.model(inputs);
        scores.push(logits.data[0]);
      }
      return scores
        .map((s: number, i: number) => ({ i, s }))
        .sort((a: { s: number }, b: { s: number }) => b.s - a.s)
        .map((r: { i: number }) => r.i);
    } catch { return null; }
  }
}

export const defaultEncoder: Encoder = new OnnxEncoder();
