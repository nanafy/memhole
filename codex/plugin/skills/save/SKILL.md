---
name: save
argument-hint: "[workflow | rule | hook | note]"
description: 'Save a task that keeps coming back as a skill, a correction that keeps coming back as a standing rule, a step that must happen at a fixed moment as a hook, or a question that keeps coming back as a note, built from what memhole found in earlier chats. Use after the person says yes to a proposal from /memhole:repeats, when they run /memhole:save, or when they ask to turn something they keep repeating into a skill, workflow, rule, hook or note.'
version: 1.0.0
---

# Save

## Codex

In Codex, follow the same evidence, deduplication, draft and review steps below,
using these paths instead of the Claude paths:

- Personal skills: `~/.agents/skills/<name>/SKILL.md`; repository skills:
  `./.agents/skills/<name>/SKILL.md`. Also inspect skills already listed in this chat.
- Personal standing instructions: `~/.codex/AGENTS.md`; repository instructions:
  `./AGENTS.md` or the applicable nested `AGENTS.md`. Preserve existing content.
  Do not create a Claude rules directory or use Codex's command-approval `.rules`
  files for natural-language instructions.
- Validate that the skill has parseable YAML frontmatter with a matching name and
  a useful description.
- For a hook, read Codex's own hook documentation before you draft one, and use
  its paths in place of `~/.claude/settings.json`.
- Use `memory_zoom` with the numeric ID from a repeats group or a search result. An
  `@mem:` label in evidence is a reference, not an assumption that Codex expands it.

Writing requires the user's authorization. A request to save specific text at a
specific path already supplies it; otherwise present the complete draft and path
for approval before writing. Codex files created by this skill are not plugin files
and survive plugin upgrades.

## Antigravity

In Antigravity (agy), follow the same steps with the places agy loads
(antigravity.google/docs/skills and docs/rules):

- Personal skills: `~/.gemini/config/skills/<name>/SKILL.md`; repository skills:
  `./.agents/skills/<name>/SKILL.md`. Never write into `~/.gemini/config/plugins/memhole/`:
  `memhole hooks add antigravity` replaces that folder.
- Personal standing instructions: `~/.gemini/config/AGENTS.md`, or one file in
  `~/.gemini/config/rules/<name>.md` with `trigger: always_on` in its frontmatter; repository
  instructions: `./AGENTS.md` or `./.agents/rules/<name>.md`. Preserve existing content.
- For a hook, read antigravity.google/docs/hooks before you draft one; agy hooks return JSON on
  standard output.

The evidence is a repeats group or a search. A repeats group is one ask the person typed in three
or more chats; `memory_repeats` with its id lists every time, with the ids to zoom. This skill turns
what worked there into a file the agent finds by itself next time: a skill for a task the person
starts, a rule for a correction, a hook for something that must happen at a fixed moment, a note
for a question. Nothing is written until the person says yes to the exact text and the exact path.

The argument says which one to make. With none, take it from the proposal the person accepted.

## 1. Read what happened before

- For a repeats group, call `memory_repeats` with its id and read every member. Zoom the members
  whose chats show how it went with `memory_zoom`.
- For a workflow, find the steps that ended in a result the person accepted, in order, and what
  they corrected on the way.
- For a rule, find the correction in the person's own words, and what it fixed.
- For a note, find the answer the person accepted, and what it rested on.
- With no group named in this chat, search memory for the task, the correction or the question
  first. If memory has nothing on it, say so, and build the draft from the person's own words.

## 2. Look for one that already exists

Claude Code loads skills and rules from fixed places. Read their names and descriptions, and grep
them for the key words of the task or the rule:

- Skills: `~/.claude/skills/*/SKILL.md`, this repository's `.claude/skills/*/SKILL.md`, and the
  skills listed in this session.
- Rules: `~/.claude/CLAUDE.md`, `~/.claude/rules/*.md`, `./CLAUDE.md`, `./.claude/CLAUDE.md`,
  `./.claude/rules/*.md` and `./CLAUDE.local.md`.

If one already covers it, draft an edit to that file instead of a new one. A plugin's skill cannot
be edited; draft a personal skill that adds only what it lacks.

## 3. Draft it

**A workflow becomes a skill.**
- Put it in `~/.claude/skills/<name>/SKILL.md` when it applies in every project, or in this
  repository's `.claude/skills/<name>/SKILL.md` when it only makes sense here.
- Frontmatter: `name` in lowercase words joined by hyphens, the same as its folder, and a
  `description` that says what it does and when to use it, in the person's own words. Quote a value
  that holds ": ".
- Body: numbered steps, one action each, about 25 lines at most. End each step that came from an
  earlier chat with its date and `@mem:<id>`, so the next reader can check where it came from.

**A correction becomes a rule.**
- If `~/.claude/rules/` exists, or `~/.claude/CLAUDE.md` points to a rules folder, add it to the
  file for that topic there, or a new file named for the topic. Otherwise add a short section to
  `~/.claude/CLAUDE.md`. A rule that only matters in this repository goes in `./CLAUDE.md` or
  `./.claude/rules/`.
- Write the rule in one or two sentences, then a `Why:` line with the dates it came up.
- Check it with the question: if the agent already did this every time, would the person stop
  typing it? If they would still type it to start a job, it is a skill. If it must happen at a
  fixed moment, it is a hook.

**A fixed moment becomes a hook.**
- A hook runs at a fixed moment, such as before every commit or after every edit, whether the agent
  remembers or not. A rule only asks the agent to remember.
- Draft the hook entry for `~/.claude/settings.json` (Claude Code's `update-config` skill knows the
  format) and the script it runs, in `~/.claude/hooks/`. Show both.
- `memhole saved` does not list hooks, so say where the entry is and how to remove it.

**A question becomes a note.**
- Put it in `~/mem/<topic>.md`. memhole indexes that folder for every agent, so the next search
  finds the answer. If the folder is missing, say that `memhole setup --workspace yes` makes it,
  and ask before running it.
- Write the question in the person's own words, then the answer, then the dates it was asked.

When the evidence is a repeats group, also write the line
`From repeats group <lead id>, <n> asks in <m> chats, <first> to <last>` in the file.

## 4. Show it and ask

Show the path and the full text, or the change for an edit. Ask once: "Save this to <path>?" Write
only after a clear yes. On anything else, write nothing and say so.

## 5. After saving

- For a skill, read the file back. Its frontmatter must parse as YAML, its `name` must match its
  folder, and its `description` must say when to use it. `claude plugin validate` passes a skills
  folder whose frontmatter does not parse, so it is no check here.
- When the evidence was a repeats group, call `memory_repeats_mark` with the group's id, `saved`
  and the file's absolute path, so the list stops showing the group.
- Say in one line where it went and how to undo it: delete the folder or file, or remove the lines.
