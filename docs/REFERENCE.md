# Reference

The tools, the `memhole` command, every setting, and what each one decides. Moved here from the
README, word for word.

## Privacy

- **It stays on your machine.** The index is one file in `~/.memhole`. It leaves only through sync, if you set sync up.
- **No account, no API key, no usage data** sent anywhere.
- **No AI rewrites your chats.** Search runs on your own CPU.
- **A search result goes to the agent that asked**, and so to its model, like any file the agent reads.
- **Once a week in Claude Code** (2.1.287 or newer), the asks you keep repeating go to your own Claude model, to draft a skill, a rule or a note. Private turns stay out of it.
- **It goes online only to download:** its packages from npm (with the database engine's file from GitHub, and on Linux x64 GPU files from NuGet), its models from Hugging Face, and a llama.cpp build from GitHub to check for a GPU, unless you turn the GPU setting off. It also asks GitHub, through your own `gh`, when you look up a pull request.
- **You decide what stays.** `memhole rm <id>` deletes a turn, `memhole hide <id>` keeps it out of search, and `memhole private ~/journal` keeps a whole folder's chats out of normal search.
- **Sync runs on a server you host.** That server can read what it holds, so run it somewhere you trust.

## What you get

- **Search across every chat.** Vague questions and exact errors both land. Filter by project, agent or date.
- **Your words, with dates.** Every hit is the exact turn and when it was said. No AI rewrites it.
- **A head start on each session.** In Claude Code, Codex and Antigravity, a new session starts with a timeline of the last one.
- **It notices what you keep asking.** Ask for the same thing in ten chats and it offers to save it as a skill, a rule or a note.
- **Notes and PDFs too.** Point it at a folder (`memhole folders add "~/notes"`) or drop files in `~/mem`.
- **Delete and hide.** `memhole rm <id>` removes a turn, `memhole hide <id>` keeps it out of search.
- **Sync between your machines** through a server you run yourself.

## Tools

- **`memory_search`** finds what was said, by meaning and by exact word, over the whole corpus. Ask the whole question, as you
  would say it to a person: on 106 questions that found 47% of the right messages, and the keywords agents wrote for the
  same questions found 35%. A hit is a chat, best first, with its nearest `exchanges` in the order they were said. An exchange is
  what you typed and all that followed until you typed again. Its `place` is its rank among all of them, and its `turns` are
  `[id, role, text]`. A turn said on another day than the exchange's `ts` ends with a time of its own, and `match` names the turn
  nearest the question when it is not the longest. Filters:
  `project`, `agent` (claude | codex), `source` (memory | transcript | history | tool), `sort`
  (relevance | recent | oldest), and `k`, the number of exchanges (20, or 30 for a question about you). With `sort: recent` or `oldest`, and in tool output and PDFs, a hit
  is one message. A `project` takes in the chats started in a worktree or
  another folder inside it whose name starts with a symbol (`.claude/worktrees/x`, `.out`, `_bench`),
  here, in `memory_timeline` and in `memory_about`. A subfolder with a plain name is a project of its
  own, and a neighbour named like `app (old)` comes along with `app`, because its key looks the same. Every hit names its agent. **`depth: 'deep'` is the
  default.** It pulls a wider set of results and returns a directive that keeps an agent looping. The
  agent rephrases toward what the evidence says, walks the timeline, and **collects every candidate
  before it judges which ones qualify**. Without this, an agent answers after one search. Pass
  `depth: 'normal'` for one cheap lookup. The `memhole` command is shallow unless you pass
  `--deep`, because the directive is written for an agent.
- **Whole messages.** Try `memhole --whole "what did you recommend for backups?"` or
  `memory_search({query: "what did you recommend for backups?", depth: "whole"})`.
  This mode searches transcripts once. Omit `source` and `sort`. Project, agent and time filters still apply.
  The 120 exchanges nearest the question compete for the room, or the `k` nearest. A question about
  you gets mostly what you said. Any other gets question and answer in turns, because the
  answer is as likely in either. The best reply always comes when it fits. Any other waits when it would leave
  what you said less than a third of the room, or less than it needs. The selection is sorted by time.
  MCP groups turns as `[id, role, text]` by chat and timestamp. The chat number is local to the reply.
  The CLI JSON keeps a flat list. `omitted` names the best twelve that did not fit the 20 KiB MCP budget;
  open one with `memory_zoom` or `memhole zoom`. Use deep search for a broader investigation.
- **`memory_rerank`** ranks messages from several searches against one question in one precise pass. Keep the ids worth
  weighing (up to 120), and pass them with the real question. A small model reads each message's passage
  closest to the question.
- **`memory_timeline`** lists turns by date, one line each, up to 120 of them. Pass `queries`, 3 to 8 short
  questions that each take a different angle, and every question gets an equal share of the lines. This
  shows how a topic went: what was decided, dropped or reversed. Or pass `chat`, the id of any turn, to
  read only what you typed in that chat, and which subagents Switchboard ran for it. `project`, `agent`,
  `since` and `until` narrow the questions.
- **`memory_zoom`** expands one hit into its full text plus the turns around it in that session, in
  time order. Pass `ids` to open up to 10 hits in one call. In a subagent's chat, `subagent` gives its name
  and `started_after`, the turn of the chat that started it.
- **`memory_about`** looks up one identifier (a file, `file.ts:127`, a ticket id, a PR such as
  `#164`). It checks the working tree, the git history, and every turn that discussed the identifier.
- **`memory_stats`** shows what is indexed and what is only archived. Content that the harness
  injects (skill bodies, task notifications, command output) and filtered model refusals are stored
  but left out of search on purpose.
- **`memory_refresh`** indexes the current conversation now, without ending the session. The sweep
  runs detached, so it finishes even if the session closes first.
- **`memory_setup`** shows or changes what is indexed: which agents, whether tool output is
  searchable, and whether known secret formats are blanked in tool output.
- **`memory_config`** lists every setting in the table below. It shows the value, what the setting
  decides, and whether the value came from the environment, the file or the default. Pass `setting`
  and `value` to save one. It does the same as `memhole config`, from inside a session.
- **`memory_repeats`** lists what the person keeps asking: each group is one ask typed in three or
  more chats. Pass group ids to read every member. See [Repeats](#repeats).
- **`memory_repeats_mark`** records the person's verdict on one group (`saved` with its file,
  `dismissed`, `seen` or `clear`), or `seen` with no id to close the first sort.
- **`memory_private`** marks the current chat, or a stretch of it, private. See
  [Forgetting and private turns](#forgetting-and-private-turns).
- **`memory_forget`** forgets the current chat, a topic or the last few minutes in Claude Code, Antigravity,
  Codex and Hermes. In pi and opencode V1 the add-on provides `memhole_forget` for the same requests. See
  [Forgetting and private turns](#forgetting-and-private-turns).

### Checking a draft

Call `memory_rerank` with the original question, the relevant user message IDs and
`check.draft`. This mode skips model ranking. It checks dated user messages locally
and returns source IDs for the agent to verify with `memory_zoom`. No extra model is required.

```json
{
  "query": "How many days did I race in February?",
  "ids": [42, 57],
  "check": {
    "draft": "Two days.",
    "until": "2024-03-01",
    "days": [{"day": 28, "id": 42}, {"day": 29, "id": 57}]
  }
}
```

- Reuse the search's `since` and `until` bounds. A date includes that day in UTC.
  A timestamp excludes the instant at the upper bound. The default cutoff is now.
- For a single named month, supply one `days` entry per completed activity day.
  The check deduplicates dates and flags missing citations, impossible dates and early reports.
  If a date fails, it can find related reports from the cutoff day. Confirm the activity
  happened before counting it. A ticket or a trip alone doesn't establish attendance.
- For a disputed current count, include the competing numbers in the draft. The check can
  flag an exact count and a compatible estimate from separate chats on the same day.
  The agent still needs to establish whether the reports concern the same account.
- For advice, pass a proposed `revision` to spot dropped names. Set `singleHistory` to
  `true` only for one known user's history. This enables a search for a goal linked by
  a shared name within the same project, agent, machine and time window.

These checks recognize English phrasing and can miss paraphrases or corrections.
An empty result leaves the draft unverified.

## How retrieval works

A search of your chats and notes runs in five steps:

1. EmbeddingGemma-300M turns the question into a vector. No other model runs.
2. An exact scan finds the sentences and the messages nearest it, each stored as 96 bytes, one bit per dimension.
   BM25 through FTS5 finds the question's words. In a script without spaces, such as Chinese or Thai, a word is found by its
   pairs of neighbouring characters.
3. Messages join into exchanges: what you typed, and everything said until you typed again. Each exchange gets one score. It
   adds up the exchange's nearest message, the nearest sentence you said in it, its words, the nearest sentence and the words
   anywhere in its chat, and the exchange before it. A name such as `core/search.ts:45` counts as written when few exchanges hold it.
   A question that says "I" or "my" counts your own sentences for more, and the talk around them for less.
   One that names a day or a month, with no `since` or `until`, favours what was said then.
4. The best exchanges come back chat by chat, in the order they were said. The best one gets up to 6,000 characters, each one after it half as much, down to 200.
5. A message that is too long for its room shows the two stretches nearest the question, in reading order, with "…" where text is left
   out. Beside the nearest messages stand what you asked and how it ended. A question about yourself shows what you said nearly whole.

Whole messages come from the same ranked exchanges. A search by time (`sort`), tool output and PDFs work on single messages. Two lists, by meaning and by word,
merge by rank (RRF), and a small cross-encoder (`jina-reranker-v1-tiny`) reads the best ones again.
Tool output and PDFs keep one vector per passage.

An index made before the sentence search fills it over the next sweeps, about a minute in each, newest
passages first. Until every passage has its sentences, every search works on single messages, with one vector per passage, and
returns 20 hits of up to 1,200 characters. To fill it at once from a clone, run `npm run ingest -- --fill`.

Every model runs **in the process on the CPU** (ONNX). The GPU is only used
for the one-time bulk embed at ingest. Long messages are cut into chunks of about 1800 characters.

## Requirements

- **Node 22 or later.** It uses `better-sqlite3` and `usearch`. The package ships
  built.
- **Operating systems, as measured.** `scripts/proof.mjs` installs the packed package,
  downloads the real model, indexes a planted fact, and must find that fact through the installed
  command and through the MCP Inspector. The Inspector is a client that is not Claude.
  `.github/workflows/proof.yml` runs the script on four GitHub runners. It passes on **Windows x64,
  Linux x64, Linux arm64 and macOS on Apple Silicon**.
- **Not supported, and not planned for now: macOS on Intel.** `onnxruntime-node` has shipped no
  `darwin/x64` binary since 1.24. Version 1.23.2 was the last one. Version 1.29.0 still has none
  (microsoft/onnxruntime#27961). `@huggingface/transformers` 4.2.0 pins 1.24.3.
- **Not supported: Windows on ARM.** `sqlite-vec` 0.1.9 ships no `win32-arm64` build. Neither does
  0.1.10-alpha.4.
- **Linux x64:** by default, `onnxruntime-node` downloads CUDA provider files from NuGet at install
  time. A CPU search never uses them. The install fails when NuGet is not reachable. The plugin's own
  install turns that download off. For the `memhole` command, see the Linux line under its install.
- **Search** needs nothing else. The query is embedded and reranked in the process (ONNX, CPU).
- **Indexing** (the write path) needs nothing else either. With no embed server, it embeds in the
  process on the CPU with the same ONNX model. We measured a 46-turn session at 10 seconds and 749 MB
  peak memory. You can add an accelerator: a llama.cpp `llama-server` that serves the EmbeddingGemma
  GGUF file (set `llamaServerBin`). The same session then takes 5 seconds. The vectors from the two
  paths agree at cosine 0.988 on average (minimum 0.907 on a 1.8k-character passage). One index can
  hold vectors from both.

## Features by agent

All connected agents search the same local index, including supported agents' chats, notes and PDFs.
Reading an agent's saved chats and adding features inside that agent are separate capabilities.

| Feature | Claude Code | Codex | Antigravity CLI | pi / opencode | Other MCP clients |
|---|---|---|---|---|---|
| The 13 memory tools | Yes | Yes | Yes | Use the add-on's `memhole_forget` for pi and opencode V1 | Forget requires a recognized caller |
| Reads this agent's saved chats | Yes | Yes | Yes | Yes, both readers | No reader for other agents |
| Indexes after replies | Plugin; every reply on 2.1.287+ | Trusted hooks | Plugin | Install the indexing add-on | At MCP startup or run `memhole index` |
| Memory-first reminder | 2.1.287+ mod | Trusted startup hook | Plugin `rules/AGENTS.md` | Add-on hook (when tools are available) | No automatic injection |
| Previous-session timeline | Yes | Trusted startup hook | Plugin | No automatic injection | No automatic injection |
| Restores memory references after compaction | Yes | Trusted hooks | Plugin | No | No |
| Numeric and quoted `@mem:` prompt references | 2.1.287+ | Trusted prompt hook; tool fallback on deadline | Plugin | Use the memory tools | Use the memory tools |
| Bundled setup, private, checkpoint, save, repeats and search skills | Yes | Yes | All but search | No bundled skills | No bundled skills |
| Repeats tools and saved files through the CLI | Yes | Yes | Yes | Yes | Yes |
| Repeats inbox | Pane with automatic drafting on 2.1.287+ | On-demand drafting and review in chat, reminders with trusted hooks | Side pane; new repeats are sorted by the repeats skill | Shared MCP tools | Shared MCP tools |
| Search pane and saved-files pane | 2.1.287+ | Results in chat | Saved files in the side pane; results in chat | Results through tools | Results through tools |
| Memory-usage indication | 2.1.287+ footer | [Optional CLI footer](#codex-footer) and trusted Stop hook | Status line tick (`mem ✓ HH:MM` / `mem: indexing`); no per-reply search count | Live footer tick (`mem ✓ HH:MM` / `mem: indexing`) via `pi` `ctx.ui.setStatus` and OpenCode V2 `prompt.footer` / `home.footer.status` slots (OpenCode V1 has no session footer slot) | No |
| Deletes the agent's own copy | Whole chats and parts | Optional for standalone chats after close | Whole chats only | No | No reader |

**Hermes Agent** gets a memory provider plugin (`integrations/hermes`). By default, each Hermes profile gets
its own isolated `memhole mcp` server and data folder (`<hermes_home>/memhole-data`, with `hermesProfileOnly`
on, `MEMHOLE_DB` pinned, and `index.agents` defaulting to `["hermes"]`) while sharing downloaded models via
`MEMHOLE_CACHE_DIR`. Owners can opt a profile into the machine-wide shared index via `hermes memory setup`.
The plugin checks `memhole --version` before launching `mcp` or `index` (requiring `1.24.0` or newer), passes
only a minimal allowlisted environment without Hermes provider keys or bot tokens, and registers a `pre_tool_call`
hook that asks Hermes's human approval gate (with a per-action `rule_key`) before `memory_forget` deletes or
`memory_setup` / `memory_config` changes settings. Each call names the Hermes session (`_meta.requestId`
`mem-hermes:<session>`), and memhole reads the session's lineage from Hermes's `state.db`, so private mode stays
per chat and survives compression, `/branch` and delegated tasks. After every primary reply and at session end it
runs `memhole index`. In a messaging-gateway session it offers no tools. Hermes has no previous-session timeline,
compaction restore, `@mem:` references, skills or panes. The plugin is verified under Python against a stub Hermes
base class, against built `dist/memhole.mjs` for end-to-end profile DB isolation, and against Hermes's real plugin
validator and interactive approval gate.

**What has been tested:** Claude Code has plugin/mod tests and daily use. See [Codex status](#codex-status)
for Windows checks of the installed plugin, the repeats inbox, and trusted lifecycle hooks.
For pi 1.4.0 and opencode 1.19.5, the October 31 to November 1 runs exercised real programs on Windows
and Linux (WSL): MCP search, saved-chat ingestion and the indexing add-ons. Those were short smoke
chats with scripted model replies, not long working sessions. The pi `before_agent_start` reminder and `ctx.ui.setStatus` footer indicator were also verified in Node
against installed `@earendil-works/pi-coding-agent` 1.6.1 (`ExtensionRunner`, `buildSystemPromptState`, and
`FooterComponent`). OpenCode's dual V1 (`server()`) + V2 (`setup()`) add-on hooks and V2 TUI footer plugin
(`memhole-footer/`) are verified by unit tests against the OpenCode 1.19.6 and 2.6.3 plugin APIs, not against
a live OpenCode binary.
Their saved files also have repeatable
[pi](../tests/pi.test.mts), [opencode](../tests/opencode.test.mts) and [add-on](../tests/addons.test.mts) tests.
Other versions and native macOS pi/opencode runs have not been verified. Cursor and other MCP clients have connection examples, though I haven't tested them directly.

## The plugin in detail

Next, install it as the `memhole` plugin. One manifest carries the MCP server, its
hooks, and the `/memhole:checkpoint`, `/memhole:setup`, `/memhole:private`,
`/memhole:save` and `/memhole:repeats` skills. After a compaction, a SessionStart hook lists again the
top hits of the memory searches that the summary replaced. `/memhole:save` turns a task, a correction
or a question that keeps coming back into a skill, a standing rule or a note. It reads the earlier
chats first, looks for one that already exists, shows the text and the path, and writes only after you
say yes. `/memhole:repeats` goes through what you repeated before install; see
[Repeats](#repeats).

```bash
claude plugin marketplace add nanafy/memhole
claude plugin install memhole@nanafy
```

On Claude Code 2.1.287 or later, the plugin also loads a mod, `hooks/mod.ts`. It runs inside Claude
Code. It does what the shell hooks cannot do:

- The tools that read, `memory_private` and `memory_repeats_mark` run without a permission prompt.
  A deny rule of yours still applies. The tools that change settings, index or forget still ask.
- It tells the model, in every request, to check memory first (`memory_timeline` for history, `memory_search` for one fact, `memory_about` for files/tickets/PRs, `memory_zoom` to open key hits).
- `memory_search`, `memory_timeline`, `memory_zoom` and `memory_about` are listed up front. The model calls them without
  a ToolSearch step first.
- If the conversation used them, a compaction must keep each hit's id, date and fact in its summary,
  word for word.
- After each turn, it starts a sweep in the background. A `memory_search` or a `memory_timeline` waits only for a sweep that
  still runs or a turn that is not yet swept. The earlier turns of your current session are always
  searchable. A search never waits for a sweep that already finished, and waits at most 5 seconds for one
  that has not: it then searches the index as it is, which can miss the newest turns.
- A chat with no window (`claude -p`, or a subagent that another program runs) only asks for that sweep, and neither its next
  message nor its searches wait for it. Its last turn shows up in a search a little later.
- The footer shows `mem: indexing` while that sweep runs. It shows `mem ✓ 07:01` when the sweep
  finishes, or `mem: index failed`.
- `@mem:4211` in a prompt gives the model that hit with the turns around it. `@mem:"some words"`
  gives it the top 5 hits for those words. The prompt keeps its words.
- Under an answer that used memory, it counts the calls (`memory: 3 searches, 1 zoom`). Under an
  answer to a prompt about past work ("did we", "last time") that used no memory, it says
  `history not consulted`.
- After a sweep that followed a prompt you typed, once a week at most, it drafts a file for each new ask
  that came back in ten chats. One line says how many wait, and `/memhole repeats` shows them. See
  [Repeats](#repeats).
- `/memhole some words` opens a pane with the top 10 hits. Each hit has a Zoom button that shows the
  turns around it. Each hit also has an Insert button that puts its `@mem:` handle in your prompt.
  `/memhole` alone searches the text you selected. `/memhole repeats` opens the drafts and what is saved.
- `/memhole:checkpoint` opens with facts read at that moment: the git branch, the head, the counts of
  unpushed and uncommitted changes, how far this session is in the index, and the path of the
  previous session's dump. The session-start beam stated these once, and they go stale while the
  session runs.

Older Claude versions ignore the mod and run the shell hooks as before. Codex
uses its separate trusted hooks, described below.

Indexing starts by itself after the install. Without setup the defaults apply: every agent it finds is
indexed, and tool output is saved without being searchable. To change that, run `/memhole:setup`.
Among its questions:

1. Which agents' history to index.
2. Whether tool output (file reads, command output, app data) becomes searchable.
3. Whether known secret formats are blanked in tool output.
4. How long to keep tool output that is not searchable.
5. When indexing uses the GPU.

Session start offers the setup until you run it. No answer deletes anything that is already indexed.
A change applies at the next sweep.

### Codex

The same repository installs in the Codex CLI from its own manifest, `.codex-plugin/plugin.json`:

```bash
codex plugin marketplace add nanafy/memhole
codex plugin add memhole@nanafy
```

Codex gets the 13 tools and six skills for setup, private, checkpoint, save, repeats
and search. Its separate `hooks/codex.json` supplies session-start history, ongoing
indexing, compaction evidence and memory references. The automatic drafts
and the `/memhole repeats` pane are Claude Code only. Review and trust these
definitions in `/hooks`; Codex skips untrusted hooks. Claude continues to use `hooks/hooks.json` and its runtime mod.

What we proved on Windows with Codex CLI 0.165.0:

- The plugin installs.
- Its server resolves to `node ./scripts/launch-codex.mjs` in the plugin folder,
  wrapping the shared launcher and carrying per-call Codex thread context.
- The server installs its dependencies on first start.
- The server answers `memory_setup`; Codex discovers all five skills and six hook
  events without parsing warnings.
- The GitHub `owner/repo` marketplace installs successfully.
- Real Codex prompts are indexed and retrieved through the installed plugin.
- Search, zoom, reranking, filters, file/git lookup and refresh respond through MCP.

Workspace context comes from a trusted hook or the saved session header, and MCP
roots are supported when the client provides them. Ephemeral clients without
either can use `memory_setup({workspacePath: "<absolute current workspace>"})`;
this fallback saves no indexing preferences. Missing context returns an actionable
error instead of treating the plugin folder as the conversation's workspace. A
`memhole mcp` that Codex starts without the plugin runs in the folder Codex started
it in and uses that, as it does for every other agent.
Private mode and private markers are retained per thread, including nested
code-mode calls that the rollout does not record individually.

`@mem:<id>` and `@mem:"words"` use trusted prompt hooks. `/memhole:search` is the Codex
chat-based alternative to Claude's mod pane; custom pane buttons and the exact
answer footer remain client-specific. Native zstd support reads compressed Codex
sessions on compatible Node versions. See [parity status](CODEX-PARITY.md).

Older releases misclassified Codex assistant replies carrying `unknown` content
kinds. The corrected reader keeps those replies, and every sweep repairs the ones already stored:
it backs up the index once (`memory.db.pre-codex-rows.bak`), then embeds only the affected replies,
keeping their IDs, text and privacy rules. A failed repair costs the sweep one log line and is tried
again at the next one. In a clone of the repo, `npm run migrate:codex-rows` counts what is left; add `-- --apply` to repair
by hand. See [parity status](CODEX-PARITY.md) for test coverage and limits.

### Codex footer

The plugin includes a status line for Codex CLI builds with the
`tui_extensions_statusline` feature. To use it, merge these keys into the
existing sections of `~/.codex/config.toml` and restart Codex. This selects
memhole in place of any current status line provider. Keep the previous
value if you want to switch back.

```toml
[features]
tui_extensions_statusline = true

[tui]
status_line_provider = { server = "memhole-footer", tool = "statusline" }
```

Context and account limits appear on the left. The context bar fills by
tokens used out of the full window, and the thin line in it marks where
Codex compacts by default, 90% of the model's window. A lower
`model_auto_compact_token_limit` does not move the line, because Codex
does not send it. The memory indicator sits
on the right when space permits. It appears after the first index request.
Yellow means pending or indexing, red means the latest request failed,
and green shows the local time of the last completed sweep. Activity and
the thread title use a separate row. To switch back, restore your previous
settings. The plugin supplies the server automatically.

### Codex status

On Windows, the installed plugin smoke test with Codex CLI 0.171.0 loaded all six skills and
11 MCP tools, read a synthetic index, and exercised staging, evidence, preview, save, dismiss, and
undo in the repeats inbox. A separate packaged-hook fixture verified the repeats reminder after a
completed sweep.

Earlier Windows checks with Codex CLI 0.167.1 covered trusted lifecycle hooks, automatic indexing,
private spans, prompt references, and manual compaction. See [Codex parity status](CODEX-PARITY.md)
for the historical runs and what remains to verify.
Codex marketplace installs use a compact plugin bundle. Dependencies and models are prepared
outside it, so normal use leaves the approved bundle unchanged. New plugin versions still need
the normal review in `/hooks`; installation does not grant hook trust.

<details>
<summary>The details: folders, session files, hooks and older versions</summary>

Private folders need to know which folder a chat runs in, and the server itself runs from the plugin's
folder. So it gets the folder from the trusted hooks or from the header Codex saves with each session,
and a client can pass MCP roots too. For a throwaway chat with no roots and no trusted hooks, tell it
with `memory_setup({workspacePath: "<absolute workspace path>"})`. If it can't tell, you get an error
that says what to do, so it never quietly treats the plugin's folder as yours.

Codex keeps normal chats in `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl` and archived ones in
`~/.codex/archived_sessions`. memhole reads both, and its own index lives at
`~/.memhole/memory.db` (`~/.memory-search/memory.db` if you had memhole before 1.7.0). Compressed `.jsonl.zst` sessions get read when your Node has zstd built
in (checked on Node 22.23.2). Older Node reports them as skipped.

With trusted hooks, the prompt, Stop and SessionEnd hooks request background indexing, even while
another writer is busy. A hook timeout or force-close can interrupt that request; the next server
start catches up from the saved rollout.
Codex caps SessionEnd at three seconds, so prompt and Stop hooks also request indexing during the chat.
Indexing runs in the background, so new text can take a bit to show up.

If you turn on app-output search, the trusted hooks also keep the nested MCP text that code mode leaves
out of the rollout. That only starts once you turn it on, skips images and audio, and blanks secrets
first if you asked for that. [Codex parity status](CODEX-PARITY.md) has how it's built and tested.

Older versions stored some Codex assistant replies as harness text. The next sweep makes them
searchable. It backs up the index once first (`memory.db.pre-codex-rows.bak`) and keeps their ids and
text.

</details>

### Upgrading

**Coming from `mem`, the plugin's name before 1.7.0.** Run this once on each machine, then restart
the agent. The index, `config.json` and sync are not touched.

```bash
claude plugin marketplace update nanafy
claude plugin install memhole@nanafy
```

The marketplace maps `mem` to `memhole` (`renames` in `.claude-plugin/marketplace.json`). The update
reads that map, and the install removes `mem` from your settings and installs and turns on
`memhole`. `claude plugin update mem@nanafy` does not do it: before the marketplace update it says
`mem` is the latest version, and after it, it says `mem` is not found.

```bash
codex plugin marketplace upgrade
codex plugin remove mem@nanafy
codex plugin add memhole@nanafy
```

Codex has no rename. After the upgrade alone, `mem` stays installed and runs its old copy. Remove it
before you add `memhole`, or both stay on. Then trust memhole's hooks in `/hooks` again. Codex keys
each trust record by plugin, as `mem@nanafy:hooks/codex.json:<event>:0:0` in `config.toml`, so the
records for `mem` do not cover `memhole`, and Codex skips an untrusted hook.

The tools are now `mcp__plugin_memhole_memhole__<tool>` in Claude Code and `mcp__memhole__<tool>`
in Codex. A permission rule, a hook or a tool list that names the old ones
(`mcp__plugin_mem_memory-search__…`) no longer matches. At session start, Claude Code is told which
file still names one, and on which lines. It reads `settings.json` and `settings.local.json`, the
agents and commands, and each skill's `SKILL.md`, in `~/.claude` and in the project's `.claude`.
Old chats keep the old names in the index, and their private marks still apply. The skills are
`/memhole:setup` and so on. The `/memhole` pane command (`/mem` works until 2.0.0), the `@mem:` handles and the `mem ✓` footer keep their
names.

**Coming from the `@nanafy/memhole` or `@nanafy/memsearch` package.** Up to 1.9.13 the command came
from GitHub Packages under those names. Since 1.10.0 it is `memhole` on the public npm registry, and
npm has no rename. Remove the old package first:

```bash
npm uninstall -g @nanafy/memhole @nanafy/memsearch
npm i -g memhole
```

The old packages install the same `memhole` and `memsearch` commands, so installing the new one
beside them fails with `EEXIST: file already exists`. The `memsearch` command still works until
2.0.0. It prints `` memhole: `memsearch` is now `memhole` `` on stderr, then runs memhole, so a
script that reads its stdout gets the same answer.

If you wired the hooks or the MCP server by hand before, remove those entries from
`~/.claude/settings.json` and `~/.claude.json` first. If you do not, every hook runs twice. The index
keeps its schema version as `PRAGMA user_version`. An index built before that existed gets the stamp
automatically at its next sweep (see docs/SETUP.md "Schema version").

**Updating from 1.2.x cannot be undone.** The first sweep after the update upgrades the index to
schema 5. It also stores tool output for the first time. On a real 800 MB index this took about 7.5
minutes and needed about 1.1 GB more disk. That includes a backup, `memory.db.pre-agent.bak`. A 1.2.x
plugin cannot write a schema 5 index and fails without a message. To go back, restore that backup.
Keep it until search works on the new version.

## The `memhole` command (pi, opencode, Cursor, any AGENTS.md agent)

The command runs the same search from a shell and prints the result as markdown. It is a published
package. npm installs it like any other command. The line is the same on Windows, macOS and Linux.
You add nothing to `PATH` by hand.

```bash
npm i -g memhole
```

On Linux x64, install with `ONNXRUNTIME_NODE_INSTALL=skip npm i -g memhole`. This skips GPU
files that search never loads. The install then does not depend on NuGet being up. The live proof
installs this way and searches.

You can also run it without an install: `npx -y memhole "<query>"`.

`npm uninstall -g memhole` removes it, including the command files.

**A search does not build the index.** The `memhole` plugin builds it (see above), and so does
`memhole mcp` (below) each time it starts, and `memhole index` does when the pi and opencode add-ons
run it after a reply. On a machine where none of them ever ran, nothing is indexed. A search then
answers `0 hit(s)`. That looks the same as "you never discussed that". Let one of them run first before
you trust an empty result.

### `memhole mcp`: the tools for any other agent

`memhole mcp` is the same MCP server the plugin runs, with the same 13 tools, over standard input and
output. `memory_forget` answers in Claude Code, Antigravity, Codex and Hermes, which name the calling chat in each call; another agent's call names none, so there it forgets nothing. In pi and opencode the add-on below gives the model `memhole_forget` instead. Any agent that can start an MCP server adds it as the command, with no arguments:

```bash
pi mcp add memhole --exposure direct -- memhole mcp   # pi: a server for every project
```

By default pi shows a server's tools only to its own code-mode scripts, never to the model, so the
line above sets `exposure` to `direct`. pi's docs list a third value, `deferred`, which shows the
tools after a tool search finds them.

```json
{ "mcp": { "memhole": { "type": "local", "command": ["memhole", "mcp"] } } }
```

The second is opencode's `opencode.json`. Claude Desktop, Cursor and the others take the usual
`"mcpServers": { "memhole": { "command": "memhole", "args": ["mcp"] } }`. It does not read the `server`
setting, which switches off only the plugin's server. To stop it, take it out of that agent's config.

When it starts it does what the plugin's launcher does at the start of a session. It sweeps in the
background, so a chat that ended while no server ran is indexed, and it downloads the two models if they
are missing. That download is about 400 MB, and pi and opencode both give up on a tool call after 60
seconds unless its `timeout` is raised, so the first search can fail while it runs. Try again once
`memory_stats` says `models: cached`. The
sweep reads what the plugin reads: Claude Code, Codex, Antigravity, Hermes, pi and opencode chats, Claude's memory notes and
your notes folders. With [sync](#sync-across-machines) on, it also sends and pulls, so every machine searches the
same index.

### `memhole hooks`: index after every reply in pi, opencode and Antigravity

`memhole mcp` indexes when it starts. To index and sync after every reply as well, the way the plugin does
in Claude Code and Codex, add the add-on for the agent once:

```bash
memhole hooks add pi         # writes memhole.js into pi's extensions folder
memhole hooks add opencode   # writes memhole.js into opencode's plugins folder
memhole hooks add antigravity  # writes a memhole plugin into agy's plugins folder
memhole hooks sync           # refreshes every installed add-on in place from this memhole version
memhole hooks                # which add-ons are on
memhole hooks remove pi      # deletes it again
```

| Agent | File | Hooks wired |
|---|---|---|
| pi | `$PI_CODING_AGENT_DIR/extensions/memhole.js`, or `~/.pi/agent/extensions/memhole.js` | `before_agent_start` (shared memory-first reminder via `systemPromptOptions.sections`), `agent_settled` (`memhole index`), `session_start`/`session_shutdown` live footer status (`ctx.ui.setStatus`), and the `memhole_forget` tool |
| opencode | `$XDG_CONFIG_HOME/opencode/plugins/memhole.js` + `memhole-footer/{package.json,server.js,tui.js}` | Dual V1+V2 server hooks (`experimental.chat.system.transform` + `session.idle`; V2 `context` + `experimental.idle`), the V1 `memhole_forget` tool, plus OpenCode V2 TUI footer slots (`prompt.footer` + `home.footer.status`; ignored safely by V1) |
| Antigravity CLI (agy) | the folder `~/.gemini/config/plugins/memhole/`, beside `antigravityHome` | `SessionStart` (`recap`), `PreInvocation` (`handles` + `compacted`), `Stop` (`memhole index`), plus always-on `rules/AGENTS.md` |

Each agent loads every file in that folder when it starts, so restart it after an add, or run `/reload` in
pi. The add-on starts `memhole` by name, so the command must be on the agent's `PATH`. It starts with no
window on Windows and outlives an agent that exits after one reply, such as `pi -p` or `opencode run`.
`memhole hooks add` replaces its own older copy, and refuses to replace or delete a file of yours at the
same path. `memhole hooks sync` updates every installed add-on (`pi`, `opencode`, `antigravity`) atomically
in place without deleting custom files beside memhole's managed files or re-enabling a status line you removed. Claude Code and Codex
need none: the plugin's hooks do this for them.

The agy plugin holds seven files (`plugin.json`, `mcp_config.json`, `hooks.json`, `hook.mjs`, `statusline.mjs`, `sidecars/pane/sidecar.json`, `rules/AGENTS.md`) and memhole's skills: `mcp_config.json` starts
`memhole mcp` as agy's tool server with `MEMHOLE_SAVE_FOR=antigravity`, so a repeat saved there lands where
agy loads it (a skill in `~/.gemini/config/skills`, a rule in `~/.gemini/config/rules` with agy's
`trigger: always_on` frontmatter, a project's in `.agents/skills` and `.agents/rules`), and the saved list and
the repeats rules file follow those folders; `hooks.json`, `hook.mjs`, which the hooks run, `statusline.mjs`,
which prints the live indexing tick (`mem ✓ HH:MM`, `mem: pending`, `mem: indexing`, or `mem: index failed`) and is wired into
agy's `settings.json` with `stack_with_default: true` when no custom `statusLine` is already configured (and
removed again by `memhole hooks remove antigravity`), `sidecars/pane/sidecar.json`,
which starts `memhole pane` as a sidecar whose page agy shows in its side pane, and `skills/`, the same
five skills the Claude Code plugin has, which agy names without the `memhole:` prefix. The pane is the repeats inbox
of Claude Code's `/memhole repeats` (Drafts, Unsure, In use, Stash, with Save, View, No, Undo, Open, Edit, Off and
Remove); agy gives a sidecar no model, so a repeat no sort has read gets only No there, and Edit copies a line to
paste into the chat. The plugin's rule tells agy to offer the pane as the link `sidecar://memhole/pane/`, which the
Antigravity app opens; on terminal agy, `memhole pane --port N` serves the same page for a browser. agy asks once to
review a plugin's sidecars before it starts them (`/plugin enable`). agy names a plugin's server `memhole_memhole`, so
an allow rule for its tools in agy's `settings.json` is `mcp(memhole_memhole/*)`; without one, agy asks
before each call. As a chat starts, `SessionStart` runs `memhole recap` and passes what it prints to the
model as a system message: the last chat in that folder, its last eight turns, and the git state, as
Codex's start hook gives them. `memhole recap` reads the hook's JSON on standard input, takes the folder
from `cwd` and the new chat's id from `conversationId` or `session_id`, and leaves private turns out.
Before each model call, `PreInvocation` passes the prompt to `memhole handles`, which prints what each
`@mem:123` or `@mem:"words"` in it points at, as the Claude Code plugin adds them; a prompt is resolved once
and one with no handle starts no memhole. The same hook reads what the chat's `transcript_full.jsonl` gained
since its last look; when agy has written a `CHECKPOINT` step there, which it does when it compacts the chat,
the hook runs `memhole compacted` once and passes on its list: the memory searches between the last two
compactions, with their hits, as the Claude Code plugin lists them after a compaction. agy gives plugins no
compaction event, so the list arrives at the first model call after it. `rules/AGENTS.md` is the always-on
reminder to search memory first.
`memhole hooks remove antigravity` deletes the files, the skills and the folder.

`memory_forget` works in agy for a whole chat or selected indexed parts. For a whole chat, agy names the calling chat in each tool call (its
`conversation_id`, and the chat a subagent works for), and the tool forgets that chat and the subagent's. agy
records no link from a subagent to the chat that started it, so a forget called from the chat itself leaves the
subagents' conversations. The chat is hidden at once and sealed: the hook ends every later turn in it before the
model is called. With memhole added to agy as a plain tool server, which has no hook, the chat is not sealed and the
answer says so; a call that names no conversation forgets nothing. The sweep the forget starts takes its rows out of
the index, and once agy has left it quiet for five minutes, a sweep deletes
its folder under `brain/` and its database under `conversations/`. The same step removes it from agy's
shared files: its rows in agy's list of chats and that list's search table (with SQLite's `secure_delete`, so
the bytes are blanked), its entry in the summary file, its folder in the last-chat cache and its lines in the
typed-prompt history. A shared file in a shape memhole does not know is left whole and logged. agy's logs keep
the chat's id, with none of its text. agy's own `agy conversations clean` does less: tested on 2026-12-05, it
removed the database and one summary row, and left the `brain/` folder, the cache and the summary file.

`memhole index` indexes new chats in the background, syncs when this machine is logged in, and returns at
once. It goes through the same queue as Codex's hooks: a request made while a sweep runs is kept, and one
worker runs sweeps until none is left. Its log is `memory.db.sweep.log` beside the index. With a session file's path in
`MEMHOLE_INDEX_CHAT` it reads only that chat, unless a full sweep is due (one in ten minutes). The pi and Antigravity
add-ons set it; opencode and Hermes keep every chat in one database, so theirs ask for a full sweep.

**Upgrading from a version before 1.1.0.** Those versions wrote the command by hand into npm's global
bin. npm refuses to install over a file it did not create. The error is `EEXIST: file already exists
... Remove the existing file and try again`. So update the plugin first. Its SessionStart hook
deletes the launchers it wrote, and only those. That frees the name. Then install. If you installed
first and got the error, do one of these:

- Delete `memsearch`, `memsearch.cmd` and `memsearch.ps1` from npm's global bin and from
  `~/.memory-search/bin`.
- Run the install again with `--force`.

```bash
memhole "how did we fix the blank terminal window" --k 5
memhole "reranker decision" --project C--code-my-app --sort recent
memhole zoom 4211 --before 2 --after 2      # one hit in full, with the turns around it
memhole "query" --json                        # the tool's JSON return value, as the MCP tool sends it
memhole "rollout format" --agent codex        # only what Codex sessions said
memhole "reranker" --since 2026-09-01 --until 2026-09-07   # only that week (UTC; the until day is included)
memhole setup --tools apps                    # save a setup answer; bare "memhole setup" asks in a terminal
memhole setup --workspace yes                 # make the drop-in folder ~/mem; every note put in it is searched
memhole folders add "~/notes/vault"           # also index a folder of your own notes
memhole folders                               # the notes folders, with how many notes the index holds from each
memhole folders remove "~/notes/vault"        # stop indexing it; its files are not touched
```

Flags: `--k N` (1 to 30), `--project P`, `--agent claude|codex|pi|opencode|antigravity|hermes|notes`,
`--source memory|transcript|history|tool|document`, `--since DATE`, `--until DATE` (a date such as `2026-09-01`, or a time
such as `2026-09-01T12:00:00Z`; the window is applied before retrieval, so every hit comes from inside it),
`--sort relevance|recent|oldest`, `--no-rerank` (for code in
tool output), `--deep` (the wider pass with its continuation directive), `--json`, `--help`, `--version`.
`memhole setup` takes `--agents claude,codex`, `--tools none|apps|all`, `--redact-secrets yes|no`,
`--keep-tool-days N|forever`, `--gpu auto|on|off`, `--gpu-above N` and `--workspace yes|no`. `memhole folders add` and `remove` change one
notes folder at a time and leave the others listed; quote a folder, so a POSIX shell keeps a `~` for memhole
to expand. Exit codes: 0 for success, 1 for a tool error, 2 for a usage error.

## Repeats

memhole groups the messages you typed by meaning. A group is one ask that came back in three or more
chats. Most groups are steering ("continue", "check it again"); a few are a task, a correction or a
question worth a file, and those become a skill, a rule or a note.

1. **The weekly line (Claude Code 2.1.287 or later).** After a sweep that followed a prompt you typed,
   the mod runs `memhole repeats due`, which answers once a week at most on the whole machine. It lists
   the asks with no verdict that came back in ten chats or more, the last time within thirty days. Your
   own Claude model drafts a file for each from those messages and a few of the replies, private turns
   left out, and one line says how many drafts wait. Nothing is saved until you click Save.
2. **The sort.** `/memhole:repeats` has the agent read the list with you, propose up to 14, save the
   ones you keep through `/memhole:save`, and mark the rest `seen`. Run it any time for what you
   repeated before install. A group with a verdict stays settled, except a saved one you keep asking
   anyway: the list shows it again with the asks since it was saved.
3. **The list.** `/memhole repeats` shows the drafts that wait, then every saved skill, rule and note with
   Open, Edit, Off and Remove, then the ones you switched off with On. Off moves a file to a
   `memhole-disabled` folder beside the one it came from, such as `~/.claude/memhole-disabled/rules`,
   because Claude Code reads every Markdown file under a rules folder. A skill moves with its folder. The
   verdict follows the file. Remove asks once more before it deletes a file, switched off or not.

Where things go:

- Skills: `~/.claude/skills/<name>/SKILL.md`. Rules: `~/.claude/rules/<name>.md`. Notes: `~/mem`.
  A save never overwrites a file that exists.
- Verdicts: `repeats.json` in the data folder. Drafts: `repeats-drafts/` beside it.
- After each verdict, memhole rewrites `~/.claude/rules/repeats.md`, one line per saved repeat with
  its file and the asks since. Claude Code loads it in every session. Leave that file to memhole.
- A deleted saved file loses its verdict, so its group can be offered again.
- A saved rule whose group is asked again shows in the list with the asks since it was saved, so the
  sort can propose a change to that rule. A saved workflow or note asked again is left alone, since
  asking is how one is used.

```bash
memhole repeats                     # the groups with no verdict; --all lists every group
memhole repeats 4211                # every member of one group
memhole repeats mark 4211 dismissed # or: saved <file>, seen, clear; "mark seen" alone closes a sort
memhole repeats start               # records when new repeats begin to count; repeats due records it too
memhole repeats answer <key> save   # or no, open: the /memhole repeats buttons, by a list row's key, with no regrouping
memhole repeats beam                # rewrites the rules file of saved repeats; the pane runs it after a Save
memhole repeats due                 # once a week it lists the new repeats to pick from; --now checks at once
memhole repeats draft <key> rule <name> < draft.md   # or workflow: keeps a draft by key and lists the group as offered
memhole saved                       # every saved skill, rule and note, and the drafts that wait
memhole saved disable <file>        # moves it where the agent does not read it; enable brings it back
memhole saved remove <file>         # asks first; --yes skips the question
```

## Refusal shield

When a model hits a false-positive refusal, indexing it turns one bad reply into context that later chats repeat. memhole filters refusals out of search, `memory_zoom` neighbor windows and session-start recaps across all six agents (Claude Code, Codex, Antigravity, Hermes, pi and opencode):

- **Hard refusals:** Replies that open with `API Error:`, refusal stop reasons and synthetic refusal events. A normal answer that quotes an error stays in search.
- **Soft refusals:** Short policy, copyright or dual-use refusals scored locally against a 4-axis refusal cone in the same `embeddinggemma-300m` embedding pass, with no extra model call.
- **Retry loops:** Short follow-up retries and arguments within five minutes of a refusal in the same session.

Filtered turns are archived as `kind = 'refusal'` instead of deleted: their raw text stays in `docs`, while their search chunks, vectors and keyword entries are dropped. To clean an index built before 1.15.0 in a clone of the repo, run `npm run migrate:refusal` for a dry run, then `npm run migrate:refusal -- --apply` to apply it. To put archived turns back in search, run `npm run migrate:refusal -- --restore 4211,4212 --apply`.

A work update with one refusal sentence in it stays in search, because hiding it would hide the work too.

## Forgetting and private turns

You have three ways to keep a turn out of the results. The list goes from strongest to weakest:

```bash
memhole rm 4211 4212                # delete for good: the text leaves the session files and the index
memhole hide 4211                   # keep it, but never show it, in any mode
memhole private 4211                # show it only in private mode; --session marks its whole session
memhole private ~/journal          # every session run in this folder is private
memhole hide                        # alone, hide and private list what is marked
```

`rm` shows what it will remove and asks first. A turn in a chat that still runs leaves search at once, and
its text leaves that chat's file when the chat closes, with no second command. In Claude Code it also leaves the chat's live memory, as a
forgotten copy does (below). A chat whose window was killed
gives no sign that it closed, so its file waits for the first sweep after a quiet minute. The copies Claude Code
keeps go too: the ones on other lines of the same file, the saved file of a large tool output, and your line in its
list of typed prompts (`history.jsonl`) with any text you pasted there. With sync off it refuses a Codex, pi or opencode turn. `unhide` and `unprivate` undo the other two. Both lists live in `config.json`.
A private folder covers messages whose recorded folders include it or a folder below it, worktrees included. Privacy follows the folders
recorded when a message is indexed. Claude Code and Codex can record folder changes within a chat: one that starts there
stays private after it leaves, and one that starts elsewhere is private for what is written inside. Other agents may
record only a session's folders, so mark the whole chat private if it moves between public and private folders. Private
folders are told apart by their real path. Where memhole has none, it goes by the project name: a neighbour named like
`app-old` beside a private `app` can be hidden too, and a chat that only moved into `app` is not. That is so for synced
messages, for chats whose file disappeared before memhole learned their folders, and for
Claude's own memory notes. Private
mode means a session that runs inside a private folder, or `--private` on a search or a zoom. From another
machine only the project name of a private folder comes, so a folder here with that name opens it too, with all
that is inside it, unless you marked a folder of that name here yourself. If
`config.json` does not parse, search shows no results at all. An unread private list is not the same
as an empty one.

**Deleting a Codex, pi or opencode turn.** For Codex, pi and opencode, `rm` with sync enabled removes the turn from the index and syncs a
tombstone. The original session file retains the text. Use `hide` to exclude a turn from search
while keeping it in the index.

To delete a Codex turn from this machine's index without sync, run
`memhole rm <id> --codex-index-only`. It asks first (or pass `--yes`), doesn't touch the rollout,
and keeps a tombstone so a later sweep can't bring the turn back. It refuses Claude ids. If sync is
set up, the delete reaches your other machines too.

Inside a chat, the `memory_private` tool marks it. `chat` marks the whole session. `start` marks
everything from the message before the call until an `end`. Claude calls the tool by itself when a
chat turns personal. `/memhole:private` calls it when you ask. The call is the marker, and tool age-out
never deletes a marker. After `start` or `chat`, searches in this chat also see private history
until `end`; ending that reading mode does not undo a whole-chat mark.

The reading mode belongs to the chat on screen: a new chat after `/clear` starts public, and a private chat
you resume is private again. Codex keeps it per thread. Clients without a session identity keep it only until
their server exits.
The summary of the last session at session start leaves out the same private turns.

Inside a Claude Code chat, the `memory_forget` tool forgets the whole chat. Claude calls it only when you
ask, and it cannot be undone. The tool reads which chat its window shows now from the record Claude Code
keeps for that window, `sessions/<pid>.json` beside `projects/`, so after `/clear` or `/resume` it names the
chat on screen. It puts that chat's id in `forget` in `config.json` at once. A code saved by an older version
is still settled by the next sweep. From then on search hides the chat in every mode, private mode included,
memhole stores nothing more from it, and the summary at session start passes over it. The list never syncs.

In Codex, Antigravity and Hermes the agent names the calling chat in the call itself: Codex its thread, agy its
conversation, and memhole's Hermes plugin its session. memhole forgets that whole chat as the agent counts one. A
Codex chat is the root thread the calling thread's rollout header names and every subagent thread of that root (a
fork a person makes is a chat of its own); an agy subagent's call forgets the chat it works for and the subagent's
own; and a Hermes chat is every session compression joined into it and every task it delegated, read from Hermes's
`state.db` (a `/branch` is a chat of its own). Right after `/new` the Hermes plugin can still name the chat Hermes
left, and `state.db` already shows that chat ended, so such a call forgets nothing. Each session goes on the forget
list with its agent, so search hides the chat at once, and a table in the index keeps any memhole, an older one
included, from storing it again. A session the chat goes on to write, such as a Codex subagent, a Hermes
compression or delegated task, or an opencode subagent, names the chat's first session in its own record (a rollout
header, `state.db`, opencode's `parent_id`), so
no sweep stores it. A new Codex subagent is covered only in the index. The sweep the forget starts takes the chat's rows
and every copy memhole finds out of the index, with the journal memhole's Codex hook keeps of a thread's tool calls,
which stops growing at once. A fork keeps the turns it already shared. A later fork can still hold
text in the agent's own files. By default Codex and Hermes keep their copies.
Antigravity removes its copy as described above. Codex blocks later prompts once you trust memhole's UserPromptSubmit hook in
`/hooks`. In Hermes the pre_llm_call hook blocks the prompt before inference. Hermes keeps the original prompt in
display metadata and uses a placeholder in model context. Start a new chat to continue.

**Deleting a Codex original.** In a standalone Codex thread with trusted hooks, the preview can also
offer to delete the rollout. If you explicitly choose this, confirm with the preview's `deleteAfterClose`
code. Switching threads, adding a subagent or creating a fork that references the thread invalidates the
choice. After the main thread's `SessionEnd` hook runs and its rows leave the index, the sweep asks
Codex's own app-server to delete the thread. Codex can refuse an active writer or a thread that a fork
still needs. Without the hook or a successful delete, Codex keeps its copy. An earlier index-only
forget never upgrades to file deletion.

pi and opencode name no chat in an MCP call, so there `memory_forget` forgets nothing. memhole's add-on
(`memhole hooks add pi` or `opencode`) gives the model a tool of its own, `memhole_forget`. The tool reads the chat from the agent (pi's session manager, opencode's tool context) and runs
`memhole forget pi|opencode <chat id>`, with `--yes` once the person has said yes to the preview. In opencode the
chat includes the root session and all its subagents linked by `parent_id`. A fork is a
chat of its own, and so is a pi fork. The rest is as in Codex: search hides the chat at once, the next sweep
takes its rows out of the index and the agent keeps its copy. In pi the forget ends the turn, so the model says
nothing more, and the add-on's `input` handler answers every later prompt in the chat itself; `/new` starts a new
one. In opencode the add-on's `chat.message` hook throws for a forgotten chat, which stops opencode before it saves
the prompt or calls the model, and shows a toast that says why; opencode's own error line says only "Unexpected
server error". A new session goes on. opencode builds a tool's arguments with the zod of `@opencode-ai/plugin`,
which opencode installs in its config folder, so without that package the add-on loads with no forget tool.
The V2 `setup()` gives no tool yet.

**Forgetting parts outside Claude Code.** Ask the agent to forget a topic or the last few minutes.
The tool lists visible indexed parts matching `about` (words or phrases) or `minutes`. An empty `about`
list shows them all. Each id covers a group of messages in one session, usually your prompt and the
replies and tool results before the next prompt. Check the count with `parts` and `preview: true`,
then confirm with the same ids. If the selected group changes, list it again. The pi and opencode V1
add-ons pass the selection as JSON on standard input with `--selection`.

The selected messages leave memhole's index. Check the preview for copies in other chats and notes
that memhole can also remove, including matching Claude memory files. Message fingerprints in
`partCuts` in `config.json` keep them out on a re-read. An existing fork keeps its shared messages.
The chat stays open. The agent retains its original messages and may use them as context. Unindexed
messages and later turns are outside the selection.

Asked to forget one topic or the last few minutes, Claude deletes only those parts and the chat stays open. A part is one message you
typed, also while Claude was working, and everything until the next one, with the helpers it started. Claude
lists the parts that hold the topic's words (`about`) or went on in that time (`minutes`), picks the ones you mean, tells you how much would go
(`parts` with `preview`) and deletes them after your yes. The request and that list go too. The messages leave
the index at once with the copies elsewhere (below), and a sweep of the open chat stores none of them again.
After the turn, the mod blanks them in the chat's live memory, and when the chat closes their text leaves its
file. The chat's title stays, and so does what Claude writes after the delete. A summary Claude Code made of the
chat is a part of its own, because deleting it also takes what it says of everything else.

Version 1.10.0 and older forgot the last few minutes another way: the entry in `forget` got a `from` time, and
the window was sealed. Such an entry still works. Everything at or after its time is hidden in every mode, never
stored, never synced, and left out of the summary at session start, which reads the chat only up to it.

When that chat closes, the sweep it asks for cuts it. (After a killed window, the first sweep after five quiet
minutes does.) Its rows
from that time on are tombed and leave the index first, so no later read can store them again. Then each of
the chat's log files, its helpers' files under `subagents/` among them, is cut at its first line at or after
that time: every line before stays byte for byte, so the chat still loads, and a helper file that began after
it is deleted. A copy of a cut message that Claude Code keeps above the cut on a line with no id (a prompt
queued while Claude worked, a request copy, the last prompt) is replaced with `[removed]`, found by its exact
text, so a short prompt such as "go" can also blank the copy of an earlier one. The saved outputs of cut tool
calls go first (a call made before the cut whose result came after keeps its input), then the chat's
`history.jsonl` lines from that time on and the pastes only they name, its temp folder, the files under the
Claude folder named for it that were written from that time on (its debug log, a `file-history` backup; the
kept part's backups stay, so a rewind to before the cut still works), and its plan file when that was written
after the cut time, since the plan can hold the cut text. Last the entry leaves `forget`, so the window is no longer sealed and the chat
can be resumed from the part before the cut. A run that stops partway keeps the entry, and the next sweep does
the rest. A turn a fork or a resume also holds stays, filed under it. A start that is not a time hides the
whole chat and cuts nothing.

A whole-chat forget or an older open-ended cut seals the Claude Code window. A hook ends Claude's turn right after the call, before Claude reads the
answer (when a helper agent made the call, as soon as the helper returns, before Claude reads its report), and every later prompt in that chat is refused with "This chat is forgotten and sealed. Type /clear
to keep working." `/clear` starts a new chat, which is not sealed. A refused prompt is still written to
the chat's file, after the forgotten point.

When the chat closes, the sweep it asks for deletes it as one job. (After a killed window, the first sweep after
five quiet minutes does.)
It needs Claude Code's `sessions` folder beside the projects folder to tell a running chat from a closed one,
and without it removes nothing.
It moves the chat's log file and the folder beside it out of the projects folder, all or none, then removes
its rows from the index in one transaction and deletes the moved files. A run that cannot move every file
changes nothing, and the next sweep tries again. The removed turns are tombed, so a copy of one that turns
up later is never stored. A fork or a resume of the chat is a chat of its own: a turn it also holds stays in
the index, filed under it. The freed pages and the keyword tables are overwritten, so the text does not stay
in `memory.db`. Old copies of the index, such as `memory.db.*.bak`, still hold it until you delete them.
A turn stored under another chat, even one whose transcript is gone, is that chat's and stays. With sync on,
the chat's rows never go out after the call, and each removed row is sent to the other machines as a delete,
as `memhole rm` sends one: a machine that pulled it tombs it, removes it from its index and scrubs that line
from its own files. The whole-chat delete and the cut both send them.

When the rows are gone, the same sweep deletes what else Claude Code keeps for the chat: its lines in
`history.jsonl` (rewritten under Claude Code's own lock on that file, so a part waits for the next sweep while
another session holds it), each pasted text in `paste-cache` that no other line names, every entry directly
inside a folder of the Claude folder whose name holds the chat's id (`file-history`, `session-env`, `tasks`,
`debug`, and files hooks keep there), its plan file in `plans`, its temp folder under `<tmp>/claude`, and the session-start
summary of its project under `<tmp>/claude-last-session`. Its `history.jsonl` lines go last, so a sweep that
stops partway still knows which pastes were the chat's. Once every part is gone, the entry in `forget` is
marked `cleaned` and no later sweep looks at it again. Claude Code names a plan file by a slug on the chat's
lines, so the delete job records that slug in the entry before the transcript goes. A plan whose slug a fork
or a resume of the chat also carries is that chat's plan too, and stays.

memhole also keeps a trail of where text went, so a later forget can follow it to the chats that got a
copy. Each answer of a search, zoom, about, rerank or repeats call that shows messages to a Claude Code chat
adds one line to `trail.jsonl` beside the index: the chat's id, the tool, the time and the hashes of the
messages it showed. Hashes, because the index gives a deleted message's number to the next new one. It holds
no text. The chat is the one the tool's window shows now (the same record `memory_forget` reads). A `memhole`
search, zoom or repeats run in a shell Claude started counts for that Claude window, and an `@mem` handle for
the chat it was typed in. A run in your own terminal, a Codex thread, the side pane and the weekly repeats
check leave no line, since their answers never reach a chat.

A forget takes every copy of the forgotten text with it, in the same sweep and before its own rows go. A copy
is a later message in another chat, or a memory note Claude made later, that repeats twelve words or more, in
order, of what you typed or Claude wrote in the forgotten part. A run of words some row held before the chat
wrote it is stock text (a sign-off many chats share, a file you pasted) and makes nothing a copy, and so is a
run the chat first got from a file it read or from a skill or rule. A turn a fork or the parent chat also holds stays
with that chat and is no source. Such a message is removed as `memhole rm` removes one (its line is scrubbed from
its file once that chat is quiet), a memory note that holds a copy is deleted, and a search answer the trail says
carried a forgotten message, or a copy of one, is blanked in the chat that got it and leaves the index. The chats
that held a copy are not sealed. It misses a copy Claude put in its own words, a run shorter than twelve words, a
copy in tool output, your notes folders and documents, which it never deletes, and an answer older than the
trail. Before it forgets, Claude asks the tool for a preview, which counts what would go and changes nothing,
and tells you that count and that it cannot be undone.

A chat that held a copy and is still open also holds it in its live memory. For each such chat each forget writes
one file in `live-drops/` in the data folder, once, never changed: a hash of each run of words that made a message a copy, and the ids
of the search answers to blank, never the text. In Claude Code the mod reads it after the chat's next sweep and
runs `/compact memhole: take out the forgotten text` in the chat once it is idle, which shows as a compaction you did not type, and that compaction keeps the chat with those messages read as `[removed]` and every other message kept as it was, with no
summary. Claude Code then writes each kept message to the chat's file a second time, so search can show it twice, and a delete of one takes both. Any other compaction of that chat, `/compact` or an automatic one, blanks them before it summarizes.
A file goes once the mod applied it or the chat closed, and a forget made meanwhile keeps its own, since a later session reads the scrubbed file.
It blanks only a message's own text and the search answers: a copy the chat read through a file or a command
stays in memory, as it stays in the index. It also blanks an earlier message of that chat that holds the same
words, since the record keeps no times.
Codex, pi and opencode have no mod, so an open chat there keeps its copy in memory until it closes.

To point another agent at the command, add this to its `AGENTS.md`:

```markdown
## Memory
`memhole "<question>"` searches every past Claude Code conversation on this machine.
A hit shows a snippet; run `memhole zoom <id>` before acting on one. Search several
phrasings, and add `--sort recent` for "the latest time we discussed X".
```

## Sync across machines

One sync server keeps one index for all of a person's machines. Each machine keeps a full copy and
searches it locally. At the end of every sweep (a session's end, a search server's start,
`memory_refresh`) a machine sends what is new and pulls what the other machines sent, for up to 60
seconds of network time; what is left waits for the next sweep. `memhole sync` does it now.

**Run a server** on the machine that keeps it:

```bash
memhole sync serve                                  # 127.0.0.1:8787, files in <home>/sync-server; Ctrl+C stops it
memhole sync serve --host 0.0.0.0 --data /srv/mem-sync
memhole sync add-user sam                           # prints sam's account token, once
memhole sync add-user sam --reset                   # a new account token; the old one stops at once
memhole sync serve --backup /backups/mem-sync       # copies the server's files, also while it runs
```

To run it in Docker with HTTPS set up for you, see [Run the server with Docker](#run-the-server-with-docker).
A machine reaches a server only over `https`; plain `http` is accepted to the same machine only, so put
a TLS proxy such as Caddy or nginx in front before another machine connects. The proxy must let a request body of 16 MB (compressed) through
(nginx: `client_max_body_size 16m;`, its default is 1m). A push the proxy still refuses for size is sent again in halves; a
single turn it refuses is left out and named in `memhole sync status`, and the machine still pulls. The server can read every
turn it holds, private ones included: there is no end-to-end encryption. Restore only from a `--backup`
copy: stop the server, put the copy in place of its folder, and start it. Each machine notices at its
next sync, sends its deletes and marks again (the ones it only pulled from other machines too), offers
every row the copy lacks, and reads the log from the start. What only a lost machine held cannot come back:
a chat made after the copy, and a delete or a mark that no remaining machine pulled. A machine sends at most
200 deletes a day; the rest wait, and `memhole sync --account-token` sends them. Keep the server's own `accounts.db` if it survived. A backup keeps no machine's token, so with
the copy's `accounts.db` every machine is told to log in again, and `memhole sync login` with the
account token brings each one back. An index rebuilt from nothing gets its own notes back from its note files, not from the
server, so a note deleted from disk meanwhile stays on the other machines until `memhole sync retire` removes this machine's.

**Join a machine:**

```bash
memhole sync login https://sync.example.com    # saves syncServer; asks for the account token, unseen
memhole sync status                            # the last sync, what waits, and every machine
memhole sync                                   # sync now
memhole sync logout                            # stop; the index keeps every row
memhole sync retire old-laptop                 # a lost machine: its notes leave every machine, its chats stay
```

`login` also reads the account token from a pipe, and `--token T` works but stays in your shell
history. `--name N` names the machine; the default is its host name. A name another live machine holds
is refused unless `--replace` says that machine is this one.

**What travels:** chat turns from Claude Code, Codex, Antigravity, Hermes, pi and opencode, prompt history,
Claude's memory notes, and every `rm`, `hide` and `private`. With `syncNotes` on, notes folders and their PDFs travel too; with
`syncTools` on, tool output, and only while `index.redactSecrets` is on. Only text travels. Each machine
embeds what it pulls with its own model, on the GPU when more than `index.gpuAbove` passages wait and
`index.gpu` is `auto`, so a new machine gets the whole history back and indexes it like a first install.

**Deletes:** `memhole rm` on one machine removes the turn from every machine's index, and each machine
then searches its own session files for it at a sweep and scrubs each copy once that file is quiet. While
a file that holds it is still in use by a chat, the search waits too, and runs again once that file is quiet.
A server takes 200 deletes a day from one machine; past that, `memhole sync --account-token` (or
`--token T`) sends the rest. A private turn syncs and stays private on every machine.

**Marks:** each `hide`, `private` and their undoing carries the time it was made on a hybrid logical
clock, which follows the sync server's clock and orders a mark after every mark its machine has already
seen. Each machine measures how far the server's clock is from its own at every sync, so a machine whose
clock is set wrong still dates its marks right; before its first sync it uses its own clock. When two
machines mark one turn opposite ways, the newest mark wins on every machine, whatever order the marks
arrive in, after a restore of the server too.

**What you see:** a hit pulled from another machine names it (`from laptop`, and `machine` in the JSON),
and two machines' copies of one note count as one hit. `memory_stats` has a `sync` section: the
machines, the last sync and its error, records waiting to be sent, pulled rows still to embed, and
removed turns still to scrub here.

### Run the server with Docker

The image `ghcr.io/nanafy/memhole-server` (`ghcr.io/nanafy/memhole` before 1.10.0) runs
`memhole sync serve` with its files in a volume, for linux/amd64 and linux/arm64 (each release starts the arm64 image under emulation before it is pushed;
no real arm64 machine has run it yet). `deploy/compose.yaml` puts Caddy in front of it, and Caddy gets and renews
the HTTPS certificate by itself. You need a server with Docker and its compose plugin, a DNS name that
points at it, and ports 80 and 443 open to the internet, which Caddy needs to get the certificate.

```bash
git clone --depth 1 --branch v1.29.0 https://github.com/nanafy/memhole
cd memhole/deploy
echo "DOMAIN=sync.example.com" > .env
mkdir backups && sudo chown 1000:1000 backups    # the server runs as UID 1000
docker compose up -d
docker compose exec mem-sync memhole sync add-user sam    # prints the account token, once
```

The image is public, so no login is needed to pull it. Each machine then runs `memhole sync login https://sync.example.com`, as in "Join a machine" above.

- **Upgrade:** `git fetch --depth 1 origin tag v<new>`, `git checkout v<new>`, then
  `docker compose up -d --force-recreate`, which also makes Caddy read a changed `Caddyfile`. Each
  release's `compose.yaml` names its own image tag (`:1.18.0`; `:1.18` follows the newest 1.18.x); there is
  no `latest`. The accounts and vaults stay in the `mem-sync_mem-sync` volume, also across 1.7.0, where
  the image's name changes and the service and volume names do not.
- **Back up:** `docker compose exec mem-sync memhole sync serve --backup /backups/2026-10-28` writes the
  copy to `backups/` beside `compose.yaml`.
- **Logs:** `docker compose logs mem-sync` names each request, its status and its time, never its body.
- **Behind your own proxy:** run the server alone, reachable from this machine only. Put the lines below in
  `compose.override.yaml` beside `compose.yaml`, which compose reads by itself and git leaves alone. Keep a
  `DOMAIN` line in `.env`, which the file needs although Caddy does not start, and write
  `docker compose up -d mem-sync` wherever these steps say `docker compose up -d`. In nginx, set
  `client_max_body_size 16m;`.

  ```yaml
  services:
    mem-sync:
      ports: ["127.0.0.1:8787:8787"]
  ```

### How sync is tested

`npm test` runs the sync's own checks, and three layers of them go further than a test of one function:

- **Named cases** (`tests/sync-scenarios.test.mts`): two machines pushing at the same moment, deletes, opposite private marks,
  restores of the server, a refused push, an unknown record version, the daily delete limit, a copied home folder. Each ends with the
  same checks as the simulation. Every bug the simulation finds becomes one of these.
- **The simulation** (`tests/sync-sim.test.mts`, `tests/sim/`): one real server and several machines in one process, one request
  in flight at a time, on a clock the test owns. fast-check strings random actions together (writes, syncs, two machines at once, hide
  and private marks, rm, hand-made private folders, backups and restores, a retired machine, a proxy that refuses large bodies, a lost
  reply, a crash between two local writes, a clock set wrong, a day passing). At the end every machine syncs until nothing changes, and
  the result is checked against what the user did, not only against the other machines: nothing lost, nothing back that was removed,
  the newest mark on every value, no private turn through a gate, nothing stuck.
- **The checks** (`tests/sim/invariants.ts`): each one is shown to fail on a state broken by hand (`tests/sim-invariants.test.mts`).

```bash
npm test                                      # 25 runs on a pinned seed: the same runs every time
npm run sim                                   # 25 runs on a new seed
SIM_RUNS=300 SIM_SEED=123 npm run sim         # more runs, or one seed again
SIM_MACHINES=5 SIM_MAX=80 SIM_MINUTES=30 npm run sim   # a deep run, before a release
```

A failure prints the seed, the path and the shrunk steps, and a line to replay it exactly:

```
replay: SIM_RUNS=300 SIM_SEED=31 SIM_PATH=302:10:14:21:18:19:20:17:17:20:20:20 SIM_REPLAY=ALA//CA:6A
steps (shrunk): [back up the server, write on m0, sync m0, hide on m0 (#0), retire m0, sync m2 and m1 together, restore the server]
```

A seed picks from the list of actions, so it replays only on the code that printed it; the steps are the lasting record. What the
simulation cannot see (a proxy, HTTPS, Windows with Linux, real Claude sessions) is checked by hand before a release.

## Back up and restore the index

The index is the only copy of most of your history, because the agents delete their old chat files. `memhole backup to`
writes it into a folder you name, and `memhole restore from` builds it again from there. Name a folder that a cloud
drive's program syncs (Google Drive, OneDrive, Dropbox), a USB disk or a network share. memhole itself talks to no
cloud service and holds no login.

```bash
memhole backup to "~/Google Drive" --encrypt    # makes a key file, then writes ~/Google Drive/memhole-backup
memhole backup to "~/Google Drive"              # every later backup: only what changed, encrypted with the kept key
memhole restore from "~/Google Drive"           # on a new machine that has a copy of the key file: builds the index
memhole restore from "~/Google Drive" --at list  # names the days that have a backup; --at 2026-12-29 restores that day's
memhole restore finish --without-files          # ends the hold a restore leaves, so indexing starts again
```

**What a backup holds.** Every row of the index, and `config.json` with its hide, private and forget rules. It does not
hold the agents' chat files, the search models or your notes folders. The index has the text of every message, and the
models download again.

**What it writes.** Rows go into small gzip files, each named by a hash of what it holds, so a file that is already in
the folder is never written again. A list names the files of one backup and is written last, so a backup that was cut
off is never taken for a whole one. The newest two backups are kept, and the newest one of each of the last 7 days. On an index of 2.5 million rows (5.3 GB) the
first backup wrote 3,376 files, about 2 GB, into a Google Drive folder in five minutes, and a run with nothing new took
under a minute. The folder you back up to is remembered, in the file `memory.db.backup-folder` beside the index. From then on memhole backs up there by itself: after it has indexed, and at most once an hour, so a backup is never far behind. `memhole backup` with no folder does it now, and `memhole backup off` stops it. While a forgotten chat is still open, or another delete is not finished, the run by itself waits, since that backup could not be restored. By itself memhole only writes where this index already has a backup: when the drive is not there, or another disk has its letter, nothing is written, the footer says `mem: backup failed` until a backup succeeds, and the reason is in the file `memory.db.backup-last` beside the index. `--verify` also reads back
every file the new backup names.

**Encryption.** With `--encrypt` memhole makes a random key and seals every file of the backup with it (AES-256-GCM),
all but a short `readme.txt` that says the folder is encrypted. Whoever
gets into the drive sees that readme, the folder's name, which can show a machine's name, and how many files there
are and how large, and nothing of what they hold. This machine keeps the key as the file `backup-key` in memhole's data folder, so later
backups ask nobody. That key guards the copy in the drive and nothing on this machine, where the index lies beside it.
Every encrypted backup names the file and says to keep a copy: **a copy of that file opens the backup on any machine, and
without one nobody can open it, memhole included.** Keep a copy where neither this machine nor the backup folder is,
such as a phone or a USB stick. On a new machine, put the copy in memhole's data folder under the same name, then restore. There is no passphrase, so
there is nothing to remember and nothing that resets a lost key. A folder is
encrypted or it is not, so an index that already has a plain backup gets its encrypted one in another folder.

**Restore.** Run it on a new machine before memhole indexes its first chat there. A restore needs the index's place to
be free or to hold an index with no messages, and it never replaces one that has any. It builds the index beside its
name and then puts it in place, with the hide and private rules of the backup joined into this machine's config file.
`--previous` takes the backup before the newest, when the newest has not fully arrived in the folder. `--at 2026-12-29`
takes the newest backup of that day, to take back a wrong removal or a bad update, and `--at list` names the days and
restores nothing. On a machine that has an index, move `memory.db` and its `-wal` and `-shm` files to another folder first,
with every memhole program closed. When this machine has forgotten a chat since that day, the restore names it and stops, and
says which entry of `config.json` to take out to bring the chat back. The backup above
was restored in 196 seconds with 305 MB of memory, and 160 of 160 test searches gave the same top hits as before.

After a restore the index is on hold: search works, and nothing new is indexed. `memhole restore finish
--without-files` ends the hold. It joins the backup's forget rules, lists what the next indexing removes, and indexing
starts again. That indexing removes the rows of notes whose files are not on this machine, so first put your notes folders
back where they were and add them to the settings again (`/memhole:setup`), which a restore does not bring along. The rows of chats stay, with or without their files.

**Limits.**

- A backup taken while a forgotten chat was still open, or while a removed turn was not cleared yet, is not restored.
  The restore names what waits. Back up again once that chat has closed.
- A restore needs free disk of about twice the index's size for a while.
- After a memhole update that changes how messages are stored, the next backup writes every message again, about 0.9 GB
  on the index above.
- A restored index scores keyword hits slightly differently, up to 2.7% on the index above.
- Paths in the restored rows are the old machine's.
- A cloud drive keeps its own trash and old versions, which memhole cannot empty. Text that `memhole rm`
  or a forget removed can stay in memhole's own folder for 7 days, so that a wrong removal can be taken back: the newest two
  backups stay, along with the last backup of each of the past 7 days, and `--at` selects that day's newest whole one. Only a later backup drops
  an old one, and the newest two always stay. So after a pause in the backups it stays longer, and after `memhole backup off` it stays for good.
- Days are kept from 1.29.0 on. A backup by an older version has no day, and an older version that backs up into the folder
  drops all but the newest two.
- Backup and restore were run on Windows. On Linux and macOS only the test suite has run them.

## Configuration

Every setting has a default in `core/config.ts`, and the environment can change it. Data that is
specific to your machine lives in `~/.memhole/config.json` (see `config.example.json`; on a
machine that had memhole before 1.7.0 the folder is `~/.memory-search`, and `memhole config` prints
the file in use). That file holds:

- the repo map for `memory_about`
- alias pairs for a repo that moved
- the `llama-server` path
- `ticketPrefixes`: the ticket-id prefixes your projects use, so that `SHA-417` reads as a ticket

The `index` block of that file holds every indexing decision. Setup (`/memhole:setup`, `memory_setup` or
`memhole setup`) writes every key, and `memhole folders add|remove` edits one entry of `folders`.
You can also edit them by hand. A sweep reads the block fresh each time.

```json
"index": { "agents": "all", "tools": [], "redactSecrets": false, "keepToolDays": "forever", "gpu": "auto", "gpuAbove": 3000, "folders": [] }
```

| Key | Default | Values | What it decides |
|---|---|---|---|
| `agents` | `"all"` | `"all"`, or a list such as `["claude", "codex"]` | whose session history is indexed |
| `tools` | `[]` | `[]` none, `["mcp__*"]` connected apps, `["*"]` all, or tool names with `*` | which tool output is searchable with `source: 'tool'` |
| `redactSecrets` | `false` | `true`, `false` | whether known secret formats are blanked in new tool output |
| `keepToolDays` | `"forever"` | `"forever"`, or 1 to 36500 | after how many days tool output is deleted, for tools that are not in `tools` |
| `gpu` | `"auto"` | `"auto"`, `"on"`, `"off"` | when a sweep embeds on the GPU. `auto` means the first index, and any later job of more than `gpuAbove` passages. The first GPU use downloads a pinned llama.cpp build (10-30 MB) and the model (333 MB), if llama.cpp finds a GPU |
| `gpuAbove` | `3000` | a whole number, 0 or more | `auto` starts the GPU for a job of more than this many passages. A short message is one passage and a long note can be thirty. A job is one step of a sweep: the new files it reads, the stored tool output it makes searchable, the rows a sync pulled, or the Codex repair. The CPU embeds about 6 passages a second and the GPU takes 15-30 s to start |
| `folders` | `[]` | absolute folder paths; a leading `~` is your home folder | folders of your own notes searched beside the chats, such as an Obsidian vault |

opencode keeps every chat in one SQLite database. memhole opens it read-only and reads only its session,
message and part tables, never the ones that hold accounts and tokens. When opencode is closed, SQLite still
makes the two side files opencode makes too, `opencode.db-wal` and `opencode.db-shm`. A sweep reads only the chats that
changed since the last one, and a reply opencode is still writing waits for the next sweep. opencode
names a connected app's tool `<server>_<tool>`, such as `memhole_memory_search`, so `["mcp__*"]` does not
match it; add a pattern such as `github_*` to `tools` for a server named github. An opencode build on a channel other than latest,
beta or prod names its file `opencode-<channel>.db`; point `opencodeDb` at it.

Antigravity CLI (agy) writes every chat twice: binary steps in a SQLite file under `conversations/`, and a JSONL
log of the same steps under `brain/<chat id>/`. memhole reads the log, because agy documents it and publishes no
format for the binary steps. It leaves agy's split copies of the log (`chunks/`) and its tool output files
(`steps/`) alone. agy names an MCP call `call_mcp_tool`; memhole stores it as `mcp__<server>__<tool>`, as Claude
Code names one, so `["mcp__*"]` in `tools` matches it. agy's own system notes are stored as injected text that
search leaves out, and the model's thinking is not stored. Set `antigravityHome` when agy's data folder is not
`~/.gemini/antigravity-cli`.

A notes folder works like Claude's memory notes. Every `.md`, `.markdown` and `.txt` file in it is one
search entry, titled by its file name, with its front matter left out; text saved as UTF-16 (as
PowerShell 5.1 writes it) is read too. Files and folders whose name starts with a dot (`.obsidian`,
`.trash`, `.git`) are skipped, and so are `node_modules`, `site-packages` and Claude Code's
`tool-results` folders, since tool output has its own search lane and setting. A file over
256 KB, such as a log, and data saved under a text name are left out and named in the sweep log. A
folder listed inside another listed folder keeps its own notes and label. An edited note is replaced
at the next sweep, and a deleted one leaves the index. A folder that is missing for a while, such as an
unplugged drive, keeps its notes; a folder taken off the list loses them, and a missing one can still
be taken off. On Linux, a drive that is unmounted but leaves its mount point behind empty looks like an
emptied folder: its notes leave search and come back with a re-read when the drive is mounted again.
A note that grows past 256 KB, such as one long journal, leaves search too. Adding or
removing a folder rewrites no other entry, so a `~` you typed stays a `~`. A file, folder or link inside it that cannot be
read is skipped and named in the sweep log, and what is indexed for it stays. If `config.json` does
not parse, or `folders` is not a list, the sweep leaves every notes folder as it is. A note's project
is the folder's own key, the same key Claude Code gives a chat started in that folder, so `--project`
finds both. Hits carry `agent: "notes"`. `.canvas` and Word files are not read.

Every `.pdf` in a listed folder is read too, statements and contracts included, into a search lane of
its own: a normal search never returns PDF text, and `--source document` (or `source: "document"`)
searches it. A PDF over 50 MB or 200 pages, one with more than 256 KB of text, a scan with no text,
one locked with a password, and one that is not a readable PDF are left out and named in the sweep log;
one that drives the reader past its memory or CPU ceiling is given up on. Either outcome is kept until
the file changes, so an unchanged PDF is read once. On a CPU a PDF costs about five times a chat message
per passage to index: about 23 minutes per 100 typical datasheets, once.

The drop-in folder is `~/mem`: setup makes it when you answer yes, or `memhole setup --workspace
yes`, and lists it as `"~/mem"` in `folders`. Anything you put in it is searched from the next sweep
on, with no path to type. It is the one folder memhole creates; `--workspace no` takes it off the list and
leaves the folder and its files where they are. A vault you keep editing elsewhere, such as one in a
synced folder, is better added where it is with `memhole folders add`, since a copy in `~/mem`
does not follow your edits. A Windows shortcut or a macOS alias placed in `~/mem` is a plain file
to the sweep, so the folder it points at is not read. If a `~/mem` that memhole did not make already holds
files, setup says how many and does not offer yes as the default.

Searchable tool output has its own search lane. A normal search returns conversations and notes
exactly as before. `keepToolDays` never deletes conversations or notes. Tool output that was deleted
cannot come back once its transcript is gone. If you set the key back to `"forever"`, the sweep
stores again whatever is still in transcripts on disk. A missing key means its default.

All other settings resolve the same way, in one place (`core/settings.ts`). The environment variable
wins. Then `config.json`. Then the built-in default. The command shows all of them:

```bash
memhole config                          # every setting, its value, and where the value came from
memhole config searchFast on            # save one
memhole config searchFast default       # drop it back to the default
```

A setting saved in the file has no effect while its environment variable is set in the shell.
`memhole config` tells you when this happens. `memhole config` also runs when a bad value makes
everything else refuse to start. That is its main use.

A path saved in the file can start with `~`, which means your home folder, as in `"dbPath": "~/indexes/memory.db"`.
A path in an environment variable is used as it is, because the shell expands `~` there.

Before 1.7.0 the variables that start with `MEMHOLE_` started with `MEMORY_`: `MEMORY_SEARCH_HOME`,
`MEMORY_SEARCH_CONFIG`, `MEMORY_DB`, `MEMORY_SEARCH_TRACE`, and `MEMORY_` in front of the rest. The
old names work until 2.0.0. Each program that reads one prints a line with its new name, so a hook,
a sweep and every command print it again until you rename the variable.
The data folder was `~/.memory-search`. A machine that has that folder keeps using it, even after a
`~/.memhole` appears beside it, so nothing is moved; a new machine gets `~/.memhole`. Update every
memhole on a machine together: a version before 1.7.0 makes `~/.memory-search`, and from then on
every newer version uses that folder too. The Docker image sets `MEMHOLE_HOME=/data` itself, and
the new name wins, so a compose file that moved the server's data with `MEMORY_SEARCH_HOME` must
say `MEMHOLE_HOME` instead.

One file, `~/.memhole/config.json`, holds every setting, and `memhole config` lists all of it:
the table below, the seven setup answers as `index.*` rows (saved with `memhole setup`, their one
writer), and a count for each list the file keeps (`repoRoots`, `aliasPairs`, `ticketPrefixes`,
`private`, `hidden`). Two settings, `home` and `configPath`, can only be environment variables,
because the file sits inside the folder they point to. The plugin's own on/off switch lives in Claude
Code's `settings.json`; the `server` setting below is the switch that belongs to memhole.

| Setting | Env | Default | What |
|---|---|---|---|
| `home` | `MEMHOLE_HOME` | `~/.memhole`, or `~/.memory-search` where that folder is there already | data folder: index, config, models (environment only, because the file lives in it) |
| `configPath` | `MEMHOLE_CONFIG` | `<home>/config.json` | the config file itself (environment only) |
| `dbPath` | `MEMHOLE_DB` | `<home>/memory.db` | the index |
| `claudeHome` | `CLAUDE_HOME` | `~/.claude` | Claude Code's home, which holds `projects/` and `history.jsonl` |
| `projectsDir` | `CLAUDE_PROJECTS_DIR` | `<claudeHome>/projects` | transcripts to index |
| `codexHome` | `CODEX_HOME` | `~/.codex` | Codex sessions to index (`sessions/` and `archived_sessions/`) |
| `piHome` | `PI_CODING_AGENT_DIR` | `~/.pi/agent` | pi's home, holding `sessions/` |
| `piSessionsDir` | `PI_CODING_AGENT_SESSION_DIR` | `<piHome>/sessions` | pi sessions to index; set it when pi's `sessionDir` setting moved them |
| `opencodeDb` | `OPENCODE_DB` | `$XDG_DATA_HOME/opencode/opencode.db`, or `~/.local/share/opencode/opencode.db` | opencode's database to index; a bare file name is a file in opencode's data folder, as opencode reads it |
| `antigravityHome` | `MEMHOLE_ANTIGRAVITY_HOME` | `~/.gemini/antigravity-cli` | Antigravity CLI (agy) data folder, holding `brain/` with each chat's log |
| `hermesHome` | `HERMES_HOME` | `~/.hermes` | Hermes Agent's home, holding `state.db` |
| `switchboardHome` | `SWITCHBOARD_HOME` | `~/.switchboard` | Switchboard's home, whose `chats.jsonl` says which chat started which subagent |
| `hermesProfileOnly` | `MEMHOLE_HERMES_PROFILE_ONLY` | `off` | `on` keeps Hermes indexing and lineage inside `hermesHome` alone, without scanning other profiles, and defaults `index.agents` to `hermes` |
| `historyFile` | `CLAUDE_HISTORY_FILE` | `<claudeHome>/history.jsonl` | the prompt history file |
| `embedUrl` | `EMBED_URL` | `http://127.0.0.1:8090/v1/embeddings` | embed server |
| `cacheDir` | `MEMHOLE_CACHE_DIR` | `<home>` | shared folder for downloaded ONNX models, GGUF weights and `llama.cpp` runtime |
| `llamaServerBin` | `LLAMA_SERVER_BIN` | (none, `index.gpu` downloads one) | `llama-server` binary |
| `embedModelPath` | `EMBED_MODEL_PATH` | `<cacheDir>/models/<the model's GGUF>` | GGUF weights for the GPU write path |
| `onnxCacheDir` | `ONNX_CACHE_DIR` | `<cacheDir>/models/onnx` | where the ONNX embedder and reranker download to |
| `embedBackend` | `EMBED_BACKEND` | `auto` | what indexing embeds with: `auto`, `server`, `onnx` |
| `embedModel` | `MEMHOLE_EMBED_MODEL` | `embeddinggemma-300m` | the registered embedding model. A change needs `npm run migrate:reembed` in a clone of the repo |
| `sweepWindow` | `MEMHOLE_SWEEP_WINDOW` | `off` | `on` opens a minimized window on Windows when a Claude Code session ends, which shows the indexing progress; for debugging |
| `server` | `MEMHOLE_SERVER` | `on` | `off` keeps the plugin enabled, but its search server starts nothing and every tool answers that mem is off; the hooks and the add-on still run; `memhole mcp` does not read it |
| `searchFast` | `SEARCH_FAST` | `off` | `on` spends about 100 MB per session to save 10-25 ms on each query embed |
| `sharedServer` | `SHARED_SERVER` | `off` | `on` makes every terminal use one search server, so the models and vectors sit in memory once; it starts on demand and exits after 10 idle minutes |
| `checkpointLevel` | `CHECKPOINT_LEVEL` | `balanced` | how much of the last session the SessionStart beam carries |
| `recap` | `MEMHOLE_RECAP` | `on` | `off` starts a chat with no note on the last one, in every agent. A program that starts many chats sets it, so that each begins the same and they share the provider's cache |
| `tracePath` | `MEMHOLE_TRACE` | (off) | append the ids each search returned to this file, for evals |
| `deepResults` | `MEMHOLE_DEEP_K` | `20`, or `30` messages in a search by time | exchanges a search returns when it asks for no count (depth deep, the default); 1 to 30 |
| `normalResults` | `MEMHOLE_NORMAL_K` | `8` | exchanges a search returns at depth normal when it asks for no count; 1 to 30 |
| `snippetChars` | `MEMHOLE_SNIPPET_CHARS` | `400`, or `1200` without sentence search | characters of a message a search shows before the ellipsis. The best exchange gets fifteen times as much for its messages, each one after it half of the one before, and none less than half of this. Zoom shows the whole turn; 100 to 20000 |
| `aboutLines` | `MEMHOLE_ABOUT_LINES` | `15` | lines of a file `memory_about` shows on each side of the line you name; 1 to 200 |
| `syncServer` | `MEMHOLE_SYNC_SERVER` | (off) | the sync server that keeps one index for all your machines, such as `https://sync.example.com`; `memhole sync login` saves it |
| `syncNotes` | `MEMHOLE_SYNC_NOTES` | `off` | `on` also syncs notes folders and their PDFs; leave it off when the folder is synced already, by Dropbox or Obsidian |
| `syncTools` | `MEMHOLE_SYNC_TOOLS` | `off` | `on` also syncs tool output, and only while `index.redactSecrets` is on, because tool output can hold secrets |

### The numbers that stay in the code

These are not settings. Each one is here so you know what it does and why it is not a switch.

| Group | Number | Value | What it does | Why it is fixed |
|---|---|---|---|---|
| Search quality | `WORK`, `MINE` | seven weights each | how much each sign of an exchange counts, for a question about work and for one about you | fitted once over ten sets of questions (`core/exchanges.ts`) |
| Search quality | `POOL`, `SENTENCE_POOL` | 60, 150 | distinct documents pulled from each of the two retrievers in a search of single messages, without and with sentence search | measured: at 30, a document at rank 47 in the keyword arm was lost (`core/search.ts`) |
| Search quality | `OVERFETCH` | 6 | chunks pulled per document wanted, before they are collapsed to documents | tied to `POOL` |
| Search quality | `RRF_K` | 60 | the constant that blends the two ranked lists | the standard fusion constant |
| Search quality | `RERANK_TOP`, `SENTENCE_RERANK` | 32, 60 | the least number of candidates the reranker reads, without and with sentence search | on 479 test questions 32 beat 80 at recall@10 (+1.1, p=0.035) at 40% of the time; 20 lost |
| Stored index | `CHUNK_SIZE` | 1800 | characters per stored passage | every stored passage was cut at this size, so a new size needs the `chunks` migration, not a switch |
| Stored index | `CHUNK_OVERLAP` | 200 | characters two neighbouring passages share | same |
| Stored index | `SCHEMA_VERSION` | 5 | the layout of the index file | a migration changes it, never a setting |
| Command limits | `K_MAX`, `WINDOW_MAX` | 30, 20 | the most hits and the most context turns a command accepts | the MCP tool schema enforces the same limits |
| Safety margin | `QUIET_MS` | 60 s | a session file written this recently is never rewritten by `memhole rm`; a later sweep scrubs it | a running session may not be listed yet |

## Test

```bash
npm test           # model-free fixture suite + checkpoint-gate + depth test; no GPU, no live db
npm run typecheck
npm run test:live  # full contract against the real memory.db + models (local only)
npm run bench:rank:check   # ranking regression guard vs a captured baseline
```

## Ops (cross-platform)

```bash
npx tsx scripts/embed-server.mjs start|stop|status   # GPU embed server lifecycle
npx tsx scripts/sweep.mjs                            # start server -> full ingest -> stop
```

Indexing runs by itself on the SessionEnd hook. The hook runs `node scripts/entry.mjs session-end`
(`scripts/sweep-detached.mjs`) on every OS, and the plugin wires it. It asks the sweep queue for a sweep, like every other trigger. It
runs with no window. On Windows, `sweepWindow` shows its progress in a minimized one, for debugging. Set `LLAMA_SERVER_BIN` only if you want the GPU
write path.
