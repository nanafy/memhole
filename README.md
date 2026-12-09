<p align="center">
  <a href="https://memhole.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
      <img alt="memhole. Your coding agents' memory, with receipts. Search for Claude Code, Codex, pi and opencode." src="docs/assets/banner-light.png" width="760">
    </picture>
  </a>
</p>

<h3 align="center">Context that outlives the chat. One memory for every agent, every project and every PC.</h3>

<p align="center">
  <a href="https://github.com/nanafy/memhole/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/nanafy/memhole?style=flat&color=FF8F3F"></a>
  <a href="https://www.npmjs.com/package/memhole"><img alt="npm version" src="https://img.shields.io/npm/v/memhole?color=FF8F3F"></a>
  <a href="#license"><img alt="Free for personal use" src="https://img.shields.io/badge/free-for%20personal%20use-FF8F3F"></a>
</p>

<p align="center">
  Every new chat starts from zero. A long chat forgets its start when it gets compacted. What you told Codex,
  Claude Code never heard.
</p>

<p align="center">
  memhole saves every chat by itself, on your machine, and lets every agent search all of it.
  <br>
  <b>Four memory tools, the same 90 questions on real coding sessions: memhole got 80 right. The next best got 73.</b>
</p>

<p align="center">
  <img alt="Real Claude Code, asked what database we picked for the order store. Without memhole it answers that it couldn't find a database decision and can't see past sessions. With memhole it searches and answers SQLite in WAL mode, decided on 2026-09-04, with the rule not to switch to Postgres without asking first. The footer goes from indexing to saved. Then, asked what we decided about refunds, Claude Code answers from a Codex session of the same day: 30 days, and every refund needs a reason code." src="docs/assets/memhole-in-claude-code.gif" width="880">
</p>

## Set it up

```bash
claude plugin marketplace add nanafy/memhole
claude plugin install memhole@nanafy
```

That's all. The first start takes a few minutes to download its models. Then it indexes every chat
you've already had, and keeps up after each reply. Needs Node 22+.

<details>
<summary>Codex</summary>

```bash
codex plugin marketplace add nanafy/memhole
codex plugin add memhole@nanafy
```

Then open `/hooks` and trust memhole's hooks, so it keeps indexing as you chat.

</details>

## Use it

Just ask your agent, the way you'd ask a teammate. It searches every past chat and answers with the exact words
and the date.

| When | Ask your agent |
|---|---|
| You're back after a week | "Where did we leave off on the checkout page?" |
| The same bug is back | "How did we fix the webhook ECONNRESET last time?" |
| You can't remember why | "Why did we pick SQLite over Postgres?" |
| You decided it in another agent | "What did we settle in Codex about refunds?" |
| A long chat got compacted | "What did we decide earlier in this chat about the cache?" |

The video above is real Claude Code on a demo chat history, first without memhole and then with it. The waits are sped up.

## What you get

- **Context that outlives the chat.** Every chat is saved by itself and stays one search away. When a long
  Claude Code chat gets compacted, memhole hands back the searches the summary dropped, so you keep going on
  a giant project.
- **A new chat that already knows.** Start fresh and ask what you decided last week. It finds it, with the
  date. Each new chat also opens with what you asked last time.
- **Nothing to maintain.** No memory file to write or keep up to date, and no AI model reading your chats to
  take notes. It saves them by itself.
- **Tell one agent, they all know.** Claude Code, Codex, Antigravity, pi and opencode share one memory. Decide
  it in Codex, ask in Claude Code. Any other agent that speaks MCP can search it too. [Agents](docs/REFERENCE.md#features-by-agent)
- **It learns how you work.** It spots what you keep asking across chats and turns it into a skill, a rule or
  a note, so you stop repeating yourself. [Repeats](docs/REFERENCE.md#repeats)
- **Your notes too.** Point it at a notes folder or an Obsidian vault, and your agent searches it beside your
  chats. PDFs get a search of their own.
- **Every PC you own.** Your chats follow you to every machine, through a sync server you run yourself. [Sync](docs/REFERENCE.md#sync-across-machines)
- **It's yours.** The index stays on your machine. No account, no API key. [Privacy](docs/REFERENCE.md#privacy)

## How it works

1. **You work as usual.** As you chat, memhole saves each chat to one index on your machine.
2. **Your agent searches it when it needs to,** by meaning and by exact words, across every chat and every agent.
3. **It answers with the source:** the exact words and the date, so you can check it.

## The scores

Four memory tools, the same questions, the same model. [How we tested](docs/BENCHMARKS.md)

<p align="center">
  <img alt="Right answers in three tests. Real coding sessions: memhole 80, MemPalace 73, agentmemory 68, deja-vu 64, out of 90. 23,867 chats in one index: memhole 56, MemPalace 41, agentmemory 36, deja-vu 43, out of 90. LongMemEval: memhole 166, MemPalace 166, agentmemory 135, deja-vu 159, out of 180" src="docs/assets/scoreboard.png" width="620">
</p>

Everything else is in the [reference](docs/REFERENCE.md) and on [memhole.dev](https://memhole.dev).

## License

Free for people, small companies, schools and charities. A company with 100+ people or $1M+ revenue
needs a paid license: hello@memhole.dev. [Details](LICENSE)

Pull requests are welcome: tick the [contributor agreement](.github/CLA.md) box in yours.
