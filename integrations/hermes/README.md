# memhole for Hermes Agent

memhole is local search over your coding-agent chats. It keeps the turns word for word in SQLite and
searches them by meaning and keyword on the CPU, with no API key and no cloud account.

This plugin makes memhole Hermes's memory provider. By default, each Hermes profile keeps its own
isolated index of that profile's Hermes chats alone. Owners who want one shared index across profiles
and other coding agents (Claude Code, Codex, pi, opencode, Antigravity) can opt in during setup.

## Install

1. Install memhole version 1.24.0 or newer (Node 22 or newer):

   ```
   npm install -g memhole
   ```

2. Install the plugin and run memory setup:

   ```
   hermes plugins install nanafy/memhole/integrations/hermes
   hermes memory setup
   ```

   Pick `memhole`, then choose `isolated` (default, this profile only) or `shared` (opt in to the
   machine-wide index). You can also run `hermes memory setup memhole` directly for the active profile.

3. Restart Hermes. The first search downloads memhole's search models (a few hundred MB) into a shared
   model cache (`~/.memhole` or `~/.memory-search`). If that takes longer than 90 s the tool says so,
   the download keeps going in the background, and a later search works.

## Tools

The plugin runs one `memhole mcp` tool server per active profile configuration and hands Hermes all
13 memhole tools. Each call names the Hermes session (`_meta.requestId` `mem-hermes:<session>`), so
private mode and forget stay scoped to the calling chat.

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
| `memory_forget` | Preview and forget the whole chat, a topic or the last few minutes. |

### Approval before deleting or changing settings

A `pre_tool_call` hook sends calls that delete stored memory or change what memhole stores to
Hermes's human approval gate:

- **Requires approval:** `memory_forget` when executing a whole-chat or part delete, `memory_setup`
  when passing any setting other than `workspacePath`, and `memory_config` when passing a non-null
  `value`. Every prompt carries a per-action `rule_key` hashed from the tool name, session ID, and
  arguments, so approving one call with "always" never approves future forgets or other edits.
- **Automatic (no prompt):** all read/search tools, `memory_forget` previews (`preview: true`) and
  part listing (`about` / `minutes`), and read-only calls to `memory_setup` or `memory_config`.
- **Approval bypass note:** if Hermes itself is run with yolo mode or `approvals.mode: off`, Hermes
  bypasses interactive approval prompts for plugin hooks as well.

### Forget and private mode

A whole-chat forget hides the current chat, sessions joined by compression, and delegated tasks. A
sweep removes the rows and copies memhole finds, and the `pre_llm_call` hook blocks later prompts
before inference. Hermes keeps its own copy in `state.db`, including blocked prompts in display
metadata. Use `/new` to continue.

Each call names the Hermes session, so private mode stays per chat and follows compression, `/branch`,
and delegated tasks across restarts. `/new` starts a public conversation. Before launching `memhole mcp`
or `memhole index`, the plugin checks `memhole --version` and refuses to start any version older than
`1.24.0`.

## Profile isolation and shared opt-in

- **Isolated by default:** each profile stores its plugin choice in `<hermes_home>/memhole.json` and
  its own memhole index and config in `<hermes_home>/memhole-data` (`MEMHOLE_HOME`, `MEMHOLE_DB`).
  memhole runs with `hermesProfileOnly` on (`MEMHOLE_HERMES_PROFILE_ONLY=1` and persisted in
  `config.json`), reads only `<hermes_home>/state.db`, defaults `index.agents` to `["hermes"]`, and
  never writes Claude Code's global `~/.claude/rules/repeats.md`.
- **Shared model cache:** isolated profiles share downloaded ONNX models, GGUF weights, and `llama.cpp`
  binaries via `MEMHOLE_CACHE_DIR` (`~/.memhole` or `~/.memory-search`), so profiles do not duplicate
  model downloads.
- **Cloning and renaming profiles:** `<hermes_home>/memhole.json` and `<hermes_home>/memhole-data/.hermes-owner`
  record the profile path that owns them. Cloning a profile (`--clone` or `--clone-all`) resets the
  clone to a clean isolated store and purges copied index files and directories. Renaming a profile
  verifies prior ownership before re-keying so genuine renames keep their index and scope while
  unnotified clones fall back to isolated.
- **Forget continuity:** brand-new isolated profiles start clean without inheriting global folder
  rules. When migrating an existing profile that already has a `state.db`, its prior Hermes forget,
  part-cut, hidden, and private rules carry over (IDs and hashes only, no chat text) so forgotten
  chats stay forgotten. Switching between `isolated` and `shared` merges Hermes forgets both ways,
  and new isolated forgets mirror their session IDs to an existing shared store if present.
- **Opt-in shared index:** run `hermes memory setup` (or `hermes memory setup memhole`) and choose
  `shared` for any profile you want linked to the machine-wide index across all Hermes profiles and
  other coding agents.

## What it does on your machine

- **Runs `memhole` with a minimal environment.** Child processes (`memhole --version`, `memhole mcp`,
  `memhole index`, `memhole config`) run directly with no shell and receive only an explicit allowlist
  of OS/runtime variables plus scope-only settings when isolated (or non-secret memhole settings when
  shared). Provider API keys, bot tokens, and other Hermes environment secrets are never passed to `memhole`. On Windows the plugin reads the Node
  script path out of memhole's `.cmd` shim so `cmd.exe` never starts.
- **Off on messaging gateways.** Outside Hermes's local surfaces (`cli`, `tui`, `gui`, `acp`), the
  plugin offers no tools and adds nothing to the system prompt. Primary turns still queue indexing.
- **Direct config reads for sealing.** Before each turn, `pre_llm_call` reads the active profile's
  `config.json` directly from disk (never spawning Node) and blocks prompts in forgotten sessions.
- **Network.** The first search downloads embedding and reranking models from Hugging Face. With
  `index.gpu` on `auto` (default), the first index also downloads a pinned `llama.cpp` build from
  GitHub. Searching and indexing send nothing anywhere unless you explicitly configure `memhole sync`.
- **No credentials, no telemetry, no self-updater.** Update memhole with npm and this plugin with
  `hermes plugins update memhole`.

## More

- memhole: https://github.com/nanafy/memhole
- Full reference: https://github.com/nanafy/memhole/blob/master/docs/REFERENCE.md
- License: Apache-2.0
