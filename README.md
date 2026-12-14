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

In November, we gave four memory tools the same 120 cases three times. memhole led on
accuracy each time. It tied MemPalace on the LongMemEval-S sample and led on both chat
tests. **memhole also led on correct answers per token in both chat tests.** Across
all three tests combined, deja-vu led per token and per dollar.

| Tool | Correct / 360 | Accuracy | Right all 3 tries | Correct/min | Correct per million tokens | Correct/USD |
|---|---:|---:|---:|---:|---:|---:|
| **memhole** | **302** | **83.89%** | **93/120** | **4.00** | 10.52 | 12.48 |
| MemPalace | 280 | 77.78% | 82/120 | 3.79 | 8.88 | 12.76 |
| deja-vu | 266 | 73.89% | 78/120 | 2.18 | **11.72** | **16.59** |
| agentmemory | 239 | 66.39% | 73/120 | 2.99 | 6.64 | 10.97 |

[Results by test, grading details and data](docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server)

### What happens when you change your mind?

We asked about seven decisions we'd reversed, three times each. **memhole and agentmemory
both got 21/21.** MemPalace and deja-vu each got 18/21.
Across the full coding test memhole answered in 14.3 seconds on average. Claude Code searching
the chat files itself took 144.5 seconds.

[![Coding answers and changed decisions. memhole 80/90 and 21/21, MemPalace 73 and 18, agentmemory 68 and 21, deja-vu 64 and 18. Claude Code got 68 and 14 searching chats, 75 and 21 reading the repo.](docs/assets/decisions.png)](docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server)

### December experiment with two tools

We tested a checker outside the plugin that reviews the agent's draft against the
chats it found. The latest run got **432/450 right with 35.8% fewer reader tokens**
than the archived MemPalace run. That's **66.2% more correct answers per million tokens**.

| System | Correct / 450 | Accuracy | Reader tokens | Correct per million tokens |
|---|---:|---:|---:|---:|
| MemPalace 3.12.0, archived | 405 | 90.00% | 31.33M | 12.93 |
| memhole 1.13, plugin alone | 413 | 91.78% | 20.10M | 20.54 |
| memhole with checker, run 1 | 430 | 95.56% | 20.07M | 21.43 |
| memhole with checker, run 2 | 436 | 96.89% | 19.97M | 21.83 |
| **memhole with checker, run 3** | **432** | **96.00%** | **20.11M** | **21.48** |

These 450 attempts repeat 85 questions. The latest accuracy gap was inconclusive.
Only memhole and MemPalace ran this test.

[All three runs and the score sheet](docs/BENCHMARKS.md#memhole-vs-mempalace) ·
[Plugin results without the checker](docs/BENCHMARKS.md#native-mcp-comparison) ·
[One search on 500 histories](docs/BENCHMARKS.md#whole-messages-on-longmemeval-s)

Everything else is in the [reference](docs/REFERENCE.md) and on [memhole.dev](https://memhole.dev).

## License

Free for people, small companies, schools and charities. A company with 100+ people or $1M+ revenue
needs a paid license: hello@memhole.dev. [Details](LICENSE)

Pull requests are welcome. Just tick the [contributor agreement](.github/CLA.md) box in yours.
