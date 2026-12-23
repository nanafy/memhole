import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-sentences-"));
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "index.db");
const { makeBackend } = await import("../core/backend.ts");
const { searchWithPool } = await import("../core/search.ts");
const { sentenceSpans, signBits, WINDOW } = await import("../core/sentences.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const cut = (t: string) => sentenceSpans(t).map(([a, b]) => t.slice(a, b));
const three = "The pump failed on Monday night. We ordered a new seal from Graz!\nIt arrives before the weekend, they said";
ok(cut(three).length === 3 && cut(three)[1] === "We ordered a new seal from Graz!", `a passage splits at marks and line breaks (${cut(three).length})`);
ok(cut("Yes. No. Maybe so, but ask the others first.").length === 1, "pieces under the minimum join the next one");
ok(cut("水泵在星期一晚上坏了，所以我们不得不停止整个生产线的工作。我们从格拉茨订购了一个新的密封件，希望它能在周末之前到达这里。").length === 2, "a CJK full stop ends a sentence with no space after it");
const long = "word ".repeat(300).trim(), parts = cut(long);
ok(parts.every((p) => p.length <= 400) && parts.join("") === long, `a sentence with no marks is cut at 400 characters and loses nothing (${parts.map((p) => p.length)})`);
ok(cut(" \n ").length === 0 && cut("👍").length === 1, "blank text has no sentence, and one emoji is one");

const be = makeBackend(), db = (be as any).db;
const row = (hash: string, text: string, over = {}) =>
  ({ source: "transcript", project: "p", session_id: hash, role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/c/${hash}.jsonl`, text, hash, kind: "conversation" as const, agent: "claude", tool: null, ...over });
const write = (r: ReturnType<typeof row>) => {
  be.writeRows([r], [[r.text]], [Array.from(fakeEmbed(r.text))]);
  return db.prepare("SELECT MAX(id) FROM docs").pluck().get() as number;
};
const filler = (n: number) => Array.from({ length: 30 }, (_, i) => `Paragraph ${n} ${i} covers budget${i} planning meeting${n} notes schedule${i} office${n} report${i}.`).join(" ");
const aside = "My sister Ingrid breeds alpacas near Tromso.";
const buried = write(row("buried", `${filler(1)} ${aside} ${filler(2)}`));
const other = write(row("other", "The ferry to Bergen leaves at seven."));
const elsewhere = write(row("elsewhere", `${filler(3)} ${aside} ${filler(4)}`, { project: "q", agent: "codex" }));
const tool = write(row("tool", "alpacas Ingrid Tromso output line", { source: "tool", kind: "tool", tool: "Bash" }));

let asked: string[] = [];
const embed = async (texts: string[]) => { asked.push(...texts); return texts.map((t) => Array.from(fakeEmbed(t))); };
const fill = (ms = Infinity) => { asked = []; return be.fillSentences(embed, ms, () => {}); };
const stored = () => db.prepare("SELECT count(*) FROM sentences").pluck().get() as number;

ok(!be.hasSentences(), "an index no sweep has filled searches its passage vectors");
const query = "Ingrid alpacas Tromso", ask = async (filters = {}) => (await searchWithPool(be, query, 10, filters, "relevance", true, fakeEncoder)).hits;
const before = await ask();
ok(before.every((h) => !h.sentences), "its hits carry whole passages");

ok(await fill() === 3 && stored() === 3, `a sweep fills every conversation passage and no tool output (${stored()})`);
ok(!asked.includes("The ferry to Bergen leaves at seven.") && asked.filter((t) => t === aside).length === 1,
  "a passage of one sentence reuses its own vector, and one sentence said twice is embedded once");
ok(be.hasSentences() && be.hasSentences({ source: "transcript" }) && !be.hasSentences({ source: "tool" }), "then the conversation lane searches sentences and the tool lane does not");
ok(await fill() === 0 && asked.length === 0, "a second sweep has nothing to do");

const after = await ask(), hit = after.find((h) => h.id === buried);
ok(hit?.sentences !== undefined && hit.passage!.includes(aside) && hit.passage!.length <= WINDOW, `a hit's passage is the part around the matching sentence (${hit?.passage?.length} characters)`);
ok(new Set([after[0]?.id, after[1]?.id]).has(buried) && new Set([after[0]?.id, after[1]?.id]).has(elsewhere), `the two messages with the aside lead (${after.map((h) => h.id)})`);
ok(!after.some((h) => h.id === tool), "tool output stays out of a normal search");
const knn = (f = {}) => be.sentenceKnn(fakeEmbed(aside), 100, f).map((c: number) => db.prepare("SELECT doc_id FROM chunks WHERE id = ?").pluck().get(c));
ok(knn().length === 3 && knn({ projectKeys: ["q"] }).join() === `${elsewhere}` && !knn({ excludeProjects: ["q"] }).includes(elsewhere) && knn({ agent: "codex" }).join() === `${elsewhere}`,
  "the scan carries the project and agent filters");
ok(knn({ since: "2026-10-28T00:00:00.000Z" }).length === 0 && knn({ until: "2026-10-28T00:00:00.000Z" }).length === 3, "and the time window");

const late = write(row("late", `${filler(5)} ${aside} ${filler(6)}`));
ok(knn().includes(late) && !(await ask()).find((h) => h.id === late)?.sentences, "a new turn is found by its passage's own vector before the sweep reaches it");
await fill();
ok(knn().slice(0, 3).includes(late), "and by its sentence after");
ok(be.sentenceKnn(fakeEmbed(aside), 2, {}).length === 2, "the scan returns no more than it was asked for");
be.forgetRows([], [], [{ id: late, session: "late", path: "/c/late.jsonl", project: "q" }]);
ok(knn({ projectKeys: ["q"] }).includes(late) && !knn({ projectKeys: ["p"] }).includes(late), "a turn moved to another project is filtered under the new one");
be.purgeDocs([late], "rm");
ok(stored() === 3 && !knn().includes(late), "a deleted passage takes its sentences along");

const { gather } = await import("../core/excerpt.ts");
const said = "One is first. Two is second. Three is third. Four is last.", at = (w: string): [number, number] => [said.indexOf(w), said.indexOf(".", said.indexOf(w)) + 1];
ok(gather(said, [at("Three"), at("One"), at("Two"), at("Four")], 32) === "One is first. … Three is third.…", `the best sentences that fit, in reading order (${gather(said, [at("Three"), at("One"), at("Two"), at("Four")], 32)})`);
ok(gather(said, [at("Two"), at("Three"), at("Two")], 60) === "…Two is second. Three is third.…", "neighbours stay joined and a sentence of two passages shows once");
ok(gather(said, [at("Two")], 5) === "…Two i…", "a sentence over the limit is cut");
const { searchTool } = await import("../core/tools.ts");
const tooled = await searchTool(be, { query, rerank: false }, {}, fakeEncoder) as { results: { id: number; text: string }[] }, shown = tooled.results.find((h) => h.id === buried)!.text;
ok(shown.includes(aside) && shown.length < 500, `a search shows the matching sentences of a long message (${shown.length} characters)`);

const used: string[] = [], real = { denseKnn: be.denseKnn, sentenceKnn: be.sentenceKnn };
for (const arm of ["denseKnn", "sentenceKnn"] as const) (be as any)[arm] = (...a: any[]) => { used.push(arm); return (real[arm] as any).apply(be, a); };
const wholeArms = async (args = {}) => { used.length = 0; const r = await searchTool(be, { query, depth: "whole", ...args }, {}, fakeEncoder) as { results: { id: number; text: string }[] }; return [used.join(), r.results] as const; };
const [arms, sent] = await wholeArms(), [armsK] = await wholeArms({ k: 5 });
Object.assign(be, real);
ok(arms === "denseKnn,sentenceKnn" && sent.find((r) => r.id === buried)?.text.includes(filler(2)) === true, `a whole-message search reads both lanes and sends the full message (${arms})`);
ok(armsK === "sentenceKnn", `with k it has no room for extras and ranks by sentence (${armsK})`);
const mixed = await searchWithPool(be, query, 10, { byPassage: true }, "relevance", true, fakeEncoder), spoken = await searchWithPool(be, query, 10, {}, "relevance", true, fakeEncoder);
ok(mixed.hits.every((h) => !h.sentences) && mixed.dense.join() === spoken.dense.join(), "its extras are the sentence search's own");

for (let i = 0; i < 60; i++) be.writeRows([row(`n${i}`, `Note number ${i} is here.`)], [[`Note number ${i} is here.`]], [Array.from(fakeEmbed(`Note number ${i} is here.`))]);
const part = await be.fillSentences(embed, 0, () => {});
ok(part === 25 && be.hasSentences() && be.sentenceKnn(fakeEmbed("Note number 0 is here."), 100, {}).length === 63, `a sweep out of time stops after a batch, and every passage still takes part (${part})`);
await be.fillSentences(embed, Infinity, () => {});
ok(db.prepare("SELECT count(*) FROM sentences").pluck().get() === 63, "the next one finishes it");
ok(Buffer.compare(db.prepare("SELECT bits FROM sentences ORDER BY chunk_id DESC LIMIT 1").pluck().get(), Buffer.from(signBits(fakeEmbed("Note number 59 is here.")))) === 0, "the bits are the vector's signs");
const code = "Part V80691311 failed the second test.", listed = `${filler(7)} ${code} ${filler(8)}`;
const byWord = write(row("byword", listed)); await fill();
const led = (words: string, keyword = true) => be.bestSentences([{ id: byWord, text: listed, passage: listed, keyword }], words.split(" "), fakeEmbed("Paragraph 7 3")).get(byWord)!.window.includes(code);
ok(led("the notes about V80691311"), "the sentence with the rare word leads over those with a common one");
const notes = "Those notes mention the ferry to Bergen and nothing else.";
for (let i = 0; i < 40; i++) write(row(`talk${i}`, `Some notes mention lunch number ${i}.`));
const lots = Array.from({ length: 8 }, (_, i) => { const text = `${filler(20 + i)} ${i ? "" : notes} Part Q5512 passed check ${i}. ${filler(40 + i)}`; return { id: write(row(`lot${i}`, text)), text, passage: text, keyword: true }; });
await fill();
ok(be.bestSentences(lots, ["which", "notes", "mention", "Q5512"], fakeEmbed(notes)).get(lots[0].id)!.window.includes("Part Q5512"), "a rare word leads even when every hit holds it");
ok(led("failing tests"), "a word counts in another form, as the keyword search found it");
ok(!led("V80691311", false), "a hit found by meaning is led by the nearest sentence");

const halves = [`${filler(9)} ${aside}`, `${filler(10)} The end.`], whole = halves.join(" ");
be.writeRows([row("halves", whole)], [halves], [halves.map((t) => Array.from(fakeEmbed(t)))].flat());
const split = db.prepare("SELECT MAX(id) FROM docs").pluck().get() as number; await fill();
db.prepare("DELETE FROM sentences WHERE chunk_id = (SELECT min(id) FROM chunks WHERE doc_id = ?)").run(split);
const bestOf = (passage: string) => be.bestSentences([{ id: split, text: whole, passage, keyword: false }], [], fakeEmbed(aside)).has(split);
ok(!bestOf(halves[0]) && bestOf(halves[1]), "a match in a waiting passage is shown from that passage, never from its neighbour");

db.exec("CREATE TABLE keep AS SELECT * FROM chunks; DROP TABLE chunks; ALTER TABLE keep RENAME TO chunks;");
be.close();
const reopened = makeBackend();
ok(!reopened.hasSentences() && (reopened as any).db.prepare("SELECT count(*) FROM sentences").pluck().get() === 0, "sentences of dropped passages are dropped too");
reopened.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
