# Benchmarks

Every number memhole claims, with the method, the caveats and how to rerun it. Moved here from the
README, word for word.

## The result

Other memory systems decide what to keep the moment you say something, using an LLM at write time to
boil your history down to "facts". memhole keeps every conversation whole, embeds the raw text,
and decides what matters when you ask. **No generative LLM runs at write time.** The agent reading
the results does the thinking, at query time.

That pays off in one big way: a search can run again. Every result carries instructions for the next
round, and the agent keeps going until a round turns up nothing new.

| | one search | the agent, following the returned instructions |
|---|--:|--:|
| gold evidence found, 18 hard questions | 42.1% | **98.6%** |

The test used 18 hard LongMemEval questions, the ones a single search had failed. One blind agent
answered each question. The agents called the same functions the MCP server calls. The index held
all 500 questions, which is 246,738 turns. The method and the bias of the sample are in
[The agentic finding](#benchmarks-honest).

**The other numbers, and why there is no competitor column.** On single-shot retrieval, the whole
published field scores within about two points. That test cannot rank anyone. The session-level table
is [below](#head-to-head-session-level). It names the code that produced each row, because that is
the part that differs. On answer accuracy we score **94 / 100**. **79 of those need no judge**,
because they are exact matches. We no longer print anyone else's answer-accuracy figure next to ours.
The only widely quoted one is from January 2025, and its own sources disagree about what it measures.
The cleanest number needs no reader and no judge. It is retrieval recall over the 479 questions with gold evidence:
**99.5% of the gold evidence lands in the candidate pool**. The scripts in `bench/` rerun it.

The design has other benefits:

- **Retroactive.** It indexes the transcripts already on your disk, so years of old sessions are
  searchable on day one.
- **No invented facts.** It stores the exact turn an LLM would otherwise paraphrase. The memory holds
  only what someone wrote, and every hit zooms back to that turn.
- **Exact strings stay exact.** A BM25 keyword lane runs beside the vector search, so error codes,
  file paths, IDs and PR numbers match letter for letter.

Tools: `memory_search`, `memory_rerank`, `memory_zoom`, `memory_about`, and eight more.

## What makes it different

Most memory systems run an **LLM at write time** to turn your history into structured "facts"
(Graphiti, mem0, PropMem and others). memhole does not:

- **No write-time LLM.** Ingest is a local embedding pass (EmbeddingGemma-300M) that turns text into
  vectors and interprets nothing. Nothing goes to a generative model to be indexed.
- **The source is fixed. The index can be thrown away.** The exact text is the source of truth. The
  vector and keyword indexes are views built from it. You can rebuild them at any time: re-chunk,
  swap the embedding model, or add a reranker. You do not touch the data. `npm run migrate:reembed`
  does this from `docs.text`, with a backup and a checked swap. The index records which model built
  it and refuses to answer queries from a different one. A better retrieval method never means
  extracting facts again. A fact-extraction system works the other way. If you change how it
  extracts, you must run its writer LLM over your whole history again. If it threw away the source,
  you are stuck with the old output.
- **The caller is the reader.** There is no separate reader LLM. The agent that talks to you (Claude)
  drives retrieval at read time: search, read, rephrase, zoom. The thinking is spent per query, only
  where you need it, and never on everything at ingest.

Those are facts about the design, and they are not benchmark claims. The benchmarks below measure
what the design buys in quality.

## Benchmarks (honest)

memhole reports **two** numbers on LongMemEval. It says which one is solid and which one is
only a direction. The solid one is **retrieval recall@k of the gold evidence turns**. It grades
retrieval: did we find the turn that supports the answer? It does not grade an end-to-end answer, so
no reader model or judge touches it. To reproduce it:

```bash
npm run bench:lme:index -- --limit all   # build a throwaway index from the dataset
npm run bench:lme:recall                 # score recall@5/@10 + pool, by category
```

The test uses all 500 instances of the cleaned `_s` split (246,738 turns indexed). 479 questions are
scored. The other 21 are abstention questions with no gold evidence: they test whether the system
says "I don't know", which is a different skill.

| category | n | recall@5 | recall@10 | pool |
|---|--:|--:|--:|--:|
| single-session-user | 64 | 90.6 | 95.3 | 100.0 |
| single-session-assistant | 56 | 89.3 | 94.6 | 100.0 |
| knowledge-update | 72 | 86.3 | 95.8 | 100.0 |
| temporal-reasoning | 132 | 72.6 | 83.7 | 99.2 |
| multi-session | 125 | 68.3 | 84.7 | 99.0 |
| single-session-preference | 30 | 62.2 | 77.8 | 98.9 |
| **overall** | **479** | **77.3** | **88.2** | **99.5** |

How to read the table:

- **Pool recall is about 99%.** The system almost always finds the evidence and puts it in the
  candidate pool. The loss comes from ranking inside the top k. It is largest in the multi-session
  and preference questions.
- **Do not compare it with leaderboard answer-F1** (for example PropMem 0.55, Lemmalog 0.49). Those
  scores measure a longer chain: retrieve, then an LLM reads, then a judge scores. They use other
  splits, readers and judges. recall@k measures retrieval alone, on purpose, and the gap is large:
  when we controlled for it once, one of our own head-to-head margins moved from 88/33 to 100/63.
- **This is the whole split.** The old table used a 100-question subset and read
  75.0 / 85.0 / 99.2. One category moved by up to 19 points between the two (multi-session: 65.8 on
  the subset, 84.7 here). So a subset number was only ever a direction.

### Head to head, session level

Two other systems publish a comparable retrieval number. Both score **session** hit@k, not turn
hit@k. They keep one document per session. A question counts as a hit when any gold session lands in
the top k. This unit is easier than the table above, so it has its own table. We rescored ours on
their unit. The script asks for 50 turns and collapses them to distinct
sessions, because ten turns cannot give ten sessions.

| system | hit@5 | hit@10 | n | the code that produced it |
|---|--:|--:|--:|---|
| **memhole** | **98.1** | **99.6** | 479 | the shipped search function |
| MemPalace, their product | 96.3 | 97.9 | 432 | their shipped CLI, run here |
| memhole, same 432 | **97.9** | **99.5** | 432 | the shipped search function |
| iai-mcp, published | 96.2 | 97.8 | 500 | their engine, on its fallback entry |
| MemPalace, published | 96.6 | — | 500 | bench-only scorer code |
| MemPalace, published + tuned hybrid | 98.4 | — | 500 | bench-only scorer code |

Read the last column first. It is the point of the table.

- **Our number comes from the function the MCP tool calls.** We use no bench-only searcher and no
  second ranker that exists only in the test harness.
- **MemPalace's 96.6 and 98.4 are not their product.** Both come from a benchmark scorer. Its own
  docstring names the questions each fix was written for. The 98.4 is also a tuned hybrid, not the
  raw setup that gives the 96.6. We ran their shipped CLI ourselves on 432 questions. It scored
  96.3 / 97.9. We scored 97.9 / 99.5 on the same 432. At hit@10 we won 8 questions and lost 1, with
  sign test p=0.039.
- **Their handicap.** Their init reported `No LLM provider reachable ... Running
  heuristics-only`. Their default embedder is `all-MiniLM-L6-v2`; ours is EmbeddingGemma. So this
  compares two products as they ship, on one machine; it does not compare two rankers on equal terms.
  We still owe a re-run with a local LLM running.
- **iai-mcp's harness is honest where MemPalace's is not.** It imports the shipped engine and does
  not reimplement one. But the published 0.962 is `retrieve.recall`. Their product reaches that path
  only when the store is empty or its daemon is asleep. The live path is `recall_for_response`. They
  measure the live path as a second test and publish the first.
- **Our own caveat.** 479 of the 500 questions carry gold evidence. The other 21
  are abstention questions that test "say I don't know". If you count all 500 as scorable, the
  figures are 94.0 and 95.4. The 500-question row and the 432-question row use different
  denominators. Do not swap one for the other.

### Four tools, each through its own MCP server

Each tool ran natively: memhole, deja-vu, MemPalace and agentmemory, each behind its own MCP server.
One reader model answered every question with only that tool. Each question ran three times. The
harness and the questions are not published, because one test is built on a developer's own chats.

| test | memhole | MemPalace | deja-vu | agentmemory |
|---|--:|--:|--:|--:|
| 23,867 chats, 30 questions x 3 | **56** / 90 | 41 / 90 | 43 / 90 | 36 / 90 |
| real coding sessions, 30 questions x 3 | **80** / 90 | 73 / 90 | 64 / 90 | 68 / 90 |
| LongMemEval at full size, 60 questions x 3 | **172** | 164 | not run | not run |

Tool calls per answer (fewer is cheaper):

| test | memhole | MemPalace | deja-vu | agentmemory |
|---|--:|--:|--:|--:|
| 23,867 chats | 2.52 | 2.74 | 5.01 | 4.34 |
| real coding sessions | 1.96 | 1.79 | 3.59 | 3.44 |

- **memhole leads on LongMemEval at full size.** The row asks 60 LongMemEval questions, 10 of each
  type, and each one has its LongMemEval-M history: 461 to 485 chats of one person. memhole is better on 6
  questions and MemPalace on 2 (p=0.289), so the lead is not significant on its own. memhole is ahead on
  changed facts (29 vs 26 of 30) and preferences (27 vs 23). MemPalace is ahead on questions spread over
  several chats (27 vs 26). memhole cost $11.92 for the 180 answers and MemPalace $10.69. Both ran as
  shipped on 2026-12-11 (memhole 1.11.0, MemPalace 3.12.0), both set to the EmbeddingGemma model on the GPU, and
  neither had a broken run. deja-vu and agentmemory were not run on this test.
- **Against Claude Code on its own.** On the real-sessions test, Claude Code with only its own search
  over the same chats (the user's notes taken out) got 68 of 90, at 145 s and $0.104 an answer. memhole got
  80, at 14 s and $0.068. The accuracy gap is not significant (9 questions to 4, p=0.267); the speed and
  cost gaps are the clear ones. Claude Code reading only the project's repository and git history got 75,
  at 10 s and $0.032, a tie with memhole (p=0.754), because this repo's commit messages record why.
- **Decisions that changed.** The 7 real-sessions questions about a decision that was later reversed were
  graded again with 3 judge votes each and rules fixed before any answer was read: memhole 21 of 21,
  agentmemory 21, Claude Code reading the repository 21, MemPalace 18, deja-vu 18, Claude Code searching
  the chats 14.
- **Two gaps are significant.** memhole beats deja-vu on the real-sessions test (10 questions to 2,
  p=0.039). memhole beats agentmemory on the 23,867-chat test (11 to 2, p=0.022). The other gaps are
  inside what chance can produce.
- **The real-sessions test is the weakest of the three.** Its sessions are one developer's Claude
  Code history, and its questions were written for this test. Weigh the two LongMemEval rows more.
- **Big files.** On the real sessions, MemPalace left out three files over its 500 MB limit, and
  agentmemory refused 347 of 3,261 chats. memhole indexed every one.
- **Cost per run.** memhole is $0.082 and $0.068 on the two chat tests. deja-vu is the cheapest at
  $0.060 and $0.051.

### Answer accuracy (the number hosted systems report)

The steps are: retrieve, then an agent answers, then a judge compares the answer with gold. Hosted
systems report this metric. It is the one in the banner at the top. It needs a reader and a judge, so
this section lists every confound. The score is **94/100** on a 100-question subset with equal
weight per category:

| how the pass was earned | n |
|---|--:|
| exact match: a number or string equals gold | 66 |
| auto-scorer corrections: the reader was right and the crude scorer misread it | 13 |
| preference rubric: judged by an LLM (the benchmark's own method) | 15 |
| **correct** | **94** |
| misses: 3 debatable-gold counts, 3 real errors | 6 |

- **79 of 100 need no judge** (66 exact matches and 13 corrections). That floor alone beats the
  published numbers of the field.
- **There is no competitor cell here, on purpose.** This row used to show Zep's 71.2. That figure is
  dated 2025-01-22. It used a GPT-4o reader. No newer LongMemEval number has been published since.
  Zep's 2026 benchmarking tests embedding models. It is not a memory score. Also, three sources
  disagree on what the companion 63.8 measures. The post's own summary calls it the GPT-4o
  full-context baseline. This README used to call it Zep with GPT-4o-mini. A third-party write-up
  calls it a temporal sub-task. A number we cannot pin down is not a comparison, so we removed it.
  Zep's own **7.4-point swing from changing only the reader** is the general reason this metric is
  not a leaderboard cell for anyone, us included.
- **Vendor figures above about 90% are self-reported on stacks that do not match.** One controlled
  study changes one component at a time ([MemDelta](https://arxiv.org/abs/2606.29914), LongMemEval-S,
  n=500, GPT-4o-mini). Verbatim RAG scores **47.2%** with MiniLM embeddings and **53.4%** with a
  cloud embedder. Full context scores 49.8%. Mem0's extraction pipeline scores **72.7 against 73.9**
  for verbatim RAG on matched instances, at about 50 times the write cost. Changing *only the
  embedding model* moved accuracy by +6.2 points (p=0.004). That is more than the memory design
  moved it. Read every number, ours included, together with the reader, judge, embedder and
  write-path cost.
- **Write-path cost: zero LLM calls.** Ingest is one embedding pass (EmbeddingGemma-300M). It runs at
  about 270 passages per second on one consumer GPU through llama.cpp. In the process on the CPU,
  with no server, it runs at about 6 rows per second. A normal session indexes in seconds when it
  closes. [Nano-Memory](https://arxiv.org/abs/2604.11628) (2026) reached the same conclusion on its
  own: max-turn retrieval over verbatim history beats the extraction systems (Mem0, A-MEM,
  HippoRAG 2, MemGAS) on LoCoMo and LongMemEval, with no offline construction.
- **One command does not reproduce this number**, unlike recall above. We drove blind agents through
  the MCP. Then we scored them with saved per-question verdicts. Read it as a direction. It is not an official score.

The full method and the six named misses are in [`docs/BLOG-agentic-memory.md`](BLOG-agentic-memory.md).

**What did not work.** We measured these and reverted them, so nobody needs to run them again. A
stronger cross-encoder (`jina-v2-base`) hurt the target categories. An LLM-free multi-lane fusion
also hurt them. A better reranker does not close the ranking gap.

**The agentic finding.** Single-shot recall@k undersells a
memory whose user is an agent. We measured the shipped system again. 18 blind agents, one per
question, used the 500-question index and called `searchTool` and `zoomTool` from `core/tools.ts`.
Those are the same functions the MCP server calls. **The agents found 98.6% of the gold turns, and 17
of 18 questions were complete. Production single-shot recall@10 on the same questions and the same
index is 42.1%.** Each question took 23.4 calls. The sample is the 18 questions that single-shot
already failed. It is a hard subset, so the figure does not stand for the corpus as a whole. `core/deep-directive.ts:23-25`
carries the same numbers next to the text that produces them. When Claude drives the tools, it
rephrases, zooms, walks the timeline, and collects broadly before it judges. It then recovers
evidence that a single shot leaves buried. We measured the hard questions three ways:

1. What the agent *reports*. This undercounts.
2. Its real *retrieval working set*. This is higher. The opt-in `MEMHOLE_TRACE` captures it.
3. The corpus *ceiling*, which is what is reachable.

The full writeup is in [`docs/BLOG-agentic-memory.md`](BLOG-agentic-memory.md).
