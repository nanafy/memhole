# CPU indexing diagnostics

The October 27 audit stopped two proofs after they remained at `embedding in-process on CPU`.
Those logs do not distinguish tokenizer loading, weight loading and inference, so the exact
cause of that historical wait is not established.

The October 28 investigation reproduced a loader defect with Transformers 4.2.0: tokenizer
discovery checks `tokenizer_config.json` on `main` before applying the requested revision.
A cache containing only the pinned revision therefore still triggers a remote metadata
request. With remote access disabled it fails before inference; an unanswered metadata
request can leave the caller waiting. The encoder now loads a complete cached tokenizer
from its local directory, including the reranker's tokenizer. Model identity and vectors
are unchanged.

`tests/encoder-cache.test.mts` exercises both real tokenizers with a pinned-only miniature
cache and forbids network requests. Inference alone is replaced for this model-free test.

For a bounded real-model check, run:

```powershell
node scripts/diagnose-cpu.mjs --cache <ONNX-cache-directory> --timeout-ms 60000
```

The script copies the pinned EmbeddingGemma cache into a temporary directory, disables
remote model loading in its inference process, and uses only synthetic transcripts. It
runs one-document inference and a fresh 16-turn ingestion followed by a real worker search.
Each child has its own deadline. Timestamped phases and dependency versions are retained
in the printed temporary `report.json`; the live index and model cache are not modified.

On Windows x64 with Node 22.23.2, Transformers 4.2.0 and ONNX Runtime 1.24.3, the fixed
single-document run completed in 1.44 seconds. The fresh 16-turn ingest and worker search
completed in 3.24 seconds; the planted fact was retrieved. The two-child proof took 5.27
seconds including the cache copy. This proves the current cached CPU path; it does not
prove a first-time model download or identify the exact cause of the earlier stalled runs.
