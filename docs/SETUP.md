# memhole: setup, design and operations

Local hybrid search (sqlite-vec + FTS5/BM25 + RRF + reranker) over all `.claude`
memories and chat transcripts, exposed as the `memory_search` MCP tool.

This used to be a list of settings to paste by hand. The plugin does that now, so what is left
here is the reasoning behind each piece, and the operations a maintainer needs: migrations,
schema versions, rebuilds and the platform traps.

## How it is wired, and why

The `memhole` plugin does the wiring. Two commands install the MCP server, the hooks and the
checkpoint and setup skills; nothing goes into `~/.claude.json` or `~/.claude/settings.json` by hand:

```bash
claude plugin marketplace add nanafy/memhole
claude plugin install memhole@nanafy
```

The wiring itself lives in `mcp-servers.json` and `hooks/hooks.json`. Read those
files for what is registered — this document explains **why** each piece is shaped the way it is,
and none of it is a copy you have to keep in step.

If you wired the server or the hooks by hand from an older revision of this document, remove those
entries first, or every hook runs twice.

### 1. One server per window

The MCP server is `scripts/launch-mcp.mjs`, shipped as the plugin's `server.mjs`. On first start it
installs the plugin's runtime archive into a runtime copy shared by every session on the same Node, then
runs `memhole mcp` from that copy, which serves `core/memory-mcp.ts`. Each Claude window spawns its own copy,
which Claude manages (spawns on connect, kills on exit). The per-window process settles at
782-818 MB — the in-process ONNX models — held down by the CPU-arena-off setting in
`core/encoder.ts`. Of that window the embedder is 545-578 MB and the reranker 63-64 MB;
`bench/rss-split.mts` reproduces the split.

> **A shared http server was tried and reverted (2026-08-10).** Switching to one `httpStream`
> server for all windows collapsed N copies to a flat ~650 MB, but bought that ~2.6 GB (at 4
> windows) with a single point of failure, an unauthenticated localhost port exposing the whole
> index, cross-window search contention, and a launcher+hook+port daemon — not worth it on a
> 32 GB machine. Per-window stdio at 782-818 MB is the deliberate choice. The RAM win that *was*
> kept is the arena fix; don't reach for an http server again without new reason.
> The `sharedServer` setting, off by default, now shares one server over a local pipe, with no open port.

### 2. Auto-index on session end and server start

The `SessionEnd` hook indexes when a Claude Code session ends. Paths and port are cross-platform
(from `~/.memhole/config.json` + `core/config.ts` defaults). One command on every OS;
`scripts/sweep-detached.mjs` picks the platform path itself.

Every trigger asks one queue (`core/sweep-queue.mjs`) for a sweep: the `SessionEnd` hook, the prompt
hook (`core/fresh-index.mjs`, at most once every 10 minutes), `memhole mcp` when the tool server starts it
and no full sweep ended in the last 10 minutes or a request waits with no worker, Codex's hooks and `memhole index`. A request
appends one line to `memory.db.sweep-request`. One worker (`scripts/sweep-queue.mjs`) runs sweeps until
every request made before its last sweep started is covered, so a request made while a sweep runs gets
a sweep of its own right after. Nothing runs at server shutdown: under a headless Claude Code session on
Windows a server was killed within 200 ms of stdin closing, and once with no close at all (measured
2026-09-14). So a session whose end sweep never ran is indexed when the next server starts, and Codex,
which runs `SessionEnd` only on a normal close, is indexed the same way. A request that names its chat gets a
sweep of that chat alone, 0.5 s with nothing new on 2026-12-25, and a full sweep, about 15 s there, runs at most
every 10 minutes.

The trick that makes this reliable is **detachment** — the hook does NO slow work inline:

```
Every OS: sweep-detached.mjs ─▶ requestSweep() ─▶ worker (detached, no window) ─▶ scripts/sweep.mjs, the real work
             returns in <1s
Windows with sweepWindow on:  then ─▶ wscript win/sweep-window.vbs ─▶ win/index-on-end.cmd (hidden) ─▶ start /min ─▶ request-sweep.mjs --show --for <request>
```

The worker starts through `startDetached` (`core/entries.mjs`): a detached node child with
`windowsHide`. Measured 2026-11-11 with real `claude -p` sessions on Windows, it opened no window and
ran to its end from a session-end hook, a prompt hook and a tool server. A hook that hangs past its time
limit is killed with everything it started, so every hook asks and exits at once. Codex keeps a hook's
detached children when the hook ends normally (`codex-rs/hooks/src/engine/command_runner.rs`).

`scripts/sweep.mjs` (under tsx) does the work: `core/ingest.ts` full-walks every transcript
(**incl. `subagents/`** + memory files, hash-dedup), skips reading a transcript whose size, mtime,
memhole version and row settings match the last finished sweep (`file_marks`), and embeds only new rows — **lazy-starting
`scripts/embed-server.mjs` (cold start 15-30 s) ONLY when there is a passage to embed**, so a
no-op sweep (e.g. a redundant one after rapid tab-closes) never touches the GPU → then **self-kill
the embed server** to free VRAM, guarded
by the index lock (`memory.db.ingest-lock`, `core/ingest-lock.ts`) so two sessions ending together don't stop it
out from under each other (last sweep to finish does the shutdown; a 2nd concurrent sweep is a
no-op). The system frees that lock the moment its process ends, so a killed sweep never leaves it held.
Until 2.0.0 the holder also writes the old `memory.db.lock` file, so memhole 1.8.0 and older see it as busy.
The lock follows `MEMHOLE_DB`, so a bench copy of the index never blocks the live sweep.

No window opens. To watch a sweep on **Windows**, turn on `sweepWindow` (`memhole config sweepWindow on`, or
`MEMHOLE_SWEEP_WINDOW=1`): `scripts/win/index-on-end.cmd` then pops one minimized progress window via `start /min`. It shows the worker's log (`memory.db.sweep.log`) and closes 2 s after the sweep ends;
closing it early stops only the window. `wscript` (GUI-subsystem, no console) runs
`scripts/win/index-on-end.cmd` hidden so there is no launcher flash, and the GPU `llama-server` is always
launched hidden (`windowsHide`). Without the window, confirm indexing via the SessionStart
freshness line (§3).

**Why detached, and why the old hook failed.** A SessionEnd hook has only **~10 s before
SIGKILL** on Ctrl+C/signal exit. The embed server's cold start alone is 15-30 s, so the old
inline hook was killed mid-boot and indexed nothing on every window-close. `ingest.ts` via the
detached sweep is the only writer. Detaching moves all the slow work OUT of the 10 s window:
the hook just spawns-and-returns, the worker outlives Claude.

**Not covered:** a hard kill (power loss, terminal window killed) can't run a graceful hook, so
that session waits for the sweep at the next server start (a full walk — nothing lost, just
delayed); the SessionStart freshness line (§3) only reports it. Manual catch-up:
`npx tsx scripts/sweep.mjs` (cross-platform), or the `memory_refresh` MCP tool. `memory_refresh`
starts the sweep detached with its output in `~/.memhole/refresh.log`, waits up to 150 s, and
returns the log's tail. A non-detached child sat in the server's kill-on-close job on Windows, so
closing the session killed the refresh mid-ingest and left a stale lock.

**Prove the sweep on a new machine:** `npm run smoke` (`scripts/smoke-sweep.mjs`) runs the real
sweep and asserts the full GPU chain — embed server boots, ingest completes, lock cleaned, server
stops. Run it after first Linux setup, since CI only covers the model-free suite (no GPU).

### 3. Checkpoint on start

The `SessionStart` hook runs `core/checkpoint-start.mjs` with a level argument. The trailing arg
is the **power level** — how much is beamed into *context* (the dump file is
always full, so no level ever loses information; a lower level just points at the dump sooner):

| level | beam carries | for |
|---|---|---|
| `skim` | git + last ~5 asks | you mostly remember, want a nudge |
| `balanced` (default) | git + all asks in order + dump pointer | normal restart |
| `heavy` | git + the recent chronology inlined verbatim (you + my actions + outcomes), oldest→newest | picking up a complex thread cold |

Change the level by editing the arg, by `memhole config checkpointLevel heavy`, or by setting
`CHECKPOINT_LEVEL`; the arg wins over both, and the variable wins over the file. Tested across
all three on a real reversal-heavy session: **no level can present a contradiction** — nothing
is a synthesized claim, git is labeled *live now*, dump turns are timestamped, so a reversed
claim never reads as current. Retention of the reversal itself is guaranteed by the **dump**
(full, ordered), not the beam: `skim`/`balanced` carry no outcomes (they point at the dump),
and `heavy` inlines only the recent *tail* — a mid-session reversal outside that window stays
in the dump, and the beam says so. The deep, verified reconstruction is `/checkpoint`.
The beam is Claude Code's own last chat with something to show. When another agent (Codex, Antigravity, pi, opencode, Hermes) went on in the same
folder after it, a line above the beam names up to three of those chats, each with the `memory_timeline` call that opens it.
It comes from the index, so a chat shows once it is indexed. One that is private, hidden, forgotten or started by another
chat is left out, except that a helper of opencode or Hermes counts as a chat.
To start chats with no beam at all, run `memhole config recap off` or set `MEMHOLE_RECAP=off`. The arg does not
overrule that. The note on the last chat differs each time, so a program that starts many chats sets the variable:
each then begins the same, and the provider's prompt cache covers more of it.

"Beams" the previous session into the new one the moment it begins, so it opens already
knowing where things were left instead of being asked each time.

**It does NOT summarize.** A v1 that surfaced "my last turn as the checkpoint" shipped and
was confidently *wrong* in a long session — the last turn summarized only the last thread,
and the next session parroted it (see memory `checkpoint-trust-artifacts-not-prose`). A
wrong checkpoint is worse than none. So the design inverts: dump the **raw chronology** and
let the reader form its own understanding. No interpretation ⇒ nothing to get wrong.

`core/checkpoint-start.mjs` reads the stdin JSON (`transcript_path`, `cwd`, `source`), finds
the **previous** `.jsonl` in this project's transcript dir (`dirname(transcript_path)`,
excluding the current `session_id`), parses it into ordered turns, and emits two tiers:

- **Full dump** → a chronological `.md` written to `%TEMP%\claude-last-session\<project>.md`
  (oldest→newest, tool actions collapsed to `(ran: …)`). The whole download — no size
  pressure on context, needs no git, regenerated each start so it can't go stale.
- **Beam** → a bounded block injected via `hookSpecificOutput.additionalContext`: the
  user's asks **in order** + a pointer to the full dump. Outcomes are deliberately **not**
  asserted here — they live in the dump, raw, to be read not trusted.

**Git is an optional bonus layer, not the foundation** (not every project has a repo). When
`cwd` is a git repo the beam appends branch/HEAD, **unpushed commits** (`git log @{u}..HEAD`
— catches "committed but exists only on disk", which plain `git status` misses), and the
uncommitted count. No repo ⇒ that section is simply omitted.

Pure filesystem (+ optional git) — no model, no embed server, no `memory.db` (reading the
transcript directly is always current, where the db lags a hard-killed session). The whole
worker is wrapped so **any failure exits 0 with no output**: a checkpoint hook must never
break session start. Fires on `startup`/`clear`/`fork` (not `resume`/`compact`, which already
carry the context); the script re-checks `source` as a backstop. The hook is global, but its
output is project-scoped because it only reads the current project's transcript dir. The
deep, *interpreted* reconstruction happens only on demand, with verification — see the
`/checkpoint` skill.

**Anti-circle detection is deliberately NOT in the beam.** A regex detector for "facts that
changed / topics that loop" was built and tested on real data and **removed** — it produced
false churn (merged different metrics and units into one "fact", read a re-quoted table as a
sequence of changes). Deciding which number is which metric, or that two differently-worded
asks are the same topic, is semantic; a wrong "this flip-flopped / you already solved this" is
itself the bad steering it's meant to prevent. So change/loop detection lives in `/checkpoint`,
run over `memory_timeline` and `memory_search` (embeddings + rerank over these same transcripts) where the actual
numbers get read. The beam stays factual: raw chronology + git + timestamps.

### 3b. Checkpoint search-floor gate

The `Stop` hook runs `core/checkpoint-gate.mjs`. The `/checkpoint` **skill** mandates a per-depth search floor (skim ≥2 / balanced ≥5 / heavy ≥8
searches across `memory_search` and `memory_timeline` queries), but a skill is a **prompt** — the floor and its self-reported coverage
footer are suggestions the model can under-do or fake. This Stop hook makes the floor **real**.

`core/checkpoint-gate.mjs` fires on every Stop and asks one unfakeable question: *was this turn a
`/checkpoint`, and did enough actual `memory_search` / `memory_timeline` tool calls happen in it?* It counts real
`tool_use` entries in the transcript (each unique query in `memory_timeline` counts as one search, so the footer can't lie past a count), and if the turn is under
floor it returns `{"decision":"block","reason":…}` — Claude is forced to keep searching.

- **Scope is FILE ORDER, not `promptId`.** `promptId` is present only on **user** rows; every
  assistant `tool_use` line has none. So the gate anchors the current turn's command row via the
  hook's `prompt_id` (which matches the user row's `promptId`) and counts from there to EOF — the
  Stop fires at end of turn, so command-row→EOF *is* this turn's work. A `promptId` filter counts
  zero (the bug that cost an hour; see `tests/checkpoint-gate.test.mjs`, whose fake transcripts now
  omit `promptId` on assistant rows to mirror reality).
- **It tapers** ("it shud taper"): each push-back lowers the required floor by one, so it leans hard
  when almost nothing was searched, eases as the model approaches, and — capped at `MAX_NUDGES=2` —
  always releases. No wall, no infinite loop. A per-invocation counter lives in
  `%TEMP%/ckpt-gate/<prompt_id>.n` (self-cleaning after a day).
- **Fail-open, always.** Any error, missing field, non-checkpoint turn, or unresolvable
  `transcript_path` exits 0 (allow the stop) — a gate that crashed must never freeze a normal turn.
  A cheap `raw.includes("<command-name>/checkpoint")` early-out skips the parse for the ~all sessions
  that never run one.
- **Verified:** `node tests/checkpoint-gate.test.mjs` (14 assertions — per-depth floors, no-op,
  fail-open, taper) plus a real-transcript check: the actual acme `/checkpoint heavy` ran only
  **1** `memory_search` and the gate blocks it, demanding the full battery.

### 4. llama.cpp binary
Set `llamaServerBin` in the config file `memhole config` names, `~/.memhole/config.json` on a new
machine (or the `LLAMA_SERVER_BIN` env var), to your
`llama-server` path, or put `llama-server` on PATH. `scripts/embed-server.mjs` resolves it from
there. Optional: with none of these set, indexing embeds in-process on CPU.

## Using it

Thirteen MCP tools. The design is a **chain, not a menu** — every result hands you the next call,
which is the whole reason it gets used instead of forgotten.

```
memory_search(query)            → hits, each with `id` + `identifiers`
  ├─ memory_zoom(id)            → that message IN FULL + the turns around it
  └─ memory_about(identifier)   → file lines + git history + every turn that named it
memory_timeline(queries)        → one dated line per turn, for several angles at once
  └─ memory_zoom(ids)           → several of those turns in full, in one call
memory_stats()                  → what's indexed, what's excluded, and the setup answers
memory_refresh()                → index the current conversation now
memory_setup()                  → the setup questions, or save the answers
memory_config()                 → every setting, its value and where that value came from
```

**`memory_search`** — hybrid dense + BM25, RRF-fused, cross-encoder reranked.
Use `memory_timeline` (3–8 short queries) to replay how a decision evolved across angles; use `sort='oldest'` or `sort='recent'` on `memory_search` to order a single query's hits by time. Every row sits on that timeline: a transcript turn
carries its event time, a memory note its file's last-modified time (re-stamped on edit, never
re-embedded). `project=` / `agent=` / `source=` constrain **retrieval
itself**, not the results afterwards — that distinction is why filtered search returns a real
`k` hits instead of whichever of the global `k` happened to match (measured: 2 of 8 before).
`agent` runs on the vector index's own `agent` column, so an agent search also returns `k` hits.

**`memory_zoom`** — hit text is truncated for display; the full message is one call away.
Reports `more_before` / `more_after` so a clipped window can't masquerade as the whole story.
The window is the target's own transcript **file** within its session: a subagent transcript
carries its parent's `sessionId`, so a session-only window interleaved the two conversations
(measured: 165 sessions mixed both, one spanned 120 files).

**`memory_about`** — resolves one identifier against the working tree, git, and the index at
once. Read the states carefully, they are not interchangeable:

| state | meaning |
|---|---|
| `sources_answered` | consulted **and** returned content |
| `sources_unavailable` | not consulted, or it failed — **silence is not absence** |
| `stale` | the identifier rotted: file exists, that line does not |
| `ambiguous` | matched many files, resolved nothing — re-ask path-qualified |

`stale` is the one that earns its keep: `acme-permissions.ts:572` was cited eight times
and stopped existing on 2026-07-31 without anyone noticing.

**What it is not: documentation.** Harness-injected content is stored but excluded from
retrieval (see `docs.kind` below). Don't search memory for what a skill says — read the file.

**Limits worth knowing:** ~56% of rows have no source file left, so they can be searched but
never enriched; and 2026-05-22..06-08 is `source='history'` — prompts only, no replies behind
them to zoom into.

## Agents, tool output and setup

**Agents.** `core/harnesses.ts` holds the readers, and setup offers one choice per coding agent.
`claude` reads the transcripts in `~/.claude/projects`, and `claude-memory` reads the memory notes
beside them; `codex` reads `$CODEX_HOME/sessions` and `archived_sessions` (default `~/.codex`); `pi` reads
`$PI_CODING_AGENT_SESSION_DIR`, else `$PI_CODING_AGENT_DIR/sessions` (default `~/.pi/agent/sessions`); `opencode`
reads the database `$OPENCODE_DB` names, else `opencode.db` in `$XDG_DATA_HOME/opencode` (default
`~/.local/share/opencode`); `antigravity` reads each chat's `brain/<chat id>/.system_generated/logs/transcript_full.jsonl`
under `$MEMHOLE_ANTIGRAVITY_HOME` (default `~/.gemini/antigravity-cli`), the log agy's hooks docs name as the chat's
transcript. Every row carries `docs.agent`, and the vector index carries it too, so `agent=` filters
inside retrieval. A Codex fork copies its parent's turns into the new file, so Codex rows are hashed
with the chain of messages before them and a copy is not indexed twice. A pi fork copies its parent's
lines with their times, so a pi row is hashed with its line's time, role and tool call, and pi keeps every
branch of a chat in one file, so every branch is indexed. pi's own `sessionDir` setting is not read: when
it moves the sessions, set `piSessionsDir`. An opencode fork copies every message with its creation time
and gives each part a new id, so an opencode row is hashed with its message's time, role and tool call.
The opencode database is one file that holds every chat, so the reader lists its sessions (`units`) and
each session has its own mark; a WAL write leaves the file's size and time unchanged, so a whole-file
mark would miss it. agy keeps no folder in its log, so an agy row's project is the chat's first workspace
folder in agy's own `conversation_summaries.db`. A reply's tool outputs follow it in call order, so they pair
with its calls by order. An agy row is hashed with its chat, step and type, so a rewound step that gets new
text is kept beside the old one.

**Tool output.** Every tool result is stored as a `kind='tool'` row. Only the tools picked in
`config.json` `index.tools` are embedded, and they go into their own tables, `vec_tool` and
`fts_tool`. A shared table cost normal search recall (0.906 with connected apps on, and 0.936 even
with tool rows filtered out, because BM25 counts terms across the whole table); the separate lane
measured 1.0 over 113 queries. Only `source: 'tool'` reads it. memhole's own tools are never embedded,
turning a tool off keeps what is embedded unless `index.keepToolDays` is set, and tool output is verbatim unless
`index.redactSecrets` is on. Tool output adds more text than conversation: on the author's index in
2026-09 it was 69.7 MB in 14 days against 9.4 MB of conversation. `index.keepToolDays` bounds it: each
sweep deletes `kind='tool'` rows older than that many days whose tool is not in `index.tools`, and
skips the same rows when it reads a transcript still on disk, so they are not stored again. SQLite
reuses the freed pages, so the file stops growing rather than shrinking.

**GPU.** `index.gpu` decides when a sweep embeds on the GPU: `auto` (default) for the first index
and for any job of more than `index.gpuAbove` passages (3000 by default), `on` for every sweep, `off`
never. A new index carries the meta key `first_index` until a sweep reaches its end, so an interrupted
first index stays on the GPU, and an index from before that key counts as done. Each step of a sweep
hands `embedderPicker` the passages of its own job: the walk reads ahead until it has queued more than
`gpuAbove` passages or about 64 MB of text before it embeds anything (only while the size can change the
choice: `auto`, past the first index, no GPU started yet), the stored tool rows and the pulled backlog
count theirs before their first batch, stopping once past the limit, and the Codex repair counts all of
its replies, which it chunks anyway.
Steps are not added together, so two steps under the limit each stay on the CPU. When the GPU is wanted and no server answers, `core/gpu.ts` downloads one pinned
llama.cpp build (b10970: Metal on macOS arm64, Vulkan on Linux x64 and arm64 and on Windows x64) and
the pinned GGUF, checks each sha256, and runs `llama-server --list-devices`. With no GPU listed, or
any failure, the sweep embeds on CPU. A hand-set `llamaServerBin` skips the download and the device
check. A pinned build, not "latest": GitHub's latest llama.cpp release held no binaries on
2026-09-15, and a new build could change the vectors an index already holds.

**Setup.** `core/setup.ts` holds the setup questions and `core/config.ts` `writeIndexSettings` is the
only writer of the `index` block: it keeps every other key and refuses a `config.json` that does not
parse. It writes every key with defaults as words (`"agents": "all"`, `"keepToolDays": "forever"`),
so the file shows every decision and a hand edit works like a setup answer; `readIndexSettings` reads
both words, and a missing key, as the default. Four ways reach it: the `memory_setup` tool, the
`/memhole:setup` skill, `memhole setup`, and `memhole folders add|remove`, which edits one entry of
`folders` as typed and writes every other entry back unchanged.
Choosing every agent found on the machine is saved as "all", so an agent installed later is read
too. Until the block exists, `core/checkpoint-start.mjs` adds one line offering `/memhole:setup`, a
project's first session included, and `memory_stats` reports `setup.done` for harnesses without
that hook.

**Codex.** Codex looks for `plugin.json`, then `.codex-plugin/plugin.json`, then
`.claude-plugin/plugin.json`, and it expands no `${CLAUDE_PLUGIN_ROOT}` in MCP arguments
(openai/codex `codex-mcp/src/plugin_config.rs`). So `.codex-plugin/plugin.json` declares the server
inline as `node ./scripts/launch-codex.mjs` with `cwd: "."`, which Codex joins to the plugin root.
That script wraps the shared launcher and passes each Codex thread's id to the tools. The manifest
lists the setup, private, checkpoint and save skills, plus `codex/skills/search`, which sits outside
`skills/` because Claude Code loads every folder there. Its hooks are its own, in `hooks/codex.json`:
they record each thread's workspace and private state, queue sweeps, and add session-start and
compaction context, and Codex runs them only once the person trusts them. What each one does and how
it was checked is in [CODEX-PARITY.md](CODEX-PARITY.md). `tests/manifests.test.mjs` keeps both
manifests on the same name and version, checks that the Codex launcher wraps the shared one, and
checks the Codex skill paths and its six hook events.

## Sync (one log, a full copy on every machine)

The commands and settings are in [REFERENCE.md](REFERENCE.md#sync-across-machines). The design:

- **The server keeps one log per vault** (`server/vault.ts`), and a person's machines share a personal
  vault. A record is a `put` (one row as text), a `del` (`replace` for a note its machine changed, `rm`
  for a hard delete), a `rule` (a hide or private mark, under a random id so a resend is kept once) or
  a `retire`. Chat turns have no owner and leave only through `rm`; a note belongs to the machine whose
  file it mirrors (`docs.machine`), so each machine's sweep manages only its own notes.
- **Writes queue themselves.** A row, a delete or a mark puts its outbox record (`sync_out`) in the same
  transaction as the change. A push sends rules, then private markers, then deletes, then rows, and
  offers a row's hash before its text, so a rebuilt or copied index uploads nothing the server holds.
- **A pull reads every record after the cursor**, a page at a time. Rows land without passages and a
  backlog pass embeds them, so the cloud is never tied to one embedding model. This machine's own puts
  come back as headers, so a rebuilt index fetches only the rows it lacks.
- **Marks are a last-writer-wins set** (Shapiro et al. 2011, section 3.3.3). Each rule carries `hlc`, a
  hybrid logical clock of physical milliseconds and a counter (Kulkarni et al. 2014, Figure 5), and the
  server stamps it with the machine that sent it. `config.json` keeps, beside the lists, the stamp of the
  last change applied to each value (`syncClocks`). A rule changes its value only when its stamp is not
  older, so every machine ends at the newest mark whatever order the rules arrive in: a resend after a
  restore, a replay of the whole log, or a mark made here and not yet sent. A mark made here takes a stamp
  after every stamp this machine has seen, so a mark made after seeing another wins over it even when
  the other machine's clock runs ahead. Its milliseconds are on the server's clock: at every sync a
  machine reads the server's `now` from the status call and keeps the gap to its own clock, taken at the
  middle of the call, in meta `sync_clock_offset`, as Firebase's `serverTimeOffset` does. So a machine
  whose clock is set wrong orders its marks with the others; a clock changed between two syncs keeps the
  old gap until the next one.
- **`rm` writes its intent first:** the tomb (`sync_tomb`), the outbox delete and the session files still
  to scrub (`sync_scrub`), in one transaction. A file a chat still writes to is not rewritten then: it
  waits, with an entry with no file that searches the projects folder for copies made meanwhile, such as a
  fork. A pulled `rm` tombs the turn, deletes the recall log an
  older release left behind, and, when the tomb is new here, searches this machine's session files for every key the turn
  goes by. The scrub pass runs at the end of every sweep, searches once for all such keys, and empties
  a map named by a key only on the line that holds that call, so a key that is a plain word changes
  nothing. A key that a file in use still waits on is searched for only once that file is quiet, and no
  sweep stores a row whose key still waits, whatever the redaction setting.
- **Machine tokens turn over on every sync.** An older token coming back means two copies of one
  machine, and both stop until each logs in again. Every call that sends the token holds the lock of
  the index the machine logged in with.
- **A restored server is noticed.** Every log has a random `log_id`, and a backup copy has none, so a
  restored log makes a new one. A machine that sees a new `log_id`, or a log shorter than its cursor,
  sends its kept rules and deletes again, offers every turn it holds, and reads from the start.

## Architecture (why there are two embedding paths)

- **WRITE (indexing) = on session end, GPU if you have one.** `ingest.ts` picks its embedder
  lazily, only once a new passage exists: an embed server already up at
  `http://127.0.0.1:8090/v1/embeddings` → a configured `llamaServerBin` it can start → else the
  in-process ONNX encoder on CPU (same model, no server). `EMBED_BACKEND=server|onnx` forces one.
  When another program answers on that port without embeddings (a proxy, a chat server), the sweep
  asks it once, logs one line naming the address and its answer, and indexes on the CPU; set
  `embedUrl` to a free port to use the GPU again.
  Port **8090** is dedicated — 8080 is a separate local server. Every job that can start the GPU
  (a sweep, `memhole sync`, the Codex repair, the re-embed) stops the llama-server recorded for
  its index when it ends, or on Ctrl-C, to free VRAM, while it still holds the index's lock. That
  includes one started by hand with `scripts/embed-server.mjs start`; a server started for another
  index stays up. A repair or re-embed given an index path points `MEMHOLE_DB` at it first, so the
  server records itself beside that index.
- **SEARCH = CPU, in-process.** `memory-mcp.ts` → `search.ts` embeds the query and
  reranks on CPU (ONNX). **No GPU server needed** — search works standalone.
- **CHUNK-LEVEL INDEX.** A message is stored whole in `docs` (source of truth), but the
  vector + keyword index is per-**passage**: `core/chunk.ts` slices long messages into
  ~1800-char chunks, each embedded on its own (`chunks` table maps chunk→parent doc). Search
  retrieves chunks and collapses them to distinct parent messages, so deep content is findable
  and results stay message-level. Short messages are a single chunk (unchanged). This is why
  `vec`/`fts` rowids are chunk ids, not doc ids — join through `chunks` to reach `docs`.
- **`memory_zoom`** expands one hit to its full text + session neighbours (parent-document
  retrieval) — pure `docs` lookup, no re-embed.

## Live tests — and what "fixed" means here

`npm run test:live` runs against the real `memory.db`, the real models, and the real MCP
server. No mocks. The suite IS the definition of done — a change counts as fixed only when

1. the specific failing check goes **green on the live db, observed**, and
2. **no-regression** holds against a golden baseline captured **before** the change.

"The code looks right" is not fixed. Neither is "tests written after the fix pass" — the
baseline has to predate the change, which is why capture is a separate command:

```
npm run test:live:baseline   # snapshot current behaviour — run BEFORE editing
npm run test:live            # assert the contract
```

| | check | why it exists |
|---|---|---|
| F1 | filtered search returns k **matching** hits | counts only hits that satisfy the filter, so it can't pass when the filter argument is ignored |
| F2 | no hits leak past the filter | soundness |
| F3 | filtering ≡ searching that project alone | proves filtering is a retrieval constraint, checked against an independent per-project oracle index |
| F4 | unfiltered results unchanged vs baseline | recall@8 ≥ 97% (the repo's existing "≤4% loss is ship-worthy" rule) |
| F5 | filtering costs < 2x unfiltered | |
| F6 | the **real MCP server** honours the filter | a long-running server pins the code it booted with, so a green library proves nothing about what Claude actually calls |
| F7 | both retrievers return candidates under a filter | a dead retriever is invisible from the final ranking, so assert the pool directly |
| F8 | a doc's own text retrieves that doc | the two embedding paths (GPU ingest, ONNX search) must share a vector space |
| T1 | deep text (past char 4000) is densely retrievable | **now a hard pass** — see below |

F4 is **change-scoped, not a standing regression test**. The corpus grows between
sessions and better new rows displacing old ones is not a regression. When the row count
has moved the suite marks F4 advisory and says so; re-capture immediately before a change.

### T1 — closed by chunking
Originally red because `ingest.ts` embedded only `text.slice(0, 4000)`, so a long message
was semantically searchable only by its opening. Measured tail dense recall was **31%**
(`npm run bench:chunk`, arm A). Chunking closed it: each passage is embedded on its own, so
deep content sits in its own chunk — tail dense recall **97%**, and T1 now draws distinctive
deep needles (shared `tests/needles.ts`) and asserts ≥90% found via the dense pool.

## Schema version

The index carries its schema as `PRAGMA user_version` (`core/db.ts` `SCHEMA_VERSION`, today
**5**). Both the MCP server and the write path refuse a db below 3 with one message naming
the missing step, instead of running three ad-hoc probes each. A fresh db is stamped when it is
created; each migration below stamps the number it brings the db to (vec-meta = 1, chunks = 2,
kind = 3). Version 4 adds a `meta` table that names the **embedding model** that built the file
(`core/models.ts` `EMBED.id`, dim): a 3 is upgraded in place at the next writable open, and a
file that names a *different* model than the code is refused with `npm run migrate:reembed`
— a query embedded by one model against vectors from another is silent noise, never an error.
A db that went through all three **before versions existed** reads 0: it is accepted
when the three old probes pass and stamped automatically at its first writable open (the next
sweep), so nothing has to be done by hand — the live index, bench copies and another machine's
port all keep opening. To stamp now, or to see which migration a refused db is missing:

```
npm run migrate:stamp          # optional; re-runs the three probes, then stamps 3; touches no data
```

Version 5 adds `docs.agent`, `docs.tool` and `vec`'s `agent` column (`core/migrations/agent.ts`).
It is the one migration that runs by itself: every sweep applies it before it writes, because the
writer refuses a version-4 file, while readers still accept one. So the first sweep after an update
upgrades the index with no window and no step by hand. It copies the vectors and re-embeds nothing;
on a 798 MB index it took 206 s, with a disk peak of 1,988 MB for file, WAL and backup together, and
it checks free space on each drive first. It keeps `memory.db.pre-agent.bak` beside the index, about
the size of the index; delete it once search works. `npm run migrate:agent` runs the same upgrade by
hand.

The same first sweep also stores every tool result for the first time, even with no tool chosen for
search. Rehearsed on a snapshot of a real schema 4 index (109,686 rows, 798.7 MB) on 2026-09-15: the
sweep took 449 s, added 91,328 tool rows, grew the index to 1,118 MB, and left a 799 MB backup; the
live contract then passed 25 of 25 on the upgraded copy.

**There is no downgrade.** A 1.2.x sweep on a schema 5 index fails with `Expected text for TEXT
metadata column agent, received NULL`, rolls back, and still exits 0, so indexing stops without a
message while search keeps working. To go back, restore `memory.db.pre-agent.bak` over `memory.db`
while no session is open; rows indexed after the upgrade come back only from transcripts still on
disk.

The migration scripts live in `core/migrations/`.

## Re-embed: swap the embedding model (or the chunker)

`docs.text` is the source of truth; `chunks`/`vec`/`fts` are derived. Models are REGISTERED in
`core/models.ts` (`EMBED_MODELS`: id, ONNX id + dtype, GGUF file, dim, pooling on both runtimes,
prefixes, context). One env var picks the arm for every process — `MEMHOLE_EMBED_MODEL=<id>`,
default `embeddinggemma-300m` — so an A/B is a switch plus a re-embed, never a code edit. To try
or adopt a model: register it, place its GGUF in `models/`, start the embed server under that
env var, and prove **space parity first** (the same string through llama.cpp and through the ONNX
side must agree — measured: EmbeddingGemma q8 0.99, nomic fp32 0.998 / q8 0.96, Qwen3 fp32 0.999 /
q8 0.88, so the registry pins the dtype that agrees), then

```
npm run migrate:reembed            # in place; .bak first; staged + verified before the swap
npx tsx core/migrations/reembed.ts <path>   # a copy first, validated by the line below
npx tsx bench/longmemeval-recall.mts --db <copy> --gold _bench/longmemeval-gold.json
```

It chunks every `conversation` doc afresh, embeds through the same write path as ingest, verifies
that every conversation doc has a chunk and no archived doc does, swaps the three tables in one
step, writes the new model into `meta`, and vacuums. A query against an index built by a
different model is silent noise, so until this has run the MCP server refuses to start on it.

## Migration: vec metadata columns

`project`/`source` used to be applied **after** retrieval, so asking for 8 hits from one
project returned only those of the 8 global hits that happened to match — measured at
**2 of 8**. Over-fetching cannot fix it: vec0 caps `k` at 4096 (measured,
`npm run probe:filter`) and the smallest project would need `k>1,000,000` — over-fetch
cannot serve **24 of 45** projects. So the filter has to live inside the KNN query, which
means the vector index has to carry the columns.

```
npm run migrate:vec-meta
```

Copies existing vectors — **nothing is re-embedded, no GPU or embed server needed**.
Takes a timestamped `.bak` first and verifies every row's metadata against `docs` before
dropping the old index. `openDb()` and the MCP server both refuse to run on an
unmigrated db rather than silently returning wrong filtered results.

## Migration: message-level → chunk-level

Long messages were embedded from only their first 4000 chars, so deep content was
invisible to dense search (T1). The chunking A/B (`npm run bench:chunk`) measured tail
dense recall **31% → 97%** with no head regression, so the index moved to per-passage.

```
npm run migrate:chunks         # in place; needs the embed server (npx tsx scripts/embed-server.mjs start)
npm run migrate:chunks <path>  # migrate a copy first (used to validate before touching live)
```

Slices each message (`core/chunk.ts`), **copies** the vector for any message at/under the
chunk size (single chunk == whole message == what was already embedded — no re-embed), and
**re-embeds only the messages that actually split** (~28k passages on ~7k long messages).
Takes a timestamped `.bak` first, stages every chunk vector in `_chunkvec`, and verifies
every message is represented **before** swapping `vec`/`fts` to chunk-level. `openDb()` and
the MCP server refuse to run until this has run (`chunks` table present). `docs.text` is
never touched — this only rebuilds the index beneath it.

## Migration: harness content is not memory (`docs.kind`)

Claude Code injects its own content into the transcript as ordinary `text` blocks on
user-role messages — skill bodies, slash-command blocks, task notifications, command
stdout. A pure-text ingest cannot tell those from something you typed, so they were
indexed as your own words. One skill body ran to **862,714 chars**, and chunking split it
into **610** individually retrievable passages. Measured before the fix: harness content
took **25% of all result slots on config-shaped queries**, and 7 of 8 on *"what is
cleanupPeriodDays"*.

```
npm run migrate:kind                               # in place; NO embed server needed
npx tsx core/migrations/kind.ts <path> --apply     # migrate a copy first to validate
```

Rows are classified at write time. Only `kind='conversation'` is chunked, embedded and
BM25-indexed; everything else stays in `docs` with **no chunk**, so retrieval — which joins
`chunks → docs` — cannot reach it. The exclusion is a property of the index, not a `WHERE`
clause a future code path can forget.

Three signals, because none is sufficient alone (see `core/classify.ts` for the numbers):

| signal | catches | why it alone is not enough |
|---|---|---|
| `isMeta` | prose-shaped injections with no marker (`# Update Config Skill`) | not set on slash-commands or task-notifications |
| structural tags | machine-emitted harness output | misses skill bodies entirely |
| cross-project identity | legacy rows whose transcript is deleted | only works on text repeated across projects |

**Only DERIVED rows are deleted** — `chunks`/`vec`/`fts`, all regenerable from `docs.text`.
No `docs` row is ever removed. Nothing is re-embedded, so this needs no GPU.
`openDb()` and the MCP server both refuse to run until it has run.

## Recovering days that pre-date the index (`source='history'`)

`cleanupPeriodDays` was unset until 2026-08-04, so stock 30-day retention applied and this
index was first built 2026-07-10 — everything that aged out before then was gone before the
indexer existed. **2026-05-22..06-08 has zero rows and no transcript on disk.**

`~/.claude/history.jsonl` survives those days and had never been indexed, so *your* half is
still recoverable — what you asked, never what Claude answered.

```
npm run backfill:history            # dry run
npm run backfill:history -- --apply # needs the embed server up
```

Scoped to holes **inside** the indexed span (2,853 prompts / 17 days / +3.3% chunks).
Deliberately **not** done: 10,317 prompts from before the index existed (66 days,
2026-03-16..05-20, +12% chunks) — a larger recovery but a larger dose of short documents.
Remove the `SPAN_START` guard in `core/migrations/backfill-history.ts` to include them.
Re-running is a no-op (dedup by hash). Not an ingest source: those sessions have transcripts
going forward, so continuous ingestion would only duplicate your turns.

## Rebuild / restore

- Deps:  `npm install`
- Data dir: everything below lives in `~/.memhole/` (`MEMHOLE_HOME`; `~/.memory-search/` on a
  machine that had memhole before 1.7.0, and `memhole config` prints which), never in the code dir: `memory.db`, `config.json`, `models/` (the GGUF for the optional GPU write path,
  334MB) and `models/onnx/` (the ONNX embedder + reranker, downloaded on first use).
- Index: `npm run ingest` (CPU in-process by default; a configured `llamaServerBin` uses the GPU).

> **`ingest` is NOT a rebuild — `memory.db` is the only copy of ~56% of its content.**
> Claude Code deletes old session directories. Re-measured 2026-08-04: of 1,803 source
> paths the index was built from, **682 are already gone from disk** — **41,059 rows
> (55.9%)** exist nowhere else. 13 projects have **zero** surviving transcripts.
>
> (The 2026-07-31 figure was 47%. It rose because retention kept deleting: `cleanupPeriodDays`
> was unset until 2026-08-04 and is now `3650`. Every day it stayed unset, more of this
> became permanent — that is why the number moved 9 points in four days.)
>
> So `ingest` only ever *adds* what is currently on disk. Deleting `memory.db` and
> re-ingesting would silently produce a much smaller index, not the same one.
> Treat this file as primary data: back it up, and never let a migration write to it
> without taking a `.bak` first (every script in `core/migrations/` does).
>
> Corollary for any future re-chunk/re-embed: derive from **`docs.text` inside the db**,
> which holds the full untruncated text. Never re-derive by re-walking the project
> folders — that path drops every orphaned row (41,059 as of 2026-08-04, and rising).

## Windows .cmd gotchas (already handled — do not regress)

1. `.cmd` files **must be CRLF**. LF endings make `cmd.exe` execute the `REM`
   comment lines as commands. (`.gitattributes` pins `*.cmd` to `eol=crlf`.)
2. `npx` is itself a `.cmd`; invoke it as **`call npx ...`** or control never
   returns to the batch script and later lines (e.g. the spin-down) are skipped.
3. No `(...)` parentheses in text inside an `if (...)` block — the `)` closes the
   block early. Use `goto :label` instead.
