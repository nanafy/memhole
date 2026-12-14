# Benchmarks

**99.11% evidence recall. 97.4% answer accuracy.** On [LongMemEval-S](#whole-messages-on-longmemeval-s),
memhole 1.13 found 888 of 896 marked messages with one search per history.
Sonnet 5.5 answered 487 of 500 questions correctly.

**[First of four on accuracy](#four-tools-each-through-its-own-mcp-server)** in November.
Across 360 attempts per tool, memhole got 302 right, MemPalace 280, deja-vu 266 and
agentmemory 239. In December we compared memhole and MemPalace on a different test.

| What we tested | Highlight | Where to check |
|---|---|---|
| Four tools on the same 120 cases | memhole led all three passes, deja-vu led on token efficiency | [November results](#four-tools-each-through-its-own-mcp-server) |
| Latest experimental reader | 432/450 vs. 405 for MemPalace | [Experimental reader](#memhole-vs-mempalace) |
| Finding the evidence in one search | 888 of 896 marked messages | [Full 500-question test](#whole-messages-on-longmemeval-s) |
| Same space for both tools | 58/60 vs. 43 for MemPalace | [Long histories](#one-search-per-tool-on-short-and-long-histories) |
| Remembering a change of mind | 21/21 vs. 14 for Claude Code searching chat files | [Real coding sessions](#four-tools-each-through-its-own-mcp-server) |

## memhole vs. MemPalace

**432/450 in the latest run, compared with 405/450 for the archived MemPalace system.**
Across three versions of our experimental reader, scores ranged from 430 to 436.
The checker runs outside the plugin. [Compare both plugins without it](#native-mcp-comparison).

| Correct answers | Short / 180 | Long / 180 | Mixed / 90 | Total / 450 | Reader tokens |
|---|---:|---:|---:|---:|---:|
| MemPalace 3.12.0, archived | 173 | 171 | 61 | 405 | 31,331,583 |
| memhole, run 1 | **179** | 177 | 74 | 430 | 20,066,167 |
| **memhole, run 2** | 178 | **179** | **79** | **436** | **19,972,075** |
| memhole, run 3 | 178 | 177 | 77 | 432 | 20,109,491 |

[Download all three runs and the baseline (CSV)](reader-scores.csv).
Each row covers one question in one history setting. Each system gets three attempts.
Sum its correct counts and tokens to reproduce the totals.

### Correct answers per million reader tokens

**All three runs delivered at least 65% more correct answers per million reader tokens**
than the archived MemPalace run. Divide total correct answers by total reader tokens in
millions, including tokens spent on misses. Each case pairs a question with one history.

| System | Accuracy | Cases correct on all three tries | Correct per million tokens | Gain vs. MemPalace |
|---|---:|---:|---:|---:|
| MemPalace 3.12.0, archived | 90.00% | 132/150 | 12.93 | Baseline |
| memhole, run 1 | 95.56% | 138/150 | 21.43 | 65.8% |
| **memhole, run 2** | **96.89%** | **141/150** | **21.83** | **68.9%** |
| memhole, run 3 | 96.00% | 139/150 | 21.48 | 66.2% |

In run 3, memhole got **all three attempts right with fewer reader tokens** on
**132 of 150 cases (88%)**. MemPalace did that on seven. Neither met both conditions
on the other 11. We compared the sum of all three attempts' tokens for each case.

### Inside run 2, the highest of three

![Run 2 scored 436/450 against the archived 405/450. Each ray represents one attempt.](assets/head-to-head.png)

![Mixed archive, long and short histories. Run 2 saved 50.5%, 31.5% and 25.2% of reader tokens respectively against the archived MemPalace run.](assets/archive-scale.png)

**18 of the 31 extra correct answers came from the mixed archive.** We put all 23,867
conversations together and gave the agent no clue which history to search. In run 2
memhole got 79 answers right with 5,450,857 reader tokens. MemPalace got 61 with 11,011,241.
On long histories memhole missed just one of 180 attempts.

![Run 2 used fewer tokens than MemPalace on all six question types. Updated facts scored 71 to 57 and questions spanning chats scored 81 to 69.](assets/by-question.png)

**141 of 150** question and history pairs took fewer reader tokens with memhole. For
questions spanning chats, the reader used 4,189,685 tokens against 9,272,500. For updated
facts, it missed once against 15 times. Dates tied. MemPalace led by one on past replies.

**Checking the draft mattered.** In run 2, Sonnet got 415 answers right on its first try.
The experimental reader checked dates, looked for missing evidence and verified calculations.
It changed 70 answers, fixing 22 and losing one. The 436 score belongs to that combination.
The checker runs outside the plugin. [See the original comparison without it](#native-mcp-comparison).

**Two separate checks.** Reusing run 2's searches and drafts with an updated checker
scored 439/450. Starting over with that checker gave 432/450 in run 3. On 24 new synthetic
questions written after we froze the run 3 reader, it got 24/24 both before and after
review. MemPalace didn't take that test.

### How we counted

- We used the [same custom LongMemEval sample](#native-mcp-comparison) throughout. Its
  85 distinct questions form 150 question and history pairs. We used them during development.
  Each fresh run started with new searches and answers. The reader saw no reference answers or grades.
- We selected the highest total of three runs. MemPalace used its archived native MCP run
  without the experimental checker. This compares complete systems. It cannot isolate the
  effect of the search engine. Reader tokens include follow-ups, input, cache reads, cache
  writes and output. They exclude grading and discarded attempts.
- In run 2, memhole won 14 distinct questions, lost four and tied 67 after grouping repeats
  and histories. The two-sided paired sign test gave p = 0.031. The last run gave p = 0.077.
  Treat these as exploratory results. Removing four pairs with a disabled MemPalace tool
  left run 2 ahead 432 to 404 out of 446.
- We fixed a parser that stopped run 2 on a list response. We kept the original searches
  and verified all 450 final answers with the corrected parser. A Claude Code update during
  run 3 required rerunning 71 attempts on the original client before grading.

## Search in the plugin

**memhole 1.13 found 888 of 896 marked messages (99.11%)** with one search per question.
The reader answered **487/500 (97.4%)** correctly. We measure both because a reader can
miss a fact it received or find the answer in a different message.

- [One search on 500 histories](#whole-messages-on-longmemeval-s)
- [memhole and MemPalace with follow-up searches](#native-mcp-comparison)
- [Earlier comparison with a fixed reply budget](#one-search-per-tool-on-short-and-long-histories)
- [Earlier tests with four tools](#four-tools-each-through-its-own-mcp-server)

## Whole messages on LongMemEval-S

![99.11% of marked messages found. 487 of 500 answers right, including all 70 user facts and all 56 earlier assistant replies.](assets/one-search.png)

Each [LongMemEval-S](https://github.com/xiaowu0162/LongMemEval) question has its own chat
history. We searched only that history using the original question. Both versions used
`depth: "whole"`, a 20 KiB limit, and the same index of 246,738 messages.

| Measure | 1.12.0 | 1.13.0 |
|---|---:|---:|
| Marked messages returned | 878/896 | **888/896** |
| Questions with every marked message | 463/479 | **472/479** |
| Same measure excluding abstentions | 454/470 | **463/470** |
| Correct answers | 484/500 | **487/500** |
| Estimated tokens in all replies | 1,646,023 | 2,017,885 |

The new search recovered ten marked messages across nine questions without losing any marked messages.
It returned 22.6% more tokens. We counted the compact replies with `o200k_base`, including
metadata and an initial indexing notice in the test database. We checked all 23,540
returned messages against the database for ID, text, speaker and date.

**Why 479?** Twenty-one questions have no marked messages. Counting those as automatically
complete gives 493/500. We exclude them from evidence coverage. All 500 count for answers.
The 30 questions that call for abstaining include nine with marked messages.

| Question type | 1.12.0 | 1.13.0 |
|---|---:|---:|
| Facts about the user | 70/70 | **70/70** |
| Earlier assistant replies | 56/56 | **56/56** |
| Preferences | 30/30 | 29/30 |
| Updated facts | 77/78 | 77/78 |
| Combining several chats | 124/133 | **127/133** |
| Dates and elapsed time | 127/133 | **128/133** |
| Abstention, included above | 30/30 | 29/30 |

Sonnet 5.5 answered from the supplied text without tools. We paired the new answers with
saved 1.12 answers, shuffled their order and had Sonnet grade them against the references
with version names hidden. Seven answers improved and four regressed (two-sided paired
sign test, p = 0.549). Five improvements had new marked evidence. All four regressions
retained every message from the earlier reply. These questions were used during development.

[Download grades and evidence counts for all 500 questions (CSV)](https://github.com/nanafy/memhole/releases/download/v1.13.0/memhole-1.13-single.csv)

### What happened on the 13 misses?

On **12 of the 13**, the reader had every marked message. The table summarizes our
review of the sources and answers. We kept the original grades for every question.
The grader returned scores only, so these observations cannot establish why it voted.

| Question ID | What we found |
|---|---|
| `eac54add` | Search missed the first client contract. Correcting only "buisiness" to "business" retrieved it in a separate check. |
| `gpt4_1e4a8aeb` | The reader gave the right dates, April 15 and 21, but said 21 days elapsed. Six did. |
| `370a8ff4` | January 19 to April 10, 2023 is 81 days. The reader got that right. The key says 15 weeks. |
| `71017277` | The question asks about jewelry. The marked gift from the aunt was a chandelier. |
| `37f165cf` | The marked novels total 856 pages. Neither marked message places them in January or March as requested. |
| `7405e8b1` | The reader found both discounts. Only one marked order is explicitly a first order. |
| `6456829e` | The reader reported five tomato plants and three cucumber plants but questioned the initial count. The key says eight. |
| `07741c45` | Two messages describe the closet rack as current storage and as a plan. The reader chose the earlier location. |
| `gpt4_7abb270c` | A January 15 chat already mentions the lecture dated January 22 in the marked message. The reader reversed two visits. |
| `88432d0a` | The reader counted an additional apple pie. The chat reports making it without giving the baking date. |
| `d851d5ba` | The reader included money raised by a concert the user helped organize. The key excludes it. |
| `09ba9854_abs` | The reader used an earlier assistant estimate for the bus fare. The key requires abstaining because the user gave no fare. |
| `1c0ddc50` | The reader recommended history podcasts and audiobooks but also included self-improvement, which the reference discourages. |

### Repeat the search

To repeat the retrieval check with the same [index setup](../bench/longmemeval-index.mts),
run `npm run bench:lme:index -- --limit all` and then
`node --import tsx bench/longmemeval-whole.mts`. Add `--wire` after the database path to print
one compact reply per line. The [check](../bench/longmemeval-whole.mts) verifies each returned
message against the database and compares its id with the list used to track copies.
It makes no reader or judge calls.

## Native MCP comparison

We ran memhole 1.13.0 against the saved MemPalace 3.12.0 results from the 1.12 test.
Claude Code ran Sonnet 5.5 at medium effort with one native MCP server at a time.
Both tools received the same instructions to start with one search, request whole
messages where supported, and follow up when a fact was missing. This opts into
memhole's whole-message search. Each tool controlled its own reply format.

| Test | memhole 1.13.0 | MemPalace 3.12.0 | Fewer reader tokens with memhole |
|---|---:|---:|---:|
| Short histories | 175/180 | 173/180 | 24.4% |
| Long histories | 170/180 | 171/180 | 33.4% |
| 23,867 chats in one archive | 68/90 | 61/90 | 48.2% |
| **All attempts** | 413/450 | 405/450 | 35.8% |

We asked the same 60 questions with short histories (39 to 54 conversations) and long
histories (461 to 485). The mixed test put all 23,867 LongMemEval-S chats into one archive.
It used 30 questions, five shared with the 60. That makes 85 distinct questions.
Each ran three times per history, for 450 attempts per tool. The questions had been
used during development.

Sonnet 5.5 at low effort graded answers against the references with tool names hidden.
Identical grading prompts reused one verdict. The paired sign test compares the number
of correct attempts per question from zero to three. Tied questions are excluded from
the p-value. These tests are descriptive and do not establish a general ranking.

| History | Reader tokens | Tool reply tokens | Calls | Paired p |
|---|---:|---:|---:|---:|
| Short | 7,216,871 / 9,542,460 | 935,034 / 1,114,405 | 208 / 240 | 1 |
| Long | 7,178,641 / 10,777,882 | 946,288 / 1,351,359 | 206 / 272 | 1 |
| Mixed | 5,707,386 / 11,011,241 | 834,452 / 1,496,256 | 163 / 279 | 0.5078 |
| Total | 20,102,898 / 31,331,583 | 2,715,774 / 3,962,020 | 577 / 791 | |

After summing the three attempts for each question in each history, memhole used fewer
reader tokens in **142 of 150 comparisons**.

Each cell lists memhole first. Reader tokens include input, cache writes, cache reads
and output over every turn. Tool reply tokens estimate the visible text with `o200k_base`.
They are already part of the input. Both measures exclude grading. Claude Code showed
previews for 0 memhole and 10 MemPalace replies. We counted all attempts, including
0 failed tool requests with memhole and 4 with MemPalace. Excluding pairs with
a failed request gives 411/446 and 404/446 correct.

| Category | Short | Long | Mixed |
|---|---:|---:|---:|
| Updated facts | 27 vs 24 of 30 | 26 vs 24 of 30 | 6 vs 9 of 12 |
| Across chats | 28 vs 29 of 30 | 30 vs 30 of 30 | 17 vs 10 of 24 |
| Assistant replies | 30 vs 30 of 30 | 30 vs 30 of 30 | 9 vs 9 of 9 |
| Preferences | 30 vs 30 of 30 | 25 vs 27 of 30 | 6 vs 6 of 9 |
| User facts | 30 vs 30 of 30 | 30 vs 30 of 30 | 6 vs 6 of 12 |
| Dates | 30 vs 30 of 30 | 29 vs 30 of 30 | 24 vs 21 of 24 |

[Download all 900 results (CSV)](https://github.com/nanafy/memhole/releases/download/v1.13.0/memhole-1.13-native.csv). A score of 1 means correct.
Sum the `total` column by tool for reader tokens.

### Previous native results

In our earlier comparison, memhole 1.12.0 scored 412/450 with 19,635,205 tokens.
MemPalace 3.12.0 scored 405/450 with 31,331,583. The short, long and mixed scores were
174 vs 173, 170 vs 171, and 68 vs 61. The paired accuracy differences were inconclusive.
[Download the original 900 results (CSV)](https://github.com/nanafy/memhole/releases/download/v1.13.0/memhole-1.12-native.csv)

## One search per tool on short and long histories

![On LongMemEval-M with 20 KiB per reply, memhole got 58 of 60 right and MemPalace got 43. Updated facts scored 10 to 6.](assets/long-histories.png)

This earlier test used memhole 1.12.0. [Download the scores (CSV)](https://github.com/nanafy/memhole/releases/download/v1.13.0/memhole-1.12-single.csv)

How much of the answer can an agent get in one search? We tested memhole 1.12.0 in whole-message
mode and MemPalace 3.12.0 on the same 60 questions, ten per category. We ran those questions
first with 39 to 54 conversations each (LongMemEval-S) and again with 461 to 485 each (LongMemEval-M).
These are two runs of the same questions. Only memhole ran on all 500 questions.

| Measure | S / memhole | S / MemPalace | M / memhole | M / MemPalace |
|---|---:|---:|---:|---:|
| Correct answers | 59/60 | 55/60 | 58/60 | 43/60 |
| Updated facts, included above | 10/10 | 10/10 | 10/10 | 6/10 |
| All labeled conversations in original results | 60/60 | 60/60 | 59/60 | 57/60 |
| All labeled conversations after the limit | 60/60 | 59/60 | 59/60 | 50/60 |
| Estimated tokens sent as search results | 255,931 | 330,883 | 278,178 | 334,723 |
| Median search time on our machine | 254 ms | 145 ms | 278 ms | 150 ms |

**The budget matters.** We searched copies of existing benchmark indexes with the original
question. memhole groups whole messages within 20 KiB. We requested 32 results from
MemPalace's `search_memories` and kept the longest prefix of complete results that fit
in 20 KiB of compact JSON, including metadata. The median was 15 results. We graded only
the answers produced under this limit. A different format or a larger budget could change the gap.

**A conversation can match even if the answer is missing.** As a separate check, we looked for
the full text of each labeled message inside a single returned message or excerpt, ignoring
whitespace differences. The 58 answerable questions have 95 such messages on each split.

| Full message text found | memhole as returned | MemPalace before limit | MemPalace after limit |
|---|---:|---:|---:|
| Short histories | 94/95 | 82/95 | 75/95 |
| Long histories | 89/95 | 70/95 | 59/95 |

This check favors whole messages. A fragment can contain the answer, and a message split across
two excerpts can fail the check. The 500-question test above uses message IDs instead.

**How strong is the lead?** On short histories, only memhole got four questions right and
only MemPalace got zero (two-sided exact paired test, p = 0.125). On long histories the split
was 15 to zero (p = 0.000061). The short-history gap is inconclusive. We used the same Sonnet
reader and grading method as above. Each question got one answer per tool per split.

**Tokens and time.** We counted the search results with `o200k_base`, excluding prompts,
questions and generated answers. Across both runs, that came to 534,109 tokens for memhole
and 665,606 for MemPalace, a 19.8% reduction. Search times exclude indexing and model calls.
Machine load varied, so treat timing as a measurement of these runs.

The [earlier tests through MCP](#four-tools-each-through-its-own-mcp-server) allowed follow-up
searches and used older releases. Their scores count three attempts per question.

## Retrieval before the reader

These earlier tests ask whether a search found the right turn or conversation.
They use different measures from the answer tests above.

<a id="benchmarks-honest"></a>

### Finding the right turn

The figures below measure how much of the marked evidence appears in the first five
or ten results and anywhere in the candidate pool. To reproduce the retrieval test, run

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

The candidate pool includes both keyword and semantic matches before ranking.
The biggest losses in the top ten were on preferences and multi-session questions.

### Head to head, session level

A question counts as a hit if at least one marked conversation appears in the first
five or ten sessions. For memhole we grouped the first 50 matching turns by session.

| System | Hit@5 | Hit@10 | Questions |
|---|---:|---:|---:|
| memhole | 98.1% | 99.6% | 479 |
| memhole, matched subset | 97.9% | 99.5% | 432 |
| MemPalace CLI, matched subset | 96.3% | 97.9% | 432 |

At ten sessions the matched subset favored memhole on eight questions and MemPalace on one
(p = 0.039). MemPalace reported heuristics-only mode because its LLM was unavailable.
It used MiniLM and memhole used EmbeddingGemma. This comparison covers those configurations.

### Four tools, each through its own MCP server

**memhole ranked first for accuracy on each pass**, with 101, 102 and 99 correct answers
out of 120. It also led on consistent answers and correct answers per minute.
deja-vu led on correct answers per token and per dollar.

| Accuracy rank | Correct / 360 | Accuracy | Right all three times | Correct/min | Correct per million tokens | Correct/USD |
|---|---:|---:|---:|---:|---:|---:|
| 1. memhole | **302** | **83.89%** | **93/120 (77.50%)** | **4.00** | 10.52 | 12.48 |
| 2. MemPalace | 280 | 77.78% | 82/120 (68.33%) | 3.79 | 8.88 | 12.76 |
| 3. deja-vu | 266 | 73.89% | 78/120 (65.00%) | 2.18 | **11.72** | **16.59** |
| 4. agentmemory | 239 | 66.39% | 73/120 (60.83%) | 2.99 | 6.64 | 10.97 |

[Download the November totals by test and pass (CSV)](four-tool-scores.csv).
For each rate we divided correct answers by the sum of all attempts' elapsed minutes,
reader tokens in millions or estimated model cost in USD. Times include the full
reader session. Token counts include input, output, cache reads and cache writes.

**memhole returned the most correct answers per million reader tokens on both chat tests.**
deja-vu led on LongMemEval-S and overall. It also used the fewest tokens on every test.

| Correct per million reader tokens | memhole | MemPalace | deja-vu | agentmemory |
|---|---:|---:|---:|---:|
| Mixed chats | **6.35** | 4.03 | 5.54 | 3.01 |
| Coding sessions | **10.19** | 9.35 | 9.57 | 7.07 |
| LongMemEval-S sample | 13.80 | 12.23 | **19.28** | 9.36 |

The total counts one point per correct attempt across the three rows all four tools ran.
LongMemEval-S accounts for half the total. We exclude the two-tool M test and count
each coding answer once under its original grade.

The gaps to the runners-up in the coding and mixed tests were within statistical
uncertainty. We revised some coding references after seeing memhole's answers.
We graded the mixed test by hand.

Each tool ran natively: memhole, deja-vu, MemPalace and agentmemory, each behind its own MCP server.
One reader model answered every question with only that tool. Each question ran three times. The
harness and the questions are not published, because one test is built on a developer's own chats.

| test | memhole | MemPalace | deja-vu | agentmemory |
|---|--:|--:|--:|--:|
| 23,867 chats, 30 questions x 3 | **56** / 90 | 41 / 90 | 43 / 90 | 36 / 90 |
| real coding sessions, 30 questions x 3 | **80** / 90 | 73 / 90 | 64 / 90 | 68 / 90 |
| LongMemEval-S sample, 60 questions x 3 | **166** / 180 | **166** / 180 | 159 / 180 | 135 / 180 |
| LongMemEval-M sample, 60 questions x 3 | **172** / 180 | 164 / 180 | not run | not run |

**Highest score in both four-tool chat tests.** These are the November 2026 runs,
before whole-message search. Neither lead over the runner-up was statistically significant
(p = 0.146 on 23,867 chats and 0.227 on real coding sessions). The smaller LongMemEval-S
comparison tied memhole 1.8.0 with MemPalace 3.11.0. These rankings apply only to the runs shown.

![Average time, model cost and correct answers across 90 coding attempts, with the separately regraded subset of 21 changed decisions.](assets/decisions.png)

**Speed and cost.** We counted the first three passes for each method, using elapsed
wall time per run and the reader's reported model cost. Long waits skewed the mean for
Claude Code searching chats. Its median was 24 seconds against 13 for memhole. The cost
calculation uses the same 90 attempts as the accuracy score. Percentages use unrounded means.

Average tool calls per answer

| test | memhole | MemPalace | deja-vu | agentmemory |
|---|--:|--:|--:|--:|
| 23,867 chats | 2.52 | 2.74 | 5.01 | 4.34 |
| real coding sessions | 1.96 | 1.79 | 3.59 | 3.44 |

- **Earlier LongMemEval-M sample.** The row asks 60 LongMemEval questions, 10 of each
  type, and each one has its LongMemEval-M history: 461 to 485 chats of one person. memhole is better on 6
  questions and MemPalace on 2 (p=0.289), so the lead is not significant on its own. memhole is ahead on
  changed facts (29 vs 26 of 30) and preferences (27 vs 23). MemPalace is ahead on questions spread over
  several chats (27 vs 26). memhole cost $11.92 for the 180 answers and MemPalace $10.69. Both ran as
  shipped on 2026-12-11 (memhole 1.11.0, MemPalace 3.12.0), both set to the EmbeddingGemma model on the GPU, and
  neither had a broken run. deja-vu and agentmemory were not run on this test.
- **Against Claude Code on its own.** On the real-sessions test, Claude Code with only its own search
  over the same chats (the user's notes taken out) got 68 of 90, at 144.5 s and $0.106 an answer. memhole got
  80, at 14.3 s and $0.068. The accuracy gap is not significant (9 questions to 4, p=0.267). The speed and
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
  Code history, and its questions were written for this test. Reference answers were revised after
  seeing memhole's answers. The 23,867-chat test was graded by hand.
- **Big files.** On the real sessions, MemPalace left out three files over its 500 MB limit and one it could not encode, and
  agentmemory refused 347 of 3,261 chats. memhole indexed every one.
- **Cost per run.** memhole is $0.082 and $0.068 on the two chat tests. deja-vu is the cheapest at
  $0.060 and $0.051.

### Earlier answer tests

An earlier 100-question subset scored 94/100. A separate follow-up search test used
18 questions selected because the first search had struggled. Agents recovered 98.6%
of the marked turns, up from 42.1% in the first ten matches. They averaged 23.4 calls
and found all the evidence on 17 of the 18 questions. These are selected cases.
[See the earlier method and misses](BLOG-agentic-memory.md).
