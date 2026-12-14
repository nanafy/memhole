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
  <a href="https://glama.ai/mcp/servers/nanafy/memhole"><img alt="memhole MCP server on Glama" src="https://glama.ai/mcp/servers/nanafy/memhole/badges/score.svg"></a>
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
  <b>memhole ranked #1 of four tools on our real coding sessions test. 80 correct answers in 90 runs. Next best got 73.</b>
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

- **Nothing to maintain.** No memory file to write or keep up to date. No AI model reading your chats to take
  notes. It just saves them.
- **Your notes too.** Point it at a notes folder or an Obsidian vault and your agent searches it next to your
  chats. PDFs get their own search.
- **Every PC you own.** Your chats follow you to every machine, through a sync server you run yourself. [Sync](docs/REFERENCE.md#sync-across-machines)
- **It's yours.** The index stays on your machine. No account. No API key. [Privacy](docs/REFERENCE.md#privacy)
- **Look before you install.** memhole's [Glama page](https://glama.ai/mcp/servers/nanafy/memhole) lists its tools
  and its quality score.

## How it works

1. **You just work.** memhole saves every chat to one index on your machine.
2. **Your agent searches it when it needs to.** By meaning and by exact words, across every chat and every agent.
3. **It answers with receipts.** The exact words and the date, so you can check it.

## The scores

We asked 30 questions three times per tool on each of two chat tests. memhole scored highest
on both. The leads over the runners-up were within statistical uncertainty.
[Scores, costs and limits](docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server)

**Try whole messages in 1.12.** Run `memhole --whole "what did you recommend for backups?"`
or ask your agent to use `memory_search` with `depth: "whole"`.
[See the 500-question test](docs/BENCHMARKS.md#whole-messages-on-longmemeval-s).

<p align="center">
  <img alt="The receipts. Speed: 14 s an answer, against 145 s for Claude Code searching the same chats on its own, 10 times faster. Cost: $0.068 an answer against $0.104, 35% cheaper. The biggest index, 23,867 chats: memhole 56, deja-vu 43, MemPalace 41, agentmemory 36, out of 90, 30% more right answers than the next best. Recall at scale, 3 of 3 big tests won: 23,867 chats 56 against 43, LongMemEval-M 172 against 164, real coding chats 80 against 73" src="docs/assets/scoreboard.png" width="620">
</p>

Everything else is in the [reference](docs/REFERENCE.md) and on [memhole.dev](https://memhole.dev).

## License

Free for people, small companies, schools and charities. A company with 100+ people or $1M+ revenue
needs a paid license: hello@memhole.dev. [Details](LICENSE)

Pull requests are welcome. Just tick the [contributor agreement](.github/CLA.md) box in yours.
