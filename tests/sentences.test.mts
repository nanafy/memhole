import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import Database from "better-sqlite3";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-sentences-"));
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "index.db");
const { makeBackend } = await import("../core/backend.ts");
const { ftsQuery, hybridSearch } = await import("../core/search.ts");
const { matchTerms } = await import("../core/unspaced.ts");
const { openSentences, sentenceSpans, signBits, WINDOW } = await import("../core/sentences.ts");
const { STRIDE, differing } = await import("../core/bit-scan.ts");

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
const query = "Ingrid alpacas Tromso", ask = async (filters = {}) => hybridSearch(be, query, 10, filters, "relevance", true, fakeEncoder);
const before = await ask();
ok(before.every((h) => !h.sentences), "its hits carry whole passages");

ok(await fill() === 3 && stored() === 3, `a sweep fills every conversation passage and no tool output (${stored()})`);
ok(!asked.includes("The ferry to Bergen leaves at seven.") && asked.filter((t) => t === aside).length === 1,
  "a passage of one sentence reuses its own vector, and one sentence said twice is embedded once");
ok(be.hasSentences() && be.hasSentences({ source: "transcript" }) && !be.hasSentences({ source: "tool" }), "then the conversation lane searches sentences and the tool lane does not");
ok(await fill() === 0 && asked.length === 0, "a second sweep has nothing to do");

const owns = () => db.prepare("SELECT c.doc_id AS doc, s.own FROM sentences s JOIN chunks c ON c.id = s.chunk_id ORDER BY doc").all() as { doc: number; own: Buffer | null }[], kept = owns();
const signs = (text: string) => Buffer.from(signBits(fakeEmbed(text))), textOf = (id: number) => db.prepare("SELECT text FROM docs WHERE id = ?").pluck().get(id) as string;
ok(kept.length === 3 && kept.every(({ doc, own }) => (doc === other ? own === null : own!.equals(signs(textOf(doc))))), "a passage keeps its own vector too, and one of a single sentence has it already");
db.prepare("UPDATE sentences SET own = NULL").run();
ok(await fill() === 0 && asked.length === 0 && JSON.stringify(owns()) === JSON.stringify(kept), "rows an older memhole wrote get theirs on the next sweep, with no model");
db.exec("DROP INDEX sentences_own; ALTER TABLE sentences DROP COLUMN own");
ok((await ask()).some((h) => h.id === buried), "an index with no such column yet is searched as before");
openSentences(db); await fill();
ok(JSON.stringify(owns()) === JSON.stringify(kept), "and the next sweep adds it");

const many = 5000, bits = Uint32Array.from({ length: (many * STRIDE) / 4 }, (_, i) => Math.imul(i + 1, 2_654_435_761) ^ (i * 40_503)), probe = new Uint8Array(STRIDE).map((_, i) => (i * 37) & 255), bytes = new Uint8Array(bits.buffer);
const byHand = Array.from({ length: many }, (_, r) => { let n = 0; for (let b = 0; b < STRIDE; b++) for (let x = bytes[r * STRIDE + b] ^ probe[b]; x; x >>= 1) n += x & 1; return n; });
ok(differing(bits, probe).join() === byHand.join() && differing(new Uint32Array(0), probe).length === 0, `the scan counts the differing bits of ${many} rows, and of none`);

const after = await ask(), hit = after.find((h) => h.id === buried);
ok(hit?.sentences !== undefined && hit.passage!.includes(aside) && hit.passage!.length <= WINDOW, `a hit's passage is the part around the matching sentence (${hit?.passage?.length} characters)`);
ok(new Set([after[0]?.id, after[1]?.id]).has(buried) && new Set([after[0]?.id, after[1]?.id]).has(elsewhere), `the two messages with the aside lead (${after.map((h) => h.id)})`);
ok(!after.some((h) => h.id === tool), "tool output stays out of a normal search");
const knn = (f = {}) => be.sentenceKnn(fakeEmbed(aside), 100, f).map((c: number) => db.prepare("SELECT doc_id FROM chunks WHERE id = ?").pluck().get(c));
ok(knn().length === 3 && knn({ projectKeys: ["q"] }).join() === `${elsewhere}` && !knn({ excludeProjects: ["q"] }).includes(elsewhere) && knn({ agent: "codex" }).join() === `${elsewhere}`,
  "the scan carries the project and agent filters");
ok(knn({ since: "2026-10-28T00:00:00.000Z" }).length === 0 && knn({ until: "2026-10-28T00:00:00.000Z" }).length === 3, "and the time window");
ok(knn({ since: "2026-10-27T10:00:00.000Z" }).length === 3 && knn({ until: "2026-10-27T10:00:00.000Z" }).length === 0, "which holds its first instant and not its last");
const timeless = write(row("timeless", "A message with no date.", { ts: null })); await fill();
ok(be.docsOf(new Map([["timeless", [[0, 1]]]])).join() === `${timeless}` && be.docsOf(new Map([["timeless", null]])).join() === `${timeless}`, "a message with no date is taken as inside any time of its chat");
be.purgeDocs([timeless], "rm");
const undated = write(row("undated", "A note with no date.", { source: "memory", ts: null })), dated1 = write(row("dated", "A note from a file.", { source: "memory", ts: "2026-01-02T00:00:00.000Z" })); await fill();
const january = { since: "2026-01-01T00:00:00.000Z", until: "2026-02-01T00:00:00.000Z" };
ok(!knn({ until: "2099-01-01T00:00:00.000Z" }).includes(undated) && knn().includes(undated), "and never a message with no date");
ok(knn(january).join() === `${dated1}` && (be.setDocTs(dated1, "2026-03-02T00:00:00.000Z"), knn(january).length === 0), "a note whose file was written again moves with it, though no sentence of it changed");
be.purgeDocs([undated, dated1], "rm");

const late = write(row("late", `${filler(5)} ${aside} ${filler(6)}`));
ok(knn().includes(late) && !(await ask()).find((h) => h.id === late)?.sentences, "a new turn is found by its passage's own vector before the sweep reaches it");
const day = (from: string, to: string): [number, number] => [Date.parse(from), Date.parse(to)], ofLate = (...times: [number, number][]) => be.docsOf(new Map([["late", times]])).join();
ok(ofLate(day("2026-10-27", "2026-10-28")) === `${late}` && ofLate(day("2026-10-28", "2026-10-29")) === "" && ofLate(day("2026-10-28", "2026-10-29"), day("2026-10-27", "2026-10-28")) === `${late}`, "the messages of a chat are told by its session and by time, one the sweep has not reached among them");
await fill();
ok(knn().slice(0, 3).includes(late), "and by its sentence after");
ok(be.sentenceKnn(fakeEmbed(aside), 2, {}).length === 2, "the scan returns no more than it was asked for");
const lateOwn = () => (db.prepare("SELECT s.own FROM sentences s JOIN chunks c ON c.id = s.chunk_id WHERE c.doc_id = ?").pluck().get(late) as Buffer).toString("hex"), ownBefore = lateOwn();
const rival = new Database(process.env.MEMHOLE_DB!, { timeout: 0 }), purge = be.purgeDocs;
let blocked = false;
be.purgeDocs = (...args) => {
  try { rival.exec("INSERT INTO meta(key,value) VALUES ('rival','1')"); }
  catch (e: any) { if (e.code !== "SQLITE_BUSY") throw e; blocked = true; }
  purge.apply(be, args);
};
be.forgetRows([], [], [{ id: late, session: "late", path: "/c/late.jsonl", project: "q" }]);
be.purgeDocs = purge;
rival.close();
ok(blocked, "a forget reserves the writer before reading the row it moves");
ok(lateOwn() === ownBefore, "a turn moved to another project keeps its own vector");
ok(knn({ projectKeys: ["q"] }).includes(late) && !knn({ projectKeys: ["p"] }).includes(late), "a turn moved to another project is filtered under the new one");
be.purgeDocs([late], "rm");
ok(stored() === 3 && !knn().includes(late), "a deleted passage takes its sentences along");

const { gather } = await import("../core/excerpt.ts");
const said = "One is first. Two is second. Three is third. Four is last.", at = (w: string): [number, number] => [said.indexOf(w), said.indexOf(".", said.indexOf(w)) + 1];
ok(gather(said, [at("Three"), at("One"), at("Two"), at("Four")], 32) === "One is first. … Three is third.…", `the best sentences that fit, in reading order (${gather(said, [at("Three"), at("One"), at("Two"), at("Four")], 32)})`);
ok(gather(said, [at("Two"), at("Three"), at("Two")], 60) === "…Two is second. Three is third.…", "neighbours stay joined and a sentence of two passages shows once");
ok(gather(said, [at("Two")], 5) === "…Two i…", "a sentence over the limit is cut");
const row9 = "One aaa. Two bbb. Six ccc. Ten ddd. Mid eee. Few fff. Old ggg. New hhh. End iii.", ranks = (...words: string[]) => words.map((w): [number, number] => [row9.indexOf(w), row9.indexOf(w) + 8]);
const cutAt = (width: number, ...words: string[]) => gather(row9, ranks(...words), width);
ok(cutAt(34, "Mid", "One", "Ten", "Few", "Two", "End", "Six", "New", "Old") === "One aaa. Two bbb. … Ten ddd. Mid eee.…", "the best sentence brings its better neighbour along, and the next best place gets the rest of the room");
ok(cutAt(34, "Mid", "One", "Few", "Ten", "Two", "End", "Six", "New", "Old") === "One aaa. Two bbb. … Mid eee. Few fff.…" && cutAt(9, "End", "One", "New") === "…End iii.", "whichever side it is on, and alone when no more fits");
const { searchTool } = await import("../core/tools.ts"), { shownMessages } = await import("../core/whole-turns.mjs");
process.env.MEMHOLE_SNIPPET_CHARS = "100";
const shown: string = shownMessages(await searchTool(be, { query }, {}, fakeEncoder)).find((m) => m.id === buried).text;
ok(shown.includes(aside) && shown.includes("…") && shown.length <= 1500, `a search shows the matching sentences of a message that is longer than its room (${shown.length} characters)`);
delete process.env.MEMHOLE_SNIPPET_CHARS;

for (let i = 0; i < 60; i++) be.writeRows([row(`n${i}`, `Note number ${i} is here.`)], [[`Note number ${i} is here.`]], [Array.from(fakeEmbed(`Note number ${i} is here.`))]);
const part = await be.fillSentences(embed, 0, () => {});
ok(part === 25 && be.hasSentences() && be.sentenceKnn(fakeEmbed("Note number 0 is here."), 100, {}).length === 63, `a sweep out of time stops after a batch, and every passage still takes part (${part})`);
await be.fillSentences(embed, Infinity, () => {});
ok(db.prepare("SELECT count(*) FROM sentences").pluck().get() === 63, "the next one finishes it");
ok(Buffer.compare(db.prepare("SELECT bits FROM sentences ORDER BY chunk_id DESC LIMIT 1").pluck().get(), Buffer.from(signBits(fakeEmbed("Note number 59 is here.")))) === 0, "the bits are the vector's signs");
const code = "Part V80691311 failed the second test.", listed = `${filler(7)} ${code} ${filler(8)}`;
const byWord = write(row("byword", listed)); await fill();
const led = (words: string, keyword = true) => be.bestSentences([{ id: byWord, text: listed, passage: listed, keyword }], matchTerms(words), fakeEmbed("Paragraph 7 3")).get(byWord)!.window.includes(code);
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

const zh = write(row("zh", "我们决定把数据库迁移到SQLite，因为更简单。")), ja = write(row("ja", "先週データベースの移行を始めた。")), th = write(row("th", "เราย้ายฐานข้อมูลเมื่อวานนี้"));
const zhTool = write(row("zh-tool", "输出：数据库连接失败", { source: "tool", kind: "tool", tool: "Bash" }));
const keyword = (q: string, source?: string) => [...be.chunkDocs(be.bm25(ftsQuery(q), 20, source ? { source } as any : {})).values()].sort().join();
const allFound = () => keyword("数据库") === `${zh}` && keyword("移行") === `${ja}` && keyword("ฐานข้อมูล") === `${th}` && keyword("sqlite") === `${zh}` && keyword("数据库", "tool") === `${zhTool}`;
ok(allFound(), "the keyword search finds a word inside a run of Chinese, Japanese or Thai, in chats and in tool output");
ok(be.phraseDocs(["数据库迁移"]).join() === `${zh}` && !be.phraseDocs(["库据"]).length, "a phrase matches in its own order only");
ok(be.bestSentences([{ id: zh, text: "x", passage: "x", keyword: true }], matchTerms("数据库"), fakeEmbed("x")).size === 0, "a passage with no sentences yet is left out");
const asOlder = (table: string, id: number) => {
  const c = db.prepare("SELECT id, text FROM chunks WHERE doc_id = ?").get(id) as { id: number; text: string };
  db.prepare(`DELETE FROM ${table} WHERE rowid = ?`).run(c.id); db.prepare(`INSERT INTO ${table}(rowid, text) VALUES (?, ?)`).run(BigInt(c.id), c.text);
};
for (const id of [zh, ja, th]) asOlder("fts", id);
asOlder("fts_tool", zhTool);
const rowsBefore = db.prepare("SELECT count(*) FROM fts").pluck().get();
ok(!allFound() && be.phraseDocs(["先週データベースの移行を始めた"]).join() === `${ja}`, "before a sweep has stored them again, only the search for copies of a deleted text still finds a whole run");
ok(be.respaceKeywords(() => {}) === 4 && allFound(), "a sweep stores the passages of an older memhole again");
ok(be.respaceKeywords(() => {}) === 0 && db.prepare("SELECT count(*) FROM fts").pluck().get() === rowsBefore, "once, and it adds and loses none");
const later = write(row("later", "昨天的会议决定推迟发布"));
asOlder("fts", later);
ok(keyword("推迟") === "" && be.respaceKeywords(() => {}) === 1 && keyword("推迟") === `${later}`, "and one that an older memhole writes afterwards, with the next sweep");
const top = BigInt(db.prepare("SELECT id FROM chunks WHERE doc_id = ?").pluck().get(later) as number);
for (const s of ["vec WHERE rowid", "fts WHERE rowid", "chunks WHERE id"]) db.prepare(`DELETE FROM ${s} = ?`).run(top);
const reused = write(row("reused", "下周三讨论预算问题"));
asOlder("fts", reused);
ok(BigInt(db.prepare("SELECT id FROM chunks WHERE doc_id = ?").pluck().get(reused) as number) === top && be.respaceKeywords(() => {}) === 1 && keyword("预算") === `${reused}`, "also when its passage got the id of a deleted one");

for (let i = 0; i < 160; i++) write(row(`sync${i}`, "The pump meeting decided the budget on September 22.", { ts: `2025-0${1 + (i % 8)}-10T10:00:00.000Z` }));
const onDay = write(row("on-day", "Pump meeting notes: we go with the smaller one.", { ts: "2025-09-22T15:00:00.000Z" }));
const dated = async (q: string, filters = {}, sort: "relevance" | "recent" = "relevance") => (await hybridSearch(be, q, 5, filters, sort, false, fakeEncoder)).map((h) => h.id);
const asks = "what did the pump meeting decide on September 22, 2025";
ok((await dated(asks)).includes(onDay) && !(await dated("what did the pump meeting decide")).includes(onDay), "a message from the day a search names is found among many that match better");
ok(!(await dated(asks, { until: "2025-09-01T00:00:00.000Z" })).includes(onDay), "a window of the caller's own stands");
const copy = { source: "memory", agent: "claude-memory", hash: "same-note", session_id: null as any };
for (const [machine, ts] of [[null, "2025-06-01T10:00:00.000Z"], ["laptop", "2025-09-22T10:00:00.000Z"]] as const) {
  const text = "Seal supplier shortlist: Graz, Linz.";
  be.writeRows([{ ...row("same-note", text), ...copy, path: `/n/${ts}.md`, ts }], [[text]], [Array.from(fakeEmbed(text))], ...(machine ? [{ machine }] : []));
}
const shortlists = (await hybridSearch(be, "seal supplier shortlist from September 22, 2025", 10, {}, "relevance", false, fakeEncoder)).filter((h) => h.text.startsWith("Seal supplier"));
ok(db.prepare("SELECT count(*) FROM docs WHERE hash = 'same-note'").pluck().get() === 2 && shortlists.length === 1, `two machines' copies of one note take one place, also when only one is from that day (${shortlists.length})`);
await fill();

db.exec("CREATE TABLE keep AS SELECT * FROM chunks; DROP TABLE chunks; ALTER TABLE keep RENAME TO chunks;");
be.close();
const reopened = makeBackend();
ok(!reopened.hasSentences() && (reopened as any).db.prepare("SELECT count(*) FROM sentences").pluck().get() === 0, "sentences of dropped passages are dropped too");
reopened.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
