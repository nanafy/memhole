import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "memhole-restore-rules-")), file = join(dir, "home", "config.json");
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const name of ["MEMORY_DB", "MEMORY_SEARCH_CONFIG", "MEMORY_SEARCH_HOME", "MEMORY_HOME", "MEMORY_CONFIG"]) delete process.env[name];
Object.assign(process.env, { MEMHOLE_HOME: join(dir, "home"), MEMHOLE_DB: join(dir, "home", "memory.db"), MEMHOLE_CONFIG: file, CLAUDE_HOME: join(dir, "claude"), HOME: join(dir, "moved"), USERPROFILE: join(dir, "moved") });
mkdirSync(join(dir, "home"));

const { openDb } = await import("../core/db.ts");
const { tryLock } = await import("../core/file-lock.mjs");
const { forgetCuts, inCut } = await import("../core/forget-list.mjs");
const { markForgotten } = await import("../core/forget.ts");
const { folderRule } = await import("../core/index-values.mjs");
const { RestoreRefused } = await import("../core/restore-rows.ts");
const { backupRules, joinInto, joinRules, ruleLines, rulePart } = await import("../core/restore-rules.ts");
const { readWaits, waitLines } = await import("../core/restore-waits.ts");
const { ConfigBusy } = await import("../core/user-config.mjs");
const { readRules } = await import("../core/visibility.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
type Config = Record<string, any>;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const put = (c: Config | string) => writeFileSync(file, typeof c === "string" ? c : JSON.stringify(c, null, 2) + "\n");
const bytes = () => readFileSync(file, "utf8"), got = (): Config => JSON.parse(bytes());
const thrown = (run: () => unknown): Error | null => { try { run(); return null; } catch (e) { return e as Error; } };
const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;

const OLD = [100, 0, "a"], NEW = [200, 0, "b"], LISTS = ["hidden", "private.turns", "private.sessions", "private.projects"];
const listed = (c: Config, list: string): string[] => (list === "hidden" ? c.hidden : c.private?.[list.slice(8)]) ?? [];
const one = (list: string, values: string[], stamps: Config): Config => ({ ...(list === "hidden" ? { hidden: values } : { private: { [list.slice(8)]: values } }), syncClocks: { [list]: stamps } });
for (const list of LISTS) {
  const here = one(list, ["both", "bothNewer", "bothOlder", "byHand", "byHandBoth", "markOld", "markNew", "badStamp", "tieCounter"], { bothNewer: OLD, bothOlder: NEW, tieCounter: NEW, tieMachine: [200, 0, "c"], unmarkNew: NEW, unmarkOld: OLD, unmarkBare: OLD, unmarkSame: OLD, markOld: OLD, markNew: NEW, badStamp: [1] });
  const back = one(list, ["both", "bothNewer", "bothOlder", "byHandBoth", "tieMachine", "fresh", "unmarkNew", "unmarkOld", "unmarkBare", "unmarkSame"], { bothNewer: NEW, bothOlder: OLD, byHandBoth: NEW, tieCounter: [200, 1, "b"], tieMachine: NEW, fresh: OLD, unmarkNew: OLD, unmarkOld: NEW, unmarkSame: OLD, byHand: NEW, markOld: NEW, markNew: OLD, badStamp: NEW });
  const snap = JSON.stringify([here, back]), j = joinRules(here, back), after = listed(j.config, list), at = j.config.syncClocks[list];
  ok(same([...after].sort(), ["badStamp", "both", "bothNewer", "bothOlder", "byHand", "byHandBoth", "fresh", "markNew", "unmarkBare", "unmarkOld", "unmarkSame"]),
    `${list}: a value of the backup is added unless a newer stamped unmark here says no, and one here is taken away only when its mark has a stamp and the backup's unmark is newer (${after.join(" ")})`);
  ok(same(at, { bothNewer: NEW, bothOlder: NEW, tieCounter: [200, 1, "b"], tieMachine: [200, 0, "c"], unmarkNew: NEW, unmarkOld: NEW, unmarkBare: OLD, unmarkSame: OLD, markOld: NEW, markNew: NEW, badStamp: [1], fresh: OLD }),
    `${list}: the newer stamp is kept, a value taken from the backup has the backup's stamp, and a mark made by hand gets none, also one the backup holds with a stamp`);
  const hand = one(list, ["H"], {}), hides = one(list, ["H"], { H: OLD }), unhides = one(list, [], { H: NEW }), twice = (a: Config, b: Config) => listed(joinRules(joinRules(hand, a).config, b).config, list);
  ok(same(twice(hides, unhides), ["H"]) && same(twice(unhides, hides), ["H"]) && same(listed(joinRules(hand, unhides).config, list), ["H"]), `${list}: a mark made by hand stays through two restores, of which the later backup unmarks it`);
  const last = joinRules(hides, unhides).config;
  ok(listed(last, list).length === 0 && (list !== "hidden" || !("hidden" in last)) && JSON.stringify([here, back]) === snap, `${list}: the last value of a list can be taken away, and the join changes neither file it was given`);
  ok(same(Object.keys(j.patch).sort(), list === "hidden" ? ["hidden", "syncClocks"] : ["private", "syncClocks"]) && same(joinRules(j.config, back).patch, {}), `${list}: only that list and its stamps are in the patch, and a second join changes nothing`);
}
const two = { hidden: ["a"], private: { turns: ["b"] }, syncClocks: { hidden: { a: OLD }, "private.turns": { b: NEW } } };
ok(same(joinRules({}, two).config.syncClocks, two.syncClocks), "stamps taken in two lists are all kept");

const KEY = "-vault-team", FOLDER = "/vault-team", at = { syncClocks: { "private.projects": { [KEY]: OLD } } }, hides = (c: Config, path: string) => folderRule(c.private, c.aliasPairs).place("other", [path]);
const onA = { private: { folders: [FOLDER], projects: [KEY] }, ...at }, onB = { private: { projects: [KEY] }, ...at };
put(onA);
const asWas = `${statSync(file, { bigint: true }).mtimeNs} ${bytes()}`, intoA = thrown(() => joinInto(onB)), aNow = `${statSync(file, { bigint: true }).mtimeNs} ${bytes()}`;
put(onB);
const intoB = thrown(() => joinInto(onA)), b = got();
ok(intoA === null && aNow === asWas && same(joinRules(onA, onB).patch, {}) && intoB === null && same(b.private, { projects: [KEY], folders: [FOLDER] }) && same(b.syncClocks, at.syncClocks) && hides(onA, "/vault-team/chat") && hides(b, "/vault-team/chat"),
  `two synced machines join each other's backup: the one with the folder is not written, the other gains the folder and keeps the key, and the folder is private on both (${intoA?.message ?? intoB?.message ?? "joined"})`);

const CUT = "2026-03-01T00:00:00Z", EARLY = "2026-01-01T00:00:00Z", code = (n: number) => `memhole-forget-${id(n)}`;
const old: Config = {
  dbPath: "/old/memory.db", index: { agents: ["claude"], folders: ["/old/notes"] }, syncRulesAt: 9, sync: { name: "old" }, syncServer: "https://old.example",
  hidden: ["h-old", "h-both"], private: { turns: ["t-old"], sessions: [id(1)], projects: ["c--secret"], folders: ["/old/secret", "/both"] },
  forget: [{ session: id(2), at: "then", transcript: "/old/t/2.jsonl" }, { session: id(3), agent: "codex", scope: "index", at: "there" }, { session: id(4), from: EARLY }, { session: id(5), from: CUT }, { session: id(6) }, { call: code(7), at: "2026-01-01T00:00:00Z" }, { call: code(8), at: "2026-01-01T00:00:00Z" }, { session: "short" }],
  partCuts: { [id(1)]: ["p1", "p2"], [id(9)]: ["p9"] }, aliasPairs: [["c--secret", "c--renamed"], ["a", "b"]],
};
const young: Config = {
  dbPath: "/new/memory.db", index: { agents: "all", folders: [] }, syncRulesAt: 2, sync: { name: "new" }, recap: "off", repoRoots: { a: "/new/a" },
  hidden: ["h-new", "h-both"], private: { turns: ["t-new"], folders: ["/both", "/mine"], note: "kept" },
  forget: [{ session: id(3), at: "here" }, { session: id(4), from: CUT, at: "cut here" }, { session: id(5), from: EARLY }, { session: id(6), from: CUT, at: "was a cut" }, { session: id(0) }, { session: id(8), call: code(8) }, "junk"],
  partCuts: { [id(1)]: ["p2", "p3"] }, aliasPairs: [["a", "b"], ["x", "y"]],
};
put(young);
const joined = joinInto(old), now = got(), rules = readRules()!;
const untouched = ["dbPath", "index", "syncRulesAt", "sync", "recap", "repoRoots"];
ok(untouched.every((k) => same(now[k], young[k])) && now.syncServer === undefined && same(Object.keys(now), Object.keys(young)) && !("syncClocks" in now),
  "every setting of this machine is as it was, no key of the backup's file comes over, and a file and a backup without stamps get no syncClocks");
ok(["h-old", "h-new", "h-both"].every((h) => rules.hidden.includes(h)) && rules.hidden.length === 3 && same(rules.private.turns, ["t-new", "t-old"]) && same(rules.private.sessions, [id(1)]) && same(rules.private.projects, ["c--secret"]) && same(rules.private.folders, ["/both", "/mine", "/old/secret"]) && now.private.note === "kept",
  "the reader of the rules finds what either machine hid or made private, each private folder once, and the private block keeps its other keys");
const entry = (n: number) => now.forget.filter((e: Config) => e?.session === id(n));
ok([0, 2, 3, 6].every((n) => rules.forget.includes(id(n))) && rules.forget.length === 5 && same(entry(2), [{ session: id(2), at: "then" }]) && same(entry(3), [{ session: id(3), at: "here", agent: "codex", scope: "index" }]),
  "a chat forgotten on either machine is forgotten, and an entry here keeps its fields and gains those it lacks");
ok(same(entry(6), [{ session: id(6), at: "was a cut" }]) && same(entry(4), [{ session: id(4), from: EARLY, at: "cut here" }]) && same(entry(5), [young.forget[2]]) && rules.cuts!.get(id(4)) === EARLY && rules.cuts!.get(id(5)) === EARLY && rules.cuts!.size === 2 && joinRules({ forget: [{ session: id(1), from: CUT }] }, { forget: [{ session: id(1), from: EARLY }, { session: id(1), from: "soon" }] }).config.forget[0].from === "soon" &&
  [[CUT, "2026-13-01T00:00:00Z"], ["2026-13-01T00:00:00Z", EARLY]].every(([mine, theirs]) => inCut(forgetCuts(joinRules({ forget: [{ session: id(1), from: mine }] }, { forget: [{ session: id(1), from: theirs }] }).config), id(1), "2000-01-01T00:00:00Z")) &&
  joinRules({ forget: [{ session: id(1), from: "1970-01-01T00:00:00Z" }] }, { forget: [{ session: id(1), from: "1969-12-31T00:00:00Z" }] }).config.forget[0].from === "1969-12-31T00:00:00Z",
  "a whole forget wins over a cut of the same chat, and of two cuts the earlier start wins, whichever file has it, a start that is no time before every other");
ok(now.forget.filter((e: Config) => e?.call === code(7)).length === 1 && now.forget.filter((e: Config) => e?.call === code(8)).length === 1 && now.forget.includes("junk") && !now.forget.some((e: Config) => e?.session === "short") && same(now.forget.slice(0, young.forget.length).map((e: Config) => e?.session), young.forget.map((e: Config) => e?.session)),
  "a code that waits for its chat is carried over once, one this machine has settled is not, and an entry that names nothing stays here and does not come over");
ok(same(now.partCuts, { [id(1)]: ["p2", "p3", "p1"], [id(9)]: ["p9"] }) && same(now.aliasPairs, [["a", "b"], ["x", "y"], ["c--secret", "c--renamed"]]), "the parts cut out of a chat and the alias pairs hold both sides, each once");
const mark = () => { const s = statSync(file, { bigint: true }); return `${s.ino} ${s.mtimeNs}`; }, before = bytes(), written = mark(), again = joinInto(old);
ok(same(again.patch, {}) && bytes() === before && mark() === written, "a second join changes no byte and does not write the file");
ok(same(ruleLines(joined, "CONFIG"), [`Joined into CONFIG: 2 hidden, 5 private, 3 forgotten chats, 2 cut`, [id(2), id(6)].join(", "), "When indexing starts again, memhole deletes the files of these chats on this machine too, where it finds copies"]) && same(ruleLines(joinRules(young, backupRules(null))), ["The backup holds no rules"]) && same(joinRules(young, {}).patch, {}),
  "the lines count the backup's rules and name the forgotten chats whose files go, and not the Codex chat that keeps its files, and a backup with no config file joins nothing and says so");

const shown = rulePart(old, "atRestore"), later = rulePart(old, "atHoldEnd"), first = joinRules(young, shown), then = joinRules(first.config, later);
ok(same(Object.keys(rulePart(old)), ["hidden", "private", "aliasPairs", "forget", "partCuts"]) && same(Object.keys(shown), ["hidden", "private", "aliasPairs"]) && same(Object.keys(later), ["forget", "partCuts"]) && same(rulePart({ dbPath: "x", sync: {} }), {}) && same(Object.keys(rulePart({ syncClocks: {}, hidden: [] }, "atRestore")), ["hidden", "syncClocks"]),
  "the rules of a config file are the keys the join reads and no setting: the forget list and the cut parts wait for the end of the hold, and all else is joined at the restore");
ok(!("forget" in first.patch) && !("partCuts" in first.patch) && same(first.config.forget, young.forget) && same(first.config.partCuts, young.partCuts) && same(Object.keys(then.patch).sort(), ["forget", "partCuts"]) && same(then.config, joinRules(young, old).config) && same(first.holds.forgotten, []) && then.holds.hidden === 0,
  "the first part joins no forget and no cut part, the second joins nothing else, and both one after the other give what the whole join gives");
const cleanedUp = { session: id(2), agent: "codex", scope: "agent", native: "ab12ab12ab12ab12", at: "then", transcript: "/old/t/2.jsonl", plans: ["a-plan"], cleaned: "2026-01-01T00:00:00Z", later: 1 };
const fresh = joinRules({ forget: [{ session: id(3), from: EARLY, plans: ["mine"], cleaned: "here" }] }, { forget: [cleanedUp, { session: id(3), transcript: "/old/t/3.jsonl", plans: ["theirs"], at: "t3" }, { call: code(7), at: "2026-01-01T00:00:00Z", plans: ["p"] }] }).config.forget;
ok(same(fresh, [{ session: id(3), plans: ["mine"], cleaned: "here", at: "t3" }, { session: id(2), agent: "codex", scope: "agent", native: "ab12ab12ab12ab12", at: "then" }, { call: code(7), at: "2026-01-01T00:00:00Z" }]),
  `an entry from the backup names the chat and what the person chose, and carries no plan file, transcript path or clean-up time of the other machine, while an entry here keeps its own (${JSON.stringify(fresh)})`);
ok(same(ruleLines(first, "CONFIG", joinRules({}, later)), ["Joined into CONFIG: 2 hidden, 5 private", "9 forget rules of the backup wait in the index and are joined when the hold ends"]) && same(ruleLines(joinRules({}, { hidden: ["x"] }), "C", joinRules({}, { forget: [{ session: id(2) }] })), ["Joined into C: 1 hidden, 0 private", "1 forget rule of the backup waits in the index and is joined when the hold ends"]) &&
  same(ruleLines(joinRules({}, {}), "C", joinRules({}, {})), ["The backup holds no rules"]) && same(ruleLines(joinRules({}, { hidden: ["x"] }), "C", joinRules({}, {})), ["Joined into C: 1 hidden, 0 private"]),
  "at the restore the lines count what was joined and how many forget rules wait for the end of the hold");

const plain = { index: { agents: "all" } }, forgets = { forget: [{ session: id(2) }], recap: "off" };
put(plain);
joinInto(forgets);
ok(same(got(), { ...plain, forget: forgets.forget }), "forgotten chats alone put no private block, no syncClocks and no setting of the backup's into the file");
rmSync(file);
joinInto(old);
ok(same(Object.keys(got()).sort(), ["aliasPairs", "forget", "hidden", "partCuts", "private"]) && same(got().hidden, old.hidden), "with no config file one is made that holds the joined keys only");
rmSync(file);
joinInto({ index: { agents: [] } });
ok(!readdirSync(join(dir, "home")).includes("config.json"), "a backup without rules makes no config file");

put("{ not json");
ok(thrown(() => joinInto(old)) instanceof RestoreRefused && bytes() === "{ not json" && thrown(() => backupRules(Buffer.from("[1]"))) instanceof RestoreRefused && thrown(() => backupRules(Buffer.from("{"))) instanceof RestoreRefused && same(backupRules(Buffer.from('{"hidden":["x"]}')), { hidden: ["x"] }),
  "a config file that does not parse, here or in the backup, is refused and stays as it is");
put(plain);
const start = bytes(), seen: Config[] = [], no = thrown(() => joinInto(old, (after, here) => { seen.push(after, here, { free: tryLock(file + ".lock") }); throw new Error("no"); }));
ok(no?.message === "no" && seen[2].free === null && bytes() === start && same(seen[0].hidden, old.hidden) && same(seen[1], plain), "the judge sees the file as it would be and as it is with the config lock held, and what it throws leaves the file unwritten");
const release = tryLock(file + ".lock")!, busy = thrown(() => joinInto(old));
release();
ok(busy instanceof ConfigBusy && /^another mem is changing .*config\.json; try again in a moment$/.test(busy.message) && bytes() === start && !(thrown(() => joinInto({})) instanceof Error), "a held config lock is ConfigBusy with the words it always had, nothing is written, and the lock is free after");

const index = join(dir, "built.db"), db = openDb(index);
const row = db.prepare("INSERT INTO docs (source, project, session_id, path, hash, text) VALUES ('transcript', 'p', ?, 'f', ?, 't')");
const waits = (config: Config = {}) => readWaits(index, config), free = (config: Config = {}) => waitLines(waits(config)).length === 0;
row.run(id(1), "kept");
db.exec(`INSERT INTO sync_tomb (hash, key) VALUES ('gone', 'k'); INSERT INTO sync_scrub (key, file) VALUES ('k', '/old/t/1.jsonl'), ('k', ''); INSERT INTO forgotten (session) VALUES ('${id(2)}')`);
const done = { forget: [{ session: id(3) }], partCuts: { [id(1)]: ["cut", 7], [id(4)]: ["kept"] } };
ok(same(waits(done), { scrubs: 2, tombed: 0, forgotten: [], cuts: [], parts: 0, cutParts: [], pending: 0 }) && free(done), "tombs, forgotten chats and cut parts with no row left, and scrubs that wait, are restored: nothing is refused");
row.run(id(1), "gone");
ok(waits().tombed === 1 && same(waitLines(waits()), ["1 removed turn still in the index", "These deletes were not finished when the backup was written. They need the chat files, which this version cannot restore. Nothing was changed."]), "a removed turn whose row is still there is refused, with its count");
db.exec("DELETE FROM docs WHERE hash = 'gone'");
row.run(id(3), "a"); row.run(id(3), "b"); row.run(id(5), "c");
db.exec(`INSERT INTO forgotten (session) VALUES ('${id(5)}')`);
ok(free() === false && same(waits(done).forgotten, [id(3), id(5)]) && same(waits().forgotten, [id(5)]) && waitLines(waits(done))[0] === `2 forgotten chats with rows left: ${id(3)}, ${id(5)}`, "a forgotten chat with rows left is refused and named, from the forget list and from the table");
db.exec(`DELETE FROM docs WHERE session_id IN ('${id(3)}', '${id(5)}')`);
ok(free() && same(waits({ forget: [{ session: id(8), from: CUT }] }).cuts, [id(8)]) && waitLines(waits({ forget: [{ session: id(8), from: CUT }] }))[0] === `1 chat cut from a time on: ${id(8)}`, "a chat cut from a time on is refused, also with no row of it there");
row.run(id(1), "more");
ok(waits({ partCuts: { [id(1)]: ["kept", "more"] } }).parts === 2 && waitLines({ scrubs: 1, tombed: 2, forgotten: ["a"], cuts: ["b"], parts: 2, pending: 2 }).length === 6 && waits({ partCuts: { [id(1)]: ["kept", "other"], [id(4)]: ["kept"] } }).parts === 1 && waitLines(waits({ partCuts: { [id(1)]: ["kept"] } }))[0] === "1 part cut out of a chat with a row left", "a part cut out of a chat is refused while that chat still holds it, and not for another chat's row");
ok(waits({ forget: [{ call: code(7) }] }).pending === 1 && waitLines(waits({ forget: [{ call: code(7) }] }))[0] === "1 forget that names no chat yet", "a forget that names no chat yet is refused");

put(plain);
const theirs = { hidden: ["h-old"], forget: [{ session: id(2) }] }, judge = (after: Config) => { const lines = waitLines(waits(after)); if (lines.length) throw new RestoreRefused(lines.join("\n")); };
markForgotten({ session: id(1) });
const held = bytes(), late = thrown(() => joinInto(theirs, judge));
ok(free(theirs) && late instanceof RestoreRefused && late.message.startsWith(`1 forgotten chat with rows left: ${id(1)}`) && bytes() === held && same(got().forget.map((e: Config) => e.session), [id(1)]) && got().hidden === undefined,
  "a chat forgotten here while the restore waited is a forgotten chat with rows left: refused, and the file holds that forget and nothing of the backup's");
db.close();
const beside = () => readdirSync(dir).filter((n) => n.startsWith("built.db")).join();
const prepare = Database.prototype.prepare, said: string[] = [], was = readFileSync(index);
Database.prototype.prepare = function (this: Database.Database, sql: string) { if (!said.length) said.push(String(thrown(() => this.exec("UPDATE docs SET text = 'changed'"))?.message)); return prepare.call(this, sql); } as typeof prepare;
try { waits(done); } finally { Database.prototype.prepare = prepare; }
ok(beside() === "built.db" && /readonly/.test(said[0]) && readFileSync(index).equals(was), `reading the waiting deletes leaves no side file beside the built file, refuses a write and changes no byte of it (${beside()}; ${said[0]})`);

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
