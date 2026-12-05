---
name: repeats
description: 'Sort what the person keeps asking across chats, and save the real repeats as a skill, a rule or a note. Use when the user runs /memhole:repeats, or asks what they keep repeating, keep asking for or keep correcting.'
version: 1.0.0
---

# Repeats

memhole groups the messages the person typed by meaning. A group is one ask that came back in three
or more chats. Most groups are steering phrases ("continue", "check it again") and are worth
nothing. A few name a task, a correction or a question that keeps coming back, and those are worth
saving, so the person stops typing them. No score tells the two apart. You do, by reading.

Nothing is saved without the person's yes to the exact text and the exact path.

## Review the inbox

Use this flow when the person asks to review their repeats or invokes the repeats skill. The
inbox is shared with the Claude Code pane. It offers
unanswered repeats from at least ten chats with an ask in the last thirty days. Use the broader
list below when the person asks to review older or less frequent repeats.

1. Call `memory_repeats` with `inbox: true`. Show the drafts already waiting, with Unsure drafts
   grouped under **Unsure**. Use the numeric group IDs throughout the review.
2. Sort the new candidates. Read each candidate's evidence with `memory_repeats` using
   `inbox: true` and its `ids`. Compare it with the skills and rules already in use. A correction
   or standing request the person could stop typing becomes a rule, a task the person starts becomes
   a skill, and a question with an answer becomes
   a note. When the fit is doubtful, draft the closest kind and flag it Unsure. When the evidence
   cannot support a draft, show the repeat under Unsure with Dismiss.
3. Stage each draft with `memory_repeats_mark` using `verdict: "draft"`, the group `id`, and
   `draft: {kind, name, text, unsure}`. Use `workflow`, `rule`, or `note` for kind and a short
   hyphenated name. A workflow's text starts with YAML frontmatter containing that `name` and
   a `description`. If a name is taken, use a distinct name. Reload the inbox if a repeat was
   answered elsewhere. Present the name, kind, and what it does.
4. **Why** shows the chat and ask counts and representative asks from the inbox evidence.
   **View** retrieves the exact staged text using `memory_repeats` with `inbox: true` and `draft_id`.
5. **Save** presents the exact text and destination for approval, following `/memhole:save` for
   the current agent's paths. After writing the approved file, call `memory_repeats_mark` with
   `inbox: true`, `verdict: "saved"`, the `id`, and the absolute `target`. For an offered fix,
   review the exact change to the existing file with the person before writing it.
6. **Dismiss** records `"dismissed"` with `inbox: true` and the group `id`. For a fix, this keeps
   the current file. **Undo** clears a dismissal with `"clear"` and `inbox: true`, then reloads
   the inbox. A repeat with no answer stays available for the next review.

## The inbox in a browser

When the person asks to see the inbox in a browser, or for the pane outside agy, start `memhole pane` in
the background (it runs until stopped). It opens the inbox in the default browser, with Save, View, No,
Why and the saved files, and a Save lands in this agent's folders. In agy the plugin shows the same page
beside the chat.

## Broader review

### 1. Read the list

Call `memory_repeats` until a page ends with "End of the list". If the tool is not in your tool
list, load it first (ToolSearch in Claude Code). Each line is one group: its id, the chats and days
it spans, and the message it formed around. A group that has a verdict is left out, except a saved
one that was asked again, which shows `saved <date>, N ask(s) since`. A line marked
`offered <date>` already has a draft in the inbox, so leave it out of the broader review.

## 2. Read the rules and skills that exist

Read the places `/memhole:save` step 2 names; its Codex section names the ones Codex loads. A group
they already cover is no new proposal.

## 3. Read the candidates in full

Choose up to 20 groups that name a task or a thing, and skip the steering phrases. Call
`memory_repeats` with their ids and read every member. A group's first line can hide that the group
mixes two asks.

## 4. Sort each group you read

Pick the kind by what the saved file will do, never by how the ask sounds: "walk me through it step
by step" sounds like a correction, and it is a task the person starts. Ask these in order and take
the first yes:

- **Hook:** must it happen at a fixed moment, such as before a commit or after an edit, whether the
  agent remembers or not? It becomes a hook.
- **Rule:** if the agent already did this every time, would the person stop typing it? It becomes
  a rule.
- **Workflow:** would the person still type it, to start the job? It becomes a skill.
- **Question:** is it a fact the person looks up, with an answer worth keeping? It becomes a note.
- **Already covered:** a rule or a skill exists for it. Name it, the date it was written and the
  asks since that date. If the asks did not fall, say "this rule does not stop it" and propose a
  change to that rule. A line marked `saved <date>, N ask(s) since` is this case for a file saved
  from this list.

## 5. Propose

Show at most 14 proposals, one line each: the group id, the kind, the question from step 4 that
said yes, the ask in the person's own words, and the number of chats. A wrong kind then shows
before the person says yes. Mark a group "unsure" when you have not read enough of its chats to
answer the question. Ask which to keep.

## 6. Act on each answer

- **Yes:** follow `/memhole:save` from its step 2, with the group's members as the evidence. Its
  last step calls `memory_repeats_mark` with the group id, `saved` and the file's absolute path.
- **A clear no:** call `memory_repeats_mark` with the group id and `dismissed`.
- **No answer:** no mark, so the group is on the list again next time.

## 7. Close the sort

When the person has answered and wants no more from this list, call `memory_repeats_mark` with
`seen` and no id. It marks every group that has no verdict, so the list shows only what is new from
then on. Then call it with `clear` for each proposal that got no answer. Skip this step when the
person wants to go on with the same list later.

memhole keeps the verdicts in `repeats.json` in its data folder. After each one it rewrites
`~/.claude/rules/repeats.md`, which Claude Code loads in every session: one line per saved repeat,
with its file and the asks since it was saved. That file is memhole's, so change the saved files
and leave it alone.
