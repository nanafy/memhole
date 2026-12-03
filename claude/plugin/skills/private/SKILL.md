---
name: private
argument-hint: "[chat | start | end]"
description: 'Mark this chat, or a stretch of it, private in memhole. A private turn stays in the index and on disk, but search, zoom and about show it only in a private session. Use when the user runs /memhole:private, or says this is private, off the record, or not for other eyes.'
version: 1.0.0
---

# Private

In Codex, trusted hooks or the saved session usually supply workspace context.
If unavailable, first bind this chat's absolute workspace using
`memory_setup({workspacePath: "<current workspace>"})`. Explicit Codex privacy calls
are journaled even when code mode hides the nested call in the rollout.

Call the `memory_private` tool of the memhole MCP server once, with the action in
the user's request (`$ARGUMENTS` in Claude Code). With no argument, the action is `chat`.

| Action | What it marks |
|---|---|
| `chat` | the whole session, before and after this call |
| `start` | from the user message before this call, until an `end` |
| `end` | closes the open span; later turns show again |

The call itself is the marker. memhole reads it from the stored session, so nothing else needs to be
written. Nothing is deleted.

After the call, answer in one line, for example `This chat is private.` Do not repeat the private
subject in that line.

To read private turns later, search from a private session: `memhole --private`, or a session that
runs in a folder marked with `memhole private <folder>`.
