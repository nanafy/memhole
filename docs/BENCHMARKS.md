# Benchmarks

**99.11% evidence recall. 97.4% answer accuracy.** On [LongMemEval-S](#whole-messages-on-longmemeval-s),
memhole 1.13 found 888 of 896 marked messages with one search per history.
Sonnet 5.5 answered 487 of 500 questions correctly.

**[First of four on accuracy](#four-tools-each-through-its-own-mcp-server)** in November.
Across 360 attempts per tool, memhole got 302 right, MemPalace 280, deja-vu 266 and
agentmemory 239. In December we compared memhole and MemPalace on a different test.

| What we tested | Result | Where to check |
|---|---|---|
| Four tools on the same 120 cases | memhole led all three passes, deja-vu led on token efficiency | [November results](#four-tools-each-through-its-own-mcp-server) |
| Best fresh experimental run | 436/450 vs. 405 for MemPalace | [Four fresh runs](#memhole-vs-mempalace) |
| Experimental replay | 440/450 after five recoveries | [Rechecked drafts](#experimental-replay) |
| Finding the evidence in one search | 888 of 896 marked messages | [Full 500-question test](#whole-messages-on-longmemeval-s) |
| The right chat on top, 676 questions about other people's chats | 579, up from 178 | [Search by exchange](#search-by-exchange) |
| Answers from one search, 240 coding questions | 86% right, up from 67% | [Right answers](#right-answers-from-one-search) |
| All of LoCoMo and BEAM, one search a question | 94.0% on LoCoMo, 78% to 65% on BEAM, behind the best published scores | [LoCoMo and BEAM in full](#locomo-and-beam-in-full) |
| 23,867 chats in one archive, 1.23 on Sonnet 5.6 | 24/30 vs. 18 for MemPalace | [One archive](#one-archive-of-23867-chats-on-sonnet-56) |
| MemPalace's own recall test | 495/500 vs. 96.6% for MemPalace | [Session level](#head-to-head-session-level) |
| Same space for both tools | 58/60 vs. 43 for MemPalace | [Long histories](#one-search-per-tool-on-short-and-long-histories) |
| Remembering a change of mind | 21/21 vs. 14 for Claude Code searching chat files | [Real coding sessions](#four-tools-each-through-its-own-mcp-server) |

## memhole vs. MemPalace

**436/450 at best and 435/450 most recently, against 405/450 for the archived MemPalace system.**
All four fresh runs paired memhole with an external answer checker.
[Compare both plugins without it](#native-mcp-comparison).

| Correct answers | Short / 180 | Long / 180 | Mixed / 90 | Total / 450 | Reader tokens |
|---|---:|---:|---:|---:|---:|
| MemPalace 3.12.0, archived | 173 | 171 | 61 | 405 | 31,331,583 |
| memhole, run 1 | **179** | 177 | 74 | 430 | 20,066,167 |
| **memhole, run 2** | 178 | **179** | **79** | **436** | **19,972,075** |
| memhole, run 3 | 178 | 177 | 77 | 432 | 20,109,491 |
| memhole, run 4 | **179** | 178 | 78 | 435 | 20,167,594 |

[Runs 1-3 and the baseline (CSV)](reader-scores.csv) · [Run 4 and its replay (CSV)](reader-replay.csv)
Each row covers one question in one history setting. Each system gets three attempts.
Sum its correct counts and tokens to reproduce the totals.

### Correct answers per million reader tokens

**All four fresh runs delivered at least 65% more correct answers per million reader tokens**
than the archived MemPalace run. Divide total correct answers by total reader tokens in
millions, including tokens spent on misses. Each case pairs a question with one history.

| System | Accuracy | Cases correct on all three tries | Correct per million tokens | Gain vs. MemPalace |
|---|---:|---:|---:|---:|
| MemPalace 3.12.0, archived | 90.00% | 132/150 | 12.93 | Baseline |
| memhole, run 1 | 95.56% | 138/150 | 21.43 | 65.8% |
| **memhole, run 2** | **96.89%** | **141/150** | **21.83** | **68.9%** |
| memhole, run 3 | 96.00% | 139/150 | 21.48 | 66.2% |
| memhole, run 4 | 96.67% | **141/150** | 21.57 | 66.9% |

In run 3, memhole got **all three attempts right with fewer reader tokens** on
**132 of 150 cases (88%)**. MemPalace did that on seven. Neither met both conditions
on the other 11. We compared the sum of all three attempts' tokens for each case.

### Inside run 2, the highest of four

<img alt="Run 2 scored 436/450 against the archived 405/450. Each ray represents one attempt." src="assets/head-to-head.png" width="1720" height="1100">

<img alt="Mixed archive, long and short histories. Run 2 saved 50.5%, 31.5% and 25.2% of reader tokens respectively against the archived MemPalace run." src="assets/archive-scale.png" width="1720" height="1022">

**18 of the 31 extra correct answers came from the mixed archive.** We put all 23,867
conversations together and gave the agent no clue which history to search. In run 2
memhole got 79 answers right with 5,450,857 reader tokens. MemPalace got 61 with 11,011,241.
On long histories memhole missed only one of 180 attempts.

<img alt="Run 2 used fewer tokens than MemPalace on all six question types. Updated facts scored 71 to 57 and questions spanning chats scored 81 to 69." src="assets/by-question.png" width="1720" height="1200">

**141 of 150** question and history pairs took fewer reader tokens with memhole. For
questions spanning chats, the reader used 4,189,685 tokens against 9,272,500. For updated
facts, it missed once against 15 times. Dates tied. MemPalace led by one on past replies.

**Checking the draft mattered.** In run 2, Sonnet got 415 answers right on its first try.
The experimental reader checked dates, looked for missing evidence and verified calculations.
It changed 70 answers, fixing 22 and losing one. The 436 score belongs to that combination.
[See the original comparison without it](#native-mcp-comparison).

**Two separate checks.** Reusing run 2's searches and drafts with an updated checker
scored 439/450. Starting over with that checker gave 432/450 in run 3. On 24 new synthetic
questions written after we froze the run 3 reader, it got 24/24 both before and after
review. MemPalace didn't take that test.

### Experimental replay

<img alt="Run 4 replay. 435 stayed correct, five were recovered and ten remained wrong." src="assets/replay.png" width="1720" height="1040">

**440/450 (97.78%).** The experimental checker rechecked run 4 using saved searches,
drafts and unchanged review outputs. It preserved all 435 passes and recovered five misses.
Two recoveries involved conflicting totals, one involved counting days and two involved
personalized advice. Four gains came from the mixed archive and one from long histories.
[Compare each case before and after review](reader-replay.csv).

We developed these checks on the same questions. Reusing work changes the token cost,
so the efficiency table covers fresh runs only. The plugin now offers [local checks](REFERENCE.md#checking-a-draft)
for these cases. The agent decides how to revise the answer. We haven't measured that
combination in a fresh run.

### How we counted

- We used the [same LongMemEval sample](#native-mcp-comparison) throughout. Its
  85 distinct questions form 150 question and history pairs. We used them during development.
  Each fresh run started with new searches and answers. The reader saw no reference answers or grades.
- We selected the highest total of four fresh runs. MemPalace used its archived native MCP run
  without the experimental checker. This compares complete systems. It cannot isolate the
  effect of the search engine. Reader tokens include follow-ups, input, cache reads, cache
  writes and output. They exclude grading and discarded attempts.
- In run 2, memhole won 14 distinct questions, lost four and tied 67 after grouping repeats
  and histories. The two-sided paired sign test gave p = 0.031. Run 3 gave p = 0.077.
  Run 4 won 13, lost three and tied 69 (p = 0.0213). Removing four pairs with a disabled
  MemPalace tool left run 4 ahead 431 to 404 out of 446 (p = 0.0352). These tests are exploratory.
  The searches covered completed archives, which can include later reports about earlier events.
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

<img alt="99.11% of marked messages found. 487 of 500 answers right, including all 70 user facts and all 56 earlier assistant replies." src="assets/one-search.png" width="1720" height="854">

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

### One archive of 23,867 chats on Sonnet 5.6

On 2026-12-22 we repeated the mixed test with the sentence search that ships in 1.23, one try per question. Both tools
answered the same 30 questions that day with Claude Code 2.1.355, Sonnet 5.6 at medium effort and the prompt used above.
Sonnet 5.6 at low effort graded every answer. MemPalace 3.12.0 is still its newest version and used its December index.

| | memhole 1.23 | MemPalace 3.12.0 |
|---|---:|---:|
| Right answers | **24/30** | 18/30 |
| Right when the other was wrong | **6** | 0 |
| Tool calls | **52** | 100 |
| Reader tokens | **1,847,855** | 4,181,978 |

The two-sided exact paired test gives p = 0.031. memhole used fewer reader tokens on 27 of the 30 questions. Both missed
the same other six. On five of the six that only memhole got right, MemPalace answered that the chats do not say.

- **It is a small test.** Thirty questions, one try each, against three tries in the December test above.
- **We developed the sentence search on this archive**, and these questions are part of the 500 we measured it with.
- **The model matters.** On Sonnet 5.5 the same day, memhole 1.23 got 18 and 1.22.1 got 16, against 23 for 1.13 in
  December. That reader made fewer searches than it did in December. We did not run MemPalace on 5.5 that day, so
  compare only runs that share a model and a date.

[Every answer's grade, calls and tokens (CSV)](archive-scores.csv)

### Previous native results

In our earlier comparison, memhole 1.12.0 scored 412/450 with 19,635,205 tokens.
MemPalace 3.12.0 scored 405/450 with 31,331,583. The short, long and mixed scores were
174 vs 173, 170 vs 171, and 68 vs 61. The paired accuracy differences were inconclusive.
[Download the original 900 results (CSV)](https://github.com/nanafy/memhole/releases/download/v1.13.0/memhole-1.12-native.csv)

## One search per tool on short and long histories

<img alt="On LongMemEval-M with 20 KiB per reply, memhole got 58 of 60 right and MemPalace got 43. Updated facts scored 10 to 6." src="assets/long-histories.png" width="1720" height="810">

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

### Search by exchange

Since 1.27.0 a search ranks exchanges: what the person typed, and everything said until they typed again. A hit is a chat, with
its best exchanges in the order they were said. All numbers here are from 2026-12-25, and "before" is the code just before it.

recall-eval (Apache 2.0) asks 676 questions about six sets of chats. A question counts when a hit shows a message that
answers it. Its own script scored the default reply:

| Chats | Questions | First hit right | In the first 8 | Reply, characters |
|---|--:|--:|--:|--:|
| Coding, English | 240 | 60 → **185** | 153 → **219** | 15,423 → 15,990 |
| Coding with pi, English | 100 | 28 → **84** | 68 → **99** | 16,750 → 13,838 |
| Coding, Chinese | 100 | 22 → **86** | 74 → **98** | 13,590 → 12,037 |
| Coding, Portuguese | 36 | 13 → **29** | 30 → **35** | 15,029 → 16,322 |
| Everyday, English | 100 | 32 → **97** | 98 → **100** | 14,200 → 13,419 |
| Everyday, Chinese | 100 | 23 → **98** | 97 → **100** | 13,278 → 10,829 |
| **All** | **676** | **178 → 579** | **520 → 651** | |

Two things make these numbers look better than they would on a set nobody has seen:

- The weights of the signs were fitted on ten sets of questions: these six, LoCoMo, BEAM 100K and LongMemEval in two forms. With weights
  that never saw a set's kind of chat, the counts are 572 and 648.
- A hit now holds several messages, so a first hit is right more easily. With each exchange as a hit of its own, and those
  same unseen weights, the counts are 406 and 624.

On larger benchmarks a question has several marked messages. The table gives the share of them that one search shows. On
recall-eval it is the share of questions with a marked message in the reply:

| Questions | Default search | `depth: "whole"` |
|---|--:|--:|
| LoCoMo, 1,982 | 79.1% → **89.6%** | 62.0% → **89.2%** |
| BEAM 100K, 355 | 64.8% → **77.1%** | 58.7% → **61.8%** |
| LongMemEval on one index of 246,738 messages, 479 | 62.0% → **65.0%** | |
| recall-eval, 676 | | 50.3% → **94.4%** |

#### Right answers from one search

A model then answered each question from the reply of one search, and nothing else:

| Questions | Search | Before | Now | Better, worse |
|---|---|--:|--:|--:|
| recall-eval, coding in English, 240 | default | 66.9% | **85.6%** | 56, 7 (p < .001) |
| recall-eval, coding in English, 240 | whole | 46.7% | **84.6%** | 100, 6 (p < .001) |
| LoCoMo, 240 | default | 75.2% | 79.2% | 21, 12 (p = .16) |
| LoCoMo, 240 | whole | 70.6% | **83.3%** | 40, 7 (p < .001) |
| LongMemEval, each question's own chats, 479 | default | 91.5% | **95.6%** | 25, 6 (p < .001) |

LongMemEval-S as published (all 500 questions, own chats) was already near its ceiling and stays there. 1.13 ran again on the same
index on the same day, and its answers were marked beside each of the others:

| | 1.13, whole | Now, default | Now, whole |
|---|--:|--:|--:|
| Marked messages returned | 887/896 | **892/896** | 890/896 |
| Questions with every marked message | 471/479 | **475/479** | 473/479 |
| Reply, bytes | 18,556 | **13,049** | 20,401 |
| Right answers, first and second reading | | 488, 486 | 486, 486 |
| 1.13 marked beside them | | 488, 487 | 490, 491 |

The default search ties with 1.13 on 30% less text. Whole messages came out about one point lower: over both readings ten
questions got worse and two better (p = .04). All ten still had every marked message in the reply, and seven of them were answered right in one
of the two readings. The published 97.4% of 1.13 was read by Sonnet 5.5, so it does not compare with this table.

We then looked for the cause. Of the 500 questions 481 were right in both readings of both versions. A third reading of those got 476 right with
1.13 and 478 with whole messages now. Sonnet answered each of the other 19 ten times from each reply. From that, 9.3 are to be expected right
with 1.13 and 8.1 now, so nearly all of the gap was chance. One question was a real loss, 10 of 10 against 0 of 10: "Who became a parent
first, Rachel or Alex?" names no "I", so replies took turns with what the person said, and each reply was as long as ten of their
messages. Their messages got a sixth of the text, and the one that says when the twins were born fell out. That message alone turned 0 of 10
into 10 of 10, and without it 1.13 fell to 0 of 10. Since #713 what the person said keeps a third of the room, unless the best reply alone needs more: the question is
back to 10 of 10, and the 240 coding questions came out the same, 78.1% with and without it in a reading of their own (6 better, 7 worse).
The table above is from before that.

**The recipe.** Claude Sonnet 5.6 at medium effort reads (`claude -p` in safe mode: no tools, plugins, hooks or saved chats).
GPT-6.2 Sol at medium effort marks. It gets the key once and the answers of all versions beside it, shuffled and without names,
in two rounds, which gave the same mark 95 to 99% of the time. The table counts a question by its mean over the rounds, with an exact
two-sided sign test. An earlier marking put each run in batches of its own, and the bar moved between runs by more than some of
these gains, so none of those marks are used. The 240 coding questions are the whole set. Those of LoCoMo are an even spread over its 1,982, a different one in each of its two rows.
LongMemEval-S uses the prompts of the 1.13 test, was read twice, and has one marking for each reading. Sonnet 5.5 is out of use since 2026-12-22. A new reading model gets a new row for every version.

**How the room is shared.** The best exchange gets up to 6,000 characters and each one after it half as much, down to 200. With nearly
even shares (900 characters for the best) the reply was 11,000 characters long and held 68% of the passage that answers in one message, against 84%, and
79.0% of the coding questions were answered right. The shape was chosen on recall-eval, so the other sets are the fairer check: on
LongMemEval's own chats it went from 93.5% to 95.6%, and on LoCoMo from 80.2% to 79.2%, within the noise.

**Ask the whole question.** For 106 LongMemEval questions we also had the searches that agents wrote. In the first 8 exchanges the
question as asked found 47.2% of the marked messages, an agent's first search 35.0% and its later ones 26.4%. The tool now says so.
This was measured on an earlier build of the same day.

**Speed.** On a copy of a real index of 803,236 messages a default search takes 0.17 to 0.24 s at the median, against 0.93 to 0.97 s before,
because no reranker runs. The process holds about 900 MB, as it did before.

These won nothing worth their time, so none is in it: rerankers of four sizes over the first hits, more lists of
keywords, a list of the newest messages, spreading the hits over more chats, and joining several phrasings of one question on
a person's own chats.

### LoCoMo and BEAM in full

On 2026-12-25 we ran both benchmarks whole, the way the public lists count them: LoCoMo's 1,540 questions without the adversarial
ones, and BEAM's 2,000 questions at its four sizes. A question gets one search of its own history, and Sonnet 5.6 answers from that reply.
In the last column Sonnet has memhole's search, timeline, zoom and rerank tools and uses them as often as it wants.

| Questions | Default search | `depth: "whole"` | Sonnet uses the tools |
|---|--:|--:|--:|
| LoCoMo, 1,540 | 91.0% | **94.0%** | |
| BEAM 100K, 400 | 74.9% | 77.8% | **79.5%** |
| BEAM 500K, 700 | 73.0% | **74.6%** | |
| BEAM 1M, 700 | 70.8% | **73.5%** | |
| BEAM 10M, 200 | 63.2% | 65.0% | **70.8%** |

**These marks are kinder than those [above](#right-answers-from-one-search).** The LoCoMo lists use a marker that is told to be generous and to accept an answer that
"touches on the same topic". Ours above refuses an answer that holds only a part of the key. On the same 240 questions the strict one
gave whole messages 83.3% and this one 93.8%, so 94.0% is no gain over 83.3%.

**We lead neither.** These are published scores, as listed on aimemorybenchmark.com ([LoCoMo](https://aimemorybenchmark.com/benchmarks/locomo),
[BEAM](https://aimemorybenchmark.com/benchmarks/beam)) and [past.dev](https://past.dev/benchmarks/beam) that day. A star marks a score that a
competitor measured, with a smaller reader:

| Benchmark | Published |
|---|---|
| LoCoMo | ByteRover 96.1, Zep 94.7, EverOS 94.4, MemoryLake 94.0, Past 93.1, Mem0 92.5, Hindsight 92.0 |
| BEAM 100K | past.dev 92.1, Hindsight 86.2 or 73.4, Graphon 83.3, Mastra 83.3, Cognee 79.0, ExaBase 76.9, Mem0 70.4*, Letta 69.2*, Zep 68.7* |
| BEAM 500K | past.dev 89.6, Hindsight 80.1 or 71.1, Honcho 64.9 |
| BEAM 1M | past.dev 90.7, Graphon 80.7, Mastra 80.6, Hindsight 79.1 or 73.9, ExaBase 75.0, Mem0 64.1, Honcho 63.1 |
| BEAM 10M | past.dev 85.0, Graphon 73.0, ExaBase 68.0, Cognee 67.0, Mastra 66.4, Hindsight 64.1, MemOS 56.8, Zep 56.1*, Mem0 48.6 |

A place in these lists is rough, for five reasons:

- Everyone picks a reader and a marker. Mastra's same BEAM answers got 82.4% from one marker and 71.5% from another.
- Hindsight has two sets of scores, both its own. past.dev lists the higher and aimemorybenchmark.com the lower, and we stand between them up to 1M.
  Cognee's come from a single conversation, with the retrieval tuned on it.
- An audit named on the LoCoMo list puts a perfect system at 93.57%, because the key has errors. A score above that owes something to a lenient marker, ours too.
- The BEAM prompt that past.dev and ExaBase use holds parts of the answer key, such as the topics of an ordering question already
  numbered. Ours is Mem0's prompt from the open Agent Memory Benchmark, which has none.
- The weights of our search were fitted on ten sets, and LoCoMo and BEAM 100K are two of them. The three larger BEAM sizes are not.

**Where BEAM loses.** The score by type of question, for whole messages and, in brackets, with the tools:

| Type | 100K | 500K | 1M | 10M |
|---|--:|--:|--:|--:|
| Put things in order | 54.3 (52.1) | 39.0 | 52.8 | 43.5 (60.1) |
| Summarize | 52.3 (56.5) | 59.7 | 47.7 | 46.9 (58.3) |
| Combine many chats | 67.4 (72.9) | 69.8 | 66.2 | 36.3 (41.9) |
| Dates and times | 89.4 (89.4) | 71.0 | 71.7 | 50.6 (70.6) |
| The other six, lowest to highest | 76.2 to 91.6 (78.1 to 94.7) | 77.1 to 95.2 | 73.1 to 90.5 | 66.6 to 85.0 (65.3 to 86.2) |

The share of the marked messages that one whole-message reply shows:

| | 100K | 500K | 1M | 10M |
|---|--:|--:|--:|--:|
| Ordering and summaries | 38% | 21% | 16% | 8% |
| The other types | 84% | 83% | 70% | 62% |

An ordering question at 10M marks 38 messages on average, more than one reply can hold, so no ranking fixes that row. In the other row the search
misses most on dates (33% shown at 10M) and on standing instructions (32%). "Always include latency targets" shares few words with
the question it applies to, and "how many days between A and B" names two things in one query. We tried to rank such a question's parts on
their own as well. Among the first 20 exchanges that made 16 questions better and 9 worse over the four sizes and a third of LoCoMo (p = .23),
and cutting at every "and" made more worse than better, so neither is in.

Several searches make up for part of it, at a price: at the median 61,000 tokens a question at 100K and 81,500 at 10M, summed over all steps, against
about 9,000 for one search. Some of what is left is the key: it wants "four" features of an app for which the chats
name many more.

**The recipe.** Sonnet and Sol as [above](#right-answers-from-one-search), in two rounds of marks, with the judges' words published for each benchmark. The default
search and whole messages were marked together, and so were whole messages and the tools at 100K and 10M, in a marking of their own that both columns show. BEAM
gives 0, a half or 1 for each point of its rubric, and ordering counts by Kendall's tau-b, scaled to 0 to 1. Multiplying that by the share of topics
found, which is stricter, takes 1.6 to 2.1 points off each BEAM score. The clock stands at the last message of each
history. The default search is the code of #712, whole messages and the tools that of #713.

A first run gave LoCoMo 91.2% and 93.3% in one round, but its indexes had never been marked as finished, so every reply warned that messages might be
missing. We fixed that and ran it again. The replies for the coding chats and the 240 LoCoMo questions [above](#right-answers-from-one-search) had the same warning, before and
now alike, so the comparison holds.

### Sentence search on one large index

The table above gives each question its own 48 chats, where the candidate pool already holds almost everything.
Here all 246,738 messages sit in one index and each of the 479 questions is asked of the whole pile (2026-12-22).
The figures are the share of marked evidence turns among the first results.

| | @5 | @10 | @20 | @30 | @40 |
|---|--:|--:|--:|--:|--:|
| one vector per passage (before) | 35.2 | 43.1 | 49.2 | 52.3 | 52.5 |
| one bit vector per sentence | **40.3** | **47.0** | **55.6** | **61.0** | **63.1** |

A default search went from 20 hits to 30 with it, so it went from 49.2% to 61.0%: 100 questions better,
6 worse (paired bootstrap 95% CI +9.6 to +14.6 points). The reply still shrank. On the 259 questions with a short
answer it went from 20,325 to 14,449 characters, because a long message shows only its sentences nearest the question,
and it showed that answer inside an evidence turn for 43.6% of them, against 37.5%.

With each question on its own 48 chats the two tie: 78.3 against 76.3 at 5, 88.3 against 87.6 at 10 and 94.2 against
94.9 at 20, none of them significant. The gain comes with the size of the index.

Here is how 1.22 and 1.23 compare on the full index:

| | 1.22 | 1.23 |
|---|--:|--:|
| Vectors searched | 313,597 passages | 2,582,881 sentences |
| Size per vector | 3,072 bytes | 96 bytes |
| Search index in RAM, default search | 972 MB | 268 MB |
| Short-text indexing on an RTX 5070 Ti | 177 per second | 825 per second |

That indexing speed was measured on 3,144 sentences, sent as 4 requests of 64 across 32 server slots instead of one request of 200 across 4 slots.
Passages of 1,200 characters or more still index at 47 per second, and 1.23 indexes every sentence in addition to the passages, so building a whole index from scratch is not 4.7 times faster.

From 1.23 to 1.26 whole-message search (`depth: "whole"`) ranked by passage and added the messages the sentences found. Since 1.27.0 it
takes them from the [ranked exchanges](#search-by-exchange). Marked messages returned within 20 KiB, of 896, on 1.23:

| Ranked by | Own 48 chats | One index |
|---|--:|--:|
| passage (1.22) | 888 | 462 |
| sentence | 885 | 553 |
| **passage, plus the sentences' extra messages** | **888** | **548** |

On one index that is 88 questions better and 9 worse than passages alone. The three do not differ significantly on
48 chats. It read both kinds of vector, so the first whole-message search took the search memory on this index from
268 MB to 1,231 MB, against 972 MB for passages alone. Since 1.27.0 it reads what the default search reads.

### Questions that name a day

A question such as "What did Caroline do on 7 May 2023?" says when, and the search used to read the date as three more words.
Since 1.27.0 an exchange with a message from around the named day or month gets a fixed bonus, and the nearest of them are always
weighed. Nothing from another day is left out. We asked every question that names one, on 2026-12-25. The share with a marked message in the first 8 results:

| Questions | Before | 1.27.0 without the bonus | 1.27.0 | Better / worse than before |
|---|--:|--:|--:|--:|
| LoCoMo, 235 of 1,982 | 53.2% | 83.4% | **91.5%** | 93 / 3 |
| recall-eval, coding chats, 28 of 340 | 53.6% | 82.1% | **92.9%** | 11 / 0 |
| BEAM 100K, 2 of 355 | 100% | 100% | 100% | 0 / 0 |

A result is a whole chat now. Counting the first 8 exchanges alone, 1.27.0 gets 85.5% on LoCoMo and 85.7% on the coding chats.
The bonus does nothing for a question with no date in it. Relative dates such as
"last week", and stretches with one end such as "since July", are left alone. The caller gives `since` and `until` for those.

### Scripts without spaces

Until 1.27.0 the keyword search took a run of Chinese characters for one word. We asked the shipped `memory_search` the
Chinese questions of recall-eval (Apache 2.0) before and after the fix, on 2026-12-25, and counted how often a message that
answers the question was among the first 8 results. The last column adds the [search by exchange](#search-by-exchange), which ships in the same release:

| 100 questions each | Before | With the fix alone | Better / worse | 1.27.0 |
|---|--:|--:|--:|--:|
| Coding chats | 46 | 74 | 29 / 1 | **98** |
| Everyday chats | 82 | 97 | 15 / 0 | **100** |

On its 340 English questions about coding chats the fix changed no count, 149 of 240 and 66 of 100. Japanese, Korean, Thai,
Lao, Khmer and Burmese go the same way, and we have no questions to measure them with.

### Head to head, session level

**memhole puts a right chat in the first five for 495 of 500 questions (99.0%).** This is the measure MemPalace leads with
(`recall_any@5`), where it reports 96.6% for plain search. It also reports 98.4% for a tuned hybrid mode on 450 questions
and at least 99% once an LLM reranks the results ([its README](https://github.com/MemPalace/mempalace#readme), read
2026-12-22). memhole calls no LLM. All the right chats are in the first five for 464 of 500. Counting only the 479
questions with a marked message, as `npm run bench:lme:recall` does, it is 474 of 479 (99.0%).

The table below is an earlier test we ran on both tools ourselves.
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

<img alt="Seven changed decisions in real coding sessions, each asked three times. Right answers out of 21: memhole 21, MemPalace 18, agentmemory 21, deja-vu 18, Claude Code on chats 14, Claude Code on the repo 21." src="assets/decisions.png" width="1720" height="976">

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
Since 2026-12-16 the search reply carries a shorter instruction text than these agents read. On 70 other
questions, agents got 59 right with the short text and 57 with the long one.
[See the earlier method and misses](BLOG-agentic-memory.md).
