# memhole: read this first (you are the operator)

You are an AI coding agent (Claude Code, Codex, Antigravity, Hermes, pi or opencode) running on this machine. This package gives you a **local, offline memory** of your
past sessions across supported agents, exposed as MCP tools. It indexes transcripts on disk and serves
hybrid search (dense embeddings + BM25, RRF-fused, cross-encoder reranked). No LLM runs at index time;
search runs on CPU in-process. The full design is in `README.md` and `BENCHMARKS.md`; the wiring is in `SETUP.md` beside this file. This
file is the short version plus **how to drive the tools well**, which is the part that actually matters.

## 1. Install and prove it (do this first, works on Linux, macOS and Windows)
```
npm install        # Node >= 22; needs a C toolchain for better-sqlite3
npm test           # model-free suite — no GPU, no model, no db. Must print ALL GREEN.
```
If `npm test` is green, the retrieval contract, the checkpoint gate, and the depth directive are all
wired correctly. It runs identically on both OSes. If it fails, stop and report — do not wire the
hooks yet.

## 2. Configure (no machine-specific values are baked in)
```
npm run init:config       # adds example project folders to ~/.memhole/config.json; then EDIT it
```
Edit that file: map each project key (the mangled folder name under `~/.claude/projects`) to its
working-tree path, and set `llamaServerBin` to your llama.cpp `llama-server` (or leave it "" and put
`llama-server` on PATH, or set `LLAMA_SERVER_BIN`). Everything also resolves from env — see
`core/config.ts` for every variable and default. Nothing is welded to one machine.

No model file is required: the ONNX embedder and reranker download on first use. For the
optional GPU write path, place `embeddinggemma-300M-Q8_0.gguf` in `models/` and set
`llamaServerBin`.

## 3. Build the index
```
npx tsx scripts/sweep.mjs   # ingest all transcripts; CPU in-process, or the GPU server if configured
npm run smoke               # GPU path only: proves the llama-server chain on THIS machine
```

## 4. Wire it into Claude Code
It is a plugin. One manifest carries the MCP server, the SessionStart / SessionEnd / Stop hooks
and the `/memhole:checkpoint` skill; the first MCP start installs its own dependencies.
```
claude plugin marketplace add nanafy/memhole
claude plugin install memhole@nanafy
```
If this machine already wired the hooks or the server by
hand, remove those entries first or every hook runs twice.

## 5. How to DRIVE the tools — this is the point
Memory is a **chain, not a menu**. Every result hands you the next call. Never stop at the first hit.

- `memory_timeline(queries)` → start here for history: what was decided, dropped, worried about or reversed.
  Pass 3–8 short queries (one angle each), or `chat` (a numeric turn id) to read only what the user typed in one chat.
- `memory_search(query)` → ranked hits for one fact, exact wording, or broad candidate gathering; each carries `id` and `identifiers`.
  - Snippets are truncated for display. **Never act on a snippet** when the decision matters.
  - `memory_zoom(id)` or `memory_zoom(ids)` → one full untruncated message + turns around it, or up to 10 key hits opened in one call.
  - `memory_about(identifier, project)` → a file / `file.ts:127` / ticket / PR resolved against the working
    tree, git history, and every turn that discussed it. Read its states: `sources_answered` =
    consulted and returned; `sources_unavailable` = NOT consulted (silence is not absence);
    `stale` = the line rotted (file exists, that line does not) — treat the claim as unverified.
- **Reformulate toward what the answer would SAY, not what the question says.** "a hotel for my Miami
  trip" → search your hotel *preferences* (there may be no Miami trip at all).
- **"How many / which / list all" needs `depth: 'deep'`** and several searches, not one. Deep pulls
  wider and returns a continuation directive: branch on the entities you READ, zoom the hubs that list
  several things, keep a frontier so you never re-search the same thing, retrieve every candidate
  BEFORE judging which qualify, and stop only when a pass turns up nothing new.
- **History vs single-search time order.** Use `memory_timeline` with 3–8 short queries to replay how a
  decision evolved across angles. Use `sort='recent'` or `sort='oldest'` on `memory_search` to order a
  single query's hits by time. `project=` and `source=` constrain retrieval itself, so a filtered search
  returns a real `k` hits from that project.
- **It is not documentation.** Harness-injected content (skill bodies, task notifications, command
  stdout) is stored but excluded from retrieval by design. Don't search memory for what a skill says —
  read the file.

## 6. Gotchas
- **Windows `.cmd` must stay CRLF** (`.gitattributes` pins it). LF makes `cmd.exe` run the `REM` lines
  as commands. If your unzip rewrote line endings, restore CRLF on the `.cmd` files.
- **Embed server is index-time only.** Search needs no GPU server. The embed server uses port `:8090`
  by default — keep it off whatever port your other local models use.
- **`memory.db` is primary data, not a cache.** Once Claude Code deletes old session folders, the
  index is the only copy of those rows. Back it up; never let a migration write without a `.bak`.
