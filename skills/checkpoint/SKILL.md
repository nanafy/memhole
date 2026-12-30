---
name: checkpoint
argument-hint: "[skim | balanced | heavy]"
description: 'Reconstruct a deep, VERIFIED "where we left off" for the current project — the interpreted handoff, as opposed to the raw chronology already beamed in at session start. Use when the user asks to catch up, hand off, or checkpoint the last session — "/checkpoint", "where did we leave off", "catch me up", "what were we doing", "do a deep dive". Accepts a depth arg: /checkpoint skim | balanced | heavy. The SessionStart hook already injected a raw chronological beam + a pointer to a full dump file; this skill turns that raw material into meaning by walking the memory readers, and checks it against reality first.'
when_to_use: 'Reach for this WITHOUT being asked at the start of any session that resumes earlier work: "carry on", "finish what was left", "start where you left off", or a first prompt that names no target. The SessionStart beam is raw chronology, not a verified handoff, so never treat it as one. Walk the memory chain first, then act.'
version: 1.0.0
---

# Checkpoint

## Codex

In Codex, use the current workspace from the environment context. Trusted memhole
SessionStart hooks supply a previous-session chronology and a full dump path; if
they are unavailable, bind the workspace with `memory_setup({workspacePath: ...})`
and reconstruct from project-filtered memory searches. Do not assume that a missing
beam means there is no history. The depth, verification, chronology and output
requirements below apply equally to Codex. Read the user's depth argument directly
instead of relying on Claude's `$ARGUMENTS` variable. The dump path in the actual
hook output takes precedence over the Claude-specific example directory below.

In Antigravity (agy), the memhole plugin's start hook adds a system message that opens with
"memhole, from earlier chats in this folder" and names its dump under `memhole-last-session/`.
Treat it as the beam below.

When lines above the beam say that another agent worked in this project after the last chat, those chats are newer than the dump. Open each with the
`memory_timeline` call its line gives, and count them as part of the last session.

The SessionStart hook already beamed in the **raw chronology** (the user's asks in order) and wrote a full time-ordered dump to the file the beam names (under the OS temp dir, `claude-last-session/<project>.md`). That layer is deliberately dumb and faithful. This skill is the opposite: the *interpreted* handoff — what it all meant, what's actually open, what to do next. Interpretation is where checkpoints go wrong, so the whole skill is about not getting it wrong.

## Depth (arg)

Match the effort to what was asked (`$ARGUMENTS` = `skim` | `balanced` | `heavy`, default `balanced`). The memory chain (`memory_timeline` / `memory_search` → `memory_zoom` / `memory_about`) is the reconstruction spine at **every** level — depth changes **how many searches you run**, not whether you use it. These are **floors, not targets** — one lazy `memory_search` is a failed checkpoint:

- **skim** — **≥2 searches**: the open thread in one `memory_timeline` call + the last few asks (+ git real-state *if* a repo). `memory_zoom` the top hit. Answer in ~3 lines.
- **balanced** — **≥5 searches**: the open thread over time (`memory_timeline` with several queries), a loop-check per next-action, a drift-check per load-bearing number (see Procedure). `memory_zoom` every load-bearing hit; reconcile with git *if* a repo; produce the four-section output.
- **heavy** — **≥8 searches**: balanced + the multi-session reversal walk (`memory_timeline` across sessions, `chat` walk on the main session, batch `memory_zoom` `ids`) + **`memory_about` on EVERY named artifact** (file / `file.ts:line` / ticket / PR the hits surface) + any ledger the chain surfaces. Use when the arc spans sessions or a claim smells reversed (the beam only covers the last one).

If you finish below the floor, you have not checkpointed — keep searching. Each different query of a `memory_timeline` call counts as one search, and it is the fastest way to walk an arc: several angles come back as one dated list. The count is the point: this skill is worthless if it collapses to one query.

## The one rule: verify before you assert

A checkpoint that is confidently wrong is worse than none, because it gets acted on. This has already happened here: a summary said "104 commits riding the PR / built a lever / next: move the PR" — when really 21 commits were unpushed, the lever was built *because the real approach failed*, and "move the PR" repeated a framing a ledger had marked forbidden. Every one of those was a claim asserted without checking.

So: **never state an outcome you have not verified against an artifact.** Not from the beam, not from my own last turn, not from a recalled summary. The raw dump tells you what was *attempted*; you must confirm what *happened*.

**Reconstruct from the conversation record, not the folder.** The memory readers (`memory_timeline` / `memory_search` → `memory_zoom` / `memory_about`) plus the beamed dump ARE the source of truth for what happened. Do **not** browse or `Read` documents in the project folder to infer the last session — that reads a *different object* and cites it confidently, the exact harm above. If verifying a specific claim needs a file's current content, resolve it through `memory_about <identifier>` (which reads the file on the memory rail) — never a blind folder `Read`.

## Procedure

1. **Anchor on today first.** Get the current date from a real source — the injected `currentDate`, else the shell's date command — never from assumption (the model's knowledge cutoff is months stale, so "recent" is a guess without it). Every temporal judgment is then a **delta** against that anchor and each hit's real `ts`:
   - *Recency / staleness:* "last touched 41 days ago", not "recently".
   - *Reversal timelines:* carry the elapsed gap — "18.9% on Jul 2 → 46.7% on Jul 28 (26 days later)" — not just the ordered values.
   - *Loop detection:* a topic re-opened after a long real gap is a stronger circle signal than one re-touched minutes later — judge by the actual delta.

   The beam already stamps `[hh:mm]` and `⏳ Nh later` gaps, and the memory hits carry ISO `ts`; this step just fixes the missing endpoint — *now* — so those become measurable.
2. **Read the raw material fully.** Open the full dump file at the path the beam names — the whole arc, oldest→newest, not just the tail. In a long session the decisive event (a failure, a reversal) is usually in the middle, not the last turn. Don't reconstruct from the last 13 turns of a 600-turn session.
3. **Reconstruct the open thread from the memory chain — the spine.** This is the battery, not one search:
   - **Walk the open thread over time.** Call `memory_timeline` with the project and several short queries, each a different angle. The early lines say how it got here and the late ones say where it stands. They disagree exactly where a decision moved; that gap is the story. Then pass `chat` with a line from the main chat to read what the user typed there.
   - **Zoom by importance, not by rank.** Spend the `memory_zoom` budget on the load-bearing turns — **decisions, failures, reversals, and the points the user pushed back on** — not tool-call narration or my own victory-lap summaries. A snippet is display-truncated and *will* mislead: **never assert an outcome from a snippet** — `memory_zoom` every hit that enters the output for its full untruncated text and neighbouring turns.
   - **Anchor on the session's own `source='memory'` notes first.** A diligent session ends by writing durable memory notes (`project_*_<date>.md`) — its own pre-synthesized conclusions, dated today. `memory_search` surfaces these; they are the highest-value anchor and usually outrank any transcript turn, so `memory_zoom` them first and build the reconstruction around them. (Measured on a real checkpoint: the two end-of-session notes carried the whole arc — the reversal, the open run, the next actions — better than the raw turns.) Their *absence* is itself a signal: no note ⇒ reconstruct harder from transcript hits, and consider writing the note the last session forgot.
   - **Resolve every named artifact** via `memory_about` on any file / `file.ts:127` / ticket / PR the hits name (heavy: *all* of them). Read the states honestly: `sources_unavailable` ≠ absence; `stale` = the claim rotted. A decisions/ledger doc (`VERIFIED-FACTS.md`, an ADR dir) matters **only if the chain surfaces it** — then read it via `memory_about`, and it outranks any prose summary including mine. Do not go hunting the folder for one.
4. **Check real state — git if this is a repo.** If a git repo: `git log @{u}..HEAD` (unpushed — "exists only on disk"), `gh pr view` / `gh pr status` (is the PR actually moving?), `git status`. Reconcile: if the beam or a summary says something was "done" but it's unpushed / the PR is stuck / a file line is `stale`, **reality wins — flag the gap loudly.** **If this is not a repo:** there is no git reality — the reality is the transcript. Verify via the memory chain (step 3) and resolve any specific artifact with `memory_about`. Do **not** substitute a folder-document scan for the missing git.
5. **Hunt for circles, contradictions & facts that changed — the highest-value step.** Sessions waste days re-deriving settled conclusions and reversing numbers; catching that is worth more than any status list. This is the *semantic* detection the auto-beam deliberately does NOT attempt (a regex version produced false churn). Do it here, over real search:
   - **Loops:** for each *next direction* you're about to propose, check its history with `memory_timeline` across the project — was this already concluded, tried, or *disproven*? A topic re-opened after a `⏳ gap` / `### ─── date ───` divider in the dump is a circle in progress — name it.
   - **Facts that changed:** for each number/claim that matters (a recall %, a cost, a verdict), `memory_search` it and read the **actual values across dated hits** — did it move (18.9% → 46.7%)? If so, present the *timeline* with real deltas (step 1), not one value, and flag it as unstable. This works because you (an LLM) can tell which number is which metric — the thing regex could not.
   - **Ledger, if one happens to exist** (`VERIFIED-FACTS.md`, a decisions doc): read it — it outranks any prose. But do not depend on it; `memory_search` is the universal path.
   - Every circle/contradiction/change claim needs a **citation** (date + `path`/id). An *un*cited "you already solved this" or "this flip-flopped" is itself bad steering — the exact harm; don't emit one.

6. **Coverage self-check — before you write a word of output.** Account for the sweep, or you skipped it:
   - Did I hit the depth **floor** (skim ≥2 / balanced ≥5 / heavy ≥8 searches)?
   - Did I walk the open thread over time with `memory_timeline`?
   - Did I check **each** next-action I'm about to propose (loop-check with `memory_timeline` / `memory_search`) and **each** load-bearing number (drift-check)?
   - Did I `memory_zoom` every load-bearing hit (no snippet-only claims), and `memory_about` every named artifact?

   If any answer is no, go back and search — do not write the output yet. This step exists because the failure mode is a single lazy query dressed up as a checkpoint.

## Output

Lead with the conclusion, then four sections, tight:
1. **Real state** — for a git repo: branch, commit, unpushed count, PR status. For a non-repo: the memory-reconstructed state of the open thread. Either way, lead with **"last session was N days ago"** so recency is visible at a glance.
2. **Open loose ends** — what's uncommitted / unpushed / undecided *now* (the buried-lede: built-and-tested-but-never-committed work).
3. **What actually happened** — decisions and the *why*, including failures. If the real result was "X was tried and failed, so Y", say that — don't report Y as a triumph and drop X.
4. **Next actions** — the 1–3 things a fresh session does first.

Then stop; offer to do a next action rather than doing it unprompted. If you could not verify something, say "unverified" next to it — never launder a guess into a fact.

End with a one-line **coverage footer** so the sweep is visible and a lazy run is obvious at a glance: `_searched N queries (timeline+search); loop-checked M next-actions; drift-checked K numbers; zoomed Z hits; resolved A artifacts._` If those numbers are near zero, the checkpoint didn't happen — that's the signal, for you and for me.

> **A Stop hook enforces the floor.** `core/checkpoint-gate.mjs` counts your *actual* `memory_search`
> and `memory_timeline` calls this turn (each unique query in `memory_timeline` counts as one search); if you're under the depth floor it blocks the stop and tells you to keep
> searching (the bar eases each round, then releases). So the footer can't be fudged — do the
> searches for real. If you get blocked, run the missing part of the battery and finish.
