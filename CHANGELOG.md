# Changelog

What changed in each release of memhole (mem before 1.7.0), newest first. Each release tag publishes
its section here as the GitHub release notes.

## 1.29.0 (2026-12-30)

1.27.0 to 1.28.2 were never published, so their changes are listed here too.

**After the update, reload every open window** (`/reload-plugins` in Claude Code, or close it and open it again). While one with an older version stays open, the two versions read all of your chats again after each other. Existing messages keep their embeddings. The first full index run may take longer while memhole learns their folders and indexes newly discovered messages.

- **A search finds the right message far more often, in a fraction of the time.** It used to weigh single messages. Now it weighs what you asked together with everything said until your next message, and the chat around it. On 676 questions about other people's chats the first hit was right 579 times, up from 178, and the first 8 hits held the answer 651 times, up from 520. On an index of 800,000 messages a search takes about 0.2 seconds, down from 0.95. (#701, #703, #704, #705, #706)
- **Back up the index into a folder your cloud drive syncs.** `memhole backup to <folder>` writes the index and your settings there, and each later run writes only what changed. From then on memhole backs up there by itself after it has indexed, at most once an hour, `memhole backup` alone does it now, and `memhole backup off` stops it. By itself it never starts a backup in a folder that has none, so a missing drive gets no first backup by mistake. On an index of 2.5 million rows (5.3 GB) the first backup was about 2 GB and took five minutes. While a backup fails, the footer says `mem: backup failed`. (#719)
- **Encrypt it with a key file.** Add `--encrypt` to the first backup: `memhole backup to <folder> --encrypt`. A folder is encrypted or it is not, so a plain backup you already made stays plain, and the encrypted one goes into another folder. `--encrypt` seals every file but a short readme before it reaches the folder. Keep a copy of the key file somewhere else, such as a phone: it opens the backup on a new machine, and without it nobody can, memhole included. (#719)
- **The backup keeps 7 days of history.** The newest backup of each of the last 7 days stays in the folder, so a wrong removal or a bad update can be taken back. `memhole restore from <folder> --at 2026-12-29` restores that day's index, and `--at list` names the days. Text you remove with `memhole rm` or a forget can therefore stay in the backups for 7 days, and longer while no newer backups take their place. The removal says so while automatic backup is on. The newest two backups stay as before, and `--at` selects a day's newest whole one. (#719)
- **Restore the index on a new machine.** `memhole restore from <folder>` builds the index again, with your hide and private rules, in about three minutes for that backup. It never replaces an index that has messages. `memhole restore finish --without-files` then lets indexing start again. The agents' chat files are not in the backup: the index holds the text of every message. (#719)
- **A private folder now covers everything inside it.** Chats started in a worktree or a subfolder of a private folder used to show up in a normal search, so you had to mark that folder too. memhole only kept a short name for each folder, and it now keeps the real path. Claude Code and Codex record when a chat changes its folder, so what you write after moving into a private one is hidden too. Other agents may record only a session's folders. Mark the whole chat private if it moves between public and private folders. (#717)
- **A folder next to a private one is found again.** `life/sub` and `life-sub` have the same short name, so making one private hid both. They are told apart where memhole knows the path. Where it does not, both stay hidden. (#717)
- **Synced messages carry only the project name.** On another machine memhole cannot see that a chat moved into a private folder. Mark such a chat private itself to hide it everywhere. (#717)
- **A locked chat list no longer costs an Antigravity chat its project name.** memhole keeps the messages it has and tries again on a later run. (#716)
- **A wrong value among the private folders or the renamed projects is skipped.** It could stop a search before. If `config.json` itself cannot be read, a search still shows nothing. (#717)
- **A hit is now a chat.** It shows what was asked, the messages nearest your question and how it ended, in order and with dates. The best one is shown nearly whole, in a reply about as long as before. Claude Sonnet answered 86% of 240 coding questions right from one search, up from 67%. If you read the output of `memhole --json`: ranked chat searches now return `exchanges` with `turns`. Whole-message searches, searches sorted by date, tool output, PDFs and searches before sentence indexing finishes still return single messages with `text`. (#707, #708, #710)
- **Whole messages come with their answers.** `depth: "whole"` used to bring mostly what you said, though the answer is as often in a reply. Now it takes both in turns, unless you ask about yourself, and long replies no longer crowd out what you said: it keeps a third of the room, unless the best reply alone needs more. On the same coding questions it went from 47% right to 85%. (#709, #713)
- **Ask your whole question.** On 106 questions the plain question found 47% of the right messages, and the keywords agents wrote for it found 35%. The search tool now tells agents to ask it as you would say it. (#708)
- **Forgetting a chat now also reaches the answers of a whole-message search.** Another chat that had read a forgotten message through `depth: "whole"` kept its text. (#707, #709)
- **Claude Code's list of lost search hits comes at once after a compaction.** On an index of 800,000 messages it read every row first, which took from 4 to 46 seconds. An update that reads your notes again is faster too: each note took a second or more, and now a fraction of a millisecond. (#711)
- **Keeping your chats indexed takes far less work.** After a reply memhole now reads only that chat, where it used to check every chat you have. On an index of 800,000 messages with 12,000 chat files, a run with nothing new went from about 15 seconds to half a second. Every file is still checked every ten minutes while you work, when your last chat closes, and at once when you refresh or forget something.
- **What you type while Claude is still working is now found.** Claude Code stores those messages in another place, and memhole never read them. In one history of 2,375 chats there were 3,340. The first index run after the update reads your Claude Code chats once more to add them, and they can be deleted like any other message. (#230)
- **Your answers in Claude Code's question boxes are now found.** So are the words you type when you refuse a step. Claude Code stores both as the output of a tool, which a normal search leaves out. In one history there were 593 answered boxes. Each is now a message of yours, under the question it answers. (#286)
- **The plans you approved in Claude Code are now found.** A plan went into the output of a tool too, and almost never into a message, so a normal search missed it. In one history there were 462. A plan you turned down stays in the tool output. (#288)
- **A search that names a day finds what was said around it.** Ask "what did we decide on September 22" and what was said around that day counts for more, or around a whole month if you name one. On 265 test questions that name a date, the first 8 results held the right message 92% of the time, up from 54%. (#284, #704)
- **Search now works in Chinese, Japanese, Korean, Thai and other scripts without spaces.** The keyword search took a whole run of such characters for one word, so it missed any word inside it. On 100 questions about Chinese coding chats, the first 8 results held the right message 98 times, up from 46, and on 100 about everyday chats every time, up from 82. The first index run after the update stores those passages again. (#120)
- **A search uses less than half the processor time.** The threads of the search models used to spin while they waited for work, and now they sleep, which halved it. A search of your chats also runs one model now, where it ran two. (#283, #704)
- **PDFs in your notes folders are read faster.** The PDF reader moved to pdf.js 6.5. On 28 test files the results were the same as before, in about 60% of the time on a busy PC. The next sweep reads your notes and PDFs once more, and embeds nothing again whose text is the same.
- **A message is no longer lost when it holds one rare invisible character.** Text pasted from some web pages and PDFs holds a line separator (U+2028). memhole read such a message as two broken lines and left it out of the index, and `memhole rm` could cut that line in two in your chat file. The next sweep finds the messages it missed. A chat you had memhole forget a part of stays as it is. (#696)
- **The pi and Antigravity add-ons ask for only the chat that changed.** After each reply they had memhole check every chat you have. Run `memhole hooks add pi` or `memhole hooks add antigravity` once more to get this. (#282)
- **A new Claude Code chat now knows when you went on in another agent.** It opens with your last Claude Code chat, so work done after it in Codex, Antigravity, pi, opencode or Hermes in the same folder was missed. Now a line names those chats, with the call that opens each. A chat with nothing to show, such as one where you only ran a slash command, no longer hides the one before it. (#285)
- **npm installs the exact packages memhole was tested with.** Until now it could pick a newer version of three of them by itself. (#686)

## 1.26.4 (2026-12-24)

- **No more window popping up on Windows when a Claude Code session ends.** It showed the indexing progress, and was left over from debugging. Indexing goes on in the background as before, and the `mem ✓` in your next chat says when it was done. To watch it, run `memhole config sweepWindow on`, or set `MEMHOLE_SWEEP_WINDOW=1`. Thanks `@deanrather`, whose idea and first version this is! (nanafy/memhole#16)

## 1.26.3 (2026-12-24)

- **The hooks no longer time out on a busy PC.** Before each prompt, Claude Code ran two memhole hooks that first read and checked all 308 files of the installed runtime, which on a loaded machine could pass their 10 second limit. The hooks that need no package now run from the plugin's own copy, about 0.08 seconds instead of 0.46, and the check runs in the background worker that uses those files. Codex's hook checks only when it starts a program. (#683)
- **The memory server starts with one check instead of three.** (#683)

## 1.26.2 (2026-12-24)

- **memhole from npm no longer sends usage data to Microsoft on Linux and macOS.** memhole itself sends none, but its package let npm pick any 4.x of its model library, and 4.3 brings an engine (onnxruntime 1.30.0) that reports usage by default. A search started it. The reports describe the computer (system, processor, memory), the model and its runs, with an ID made for that computer. None of their fields is for the text of a chat or a search. memhole now names the exact version it is tested with, whose engine has no such code. (#681, #682)
- **How to tell, and how to update.** On Linux or macOS you were affected if `npm ls -g @huggingface/transformers` shows 4.3 or later. Run `npm i -g memhole@latest`. A copy inside a project needs `npm i memhole@latest` there, and with npx it is `npx memhole@latest`. If you still have `@nanafy/memhole` or `@nanafy/memsearch`, run `npm uninstall -g @nanafy/memhole @nanafy/memsearch` first. Then restart your coding agents, so no old tool server keeps running. The Claude Code and Codex plugins install a fixed version and were not affected. The Windows engine has no uploader.
- **What it left behind.** Two files, `deviceid` and `onnxruntime.db`, in `~/.cache/Microsoft/DeveloperTools/.onnxruntime` on Linux (or the same folder under `$XDG_CACHE_HOME`), and in `~/Library/Application Support/Microsoft/DeveloperTools/.onnxruntime` on macOS. You can delete both. Another program that uses onnxruntime may make them again.

## 1.26.1 (2026-12-24)

- **A chat with no window no longer waits for the index.** `claude -p`, and a subagent that another program runs, took their next message only 7 to 20 seconds after a reply, once the index was up to date. They now go on at once, and the index follows. (#676)
- **A search waits at most 5 seconds for a pending sweep.** With several Claude Code sessions open, `memory_search` and `memory_timeline` could wait minutes behind other sessions' sweeps in the shared queue. They now give an unfinished sweep 5 seconds, then read the index as it is while the sweep finishes in the background. Thanks `@brianfryer`! (nanafy/memhole#15, closes nanafy/memhole#14)

## 1.26.0 (2026-12-24)

- **Chats of Switchboard's subagents carry a name.** When Switchboard runs one coding agent as a subagent of another, search, `memory_timeline` and `memory_zoom` now say which subagent a turn is from and which chat started it. `memory_timeline` with a `chat` lists every subagent of that chat. What a subagent was asked no longer counts as something you typed, `memory_repeats` included, and the note on your last chat skips such chats. It needs a Switchboard that writes `chats.jsonl`, and chats started before that stay as they were. (#674)
- **A Codex chat that goes on after Codex archived it stays one chat.** Its file moves to another folder then, and memhole used to show the rest as a second chat. (#674)
- **Start chats without the note on the last one.** `memhole config recap off`, or `MEMHOLE_RECAP=off` for a program that starts many chats, leaves that note out in Claude Code, Codex and Antigravity. The note is new each time, so without it such chats share more of the provider's cache. (#673)

## 1.25.1 (2026-12-23)

- **The context bar fills by the full window again.** Claude Code and Antigravity now report context use as a share of their auto-compact window, so 552k of 1M drew as 92% full. The bar divides the two numbers it shows, so that is now 55%. (#671)
- **A thin line in the context bar shows where the chat compacts by itself.** In Claude Code and Antigravity it follows your auto-compact window, and it is left out when that window is the full one. In Codex it sits at the default, 90% of the model's window. (#671)

## 1.25.0 (2026-12-23)

- **A search on a project now finds the chats started inside its worktrees.** A chat started in a worktree or a folder such as `.out` is stored under a name of its own, so a search on the project skipped it without saying so. `memory_search`, `memory_timeline` and `memory_about` now include those folders, and never those of a private project. A subfolder with a plain name is still a project of its own. (#668)

## 1.24.0 (2026-12-23)

- **Isolated Hermes profiles by default.** Each Hermes profile now keeps its own memhole index and config under `<hermes_home>/memhole-data` (`hermesProfileOnly` on, `index.agents` defaulting to `["hermes"]`, `MEMHOLE_DB` pinned) while sharing downloaded models via `MEMHOLE_CACHE_DIR` (`cacheDir`) with locked atomic GPU runtime unpacks. Profile owners can opt in to a shared index across profiles and other coding agents during `hermes memory setup`. Cloning resets the clone to a clean isolated store, renaming checks prior ownership, and Hermes forgets carry across upgrades and mode switches. (#661, #663, #664)
- **Human approval before deleting or widening Hermes memory.** The Hermes plugin now registers a `pre_tool_call` hook that asks Hermes's approval gate (with a per-action hashed `rule_key`) before `memory_forget` deletes or `memory_setup` / `memory_config` changes settings, while previews and read-only calls stay automatic. (#662)
- **Minimal subprocess environment and version gate for Hermes.** The Hermes plugin checks `memhole --version >= 1.24.0` before launching `mcp` or `index` and passes only an explicit allowlist of non-secret variables so Hermes provider keys and bot tokens never reach `memhole`. (#662)

## 1.23.0 (2026-12-22)

- **Sentence-level search for large histories.** memhole now stores one 96-byte bit vector per sentence and searches those instead of 1,800-character blocks. On a 246,738-message index, default searches return 30 hits instead of 20 (raising evidence recall from 49.2% to 61.0%), shrink the search index in RAM from 972 MB to 268 MB, and trim short-answer replies from 20,325 to 14,449 characters by showing the sentences nearest your question. Existing indexes fill sentences in the background over upcoming sweeps with no reindex needed. (#648, #649, #650)
- **Faster GPU batching for short texts.** Short-text indexing on an RTX 5070 Ti goes from 177 to 825 sentences per second by spreading smaller batches across more server slots. (#649)
- **Fixed broken plugin README links and missing Hermes entries.** The Codex plugin and npm README now rewrite relative image and doc links to full GitHub URLs so dark-theme and phone images load everywhere. Package manifests, the refusal shield, and sync docs now list all six agents including Hermes. (#653, #654)
- **Rebuilt the README with sharp SVG recordings and new benchmark runs.** Replaced the multi-megabyte GIFs with small SVG clips of real terminal sessions, added the 246,738-message archive animation and 1.23 gains charts, and published the 23,867-chat archive comparison against MemPalace. (#651, #655, #656, #657, #658, #659)

## 1.22.1 (2026-12-21)

- **A smaller plugin icon.** It is 44 KB instead of 172 KB at the same 1024 px, so it fits the 50 KB limit of the community Codex plugin list.

## 1.22.0 (2026-12-19)

- **Forget a chat in all six agents.** Ask Claude Code, Antigravity, Codex or Hermes to use `memory_forget`. The pi and opencode V1 add-ons provide `memhole_forget`. Update the add-ons with `memhole hooks sync` and restart the agent. The preview shows what will go. After confirmation the chat leaves search immediately, and memhole stops storing its turns. (#639, #640, #641)
- **Start a new chat after a whole-chat forget.** The hooks block later prompts in forgotten chats. Trust the updated hooks in Codex with `/hooks`. The Codex hook also stops recording tool calls. (#642, #643)
- **Keep the rest of a chat.** Ask to forget one topic or the last few minutes. Outside Claude Code you can select visible indexed parts. The agent keeps its own copy and the chat stays open. A fork keeps messages it already shared. (#644)
- **Choose whether Codex should delete its copy.** For a standalone thread with hooks, the preview can offer deletion after close. Only an explicit choice requests it. Codex can refuse a busy thread or a parent that a fork still needs. Hermes, pi and opencode keep their own copies. (#645)

## 1.21.1 (2026-12-18)

- **The Hermes plugin works in Hermes's own CLI.** Hermes runs `hermes -z`, its TUI and ACP through a local gateway, and 1.21.0 took that for a messaging gateway and offered no tools. The plugin now goes by the chat's platform, so Telegram and other gateway chats still get none. (#637)

## 1.21.0 (2026-12-18)

- **Hermes Agent support.** memhole reads Hermes's chats from its SQLite `state.db`, the root's and every profile's, and leaves out rewound turns. (#629)
- **A Hermes memory provider plugin.** `hermes plugins install nanafy/memhole/integrations/hermes` gives Hermes every memhole tool but `memory_forget`, through memhole's own tool server, with private mode kept per Hermes chat, and indexes after every reply. It needs no API key and sends no turn text anywhere. (#630, #632)
- Inside a Hermes profile (`hermes -p work`), indexing still reads the root and every other profile. (#630)
- A Hermes chat marked private stays private when Hermes compresses it, branches it or hands part of it to a subagent, each of which starts a new session id, and marking a whole chat private after a compression hides the turns before it too. Tool calls from Hermes name their session, so memhole keeps private mode per Hermes chat, read from Hermes's own lineage so it holds after a restart. (#631, #633)

## 1.20.1 (2026-12-18)

- **Plugin directory & security hygiene.** Added `SECURITY.md`, `.codexignore`, Dependabot config, complete `.codex-plugin/plugin.json` metadata (`homepage` and `interface`), pinned third-party GitHub Actions to commit SHAs, included `SECURITY.md` and `LICENSE` in the packaged plugin folders, and cleaned up test fixture variable names that triggered automated secret scanners.

## 1.20.0 (2026-12-17)

- **One shared memory status across all five harnesses.** Claude Code, Codex, Antigravity, pi, and OpenCode V2 now read the same formatting and status rules from `core/mem-status.mjs` and `core/mem-status-live.mjs` (`mem ✓ HH:MM`, `mem: indexing`, `mem: pending`, `mem: installing`, `mem: index failed`), with race-safe burst watching after each turn. (#610, #614)
- **Live memory footer for pi and OpenCode V2.** `memhole hooks add pi` now shows live theme-colored memory status in pi's built-in footer (`ctx.ui.setStatus`), and `memhole hooks add opencode` installs a reactive Solid footer plugin (`memhole-footer/`) for OpenCode V2 (`v2.6+` and `cli-rs`) while keeping OpenCode V1 working untouched. Run `memhole hooks sync` to upgrade existing installs. (#611)
- **Safer multi-file add-on management.** `addAddon`, `syncAddons`, and `removeAddon` now reject symlinked add-on directories or aliased sibling files before writing or deleting, and clean up orphaned `memhole-footer/` directories even if `memhole.js` was removed by hand. (#611, #614)

## 1.19.0 (2026-12-17)

- **One shared memory-first reminder across all five harnesses.** Claude Code, Codex, Antigravity, pi and OpenCode all pull the same memory-first reminder from `core/use-first.mjs`. The pi add-on injects it through `before_agent_start` (`systemPromptOptions.sections`) without breaking prompt caching, and the OpenCode add-on ships a dual V1 (`server()`) + V2 (`setup()`) default export. (#602, #606)
- **Sync installed add-ons with one command.** `memhole hooks sync` updates installed `pi`, `opencode`, and `antigravity` add-ons atomically in place from the current package without touching custom files beside them, re-enabling a removed status line, or rewriting unchanged files (`--json` supported; exits `1` on partial failure). (#607)
- **Tool instructions fixed and fit inside Claude Code's upfront cap.** `memory_search`'s description is now 3,079 characters (under Claude Code's 4,096-character limit), with the tool router, `source='tool'` / `source='document'` lanes, and boilerplate rules in the first 2,048 characters; stale pre-`memory_timeline` instructions in MCP descriptions, session recaps, checkpoint skill, and docs were updated. (#605)
- **Includes the refusal shield fix from the unpublished 1.18.0 build.** Real answers that quote an error message stay searchable, and `npm run migrate:refusal -- --restore <ids> --apply` restores previously hidden turns. (#601)

## 1.18.0 (2026-12-16)

- **The refusal shield keeps real answers.** An answer that only quotes an error message stays in search.
  `npm run migrate:refusal -- --restore <ids> --apply` brings back turns hidden before. (#601)

## 1.17.0 (2026-12-16)

- **See how a decision changed in one call.** `memory_timeline` runs up to eight short searches and lists the matching
  turns by date. It can also list only what you typed in one chat. `memory_zoom` opens up to ten hits at once. (#598)
- The list of hits shown after a compaction no longer brings back private or deleted words. (#598)
- A long search always shows its hits. Claude Code cut replies over 50,000 characters, which could hide every hit. (#599)
- A search with an end date says where it stopped, and the advice in each deep reply is about a quarter as long. (#599)
- **Relicensed to Apache-2.0.** Free for personal and commercial use under the Apache License 2.0, with the CLA requirement removed.
- Codex and Claude Code can check a draft against dated user messages with `memory_rerank`.
  It flags unsupported dates, competing counts and dropped names, and can find a missed goal.
  The agent reviews the evidence. No extra model or reindex is required.

## 1.16.2 (2026-12-14)

- Includes the shared memory label in the Docker build. This release ships the changes from the unpublished 1.16.1 build. (#591)
- Claude Code, Codex and Antigravity share footer formatting. Antigravity now distinguishes a queued request from a running index worker. (#590)

## 1.16.0 (2026-12-14)

- **Codex CLI footer.** The plugin now includes an optional status line with context and account limits on the left and live memory indexing status on the right. See the [setup instructions](https://github.com/nanafy/memhole/blob/master/docs/REFERENCE.md#codex-footer). (#589)

## 1.15.0 (2026-12-14)

- **Refusal shield across every agent.** False-positive model refusals (API safeguard errors, synthetic Claude refusal events, soft policy/copyright/dual-use refusals scored locally with a 4-axis refusal cone, and short retry loops within five minutes) are archived as `kind = 'refusal'` instead of indexed, keeping them out of search, `memory_zoom` and session-start recaps across Claude Code, Codex, Antigravity, pi and opencode. Raw text stays in `docs` reversibly, and `npm run migrate:refusal` cleans existing indexes (dry-run by default; `-- --apply` to apply). (#586)
- **README and reference docs** updated with the refusal shield feature.

## 1.14.0 (2026-12-14)

- **Antigravity CLI (agy) now shows a live indexing status tick.** `memhole hooks add antigravity` installs a right-aligned status line (`mem ✓ HH:MM`, `mem: indexing`, or `mem: index failed`) stacked below agy's default bar without touching any custom status line you already have, and waits briefly at turn end so fast sweeps flip straight to `mem ✓ HH:MM`. (#582)
- **No more full re-scans when running both the npm CLI and the Claude Code or Codex plugin on the same machine.** Reader fingerprints now ignore code comments, so the public package and the plugin bundles share the same file skip-stamps. (#581)

## 1.13.0 (2026-12-14)

- Whole-message search now checks user messages that matched by meaning even when they missed the top 32. It uses the same local search and the same 20 KiB reply limit. (#578)
- Set `k` to keep only the requested ranked matches plus nearby context. Your existing index works as is. (#578)

## 1.12.0 (2026-12-13)

- Ask for whole chat messages with nearby context using `memhole --whole` or `memory_search` with `depth: "whole"`. The existing index works as is. (#577)
- A deep search now shows later messages on the same topic so you can check whether a decision changed. (#575, #576)

## 1.11.0 (2026-12-05)

- **memhole works in Antigravity CLI (agy).** It reads agy chats, and `memhole hooks add antigravity` gives agy a plugin: the search tools, the last chat in that folder as each chat starts, and indexing after every reply. (#515, #516)
- **agy gets memhole's skills, `@mem` references and the reminder to search memory first.** (#517, #518)
- **Forget works in agy.** It removes a whole chat, along with the title, first message and id that agy keeps in its own files. (#520, #522, #525)
- **After agy shortens a long chat, the next reply gets back the memhole searches the summary dropped.** (#526)
- **A repeat saved from agy lands in agy's own skill and rule folders.** (#529)
- **agy has a repeats side pane.** It holds the drafts to save as a skill or a rule, and the skills and rules in use. In terminal agy, `memhole pane --agent antigravity` opens it in a browser. (#530, #532)
- **The repeats inbox opens in a browser from Claude Code too.** Run `memhole pane`, or ask Claude to show the inbox in a browser. It opens in your default browser, and a Save lands in Claude Code's folders. (#539)
- **memhole has a new icon.** (#513)

## 1.10.1 (2026-12-03)

- **Delete one topic and keep the chat.** Ask Claude to forget everything about a topic in the chat you are in. It lists what it found, deletes those parts after your yes, and you go on in the same chat. (#509)
- **"Forget the last 15 minutes" works the same way.** It counts from when you ask, and the chat no longer locks. (#510)
- **A deleted message takes its copies with it.** Claude Code keeps the same text in other places, such as its list of typed prompts and the saved file of a large output. `memhole rm` now clears those too, and the live memory of a chat that is still open. (#507, #511)
- **The text leaves a chat's file when the chat closes.** Before, it could stay until another chat started. (#506)
- **Deleted text stays out of a new chat.** The summary at the start of a chat and the notes after a compaction no longer repeat it. (#508)
- **A delete no longer makes private messages public.** Removing the message that marked a chat private showed the rest of it in normal searches, so `memhole rm` now keeps that mark. (#505)
- **Private reading mode ends with the chat.** It stayed on after `/clear`, so the new chat could read private messages. (#510)
- **A deleted message's number is never used again,** so an old list can no longer delete the wrong message. (#506)

## 1.10.0 (2026-12-03)

- **memhole's source is public.** It is free for personal use, charities, schools, public research and government, and for a company under 100 people and $1M a year. A larger company needs a paid licence: email hello@memhole.dev. These terms hold from 1.10.0 on, whatever an older section below says. (#468)
- **It installs from the public repo `nanafy/memhole` and from npm as `memhole`.** A machine that has the
  `@nanafy/memhole` command runs `npm uninstall -g @nanafy/memhole @nanafy/memsearch`, then
  `npm i -g memhole`. The sync server's image is public too, as `ghcr.io/nanafy/memhole-server`.
- **memhole is in the official MCP Registry** as `io.github.nanafy/memhole`, so an MCP client that reads
  the registry can list it and install it from npm. (#392)
- **Forget just the last few minutes of a chat.** Ask Claude to forget the last 10 minutes and only that part goes, from search at once and from the chat's file after you close it. The rest of the chat stays and can be resumed. (#488, #489, #490)
- **A forgotten chat stops there.** Claude's turn ends right after the forget, and later prompts in that chat are refused until you type `/clear`. After a forget of only the last minutes, the chat opens again once the sweep has cut it. (#489, #490, #493)
- **A forget takes the copies with it.** Later messages in other chats and Claude's own memory notes that repeat twelve words or more of the forgotten text go too, and so do the search answers that showed it. Claude first tells you how many would go. With sync on, the other machines delete them as well. (#491, #492)
- **An open chat drops its copies too.** In Claude Code, a chat that still holds a forgotten copy in memory blanks it once it is idle, which shows as a compaction you did not type. (#494, #495, #498, #499)
- **`memhole rm` works on a chat that still runs.** The turn leaves search at once, and its text leaves the chat's file after the chat closes. Before, it refused. (#477)
- **Text you delete from now on no longer stays in the index file's unused space.** (#478)

## 1.9.13 (2026-11-26)

- **Another program on the indexing port no longer gets flooded.** When something that is not memhole's embed server answers on its port (8090 by default, such as a debug proxy or a chat server), indexing asks it once, logs one line naming the address and what it answered, and goes on on the CPU. Before, it asked again before every batch, tried to start its own server on the taken port, and blamed llama-server. Set `embedUrl` to a free port to index on the GPU again. (#466)

## 1.9.12 (2026-11-25)

1.9.11 was withdrawn before it reached npm: its `memory_forget` could never find the chat that called it.

- **A chat can be forgotten for good.** Ask Claude to forget the chat you are in, and the `memory_forget` tool hides it within a few seconds from every search, private mode included, and memhole stores nothing more from it. Codex is not supported yet. (#459, #463)
- **Once the forgotten chat closes, the next sweep deletes it.** Its transcript, the folder beside it and its rows in the index go in one job, and the removed text is overwritten in the index file. A fork or a resume of the chat keeps the turns it shares, so nothing another chat holds is lost. With sync on, the forget stays on this machine. (#460)
- **Everything else Claude Code keeps for that chat goes too.** Its lines in your prompt history, pasted texts no other prompt uses, its file backups, debug log, task and hook files, its plan file, its temp folder and the session-start summary of its project. (#461)

## 1.9.10 (2026-11-22)

- **Old repeats you still ask now reach the inbox.** Every repeat has the same bar: ten chats, and an ask in the last thirty days. Before, a repeat that was already over ten chats on the day you installed never showed. (#449)
- **No can be undone.** After No, an Undo row above the drafts brings the repeat back. (#449, #450)
- **Repeats show as cards that wrap.** Each card stacks the name, the kind and what the file does, so a narrow pane no longer cuts off the ask. Why opens how often it was asked, in your own words. (#451)
- **A repeat the AI is unsure of still gets a draft.** It waits under Unsure with the closest kind and a written file, so you can judge it. Before, it was a gray row with no name or description. Only a repeat with nothing to write stays a plain row. (#452)
- **Codex shares the same repeats inbox.** In Codex, `/memhole:repeats` shows the same drafts, Unsure list and answers as the Claude Code pane, with Why, View, Save, Dismiss and Undo in chat. Codex writes the drafts when you open the inbox, and a reminder comes at most once a week after indexing. (#453)

## 1.9.9 (2026-11-17)

- **`/memhole repeats` is the one way in, and it reads like an inbox.** One pane holds three lists: Drafts, the repeats you have not answered; In use, the skills, rules and notes the agent reads; and Stash, the saved files you switched off. Every row shows, and the pane scrolls. `/memhole saved` now only names the new command. (#446, #447)
- **Drafts arrive already sorted.** When the weekly check finds a new repeat, the AI picks its kind and writes the file at once, and the result is kept, so nothing is sorted twice. Each draft has Save, View and No. A repeat with nothing worth saving is dismissed by itself. (#446)
- **A repeat becomes a draft at ten chats.** It used to take four, which still came too often. (#447)
- **The buttons say On and Off.** Off moves a file to the Stash, and On brings it back. (#446, #447)

## 1.9.8 (2026-11-16)

- **New repeats wait as drafts in `/memhole saved`.** An ask that reached a fourth chat now shows in the pane as "not sorted", with two buttons: Sort hands the list to `/memhole:repeats`, and No dismisses that one ask. The saved files show first and the drafts a few seconds later. A draft that waits no longer stops the weekly check. (#444)
- **`/memhole:repeats` picks the kind by what the saved file will do.** It asks in order: must it happen at a fixed moment (a hook), would you stop typing it if the agent always did it (a rule), would you still type it to start the job (a skill), is it a fact you look up (a note). Each proposal shows the question that said yes. `/memhole:save` can draft a hook. (#443)

## 1.9.7 (2026-11-16)

- **New repeats are announced once a week, and nothing pops up.** The band above the prompt that drafted a file after your messages is gone. Once a week at most, one line says how many asks reached a fourth chat, such as `mem: 2 new repeats, run /memhole:repeats to sort them`. `/memhole:repeats` does the sorting when you ask. (#440)
- **Saved skills, rules and notes can be switched off without deleting them.** `/memhole saved` has a Disable button on each row that moves the file where the agent does not read it, lists it last, and gives it an Enable button. `memhole saved disable <file>` and `memhole saved enable <file>` do the same in a terminal. (#441)

## 1.9.6 (2026-11-16)

- **The pane command is now `/memhole`.** `/memhole saved` lists what you saved and the repeats that wait, and `/memhole <words>` searches. `/mem` still works until 2.0.0. (#437)
- **New terminal commands for repeats offers.** `memhole repeats due` says whether a check is owed and lists the new repeats an offer can pick from, `memhole repeats draft` keeps a draft for one of them, and `memhole repeats` now prints how many offers you saved and dismissed. The band above the prompt does not use them yet. (#436)


## 1.9.5 (2026-11-15)

- **Repeats are offered far less often, and only when they are new.** Before, any old repeat you asked once more after the install was offered, so the band came back again and again with things you had already seen. Now an ask is offered only when it reaches its fourth chat after the install. What you had asked in four chats before the install is left to `/memhole:repeats`. (#432)
- **Save, View and No above the prompt respond at once.** Each click used to wait about four seconds while memhole regrouped every message you have typed. Now the offer leaves the band at the click and the answer takes a fraction of a second. If the answer is refused, the offer comes back with a message that says why. (#433)
- **View on a fix for a saved rule shows the new text.** Before, it opened the rule as saved. (#433)

## 1.9.4 (2026-11-15)

- **memhole no longer breaks in every open session when one session starts on another Node.** The Claude plugin used to install its packages inside its own folder, and a session on a different Node version reinstalled them while other sessions were using them, which left all of them without their tools. The plugin is now a sealed folder that installs into a separate copy for each Node version and never changes a copy another session runs from. (#426, #428, #429, #430)
- **A session on a Node that is not first on your PATH now gets working tools.** The install built the database module for the other Node, so every attempt failed. (#428)

## 1.9.3 (2026-11-14)

- **New repeats are offered from the day you install, with no sort first.** Before, no offer appeared until you had run `/memhole:repeats` once. Now each repeat you type after the install waits above the prompt by itself, and `/memhole:repeats` goes through the ones from before. (#419, #421)
- **A saved rule that does not stop the ask gets a fix offered.** When you keep asking for something a rule saved from a repeat should cover, memhole drafts a new text for that rule and offers it with Save, View and No. (#423)

## 1.9.2 (2026-11-13)

- **Indexing no longer stops for good after a badly timed crash.** A run killed while it took the index lock left an empty lock file, and every later run refused until the file was deleted by hand. That file now clears itself after 10 seconds. (#415)
- **Codex hooks on Windows no longer wait on the background indexing worker.** The worker starts without holding the hook's output open, a slow lookup keeps the references already found, and regular hooks get 20 seconds. A machine without PowerShell still starts the worker. (#414)
- **The README lists which features each agent gets**, and what has been tested on each. (#414)

## 1.9.1 (2026-11-12)

- Codex uses a compact immutable plugin and a verified external runtime, avoiding hook timeouts caused by scanning installed dependencies. Runtime installation and repair leave the approved bundle unchanged. (#409, #410)

## 1.9.0 (2026-11-11)

- **Repeats replace recall.** memhole groups the messages you typed by meaning. Ask for the same thing in
  three chats and it drafts a skill, a rule or a note for it. Run `/memhole:repeats` once to sort what you
  have already repeated; after that, on Claude Code 2.1.287 or newer, each new repeat waits above the
  prompt with Save, View and No. Nothing is saved until you click Save. (#393-#398)
- **`/mem saved` and `memhole saved` list every saved skill, rule and note** with Open, Edit and Remove,
  and say whether a file saved from a repeat stopped the ask. (#399, #400)
- **The old recall is gone:** the `recall` setting, the déjà vu line and Codex's recall. The first index
  run after the update deletes its log, `recall.jsonl` in the data folder. (#401, #403-#405)
- **Every index job waits in one queue**, so two agents never index at once, and `memory_refresh` waits
  for the run it asked for. A crashed run no longer leaves the index locked. (#384-#388)
- **Read tools answer with less noise.** Search, zoom and about drop fields nobody reads. (#371)
- **Codex hooks answer as soon as their input arrives**, so they no longer run out of Codex's time limit,
  and the 80% checkpoint warning is gone. (#402)

## 1.8.0 (2026-11-01)

- **An update now re-reads only the chats whose reader changed.** The update that brings this re-reads every chat once. (#359-#364)
- **pi and opencode now index and sync after every reply**, as Claude Code and Codex do. Run `memhole hooks add pi`
  or `memhole hooks add opencode` once, then restart that agent. `memhole hooks` shows which are on, and
  `memhole hooks remove pi` takes one away. (#355, #356)
- **`memhole index`** indexes new chats in the background, syncs when this machine is logged in, and returns at once. (#355)
- **`memhole sync status` says whether this machine is up to date** with the other machines. (#354)

## 1.7.0 (2026-10-31)

1.6.0 and 1.5.6 were never published, so their changes are listed here too.

- **mem is now memhole: the plugin, its skills, its tools, its settings, the package and the image.**
  The `memsearch` command, the old setting names and the `~/.memory-search` folder keep working until
  2.0.0. Your index, settings, sync and notes folders stay where they are. Each machine runs the commands
  below once. (#346, #347, #348)
- **Claude Code:** run `claude plugin marketplace update nanafy`, then `claude plugin install memhole@nanafy`,
  and restart. The skills are `/memhole:setup` and so on, and the tools are `mcp__plugin_memhole_memhole__*`.
  If a settings file, an agent, a command or a skill still names a tool the old way, the next session start
  says which file and line to change. (#347)
- **Codex:** run `codex plugin marketplace upgrade`, then `codex plugin remove mem@nanafy`, then
  `codex plugin add memhole@nanafy`, in that order, because adding memhole first leaves both running. Then
  open `/hooks` and trust memhole's hooks again, because Codex keeps that trust under the plugin's name.
  The tools are `mcp__memhole__*`. (#347)
- **The command:** the package is `@nanafy/memhole`. Run `npm uninstall -g @nanafy/memsearch`, then
  `npm i -g @nanafy/memhole`. npm has no rename, and it refuses the new package while the old one holds the
  same command names. `memsearch` still runs memhole, after one line that names the new command. (#348)
- **Settings** take a `MEMHOLE_` prefix, such as `MEMHOLE_HOME` and `MEMHOLE_DB`. The old names are still
  read, and a run that reads one names the new one. A new machine keeps its files in `~/.memhole`, and a machine that
  already has `~/.memory-search` keeps using it. (#346)
- **Docker:** the image is `ghcr.io/nanafy/memhole`. The compose service and volume keep their names, so the
  accounts and vaults carry over. (#348)
- The first index after the update reads every chat file again once, because a reader's code changed. The
  index comes out the same. In Claude Code, the first start copies its dependencies from the old `mem`
  folder instead of downloading them again. (#347, #349)

- **memhole works in pi, opencode and any other agent that takes an MCP server.** `memhole mcp`, from
  the npm package, gives that agent the same search tools the plugin gives Claude Code and Codex. In pi,
  run `pi mcp add memhole --exposure direct -- memhole mcp`. In opencode, put
  `{ "mcp": { "memhole": { "type": "local", "command": ["memhole", "mcp"] } } }` in `opencode.json`.
  Every start indexes in the background and downloads the models if they are missing, as the plugin
  does. (#333, #334, #335)
- **pi and opencode chats are indexed** beside Claude Code and Codex. If you picked agents in setup
  before, add them with `memhole setup --agents claude,codex,pi,opencode`. (#336, #337)
- A search on a new machine, before its first index has finished, says so. Before, it answered with no
  hits, which read as "never discussed". A deep search marks its hits as partial until then. (#339)
- Two programs that open a new index at the same moment, such as `memhole mcp` and the first sweep, no
  longer crash or leave a half-made index. (#332)
- A path in `config.json` that starts with `~`, such as `"~/indexes/memory.db"`, now means your home
  folder. Before, the index went into a folder named `~` inside whatever folder the program started
  in. (#340)
- The footer no longer says `mem: index failed` when another indexing run is already working. It keeps
  saying `mem: indexing` and tries again 30 seconds later. (#323)

## 1.5.5 (2026-10-29)

- **You can see recall fire.** When recall sends an earlier chat with your prompt, a row in rainbow colors
  above the prompt names it, such as `✨ déjà vu! 6 weeks ago: "how did we fix the login loop"`,
  until you type the next prompt. `/clear` takes it down. (#320)
- The pop-up at 80% context that suggested `/mem:checkpoint` is gone. The summary already keeps the memory
  hits, so it only interrupted. (#320)
- The command's help and messages, the plugin manifests and the skills say memhole. The plugin id, the
  package, the data folder and the environment variables keep their names, so nothing needs to migrate. (#318)

## 1.5.4 (2026-10-29)

- **Short commands no longer crash as they exit.** Now and then a command aborted after its work was done,
  with `Napi::Error` on macOS and Linux and exit code 0xC0000409 on Windows. The search model now loads only
  when a search needs it, so `memhole sync`, `sync login`, `sync serve --backup` and every other command that
  never searches no longer load it, and neither does the recall hook after each turn. A cold search from the
  shell takes about 0.1 s longer. (#313)

## 1.5.3 (2026-10-29)

- **Big jobs use the GPU by themselves.** With `index.gpu` on `auto`, any one job of more than
  `index.gpuAbove` passages starts the GPU: new chats in a sweep, stored tool output, a sync pull or the
  Codex reply repair. The default is 3000, and `memhole setup --gpu-above N` changes it. Before, only a
  first index or a sync pull of more than 5,000 rows did, so a large Codex repair ran on the CPU. (#310)
- Every job that can start the GPU stops its embed server when it ends, and on Ctrl-C: `memhole sync`,
  `npm run ingest`, the Codex repair and the re-embed, as the background sweep already did. (#310)
- The Codex repair embeds 200 replies at a time and prints how far it got. (#310)

## 1.5.2 (2026-10-29)

- **The command is now called `memhole`.** The package installs it beside `memsearch`, which keeps working
  for now. The site, the README and the docs use the new name. The plugin is still `mem`, and
  `memhole --help` still prints `memsearch`. (#307)
- A Claude Code chat marked private stays private when the search server restarts. (#304)
- `memory_private` says in its end reply that a mark on a whole chat stays after the private stretch ends. (#301)
- `memory_refresh` reports whether the sweep is done, busy, failed or still pending, and no longer promises
  fresh results from a pass that has not finished. (#303)
- `memory_about` prefers a file named by its exact path in the repository over files with the same name
  elsewhere. (#300)
- `memory_rerank` results stay stored but are no longer embedded as tool output, with connected-app search or
  with all-tool search. (#299)
- Loading the cached tokenizer no longer makes a request to the network, which stalled a first search. (#305)
- Codex hooks stay inside Codex's time limit: retries and index work share one deadline, and ordinary prompts
  and Stop no longer wait on the index worker. (#306)

## 1.5.1 (2026-10-28)

- **Run the sync server with Docker.** `deploy/compose.yaml` runs the image `ghcr.io/nanafy/memsearch:1.5.1`
  behind Caddy, which gets the HTTPS certificate by itself, and `docker compose up -d` starts it. The
  server answers `GET /health` for the image's health check, and keeps an idle connection open for
  130 s, longer than a proxy holds one, so a push through Caddy no longer meets a closed connection.
  docs/REFERENCE.md, "Run the server with Docker". (#297)
- Codex replies are searchable again: Codex tags them with an unknown kind, and earlier versions stored
  them as harness text. A Codex tool with its own namespace is stored as `namespace__tool`. (#291)
- The next sweep repairs what earlier versions stored: old Codex replies get their search passages, and the
  copy of a namespaced tool call under its old joined name goes. It takes a one-time backup first,
  `memory.db.pre-codex-rows.bak` beside the index. (#294)
- A private stretch in Codex now starts at the message before `memory_private start` even when Codex's
  folder is reached through a link or a short name. (#291)
- With its hooks trusted, Codex indexes a chat while it runs, starts a session with the last one's
  handoff, keeps the memory hits a compaction would drop, and offers `/mem:search`. The checkpoint, save,
  setup and private skills work in Codex too; docs/CODEX-PARITY.md lists what Codex can and cannot do. (#295, #293)
- A sweep stops only the GPU embedding server it started, so a sweep of a second index no longer stops the
  server another index is using. (#295)

## 1.5.0 (2026-10-27)

- **Sync your machines through one server.** Run `memsearch sync serve` on a machine you trust,
  `memsearch sync add-user <name>` for an account token, and `memsearch sync login <server>` on each
  machine. Every sweep then sends what's new and pulls what the other machines sent, so a chat from one
  machine turns up in a search on the others, marked with the machine it came from. Each machine keeps a
  full copy, searches it locally, and embeds what it pulls with its own model, on the GPU when a lot
  arrives at once. (#225-#236, #242, #243, #253, #256)
- Deletes, hides and private marks reach every machine. `memsearch rm` on one machine takes the turn out
  of every machine's index and session files. A server takes 200 deletes a day from one machine, and
  `memsearch sync --account-token` sends the rest. When two machines mark one turn opposite ways, the
  newest mark wins on every machine, whatever order the marks arrive in. Marks are dated on the server's
  clock, so a machine whose clock is set wrong still dates its marks right. (#244, #246, #248, #251, #260, #262)
- Chats, prompt history and Claude's memory notes travel. Notes folders and tool output stay on each
  machine unless you turn on `syncNotes` or `syncTools`. The server can read what it holds, so run it
  somewhere you trust and put HTTPS in front of it before another machine connects.
- `memsearch sync status` and the `sync` section of `memory_stats` show where it stands: the machines,
  the last sync, what waits to be sent, and what is still to embed. (#242, #254)
- `memsearch rm` also empties the other copies of a tool's output that Claude Code keeps beside the
  result, such as an MCP tool's structured output, and refuses while part of the session folder can't
  be read. (#251, #252)
- On Windows, saving the settings, the sync token or a downloaded file waits while a virus scanner or the
  search indexer holds the file for a moment, instead of failing. (#263)
- The first sweep after updating reads every session file again, to store each turn's id for `rm` and
  sync. It adds no rows.
- **The license is now the Prosperity Public License 3.0.0.** Personal use stays free, and so does use by
  charities, schools, research and government. A company gets a 30-day trial, one for all its staff;
  after that, using mem for a business needs a commercial license. (#222, #239)

## 1.4.16 (2026-10-26)

- **PDFs in your notes folders are searchable now.** Every `.pdf` in a listed folder or in `~/mem` gets
  read, statements and contracts included. PDFs live in a search lane of their own, so a normal search
  returns exactly what it did before; `--source document` (or `source: "document"`) searches them.
  (#214, #215, #216)
- Some PDFs are skipped and named in the sweep log: over 50 MB or 200 pages, more than 256 KB of text,
  scans with no text, password-locked files, and files that aren't readable PDFs. A PDF that pushes the
  reader past its memory or CPU ceiling is given up on. A skipped or given-up PDF isn't read again until
  it changes.
- Japanese and Chinese PDFs whose fonts aren't embedded read correctly, Arabic and Hebrew come out in
  reading order, and words split by a hyphen at the end of a line are joined back up.
- A long indexing pass saves as it goes, every 200 passages, so stopping it keeps what it finished. It
  also runs at the lowest CPU priority. (#213)
- Indexing PDFs on a CPU is slow: a PDF passage costs about five times a chat passage, roughly 23 minutes
  per 100 typical datasheets, once. The first pass after updating reads every file again and stores
  nothing new from chats.

## 1.4.15 (2026-10-26)

- **Search your own notes beside your chats.** `memsearch folders add "<folder>"` adds a folder,
  `memsearch folders remove "<folder>"` takes one off, and `memsearch folders` lists them with how many
  notes each holds. Claude's setup can do the same. (#206, #207, #208, #209)
- **A drop-in folder, `~/mem`.** Setup offers to make it, and anything you put in it is searched. (#210)
- `.md`, `.markdown` and `.txt` notes are read, including text saved as UTF-16. A folder listed inside
  another keeps its own label. Files over 256 KB and package folders are left out. (#211)
- Every source goes through one table of readers, and a folder or link a pass can't read is skipped
  instead of stopping the pass. (#201, #202, #205)
- The reading tools are marked read-only for clients that check. (#203)
