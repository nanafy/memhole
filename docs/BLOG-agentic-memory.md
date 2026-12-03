# The memory benchmark everyone runs is measuring the wrong thing

*Written when memhole was called memory-search. The numbers are from that time, and the current ones are in [BENCHMARKS.md](BENCHMARKS.md).*

I gave my memory system a public benchmark score, felt good about it for an afternoon, then realized the number was lying. Not about the system. About what the system is *for*.

This is a writeup of that afternoon: how memory-search does on LongMemEval, why the honest number looked mediocre in exactly two categories, the two "obvious" fixes that both made it worse, and the thing that finally closed the gap. That last thing cost nothing. It was already sitting in the loop.

## The setup

memory-search is a local, offline memory index. It ingests every Claude Code transcript on my disk, embeds each turn on my own GPU (no LLM at index time), and serves hybrid retrieval: dense embeddings + BM25, RRF-fused, with a small cross-encoder reranker. Nothing exotic. The whole competitive class (Zep/Graphiti and friends) runs the same commodity stack. The differences are packaging and philosophy.

The one thing none of us had was a *public, confound-free number*. So I built one.

The metric is **recall@k of the gold evidence turns** on LongMemEval. Each question ships labels for exactly which turns in a ~50-session chat history support the answer. Recall@k asks: did we retrieve the right turn into the top *k*? It's the honest thing to measure, because it grades **retrieval**, the thing we built, instead of an end-to-end answer that rides whatever reader and judge you bolt on. (That end-to-end number is the trap half the field reports and then can't reproduce. We've been down that road. Controlling the confounds once moved one of our own margins from 88/33 to 100/63. Never again.)

Ran it on a 100-instance, category-balanced slice of the cleaned `_s` set: 49,796 turns indexed into a throwaway db, retrieval scoped per question.

## The number

```
category                     r@5    r@10   pool
knowledge-update            94.8   96.9  100.0
temporal-reasoning          86.9   91.0  100.0
single-session-user         82.4   88.2  100.0
single-session-assistant    81.3   87.5  100.0
single-session-preference   50.0   70.6   98.0
multi-session               46.0   65.8   97.1
----------------------------------------------
OVERALL                     73.3   83.1   99.2
```

Overall recall@10 of 83 is respectable. But look at the two rows at the bottom. Multi-session and preference questions crater: recall@5 of 46 and 50. Retrieve five turns and half the time the evidence isn't in them.

That's the "gap." And the interesting column is the last one.

**Pool recall, the retrieval ceiling, is 97–99% everywhere.** The evidence turn is almost always *retrieved into the candidate pool*. It's not ranked into the top few. So this was never a retrieval-reachability problem. It's a ranking problem, and a narrow one: on questions where the chat history is full of turns about the same topic, the one turn that carries the fact doesn't stand out.

I pulled a failing example to see it. Question: *"How many projects have I led or am currently leading?"* The top-10 for that exact query:

```
1. planning a project in Nigeria connecting 100 villages to water
2. congrats on your promotion to senior engineer, leading a team of five
3. launching a product feature in June, need a Gantt chart
4. how does your project differ from similar ones (Ethereum Mexico)
5. organizing a meeting with my team about the project plan
...
```

Every one contains the word "project." None is a gold evidence turn. The four turns that answer the question (a customer-data analysis project, a case competition, a research poster, a data-mining class project) are all sitting in the pool, drowned under near-identical topical chatter. Score on this question: **0 of 4.**

So: how do you make the needle stand out from hay that looks exactly like the needle?

## Two obvious fixes, both wrong

The reflexive move is a stronger reranker. Our shipped one is `jina-reranker-v1-tiny`, which is, as the name promises, tiny. So I swapped in `jina-reranker-v2-base-multilingual` behind an env flag and re-ran.

```
category            base r@10   jina-v2 r@10
multi-session          65.8         65.1
preference             70.6         58.8   (!)
overall                83.1         84.2
```

It helped the *easy* categories (temporal and knowledge-update went to 100) and **hurt the two I cared about**. Preference dropped twelve points. A stronger cross-encoder, faced with a dozen near-identical candidates, reshuffles the ties differently. The funny part: MemBukkit's own published research says the same thing in more words. *"A bigger reranker does not fix it,"* with a 568M model landing seven points *below* plain cosine. We reproduced their negative result without meaning to.

Second obvious fix: more retrieval lanes. Instead of one query, decompose into several weighted sub-queries and fuse, "like BM25 but for shortlists." I added a lane that runs BM25 over only the content terms of the question, fused it in, swept the weight.

```
config              multi-session r@10
base                     65.1
+term lane (w1)          59.0
+term lane (w2)          56.6   (worse with more weight)
```

Net negative, monotonically. On a conversational corpus, a lexical lane promotes tool-narration and filler that share keywords with the question. The literature already had this one: LongMemEval's own paper shows keyphrase-based keys scoring *below baseline*, and the only lane that helped them was built from **LLM-extracted facts**.

That was the tell. Every lever that failed was trying to cram intelligence into the retriever: a bigger model, a cleverer fusion, a hand-tuned lane. Every lever that *worked*, anywhere in the field, needed comprehension. Something that understands which turn states an answer, not which turn shares words with the question.

Which raised an annoying question. If the only thing that fixes this is an LLM, and I won't bolt an LLM into the retriever (cost, and the whole point of a local index), am I stuck?

No. I'd been staring at the wrong layer.

## The LLM was already in the room

memory-search doesn't get consumed by a top-k cut. It gets consumed by **Claude**, through MCP tools: `memory_search`, `memory_zoom`. And Claude, unlike a cross-encoder, can read a page of results, notice they're all the wrong thing, and *search again with a better query*.

The competitors that beat this benchmark do it by spending an LLM at query time. MemBukkit's winning config is iterative query decomposition, and it says so. But that's an LLM they build, run, and pay for as a pipeline component. For us, that LLM is the **caller**. It's already there, already holding the conversation. The intelligence everyone else engineers into their retriever, we get for free, because our front end is an agent.

So I stopped trying to fix retrieval and let Claude drive the actual tools. Same question, *"how many projects have I led?"*, but now Claude searches, reads, and reformulates, live, through the real MCP interface.

First query, the literal question: **0 of 4**, same drowning as before. Then Claude reads those ten results and notices the threads hiding in them. Someone mentions "presenting findings to my professor and classmates," someone else a "team of five engineers." So it searches again, specifically:

- `"analyzing customer data clustering project"` → gold turn 3549, **rank 1**. And that turn itself reveals another led-project: *"my Marketing Research class project, where I led the data analysis team."*
- `"case competition presentation consulting firm"` → gold turn 3650, **rank 2**.
- `"research poster social media influencers"` → gold turn 3738, **rank 2**.
- `"solo project data mining class purchase data"` → gold turn 3884, **rank 1**.

**4 of 4.** Every evidence turn surfaced at rank 1–2 of a *targeted* query it wrote after understanding what the evidence would say. The generic query couldn't separate the needle from the hay. Four specific queries each pulled one needle cleanly.

That's the whole mechanism: **comprehension-driven reformulation.** The retriever stays dumb and fast; the agent supplies the understanding of *how to ask*.

## Does it generalize, and did I cheat?

One example is a demo. So I drove the two hard categories through the tools, question by question, and got what looked like a great result: agentic reformulation lifted multi-session reachability from a single-shot recall@10 of 66 into the low 90s, preference too.

Then I realized I'd cheated.

I knew the gold evidence ids the whole time. That didn't taint the *queries* (those came from reading real results). It tainted the *stopping*. I knew there were exactly N turns to find and kept looping until I hit N, and after each search I could see which ids were still missing and aim the next one straight at them. A real agent gets none of that. It doesn't know the target count, and nothing tells it "you're still missing two." My low-90s were an oracle-guided upper bound wearing a lab coat.

So I ran it honestly: I spawned fresh agents that saw only the question, never the gold, told them to loop `memory_search` and `memory_zoom` until *they* judged the well dry, and report the ids they found. Then I scored those, blind.

```
question (evidence turns)     me, knowing the gold    blind agent
model kits (5)                       5/5                 4/5
projects led (4)                     4/4                 0/4
hotel / Miami (1)                    1/1                 1/1
                                    10/10                5/10
```

Knowing the answers was worth **half the recall.** That's the number I'd have shipped if nobody had made me check.

## The failure is the interesting part

The blind hotel agent nailed it with no hint. It reasoned, on its own, *"there's no Miami trip in here; what informs a hotel suggestion is the user's stated preferences,"* and searched for those (1/1). The model-kit agent looped through a zoom and a chronological sweep to 4/5, and got the *answer* right, five kits correctly named, even though it missed one redundant evidence turn.

The projects agent got **0 of 4.** Not by failing to search, but by reasoning to a *different, defensible* answer. Blind, it counted the software team of five, a water project, and a community event as "led," and explicitly excluded a case competition as "participated, not led." The benchmark's gold wants the academic thread instead, including a marketing-research class where the user "led the data analysis team." Two things are true at once:

- **A real retrieval gap.** That marketing-research turn *is* a clear led-project, but the phrase sits as a side clause inside a message that's mostly about *customer-data clustering*. A blind "projects I led" query never ranks it. I only found it in my oracle run because I'd seen the answer and searched its *content*. That's the honest ceiling on single-query recall, and it's real.
- **A debatable benchmark.** The gold's "led" includes solo coursework; the agent's stricter "led *people*" is arguably the better reading. LongMemEval's labels aren't gospel, and an agent that disagrees with one isn't automatically wrong.

That second point is what a recall@k table erases: sometimes the agent doesn't retrieve the labeled turn because it has reasonably decided the labeled turn isn't the answer.

## Measured at scale

The three-question probe scored what the agent *reported*. To isolate retrieval from judgment I measured the **working set** instead, whether the agent's searches surfaced the gold turn at all, across all 18 questions where single-shot retrieval fails, with fresh blind agents driving the real tools. Single-shot recall@10 on that subset averages 40%. Blind agent expansion reaches **93%** (98% multi-session, 86% preference). Every miss I inspected was reachable with more branching, not a wall.

Two follow-up questions were worth answering honestly.

**Is it the comprehension, or just the structure?** I rebuilt the loop as a deterministic operator: a `(seen, frontier)` fold that branches on heuristically-extracted entities, with no LLM anywhere. It reaches **86%**. So most of the win is *structural*. Traverse the corpus's own connections and the evidence surfaces, no understanding required. The reader's comprehension buys the last seven points, and only in one place: questions where membership is a semantic call ("a project I *led*", a doctor implied by "prescribed antibiotics") that a regex can't judge. On preference questions, which have rich proper-noun surfaces, the dumb operator ties the agent at 100%.

**Does reaching the evidence mean answering the question?** No, and this is what the recall number hides. I scored the agents' final answers against the gold on the factoid questions: **45% correct**. But the gap isn't retrieval. In every wrong case the agent had already reached the evidence and then *counted* differently. It found all six festival turns and answered "two." It excluded an old aquarium the user might not still own, because "currently have" is genuinely ambiguous. One miss was a tooling artifact, a dollar amount my bench harness had truncated. None was the memory failing to find. Answer-F1, the number the field races on, was grading the reader's judgment and the benchmark's own fuzziness, not the memory.

So I shipped the one change that follows from all of it, and it isn't a retriever change. It's **tool guidance**. The `depth` directive now teaches the agent to traverse: branch on the entities you read, zoom the hubs that list several things, keep a frontier so you never re-search the same thing, and stop when a pass turns up nothing new. With that discipline the expansion that took 30 calls takes 10, at identical recall.

## The number the field actually races on

Earlier I reported 45% answer-correctness. That was the eleven hardest *factoid* questions, and I scored them before catching a harness bug: the reader was never handed the question's date, which LongMemEval ships as metadata, so every "how many days ago" got a bare calendar date instead of a delta. Fix the date, widen to the full 100-question balanced set, and judge the preference rubrics the way the benchmark itself does, and the end-to-end answer accuracy is **94 of 100.**

I resisted leading with that number, because it's the confounded one this whole post warns about. So here it is with every confound labeled.

```
category                    correct
knowledge-update              16/16
single-session-assistant      16/16
temporal-reasoning            16/17
single-session-user           16/17
single-session-preference     16/17
multi-session                 14/17
----------------------------------
OVERALL                       94/100
```

The 94 is worth distrusting, so here's exactly what it's made of, sorted by how much judgment each pass needed:

- **66** are exact matches: a number or a string equals the gold. No judgment.
- **13** the crude auto-scorer marked wrong and was *itself* wrong. The agent answered "2 projects" and the scorer tripped on the word "five" in "five engineers"; "Valentine's Day" didn't string-match "February 14th." Reader objectively right, scorer buggy. Still no judgment about the answer.
- **15** are preference questions, where the gold is a *rubric* ("the user would prefer Adobe-specific resources") with no string answer. Those need a judge to decide if the answer honors the rubric, the same LLM-judge step every hosted system's number rides on.

So **79 of 100 carry no subjectivity at all.** The jump from 79 to 94 leans entirely on judging 15 preference answers, and I judged them with Claude, not the official GPT-4o judge, because this runs with no API. That's the one asterisk I can't paper over: on those 15, the thing being tested and the thing grading it are the same model family.

And the reason 94 can't be dropped into a leaderboard next to anyone else is sitting in Zep's own published numbers. Zep scores [63.8% on LongMemEval with a GPT-4o-mini reader and 71.2% with GPT-4o](https://blog.getzep.com/state-of-the-art-agent-memory/) — the same memory, the same dataset, **7.4 points** of swing from changing nothing but the model that reads the retrieved context. (Their full-context baselines, no memory at all, are 55.4% and 60.2%.) Our reader is a Claude agent that branches and re-reads, a different and more capable reader than either. So "94 vs 63.8" is not a fair fight, and I won't dress it up as one.

What survives the confound is narrower and I'll stand on it: the **79-of-100 floor** — the part that needs no judge and no charitable reading — already clears every full-context baseline and Zep's mini-reader config. And the six misses are the same story the rest of this post tells. Three are the benchmark arguing with a reasonable reader: "how many plants / tanks / weddings," where the agent counted 2, 2, and 4 against a gold of 3, 3, and 3, each a defensible reading of an ambiguous "currently have" or "this year," and I scored all three against us anyway. Two are real: a 26-versus-21-day subtraction, and a missed job title. One is a genuine preference miss, suggesting phone apps to a user whose rubric said *no phone before bed*. Not one miss was the memory failing to surface the evidence.

Caveats stay stapled to the number: 100-subset, not the full 500; the 15 preference calls are self-judged; the reader is an agent that reads more than a fixed top-k. Read it as directional, not a leaderboard cell. But even discounted hard, the floor is 79 and the shape holds.

## What it actually means

The standard memory benchmark reports recall@k of a single retrieval. That number assumes the consumer is a fixed top-k cut. For a memory system whose consumer is an **agent**, it measures the wrong thing. It grades the retriever's first guess and ignores the loop.

Single-shot recall@10 is 83; the retrieval *ceiling* is 99. That gap isn't closed by a bigger reranker or a cleverer lane. Every attempt at that made it worse. It's closed, in large part, by the caller reformulating until the reachable evidence comes up ranked. Not *all* of it, and not free of judgment. Comprehension cuts both ways: it finds the decoy preference nobody keyworded, and it argues with your gold labels. So the honest claim isn't a headline number, it's the *shape*, and every measurement here agrees on the shape. The retriever's job is **reachability** (done, 99%). The intelligence is the **caller**, which for us is free and already in the loop.

Which points somewhere useful. If the intelligence lives in the caller, the highest-leverage thing to tune isn't the retriever, it's the **tool guidance**: the paragraph that teaches the agent to reformulate on a topical drown, walk the timeline for a count, and (the big one) retrieve every candidate *before* judging which qualify. I built that into the tool, a `depth` knob that re-injects "you're not done" on every response, and measured it blind. A lean agent, told nothing but "use depth," now loops on its own and lifts the reachable-but-drowned evidence.

But the measurement also caught me overclaiming, twice. When I scored what the agent *reported*, I undercounted what it *retrieved*: it pulls candidates, reads them, rules them out, and never reports them (1 reported vs 3 retrieved, on the projects question). And when I'd earlier called retrieval "full," that was oracle-inflated. Blind, its searches reach *most* of the evidence, not all (3 of 4), limited by which reformulations it thinks to try. So it's three numbers, not one: **the corpus can reach every gold turn (4); the blind agent's searches reach most (3); it reports the few that survive judgment (1).** Only the middle gap, reformulation coverage, is something better looping can still close. The others are the agent answering correctly, and the benchmark arguing with a reasonable reader.

And the discipline that mattered most: I had to *cut* two changes that only helped this one dataset's score (and would have made real answers worse). Mining a benchmark for general failure-modes is how you improve a tool; tuning until its number hits 100 is how you overfit. The line between them is whether the change would help a corpus you never touched. That's the one test I still owe.

I didn't set out to build a smarter retriever. I set out to let the agent find what it had already stored. The dumb, fast, local index is exactly right for that. You just have to stop measuring it as if nobody's driving, and stay honest that the driver is imperfect too.

---

*Method notes: LongMemEval cleaned `_s`, 100-instance category-balanced subset, 49,796 turns; retrieval = EmbeddingGemma-300M + BM25, RRF, jina cross-encoder; gold = `has_answer` turns, scoped per question. Single-shot numbers are the full subset. The agentic numbers are the honest part, measured three ways on the hard questions: (a) what the agent **reports** as evidence (undercounts, since it drops candidates it reads-then-excludes); (b) its true **retrieval working set**, captured via a search-id trace (higher, e.g. 3/4 on the projects question vs 1/4 reported); (c) the corpus **ceiling**/pool (4/4, reachable). An oracle run where I knew the gold hit 10/10 but is contaminated (knowing the target sets when to stop). Reranker-swap and multi-lane experiments were measured and reverted; two tool-guidance tweaks tuned to this metric were also cut as overfit. The at-scale numbers reproduce from the repo scripts: 18 failing questions, fresh blind agents, working-set recall 93%; a model-free `(seen, frontier)` operator variant at 86%. End-to-end answer accuracy is 94/100 on the full balanced subset once the reader is handed the question date (the earlier 45% was the hardest-11 factoid slice, scored before that harness fix); 79 of the 94 need no judge (66 exact + 13 auto-scorer corrections), the other 15 are self-judged preference rubrics. Per-question verdicts are persisted in `_bench/qa-verdicts.json`; deterministic re-score via `_bench/qa-judge-final.mts`. Competitor figure: Zep 63.8% (GPT-4o-mini) / 71.2% (GPT-4o), full-context baselines 55.4% / 60.2%, from getzep.com. Held-out (cross-corpus) validation is not yet done. Scripts and raw numbers in the repo.*
