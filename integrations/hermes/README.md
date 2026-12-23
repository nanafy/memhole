# memhole for Hermes Agent

memhole is local search over every coding-agent chat on your machine: Hermes, Claude Code, Codex, pi,
opencode and Antigravity. It keeps the turns word for word in one SQLite file and searches them by
meaning and keyword on the CPU. You need no API key and no cloud account, and no model runs when a chat
is saved.

This plugin makes memhole Hermes's memory provider. It gives local Hermes chats all 13 tools,
including `memory_forget`, and keeps the index up to date after each turn.

## Install

1. Install memhole itself, version 1.22.0 or newer for forget (Node 22 or newer):

   ```
   npm install -g memhole
   ```

2. Install the plugin and choose it as the memory provider:

   ```
   hermes plugins install nanafy/memhole/integrations/hermes
   hermes memory setup
   ```

   Pick `memhole` in the list. It asks for no settings.

3. Restart Hermes. The first search downloads memhole's search models (a few hundred MB). If that takes longer
   than 90 s the tool says so, the download keeps going in the background, and a later search works.

## Tools

The plugin starts one `memhole mcp`, memhole's own tool server, per Hermes process and hands Hermes every tool it
lists, with memhole's own descriptions and inputs. Every chat in that process shares the server,
and each call names its own chat. Hermes builds a `delegate_task` subagent without a memory provider, so a subagent
gets no memhole tools.

| Tool | What it does |
|---|---|
| `memory_search` | Searches past chats, notes and documents by meaning and keyword, with filters for project, agent, source and time. |
| `memory_timeline` | One dated line per turn: how a topic went over time, or what the user typed in one chat. |
| `memory_about` | Everything about one file, `file.ts:127`, ticket, PR or URL: the file, its git history and every turn that discussed it. |
| `memory_zoom` | Opens one or several hits in full, with the turns around them. |
| `memory_rerank` | Ranks hits from several searches against one question. |
| `memory_repeats`, `memory_repeats_mark` | What the user keeps asking across chats, and their verdict on each group. |
| `memory_private` | Marks this Hermes chat, or a stretch of it, private, so it shows only in a private session. |
| `memory_stats`, `memory_setup`, `memory_config`, `memory_refresh` | What the index holds, what it indexes, every setting, and indexing on demand. |
| `memory_forget` | Preview and forget the whole chat, a topic or the last few minutes. Requires memhole 1.22.0. |

A whole-chat forget hides the current chat, the sessions joined by compression and its delegated tasks.
A sweep removes the rows and copies memhole finds. The `pre_llm_call` hook blocks later prompts before
inference. Hermes retains its own copy, including blocked prompts in display metadata. Use `/new` to continue.

For a topic or time window, choose from the visible indexed parts and check the preview. The selected
parts leave the index. Check for copies in other chats and notes that memhole will also remove.
The chat stays open and Hermes keeps its messages.

Each call names the Hermes session, so private mode is kept per chat: `memory_private` with `start` or `chat`
lets that chat see private turns until `end`. The call itself is stored in Hermes's `state.db`, and memhole hides
the marked turns from every other search, as it does for a Claude Code chat. Compression, `/branch` and a delegated
task start a new session id. memhole reads which session continues which from Hermes's `state.db` and carries the
private mark over, so a private chat stays private, after a Hermes restart too. `/new` starts a public
conversation. An older memhole, which cannot tell Hermes chats apart, gets no calls: each one answers with the
command to update.

The plugin also adds a short note to the system prompt telling the agent to search before it answers a
question about past work. `tools.json` is a copy of the tool list for anything that asks before the server runs,
such as `hermes plugins validate`.

## How Hermes chats get indexed

memhole reads Hermes's own `state.db` directly: `~/.hermes/state.db` and every
`~/.hermes/profiles/<name>/state.db`. After each primary turn, and when a session ends, the plugin runs
`memhole index`, which returns at once and lets memhole's background worker add the new turns. The plugin
sends memhole no turn text.

If your Hermes home is not `~/.hermes`, tell memhole where it is once:

```
memhole config hermesHome /path/to/hermes-home
```

memhole always reads the whole Hermes root. A home set to a profile folder (`<root>/profiles/<name>`, which is
what `hermes -p work` sets) still reads the root and every profile, so all profiles share one index.

At the first turn the plugin runs `memhole config --json` once. If memhole is set to read another Hermes root, its
agent list (`memhole setup --agents ...`) leaves Hermes out, or it knows a custom Hermes home only from
`HERMES_HOME` (which indexing started by another agent cannot see), every tool result carries a `notes` line saying
what to change.

## What it does on your machine

- **Runs a command.** The plugin runs `memhole mcp` as a child process with no shell and speaks to it over its
  standard input and output while Hermes runs, and each turn runs `memhole index`. On Windows the plugin reads the
  Node script path out of memhole's `.cmd` shim and runs it directly, so `cmd.exe` never starts. A call that
  outlasts 90 s (180 s for `memory_refresh`) keeps running in the server until it ends. A server that stops starts
  again on the next call, and one that fails to start is tried again after 30 s.
- **Off on messaging gateways.** Outside Hermes's `cli`, `tui`, `gui` and `acp` surfaces (a chat platform, a
  fork of a gateway chat, or any surface it does not know), the plugin offers no tools and adds nothing to the
  prompt, because the index holds the machine owner's private coding chats. It still indexes after each turn.
  Hermes's own CLI runs through its local gateway and passes `cli`, so it counts as local.
- **Reads outside this plugin.** memhole reads the chat folders of every coding agent it finds on this
  machine (Hermes's `state.db`, `~/.claude/projects`, `~/.codex/sessions` and the like) and any notes folder
  you added with `memhole folders add`. Run `memhole setup` to choose which agents it reads. Its index, config
  and models live in `~/.memhole`.
- **Reads memhole's config file.** Before each turn the seal reads the forget list in memhole's `config.json`,
  whose path `memhole config --json` gave once, and blocks the prompt of a chat on it. Any error lets the turn
  through.
- **One index for the whole machine.** Every Hermes profile, and every other agent, searches the same index.
  A search from one profile can return chats from another, and from Claude Code or Codex.
- **Background work.** `memhole mcp` runs until Hermes shuts the provider down, and it holds the search models
  in memory after the first search. `memhole index` starts a background indexing process that exits when it has
  caught up.
- **Network.** The first search downloads the embedding and reranking models from Hugging Face. With
  memhole's `index.gpu` setting on `auto` (the default), the first index also downloads a llama.cpp build
  from GitHub to look for a GPU. Searching and indexing send nothing anywhere. memhole sync uploads your index
  only to a server you log in to with `memhole sync login`.
- **No credentials, no telemetry, no self-updater.** The plugin reads no secret and writes no file. memhole
  writes its own index, config and private-mode records under `~/.memhole`. Two tools write outside it: a verdict
  from `memory_repeats_mark` rewrites `~/.claude/rules/repeats.md`, the list of saved repeats Claude Code loads in
  every session, and `memory_setup` with the drop-in folder on creates `~/mem`. Update memhole with npm and this
  plugin with `hermes plugins update memhole`.

## More

- memhole: https://github.com/nanafy/memhole
- Full reference: https://github.com/nanafy/memhole/blob/master/docs/REFERENCE.md
- License: Apache-2.0
