<p align="center">
  <a href="https://memhole.dev">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
      <img alt="memhole. Your coding agents' memory, with receipts. Search for Claude Code, Codex, pi and opencode." src="docs/assets/banner-light.png" width="760">
    </picture>
  </a>
</p>

<h2 align="center">Stop writing handoff notes.</h2>

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-nanafy-memhole-042e6c19/badge.svg)](https://www.tensorblock.co/mcp/servers/github-nanafy-memhole-042e6c19)

<p align="center">
  <a href="https://github.com/nanafy/memhole/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/nanafy/memhole?style=flat&color=FF8F3F"></a>
  <a href="https://www.npmjs.com/package/memhole"><img alt="npm version" src="https://img.shields.io/npm/v/memhole?color=FF8F3F"></a>
</p>

<p align="center">
  If you switch from Claude Code to Codex, or open a new chat the next day, your agent starts from scratch. You end up re-explaining what you tried, why it failed, and what to run next.
</p>

<p align="center">
  memhole indexes your chats locally as the original conversations, not LLM-written summaries. When a summary drops the reason you ruled something out, your agent can pull up the exact chat with the date and what you actually said.
</p>

<p align="center">
  <a href="#the-scoreboard"><b>99.11% evidence recall on LongMemEval-S (487/500 right in one search).</b></a>
  <br>
  <a href="docs/BENCHMARKS.md#native-mcp-comparison">35.8% fewer reader tokens than MemPalace in native MCP · Built solo, runs locally</a>
</p>

<p align="center">
  <img alt="Real Claude Code in a new chat, asked: we looked at some library for search ages ago and dropped it, what was it called and why? memhole answers: Trieline, a fuzzy-search library, tried on 2026-09-11 and dropped the same day, because its index was too heavy for one server." src="docs/assets/clips/forgot-the-name.gif" width="600">
</p>

## Set it up

```bash
claude plugin marketplace add nanafy/memhole
claude plugin install memhole@nanafy
```

The first start takes a few minutes while it downloads the local models. After that, it indexes all the chats you already have and keeps up after every reply. You need Node 22 or newer.

<details>
<summary>Codex</summary>

```bash
codex plugin marketplace add nanafy/memhole
codex plugin add memhole@nanafy
```

Open `/hooks` after installing and trust memhole's hooks so it keeps indexing while you chat.

</details>

<details>
<summary>Antigravity CLI (agy)</summary>

```bash
npm i -g memhole
memhole hooks add antigravity
```

Restart `agy` after running this. It installs the MCP server, hooks, status line, and bundled skills. If `agy` asks you to review the sidecar, run `/plugin enable` once. You can also allow `mcp(memhole_memhole/*)` in `settings.json` so it doesn't ask before each tool call.

</details>

<details>
<summary>pi</summary>

```bash
npm i -g memhole
pi mcp add memhole --exposure direct -- memhole mcp
memhole hooks add pi
```

Restart `pi` or run `/reload` so it indexes after every reply.

</details>

<details>
<summary>opencode</summary>

```bash
npm i -g memhole
memhole hooks add opencode
```

Add this to your `opencode.json` and restart opencode:

```json
{ "mcp": { "memhole": { "type": "local", "command": ["memhole", "mcp"] } } }
```

</details>

<details>
<summary>Cursor, Claude Desktop, and other MCP clients</summary>

```bash
npm i -g memhole
```

Add `memhole mcp` to your client's MCP config:

```json
{
  "mcpServers": {
    "memhole": { "command": "memhole", "args": ["mcp"] }
  }
}
```

It indexes on startup and searches the same local database as your other agents. Cursor and other generic MCP clients use this standard config and haven't had a dedicated acceptance test here.

</details>

On Linux x64, use `ONNXRUNTIME_NODE_INSTALL=skip npm i -g memhole` for the global npm install. See [Features by agent](docs/REFERENCE.md#features-by-agent) for what each client supports and what has been tested.

## Try this in a fresh chat

> Pick up where we left off. Check the branch against our last chat. Show me the last
> failing test, the exact command to rerun it, and the fixes we already ruled out.

With the hooks turned on, Claude Code and Codex open with a timeline of your previous session.
The checkpoint skill compares your current branch and working tree against that history.
If a long chat gets summarized and loses context, the hooks bring back references to your earlier searches.

## What happens when two chats disagree?

Say you picked Redis on Monday, rolled back to SQLite on Tuesday, and on Wednesday
someone asked if you should try Redis again. SQLite is still the actual decision, even
though the Redis question is newer.

In deep search, memhole checks for later messages on the same topic after the top match.
Your agent reads the original dated messages, sees who said what, and checks what
actually changed. A newer question doesn't override an earlier decision.

Across all 500 LongMemEval-S histories, one search from the shipped plugin got **77 of 78 updated-fact questions right**
([full breakdown](docs/BENCHMARKS.md#whole-messages-on-longmemeval-s)).
On long histories up to 485 chats with a 20 KiB reply limit, it got **10/10 compared to MemPalace's 6/10**
([long-history test](docs/BENCHMARKS.md#one-search-per-tool-on-short-and-long-histories)).

## See it work

These are real Claude Code and Codex sessions on a demo chat history, sped up. Each one starts in a brand new chat.

**Same bug comes back.** It finds the day you hit it, what caused it, and how you fixed it.

<img alt="Asked whether we hit the payments webhook ECONNRESET before, it answers: yes, on 2026-09-19, with the cause and the fix." src="docs/assets/clips/same-bug-again.gif" width="600">

**Fixed it in Codex, asked in Claude Code.** Every connected agent searches the same memory.

<img alt="First real Codex: image uploads over 1 MB failed with a 413, client_max_body_size 20m on /uploads fixed it, and Codex writes the commit message. Then a new Claude Code chat asks how we fixed the 413 and answers: you fixed it today in a Codex session, with the same fix." src="docs/assets/clips/fixed-in-codex.gif" width="600">

**Turns repeated asks into rules.** If you keep asking for the same thing across chats, it offers to save it as a rule.

<img alt="The repeats command lists tests and lint before commit, asked in 11 chats, and offers to save it as a rule." src="docs/assets/clips/learns-your-habits.gif" width="600">

<details>
<summary>More demos (change of plan, session recap, auto-indexing)</summary>

<br>

**Catch a change of plan.** Last time you cooked the broth for 90 minutes, and you said you wanted 100 next time.

<img alt="Asked how long the ramen broth cooked last time, it answers: 90 minutes on 22 November, and you said next time 100 minutes." src="docs/assets/clips/not-just-code.gif" width="600">

**Pick up a project after a break.** Ask what you finished and what is still left.

<img alt="Asked where did we leave off, it recaps the last session and the next steps." src="docs/assets/clips/new-chat-picks-up.gif" width="600">

**Indexes on its own.** After each reply, the footer shows indexing and then a checkmark. You don't have to do anything.

<img alt="The footer of Claude Code changes from mem: indexing to mem with a tick and the time, right after the reply." src="docs/assets/clips/saves-itself.gif" width="600">

</details>

## Use it

You can ask for the original message and whatever changed after it, so you can always check the answer against the actual chat.

| When | Ask your agent |
|---|---|
| You're back after a week | "Where did we leave off on the checkout page?" |
| The same bug is back | "How did we fix the webhook ECONNRESET last time?" |
| You can't remember why | "What did we try first, and why did we drop it?" |
| You forgot what it was called | "What was that PDF library we looked at a while back?" |
| You fixed it in another project | "Didn't we fix dropped connections like this in the other repo?" |
| You fixed it in another agent | "How did we fix the 413 in Codex?" |
| A long chat lost context | "What did we decide earlier in this chat about the cache?" |
| You changed your mind | "What's the latest we decided about the rate limits?" |

## Why not grep your chat files?

Your repo shows the code you ended up with, not what you tried first or why you threw it out.
Claude Code can grep its own chat files, but grep only matches exact words.

1. **You don't need the exact words.** Ask the way you remember it. memhole searches by meaning and exact keywords at the same time.
2. **Works across all your agents.** Claude Code's files only have Claude Code chats in them. memhole indexes
   Claude Code, Codex, Antigravity, pi, and opencode into one place, so you can fix something in Codex and ask
   about it in Claude Code. Any MCP client can search it too. [Agents](docs/REFERENCE.md#features-by-agent)
3. **Keeps tool spam out of your results.** Most of a raw chat file is tool calls and log dumps, and grep hits
   all of it. memhole saves tool output separately and leaves it out of search unless you turn it on.
4. **Starts the chat with context.** New sessions open with a timeline of your last chat. When a long chat gets
   summarized, memhole brings back the search results the summary dropped.
5. **Catches things you keep repeating.** If you ask for the same thing in ten different chats, it offers to save
   it as a skill, a rule, or a note. [Repeats](docs/REFERENCE.md#repeats)

## Other features

- **Stays up to date.** Every result comes with its date, and your agent can pull the newest matches first so
  Tuesday's decision beats Monday's.
- **Shows decisions in order.** Ask how a project got where it is and it pulls the chats oldest first with dates.
- **Follows a file across every chat.** Give it a file path, line number, ticket, or PR and it finds every chat
  that mentioned it alongside the git history.
- **Keeps bad refusals out of memory.** Sometimes a model throws a false-positive refusal for no reason. memhole
  strips that reply and the retry loop around it out of search, zoom, and recaps so one bad refusal doesn't derail
  your next chat. [Refusal shield](docs/REFERENCE.md#refusal-shield)
- **Nothing to maintain.** There is no memory file to edit by hand, and no second LLM reading your chats to write
  notes. It indexes the chats as you go.
- **Searches your notes and PDFs too.** Point it at a notes folder or an Obsidian vault and your agent searches it
  alongside your chats. PDFs get searched separately.
- **Syncs across your machines.** You can keep your chats synced across every PC you own using a sync server you
  host yourself. [Sync](docs/REFERENCE.md#sync-across-machines)
- **Runs locally.** The index stays on your machine with no account and no API key. [Privacy](docs/REFERENCE.md#privacy)

## The scoreboard

All of the numbers below come from the **shipped plugin** with no extra answer-checking wrapper.
The full methods, caveats, and raw CSVs are in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

### One search across all 500 LongMemEval-S histories

With one search per history, memhole found **99.11% of the marked evidence (888/896)** and answered
**97.4% of the questions right (487/500)**. That includes **70/70** user facts, **56/56** past replies,
and **77/78** updated facts. You can rerun the retrieval test with one command.

[![On LongMemEval-S, memhole found 888 of 896 marked messages in one search per history and answered 487 of 500 correctly.](docs/assets/one-search.png)](docs/BENCHMARKS.md#whole-messages-on-longmemeval-s)

### Native MCP: memhole 1.13 vs. MemPalace 3.12

Both tools ran through their own shipped MCP servers with the same reader model, the same prompt, and no extra
checker across 450 attempts. memhole used **35.8% fewer reader tokens** (`20.1M` vs. `31.3M`), coming out cheaper
in **142 of 150** comparisons and using **48.2% fewer tokens** on the 23,867-chat archive. It also made
**27% fewer tool calls** (`577` vs. `791`) with zero failed calls, and scored **413/450** against **405/450**
(the accuracy difference is within statistical noise).

[![Native MCP comparison. memhole 1.13 used 35.8% fewer reader tokens and 27% fewer tool calls than MemPalace 3.12 across 450 attempts, scoring 413 to 405.](docs/assets/native-mcp.png)](docs/BENCHMARKS.md#native-mcp-comparison)

### One search on long histories (up to 485 chats)

When both tools got one search and a 20 KiB reply limit on 60 LongMemEval-M questions, memhole got **58/60** right
compared to MemPalace's **43/60** (`p = 0.000061`). Local search itself was slower on memhole at 278 ms median
compared to 150 ms.

[![LongMemEval-M sample. memhole got 58 of 60 right and MemPalace got 43.](docs/assets/long-histories.png)](docs/BENCHMARKS.md#one-search-per-tool-on-short-and-long-histories)

### Four tools side by side (November 2026)

Across 120 cases run three times each, memhole finished first on accuracy on all three passes (**302/360**, ahead
of MemPalace at 280, deja-vu at 266, and agentmemory at 239). On token use and cost per correct answer, **deja-vu**
beat everyone.

[![November results across 360 attempts per tool. memhole 302, MemPalace 280, deja-vu 266 and agentmemory 239.](docs/assets/accuracy.png)](docs/BENCHMARKS.md#four-tools-each-through-its-own-mcp-server)

[Full benchmark report & CSVs](docs/BENCHMARKS.md) ·
[Experimental answer-checker runs (436/450)](docs/BENCHMARKS.md#memhole-vs-mempalace) ·
[Reference](docs/REFERENCE.md) ·
[memhole.dev](https://memhole.dev)

## License

Free for personal use, small companies, schools, and charities. Companies with 100+ people or $1M+ in revenue
need a paid license: hello@memhole.dev. [Details](LICENSE)

Pull requests are welcome. Check the [contributor agreement](.github/CLA.md) box when you open one.
