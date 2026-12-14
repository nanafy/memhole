<p align="center">
  <a href="https://memhole.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
      <img alt="memhole. Your coding agents' memory, with receipts. Search for Claude Code, Codex, pi and opencode." src="docs/assets/banner-light.png" width="760">
    </picture>
  </a>
</p>

<h3 align="center">Your agent knows everything you ever did with it. With receipts. Stop writing handoff notes.</h3>

<p align="center">
  <a href="https://github.com/nanafy/memhole/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/nanafy/memhole?style=flat&color=FF8F3F"></a>
  <a href="https://www.npmjs.com/package/memhole"><img alt="npm version" src="https://img.shields.io/npm/v/memhole?color=FF8F3F"></a>
</p>

<p align="center">
  Every new chat starts from zero. So you end every session writing a handoff note. Long chats get compacted
  and forget how they started. And what you told Codex, Claude Code never heard.
</p>

<p align="center">
  memhole saves every chat on its own, on your machine. Your agent just checks it before it answers.
  Nothing to write. Nothing to keep up.
</p>

<p align="center">
  <a href="#the-scoreboard"><b>99.11% of the evidence found. One search per question.</b></a>
  <br>
  <a href="docs/BENCHMARKS.md#whole-messages-on-longmemeval-s">97.4% answer accuracy on LongMemEval-S</a>
  · <a href="docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server">First of four on all three passes</a>
  · <a href="docs/BENCHMARKS.md#memhole-vs-mempalace">432/450 in our latest experiment</a>
</p>

<p align="center">
  <img alt="Real Claude Code in a new chat, asked: we looked at some library for search ages ago and dropped it, what was it called and why? memhole answers: Trieline, a fuzzy-search library, tried on 2026-09-11 and dropped the same day, because its index was too heavy for one server." src="docs/assets/clips/forgot-the-name.gif" width="600">
</p>

## Set it up

```bash
claude plugin marketplace add nanafy/memhole
claude plugin install memhole@nanafy
```

That's it. The first start takes a few minutes to grab its models. Then it indexes every chat you
already had, and keeps up after every reply. Needs Node 22+.

<details>
<summary>Codex</summary>

```bash
codex plugin marketplace add nanafy/memhole
codex plugin add memhole@nanafy
```

Then open `/hooks` and trust memhole's hooks so it keeps indexing while you chat.

</details>

## See it work

Real Claude Code and Codex on a demo chat history, sped up. Every one is a brand new chat.

**Same bug is back.** It finds the day you hit it, what caused it and how you fixed it.

<img alt="Asked whether we hit the payments webhook ECONNRESET before, it answers: yes, on 2026-09-19, with the cause and the fix." src="docs/assets/clips/same-bug-again.gif" width="600">

**Fixed it in Codex, ask Claude Code.** They all search the same memory.

<img alt="First real Codex: image uploads over 1 MB failed with a 413, client_max_body_size 20m on /uploads fixed it, and Codex writes the commit message. Then a new Claude Code chat asks how we fixed the 413 and answers: you fixed it today in a Codex session, with the same fix." src="docs/assets/clips/fixed-in-codex.gif" width="600">

**Not just code.** Literally anything you ever told your agent.

<img alt="Asked how long the ramen broth cooked last time, it answers: 90 minutes on 22 November, and you said next time 100 minutes." src="docs/assets/clips/not-just-code.gif" width="600">

**New chat picks up where you left off.** Just ask. It already knows.

<img alt="Asked where did we leave off, it recaps the last session and the next steps." src="docs/assets/clips/new-chat-picks-up.gif" width="600">

**It learns your habits.** Ask for the same thing in every chat and it offers to make it a rule.

<img alt="The repeats command lists tests and lint before commit, asked in 11 chats, and offers to save it as a rule." src="docs/assets/clips/learns-your-habits.gif" width="600">

**It saves itself.** After every reply the footer says indexing, then a tick. You don't do anything.

<img alt="The footer of Claude Code changes from mem: indexing to mem with a tick and the time, right after the reply." src="docs/assets/clips/saves-itself.gif" width="600">

## Use it

Just ask your agent like you'd ask a teammate. It searches every past chat and answers with the exact words
and the date.

| When | Ask your agent |
|---|---|
| You're back after a week | "Where did we leave off on the checkout page?" |
| The same bug is back | "How did we fix the webhook ECONNRESET last time?" |
| You can't remember why | "What did we try first, and why did we drop it?" |
| You forgot what it was called | "What was that PDF library we looked at a while back?" |
| You fixed it in another project | "Didn't we fix dropped connections like this in the other repo?" |
| You fixed it in another agent | "How did we fix the 413 in Codex?" |
| A long chat got compacted | "What did we decide earlier in this chat about the cache?" |
| You changed your mind | "What's the latest we decided about the rate limits?" |

## Why not just grep your chats

Your code shows what you built. Why you picked it, and what you tried first and threw out, is in your chats.
Claude Code can grep its own chat files. But grep only finds the exact words you give it.

1. **Finds it without the word.** Ask it the way you remember it. It searches by meaning and by exact words.
2. **Every agent.** Claude Code's chat files only have Claude Code in them. memhole searches Claude Code, Codex,
   Antigravity, pi and opencode together. Fix it in Codex, ask in Claude Code. Anything that speaks MCP can
   search it too. [Agents](docs/REFERENCE.md#features-by-agent)
3. **Skips the noise.** Most of a chat file is tool calls and logs, and grep matches all of that too. memhole
   saves tool output but keeps it out of search unless you turn it on.
4. **Speaks first.** A new chat opens with a timeline of the last one. When a long chat gets compacted, memhole
   hands back the searches the summary dropped.
5. **Notices what you keep asking.** Ask for the same thing in ten chats and it offers to save it as a skill, a
   rule or a note. [Repeats](docs/REFERENCE.md#repeats)

## Also

- **Never stale.** Every answer has its date, and your agent can pull the newest first. Change your mind on
  Tuesday, it goes with Tuesday.
- **Decisions in order.** Ask how a project got where it is and it lays the chats out oldest first, with dates.
- **One file through every chat.** Give it a file, a line, a ticket or a PR. It finds every chat that talked
  about it, next to the git history.

- **Refusals stay out of memory.** Sometimes a model hits a false-positive refusal for no reason. memhole keeps
  that reply and the retry loop around it out of search, zoom and session recaps, so one bad "no" won't poison
  your next chat. [Refusal shield](docs/REFERENCE.md#refusal-shield)
- **Nothing to maintain.** No memory file to write or keep up to date. No AI model reading your chats to take
  notes. It just saves them.
- **Your notes too.** Point it at a notes folder or an Obsidian vault and your agent searches it next to your
  chats. PDFs get their own search.
- **Every PC you own.** Your chats follow you to every machine, through a sync server you run yourself. [Sync](docs/REFERENCE.md#sync-across-machines)
- **It's yours.** The index stays on your machine. No account. No API key. [Privacy](docs/REFERENCE.md#privacy)

## How it works

1. **You just work.** memhole saves every chat to one index on your machine.
2. **Your agent searches it when it needs to.** By meaning and by exact words, across every chat and every agent.
3. **It answers with receipts.** The exact words and the date, so you can check it.

## The scoreboard

**888 of 896 marked messages found.** On LongMemEval-S, memhole 1.13 searched each
question's own history once. Sonnet 5.5 got **487 of 500 answers right**, including
every question about user facts (70/70) and earlier assistant replies (56/56).

[![On all 500 LongMemEval-S histories, memhole 1.13 found 888 of 896 marked messages. Sonnet answered 487 questions correctly, including 70 of 70 user facts and 56 of 56 earlier assistant replies.](docs/assets/one-search.png)](docs/BENCHMARKS.md#whole-messages-on-longmemeval-s)

### First of four on all three passes

We gave four memory tools the same 120 cases three times. memhole got **22 more answers
right than the runner-up** and led on correct answers per minute.

[![Correct answers out of 360. memhole 302 (83.89%), MemPalace 280 (77.78%), deja-vu 266 (73.89%), agentmemory 239 (66.39%). memhole got 93 cases right all three times and averaged 4 correct answers per minute.](docs/assets/accuracy.png)](docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server)

[Compare all four tools on accuracy, consistency, speed, tokens and cost](docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server)

### 15 more correct answers on long histories

Each tool got one search and 20 KiB per reply on the same 60 LongMemEval-M questions.
**memhole got 58 right. MemPalace got 43.** Every question MemPalace answered correctly,
memhole answered correctly too. The paired test gave p = 0.000061.

[![LongMemEval-M sample, memhole 1.12 vs. MemPalace 3.12. Updated facts 10 vs. 6 out of 10. Full messages 89 vs. 59 out of 95. Estimated search result tokens 278k vs. 335k.](docs/assets/long-histories.png)](docs/BENCHMARKS.md#one-search-per-tool-on-short-and-long-histories)

### At least 35% fewer reader tokens in all three runs

With an experimental answer checker, memhole scored **430, 436 and 432 out of 450**.
Each run used about 20 million reader tokens against 31.33 million for the archived
MemPalace run. The chart shows our best run. The 450 attempts repeat 85 questions,
and the latest accuracy gap was inconclusive.

[![Best of three experimental runs. memhole scored 436/450 versus the archived MemPalace score of 405/450, with 69% fewer misses and 36% fewer reader tokens.](docs/assets/head-to-head.png)](docs/BENCHMARKS.md#memhole-vs-mempalace)

[All three runs and the score sheet](docs/BENCHMARKS.md#memhole-vs-mempalace) ·
[Plugin results without the checker](docs/BENCHMARKS.md#native-mcp-comparison) ·
[One search on 500 histories](docs/BENCHMARKS.md#whole-messages-on-longmemeval-s)

Everything else is in the [reference](docs/REFERENCE.md) and on [memhole.dev](https://memhole.dev).

## License

Free for people, small companies, schools and charities. A company with 100+ people or $1M+ revenue
needs a paid license: hello@memhole.dev. [Details](LICENSE)

Pull requests are welcome. Just tick the [contributor agreement](.github/CLA.md) box in yours.
