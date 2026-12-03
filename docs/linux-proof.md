# Linux proof — one real ingest and one real search

Run 2026-09-10. Tracker item 12.

CI runs the model-free fixture suite on ubuntu and Windows. That suite already loads the
native `better-sqlite3` binding and the `sqlite-vec` extension (`tests/fixture.mts:31-32`). What CI
never touches is the rest of the product path: the ONNX model download and a real embed. Those had
only ever run on Windows. This is that path, end to end, on Linux. `scripts/proof.mjs` now runs the
same path on any machine, and `.github/workflows/proof.yml` runs it on every OS we claim.

Reproduce with `dev/wsl-proof.sh` then `dev/wsl-search.sh` (both gitignored scratch; the commands
are all here).

## Machine

```
Linux 6.18.33.2-microsoft-standard-WSL2 x86_64   (WSL2, Ubuntu)
node v22.23.2 via nvm, npm 10.9.8
```

WSL's default node was 18.20.8, which is below the Node this project requires, so nvm
supplies 22. Note for anyone scripting this: **`nvm` is not safe under `set -u`** — sourcing it
with `set -euo pipefail` already on returns exit 3 before doing anything. Pick the version first,
then go strict.

The checkout is copied to a **native Linux filesystem** (`~/ms-linux-proof`), not run from
the Windows drive. Building native modules across that mount is slow and can fail outright.

## `npm ci` builds the bindings, and they load

```
better-sqlite3 : 3.53.2      (sqlite version reported by the built binding)
sqlite-vec     : v0.1.9
onnxruntime    : 1.24.3
```

## The ingest

Corpus: the 8 largest real transcripts from this project, 46 MB, copied off the Windows side into
a directory `CLAUDE_PROJECTS_DIR` points at. The index is built fresh under `MEMORY_SEARCH_HOME`;
nothing touches the live Windows index.

The embedder downloaded on first use, as it would on any new machine, then:

```
indexed 1,475 new msgs  8.6/s
done in 2.9m  (embedded 1,475 new rows)
final counts: [{"source":"transcript","n":1475}]

real  2m51.942s
user  24m27.319s
sys   0m54.114s
```

That is the CPU path, in process, with no llama-server. 8.6 rows/s matches the ~6 rows/s measured
for the same path on Windows. `user` far exceeding `real` is ONNX using every core.

The index it produced:

```
docs   : 1475
chunks : 1474
vectors: 1474
fts    : 1474
```

Chunks, vectors and FTS rows stay in lockstep, which is the invariant the migrations protect.

## The search

Through the shipped bundle, not the source:

```
$ node dist/memsearch.mjs --version
1.2.1

$ node dist/memsearch.mjs "what did we decide about the reranker"
8 hit(s)
## 1. id 402 · transcript · assistant · 2026-09-01T20:06:42.642Z
> ... It's binary right now: `normal` pulls k=8, `deep` pulls k=20 ...

$ node dist/memsearch.mjs "binary quantization recall"
8 hit(s)
## 1. id 644 · transcript · assistant · 2026-09-02T05:58:53.108Z
   identifiers: core/migrate-bq.ts, core/backend.ts
```

Exit codes are faithful: `0` for a real search, `2` for a bad flag.

The reranker downloaded on first search, so both models are proven to fetch and run on linux/x64.

## One thing proven by accident

A misconfigured shell ran the Linux-built tree under node 18, and the command printed exactly what
`core/cli-entry.ts` was written to print — one readable line, not a stack:

```
memsearch: The module '.../better_sqlite3.node' was compiled against a different Node.js version
using NODE_MODULE_VERSION 127. This version of Node.js requires NODE_MODULE_VERSION 108.
```

That is the split-bundle error path from item 18 working on Linux, on the failure it was designed
for.
