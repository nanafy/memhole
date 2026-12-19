---
name: setup
argument-hint: "[agents=claude,codex] [tools=none|apps|all] [secrets=yes|no] [keep=forever|<days>] [gpu=auto|on|off] [gpu-above=<n>] [workspace=yes|no] [add-folder=<path>] [remove-folder=<path>]"
description: 'Choose what memhole indexes: which coding agents to read, whether tool output becomes searchable, whether known secrets are blanked, how long tool output is kept, when indexing uses the GPU, whether the drop-in folder ~/mem is searched, and which folders of your own notes (an Obsidian vault) are indexed, added or removed one at a time. Use when the user runs /memhole:setup, asks to set up or configure memory search, asks for a folder to drop notes into, asks to index or stop indexing a notes folder or vault, or when session start says memhole setup is not done yet.'
version: 1.0.0
---

# Setup

For a Codex CLI footer request, the plugin already supplies the server.
Merge `tui_extensions_statusline = true` under `[features]` and
`status_line_provider = { server = "memhole-footer", tool = "statusline" }`
under `[tui]` in the active Codex config.toml. Preserve unrelated keys.
Restart Codex to see memory status on the right. A footer-only request
needs no indexing changes.

In Codex, call `memory_setup` with no arguments before configuring memory. Its
`workspacePath` comes from trusted hooks or the saved Codex session when available.
If workspace context is missing, bind this chat's absolute working directory with
`memory_setup({workspacePath: ...})` before reading memory. This is a per-session
binding, not an indexing preference; never use the plugin installation directory.
If setup is already done and no preference change was requested, stop once context
is available. MCP workspace roots are also supported.

In Antigravity (agy), the memhole plugin's server is `memhole_memhole` and its tool is
`memory_setup`; ask the open questions together in one message.

Seven answers decide what memhole indexes. The `memory_setup` tool of the memhole MCP server reads
and saves them. In Claude Code its full name is `mcp__plugin_memhole_memhole__memory_setup`.

1. Call `memory_setup` with no arguments. It returns `done`, `agents.found` (agents with sessions on
   this machine), the current answers, and `questions` with the text of every option.
2. Read the answers given with the request (`$ARGUMENTS` in Claude Code). `agents=claude,codex`,
   `tools=none|apps|all`, `secrets=yes|no`, `keep=forever|<days>`, `gpu=auto|on|off`, `gpu-above=<n>`,
   `workspace=yes|no`, `add-folder=<path>` and `remove-folder=<path>` answer those questions, so do not
   ask them. A request that names a notes folder or vault to add or to stop indexing answers the
   folders question too, and one that asks for a folder to drop notes into answers the drop-in question.
3. Ask every question still open in ONE AskUserQuestion call; where that tool does not exist, ask them
   together in one message. Use the option texts from `questions` as the option descriptions.
   - Agents: multiSelect over `agents.found`. When only one agent is found, do not ask; use it.
   - Tool output: `none` (Recommended), `apps`, `all`.
   - Secrets: `no` (Recommended), `yes`.
   - Keep tool output: `forever` (Recommended), `180 days`, `365 days`. Say that deleted output cannot
     come back once its transcript is gone.
   - GPU: `auto` (Recommended), `on`, `off`. Say that the first GPU use downloads llama.cpp and a
     333 MB model. Do not ask about `gpu_above`; change it only when the request names a number
     (`gpu-above=<n>`), and pass it as `gpuAbove`.
   - Drop-in folder (`workspace`): `yes` (Recommended), `no`. Do not ask when `workspace.listed` is
     true, unless `workspace.state` is `missing`: then offer to make it again. When `workspace.state`
     is `holds`, recommend `no` instead and say that `workspace.folder` already holds
     `workspace.items` things, since yes would index them as they are; when it is `blocked`, say it is a
     file or a folder that cannot be read, and recommend `no`.
   - Notes folders: `keep` (Recommended), `add a folder`, `remove a folder`. Show the listed folders
     from `folders`. For add, the user types the folder's full path through Other; for remove, offer
     the listed folders. When the first call returned `folders: null`, the saved value is not a list:
     do not ask, and tell the user to fix `index.folders` in the config file by hand.
4. Call `memory_setup` with `agents`, `tools`, `redactSecrets` (`secrets=yes` is `true`),
   `keepToolDays` (`keep=forever` is `null`), `gpu`, `gpuAbove` (only when the request named it) and
   `workspace` (true or false, only when asked).
   For a folder to add, pass `addFolders` with
   its path as the user typed it; for one to take off, pass `removeFolders`. For `keep`, pass neither.
   Never pass the whole list: every folder not named stays as it is.
5. Tell the user in two lines what is saved. It applies at the next sweep; offer `memory_refresh` to
   apply it now.
6. Say in one line that a line once a week says when new repeats wait, and that `/memhole:repeats` goes
   through them whenever the user wants.
7. Finish with this line in Claude Code, Codex, Antigravity, pi or OpenCode V2.

   Look for mem ✓ in your footer after each reply. When you see it, you're safe to /clear or close the terminal.

When `memory_setup` returns `error`, show it and stop. Without the MCP tool,
`memhole setup --agents claude,codex --tools none --redact-secrets no --keep-tool-days forever --gpu auto --workspace yes` saves
the same answers, and `memhole folders add "<folder>"` or `memhole folders remove "<folder>"` changes one
notes folder. `memhole folders` alone lists them, with how many notes the index holds from each.
