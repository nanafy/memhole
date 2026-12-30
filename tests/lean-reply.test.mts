import { hitIds } from "../scripts/codex-hook.mjs";
import { parseHits } from "../core/compact-list.mjs";
import { bestFirst } from "../core/whole-turns.mjs";
import { REPLY_MAX, fittedReply, leanReply } from "../core/lean-reply.ts";

let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) failed++; };

const hit = (id: number, file: string, extra: Record<string, unknown> = {}) => ({
  id, source: "transcript", agent: "claude", project: "-work-x", role: "user", ts: "2026-10-01T00:00:00Z",
  path: `C:/Users/u/.claude/projects/-work-x/${file}`, score: 0.03, identifiers: [] as string[], text: `turn ${id}`, ...extra,
});

const deep = { depth: "deep", keep_going: "advice", results: [hit(1, "a.jsonl"), hit(2, "b.jsonl", { identifiers: ["core/x.ts"] })] };
const out = JSON.parse(leanReply(deep));
check("shared fields are written once", out.same_for_every_hit.source === "transcript" && out.same_for_every_hit.project === "-work-x"
  && out.results.every((h: Record<string, unknown>) => !("source" in h) && !("agent" in h) && !("project" in h)));
const notes = [hit(1, "a.md", { source: "memory" }), hit(2, "b.md", { source: "memory" }), hit(3, "c.jsonl")];
const noted = JSON.parse(leanReply({ results: notes }));
check("folder plus path gives back each note's full path",
  noted.results.slice(0, 2).map((h: { path: string }) => noted.same_for_every_hit.folder + h.path).join() === notes.slice(0, 2).map((h) => h.path).join());
const chats = JSON.parse(leanReply({ results: [hit(1, "a.jsonl"), hit(2, "b.jsonl"), hit(3, "a.jsonl")], since_top: { results: [hit(4, "b.jsonl"), { id: 1, in_results: true }] } }));
check("a chat hit carries its chat's number in place of the file's path, the same one in both lists",
  chats.results.map((h: { chat: number }) => h.chat).join() === "1,2,1" && chats.since_top.results[0].chat === 2 && !JSON.stringify(chats).includes(".jsonl"));
const oneFile = JSON.parse(leanReply({ results: [hit(1, "opencode.db", { session: "a" }), hit(2, "opencode.db", { session: "b" }), hit(3, "s/subagents/agent-1.jsonl")] }));
check("two chats kept in one file get two numbers", oneFile.results[0].chat === 1 && oneFile.results[1].chat === 2 && !("session" in oneFile.results[0]));
check("a prompt an agent wrote for its helper is not the user's", oneFile.results[0].role === "user" && oneFile.results[2].role === "agent-prompt");
check("a time keeps its minutes", out.results[0].ts === "2026-10-01T00:00Z");
check("every hit's text is unchanged", out.results.map((h: { text: string }) => h.text).join() === "turn 1,turn 2");
check("only identifiers the text does not show are listed", !("identifiers" in out.results[0]) && out.results[1].identifiers[0] === "core/x.ts"
  && !("identifiers" in JSON.parse(leanReply([hit(1, "a.jsonl", { text: "see core/x.ts", identifiers: ["core/x.ts"] })]))[0])
  && JSON.parse(leanReply([hit(1, "a.jsonl", { text: "see #164", identifiers: ["#16", "#164"] })]))[0].identifiers.join() === "#16");
check("the advice and other fields stay, the score goes", out.keep_going === "advice" && out.depth === "deep" && !("score" in out.results[0]));
check("no indenting", !leanReply(deep).includes("\n"));

check("the hits come before the advice, with and without shared fields",
  [deep, { ...deep, results: [hit(1, "a.jsonl")] }].every((r) => leanReply(r).indexOf('"results"') < leanReply(r).indexOf("advice")));

const long = Array.from({ length: 30 }, (_, i) => hit(i, `${i}.jsonl`, { text: '"'.repeat(i % 2 ? 1200 : 40) }));
const big = { ...deep, results: long, since_top: { from: "", today: "", note: "", results: long.slice(0, 5) } };
const fitted = fittedReply(big), back = JSON.parse(fitted);
check("the sample is over the limit before the cut", leanReply({ ...big, results: [...long, ...long] }).length > REPLY_MAX);
const twice = fittedReply({ ...big, results: [...long, ...long] }), hits = JSON.parse(twice).results;
check("a long reply is cut under the limit and keeps every hit", twice.length <= REPLY_MAX && twice.length > REPLY_MAX - 500 && hits.length === 60);
check("only the long texts lose words", hits[0].text.length === 40 && hits[1].text.endsWith("…") && hits[1].text.length < 1200);
check("a long bare list is cut too", fittedReply([...long, ...long]).length <= REPLY_MAX && JSON.parse(fittedReply([...long, ...long])).length === 60);
check("a reply under the limit is untouched", fitted === leanReply(big) && back.results[1].text.length === 1200);

const mixed = JSON.parse(leanReply({ results: [hit(1, "a.jsonl"), hit(2, "b.jsonl", { source: "tool" })], not_found: 0 }));
check("a field that differs stays on each hit", mixed.results[0].source === "transcript" && mixed.results[1].source === "tool"
  && !("source" in mixed.same_for_every_hit));

const one = JSON.parse(leanReply({ results: [hit(1, "a.jsonl")] }));
check("a single hit keeps its own fields", one.results[0].source === "transcript" && !("same_for_every_hit" in one));

const bare = JSON.parse(leanReply([hit(1, "a.jsonl"), hit(2, "b.jsonl")]));
check("a bare list keeps its shape", Array.isArray(bare) && bare[0].source === "transcript" && bare[1].chat === 2);

const err = JSON.parse(leanReply({ error: "no project matches" }));
check("an error passes through", err.error === "no project matches");

const turns = [hit(1, "a", { chat: 1 }), hit(2, "a", { chat: 1 }), hit(3, "b", { chat: 2 })];
const wire = leanReply({ whole: true, results: turns });
check("Codex keeps whole ids from MCP content, newest first", hitIds({ content: [{ type: "text", text: wire }] }).join() === "3,2,1");
check("Codex keeps the ids of a zoom that opened several", hitIds({ content: [{ type: "text", text: JSON.stringify({ opened: [{ id: 7, turns: [{ id: 7, role: "user", ts: null, text: "x" }] }, { id: 9, turns: [{ id: 9, role: "user", ts: null, text: "y" }] }], not_found: [], left_out: [] }) }] }).join() === "7,9");
const tie = [{ source: "transcript", agent: "claude", project: "p", path: "/c", session: "s", exchanges: [{ place: 1, ts: null, turns: [[47, "user", "a".repeat(900)], [48, "assistant", "b".repeat(950)]] }] }];
check("a cut that makes texts equally long still names the nearest message", bestFirst(JSON.parse(leanReply(tie)))[0].id === 48 && bestFirst(JSON.parse(fittedReply(tie, 700)))[0].id === 48);
check("whole results group equal times only within a chat", JSON.parse(wire).conversations.length === 2);
check("compaction restores ids, dates, speakers and exact messages", JSON.stringify(parseHits(wire)) ===
  JSON.stringify(turns.map(({ id, role, text }) => ({ id, role, text, ts: "2026-10-01T00:00Z" })).reverse()));
check("a reply with chats and single messages gives both, best first", bestFirst([{ exchanges: [{ place: 2, ts: null, turns: [[21, "user", "x"]] }] }, hit(9, "b"), { exchanges: [{ place: 1, ts: null, turns: [[11, "user", "y"]] }] }]).map((m: { id: number }) => m.id).join() === "11,21,9");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
