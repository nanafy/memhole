import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "ms-repeats-"));
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "index.db");
process.env.CLAUDE_HOME = join(root, "claude");
delete process.env.MEMHOLE_EMBED_MODEL; delete process.env.MEMORY_EMBED_MODEL;

const { openDb, EMBED_DIM } = await import("../core/db.ts");
const { SqliteBackend } = await import("../core/backend.ts");
const { EMBED_MODELS } = await import("../core/models.ts");
const R = await import("../core/repeats.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const at = (c: number, rest: number, axis = 0) => { const v = new Array(EMBED_DIM).fill(0); v[axis] = c; v[rest] = Math.sqrt(1 - c * c); return v; };
const ASK = "please show me the board in the viewer";
type Said = { chat: string; day: number; text?: string; vec?: number[]; reply?: boolean; session?: string | null; ts?: string };
type Be = InstanceType<typeof SqliteBackend>;
let seq = 0;
function fresh(said: Said[]): Be {
  const be = new SqliteBackend(openDb(join(root, `t${++seq}.db`)));
  for (const s of said) {
    const row = (role: string, text: string, min: number) => ({ source: "transcript", project: "proj", session_id: s.session === undefined ? s.chat : s.session, role,
      ts: s.ts ?? `2026-10-${String(s.day).padStart(2, "0")}T10:0${min}:00.000Z`, path: `/projects/proj/${s.chat}.jsonl`, text, hash: `h${++seq}`, kind: "conversation", agent: "claude" });
    const rows = [row("user", s.text ?? ASK, 0)], vecs = [s.vec ?? at(1, 1)];
    if (s.reply) { rows.push(row("assistant", "Opened it in the viewer for you.", 1)); vecs.push(at(0, 500)); }
    be.writeRows(rows, rows.map((r) => [r.text]), vecs);
  }
  return be;
}
const open = { excludeProjects: [] as string[], visible: (ids: number[]) => new Set(ids) };
const groupsOf = async (said: Said[]) => (await R.findRepeats(fresh(said), open, 0.7)).groups;
const three: Said[] = [{ chat: "A", day: 1 }, { chat: "B", day: 2 }, { chat: "C", day: 3 }];

const g3 = await groupsOf(three);
ok(g3.length === 1 && g3[0].members.map((m) => m.chat).join() === "A,B,C", "the same ask in three chats is one group, oldest first");
ok((await groupsOf(three.slice(0, 2))).length === 0, "the same ask in two chats is no group");
const sameChat = await R.neighbours(new Float32Array([...at(1, 1), ...at(1, 1), ...at(1, 1)]), EMBED_DIM, ["A", "A", "B"], 0.7);
ok(JSON.stringify(sameChat) === "[[2],[2],[0,1]]", "two messages of one chat never pair, however close");
const wide = await groupsOf([{ chat: "A", day: 1 }, { chat: "B", day: 2, vec: at(0.71, 2) }, { chat: "C", day: 3, vec: at(0.71, 3) }, { chat: "D", day: 4, vec: at(0.69, 4) }]);
ok(wide.length === 1 && wide[0].lead === 1 && wide[0].members.map((m) => m.chat).join() === "A,B,C",
  "a group is its lead plus every message at 0.70 or more to it; 0.69 stays out");
ok((await groupsOf([...three.slice(0, 2), { chat: "C", day: 3, text: "show the board" }])).length === 0, "a three-word message is dropped");
ok((await groupsOf([...three.slice(0, 2), { chat: "C", day: 3, text: "API Error: 529 overloaded, try again" }])).length === 0, "harness text is dropped");
ok((await groupsOf(three.map((s) => ({ ...s, reply: true })))).length === 1, "a chat's last message is in: none of these has a next message");
ok((await groupsOf(three.map((s) => ({ ...s, session: null })))).length === 1, "a row with no session counts its file as the chat");

const two = await R.findRepeats(fresh([...three, ...["D", "E", "F"].map((chat, i) => ({ chat, day: 10 + i, text: "is this merged to the main branch", vec: at(1, 9, 8) }))]), open, 0.7);
ok(two.groups.length === 2 && two.groups[0].members[0].chat === "D", "the group asked last comes first");
ok(two.typed === 6 && two.months["2026-10"] === 6 && two.cut === 0.7, "the result counts the typed messages, in all and per month");

const none = await R.findRepeats(fresh(three), open, null);
ok(none.cut === null && none.groups.length === 0, "a model with no cut-off lists nothing");
ok(EMBED_MODELS["embeddinggemma-300m"].repeatCut === 0.7 && Object.values(EMBED_MODELS).filter((m) => m.repeatCut !== undefined).length === 1,
  "only the model the cut-off was measured on carries one");
ok((await R.findRepeats(fresh(three), open)).groups.length === 1, "the default is the running model's cut-off");

const N = 300, D = 64;
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
const vecs = new Float32Array(N * D);
const unit = (i: number) => { let s = 0; for (let k = 0; k < D; k++) s += vecs[i * D + k] ** 2; for (let k = 0; k < D; k++) vecs[i * D + k] /= Math.sqrt(s); };
for (let i = 0; i < N * D; i++) vecs[i] = rnd();
for (let i = 0; i < N; i++) unit(i);
const copy = (i: number, of: number, noise: number) => { for (let k = 0; k < D; k++) vecs[i * D + k] = vecs[of * D + k] + noise * vecs[i * D + k]; unit(i); };
for (let i = 1; i <= 140; i++) copy(i, 0, 0.3);
for (let i = 201; i <= 208; i++) copy(i, 200, 0.95);
const chats = Array.from({ length: N }, (_, i) => `c${i % 37}`);
const plain: number[][] = Array.from({ length: N }, () => []);
for (let a = 0; a < N; a++) for (let b = 0; b < N; b++) {
  let s = 0;
  for (let k = 0; k < D; k++) s += vecs[a * D + k] * vecs[b * D + k];
  if (a !== b && chats[a] !== chats[b] && s >= 0.7) plain[a].push(b);
}
const fast = await R.neighbours(vecs, D, chats, 0.7);
const around = plain[200].length;
ok(plain[0].length > 128 && around > 0 && around < 8, `the fixture has a row with ${plain[0].length} neighbours and one with ${around} of 8 near the cut-off`);
ok(JSON.stringify(fast) === JSON.stringify(plain), "the fast pair pass equals the plain loop, row for row");

const { repeatsTool } = await import("../core/tools.ts");
const { UNREADABLE } = await import("../core/visibility.ts");
const { EMBED } = await import("../core/models.ts");
const config = (c: unknown) => writeFileSync(join(root, "config.json"), typeof c === "string" ? c : JSON.stringify(c));
const listOf = async (be: Be, mode = {}) => { const r = await repeatsTool(be, {}, mode); return "list" in r ? r.list : []; };
const be3 = fresh(three);
const lead3 = (await listOf(be3))[0]?.id ?? -1;
ok(lead3 > 0, "the tool lists the group of a plain index");
const hash3 = be3.docHashes([lead3 + 1]).get(lead3 + 1);
config({ hidden: [hash3] });
ok((await listOf(be3)).length === 0, "a hidden message is in no group, and the two chats left make none");
config({ private: { turns: [hash3] } });
ok((await listOf(be3)).length === 0 && (await listOf(be3, { private: true })).length === 1, "a private message is in a group only for a private session");
config("{ not json");
ok(((await repeatsTool(be3, {})) as any).error === UNREADABLE, "a config that does not parse shows nothing");
config({});
const spec = EMBED as { repeatCut?: number };
delete spec.repeatCut;
ok(/no cut-off measured/.test(((await repeatsTool(be3, {})) as any).error ?? ""), "a model with no cut-off says so");
spec.repeatCut = 0.7;

const five: Said[] = [0, 1, 2, 3, 4].flatMap((g) => ["A", "B", "C"].map((c, i) => ({ chat: `${c}${g}`, day: 3 * g + 1 + i, vec: at(1, 9, 20 + g), text: `this is ask number ${g} about the board` })));
const be5 = fresh(five);
let reads = 0;
const typed = be5.typed.bind(be5);
be5.typed = (ex) => { reads++; return typed(ex); };
const small = { page: 2, line: 90, chars: 500, member: 500 };
const walk = async (be: Be, lim: typeof small) => {
  const ids: number[] = [], sizes: number[] = [];
  for (let after: string | undefined, more = true; more && sizes.length < 9; ) {
    const p = (await repeatsTool(be, { after }, {}, lim)) as any;
    ids.push(...p.list.map((g: any) => g.id));
    sizes.push(p.list.length);
    after = p.after; more = after !== undefined;
  }
  return { ids, sizes };
};
const { ids: walked, sizes } = await walk(be5, small);
ok(sizes.join() === "2,2,1" && new Set(walked).size === 5 && walked.join() === [...walked].sort((a, b) => b - a).join(), "after walks every group once, newest first, with no gap and no repeat");
ok(reads === 1, "an index that did not change is grouped once for all its pages");
const tied = await walk(fresh([0, 1].flatMap((g) => ["A", "B", "C"].map((c, i) => ({ chat: `${c}${g}`, day: 1 + i, vec: at(1, 9, 20 + g) })))), { ...small, page: 1 });
ok(tied.sizes.join() === "1,1" && new Set(tied.ids).size === 2, "two groups last asked at the same time are both walked");
ok("error" in (await repeatsTool(be5, { after: "next" }, {}, small)), "an after value no page gave is an error");
const line = R.renderRepeats(await repeatsTool(be5, {}, {}, small));
ok(line.includes(`${walked[0]} · 3 chats · 3 days · 2026-10-13 to 2026-10-15 · 3 asks · this is ask number 4 about the board`) && /3 more group\(s\)\. Next page: after 2026-10-12T10:00:00\.000Z_\d+$/.test(line),
  "a list line carries the id, the counts, the dates and the lead, and the page ends with the next after");

const full = (await repeatsTool(be5, { ids: [walked[0], walked[1] + 1, walked[2], walked[3], 999999] }, {}, small)) as any;
ok(full.full.map((g: any) => g.id).join() === `${walked[0]},${walked[1]}` && full.full[1].members.length === 3, "a member's id reads its whole group");
ok(full.left_out.join() === `${walked[2]},${walked[3]}` && full.not_found.join() === "999999", "a full reply stops at its budget and names the groups left out and the ids in no group");
const tight = (await repeatsTool(be5, { ids: [walked[0]] }, {}, { ...small, chars: 100, member: 20 })) as any;
ok(tight.full[0].members.length === 1 && tight.full[0].members[0].text.length === 20 && tight.full[0].more.length === 2, "a group too long for one reply is cut, and the ids cut are named");
be5.writeRows([{ source: "transcript", project: "proj", session_id: "Z", role: "user", ts: "2026-10-20T10:00:00.000Z", path: "/projects/proj/Z.jsonl", text: "this is ask number 4 about the board", hash: "z1", kind: "conversation", agent: "claude" }],
  [["this is ask number 4 about the board"]], [at(1, 9, 24)]);
const grown = (await repeatsTool(be5, {}, {}, small)) as any;
ok(reads === 2 && grown.list[0].asks === 4 && grown.list[0].last === "2026-10-20", "a new message groups the index again");

const { repeatsMarkTool } = await import("../core/tools.ts");
const M = await import("../core/repeat-marks.ts");
const marksFile = join(root, "repeats.json"), target = join(root, "SKILL.md");
const marksOn = () => JSON.parse(readFileSync(marksFile, "utf8")) as { setup?: string; marks: Record<string, { verdict: string; target?: string; off?: true }> };
const listed = async (be: Be, all = false) => (await repeatsTool(be, { all })) as any;
const be6 = fresh(five);
be6.markFirstIndexDone();
const [m4, m3] = (await listOf(be6)).map((g) => g.id);
await repeatsMarkTool(be6, { id: m4 + 1, verdict: "dismissed" });
const hid = await listed(be6), shown = await listed(be6, true);
ok(!hid.list.some((g: any) => g.id === m4) && hid.settled === 1 && shown.list[0].id === m4 && /^dismissed \d{4}-\d\d-\d\d$/.test(shown.list[0].mark),
  "a dismissed group leaves the list, by the id of any message in it, and all lists it with its mark");
ok("error" in (await repeatsMarkTool(be6, { id: m3, verdict: "saved" })) && "error" in (await repeatsMarkTool(be6, { id: m3, verdict: "saved", target })) && "error" in (await repeatsMarkTool(be6, { id: 999999, verdict: "seen" })),
  "saved needs a file that exists, and an id in no group is an error");
writeFileSync(target, "a made-up skill");
await repeatsMarkTool(be6, { id: m3, verdict: "saved", target });
const quiet = !(await listed(be6)).list.some((g: any) => g.id === m3);
be6.writeRows([{ source: "transcript", project: "proj", session_id: "Z3", role: "user", ts: "2099-01-01T10:00:00.000Z", path: "/projects/proj/Z3.jsonl", text: "this is ask number 3 about the board", hash: "z3", kind: "conversation", agent: "claude" }],
  [["this is ask number 3 about the board"]], [at(1, 9, 23)]);
const again = (await listed(be6)).list.find((g: any) => g.id === m3);
ok(quiet && /^saved \d{4}-\d\d-\d\d, 1 ask\(s\) since$/.test(again?.mark ?? ""), "a saved group leaves the list until it is asked again, and comes back with the asks since");
rmSync(target);
const undone = (await listed(be6)).list.find((g: any) => g.id === m3);
ok(!!undone && undone.mark === undefined, "a saved mark whose file is gone is no mark");
await repeatsMarkTool(be6, { id: m4, verdict: "clear" });
ok((await listed(be6)).list.some((g: any) => g.id === m4) && !Object.values(marksOn().marks).some((m) => m.verdict === "dismissed"), "clear removes a mark");
await repeatsMarkTool(be6, { id: m4, verdict: "dismissed" });
const rest = (await repeatsMarkTool(be6, { verdict: "seen" })) as any, sorted = await listed(be6);
ok(rest.marked.length === 4 && Object.values(marksOn().marks).filter((m) => m.verdict === "dismissed").length === 1 && sorted.list.length === 0 && sorted.settled === 5 && typeof marksOn().setup === "string"
  && "error" in (await repeatsMarkTool(be6, { verdict: "dismissed" })), "seen with no id marks every group that has no mark and stamps the setup, and no other verdict takes no id");

const stamped = marksOn().setup!;
ok(M.startLive(root) === stamped && marksOn().setup === stamped && Object.keys(marksOn().marks).length === 5, "a start after the first sort keeps that moment and changes no mark");
rmSync(marksFile);
ok((await listed(be6, true)).list.every((g: any) => g.chats_at_setup === undefined), "with no start yet, a list row carries no count of chats at the start");
const started = M.startLive(root);
ok(!Number.isNaN(Date.parse(started)) && marksOn().setup === started && Object.keys(marksOn().marks).length === 0 && M.startLive(root) === started,
  "the first start records its moment with no marks, and a second start keeps it");
const counted = (await listed(be6, true)).list, grew = counted.find((g: any) => g.id === m3), still = counted.find((g: any) => g.id === m4);
ok(grew.chats_at_setup === grew.chats - 1 && still.chats_at_setup === still.chats,
  "a list row counts the chats asked in by the start, so a chat asked in after it is the difference");

writeFileSync(marksFile, JSON.stringify({ v: 1, marks: { elsewhere: { verdict: "dismissed", at: "2026-11-01T00:00:00.000Z" } } }));
const be7 = fresh(three);
be7.markFirstIndexDone();
await repeatsMarkTool(be7, { id: 1, verdict: "dismissed" });
ok(Object.keys(marksOn().marks).sort().join() === ["elsewhere", be7.docHashes([1]).get(1)].sort().join(), "a mark write keeps the mark of a message this index does not hold");
writeFileSync(marksFile, "{ not json");
const refused = (await repeatsMarkTool(be7, { id: 1, verdict: "dismissed" })) as any;
ok(/does not parse/.test(refused.error ?? "") && readFileSync(marksFile, "utf8") === "{ not json" && /does not parse/.test((await listed(be7)).error ?? ""),
  "a marks file that does not parse refuses the write and the list, and stays as it was");

writeFileSync(target, "a made-up skill");
writeFileSync(marksFile, JSON.stringify({ v: 1, marks: Object.fromEntries(["a", "b"].map((h) => [h, { verdict: "saved", at: "2026-11-01T00:00:00.000Z", target }])) }));
const freed = M.forgetMarks(["a", "b", "c"], (h) => h === "b");
ok(freed.join() === target && Object.keys(marksOn().marks).join() === "b", "a removed lead's saved file is named and its mark forgotten, and a hash the index still holds keeps its mark");
rmSync(marksFile);

const star = ["A", "B", "C", "D", "E"].map((chat, i) => ({ id: i + 1, ts: `2026-10-0${i + 1}T10:00:00.000Z`, chat, key: `k${i}` }));
const starNear = [[1, 2], [0, 2, 3, 4], [0, 1], [1], [1]];
const decided = R.formGroups(star, starNear, new Set(["k0"]));
ok(R.formGroups(star, starNear)[0].lead === 2 && decided.length === 1 && decided[0].lead === 1 && decided[0].members.length === 3, "a lead with a verdict forms its group first, around the same message");

const B = await import("../core/repeat-beam.ts");
const beam = B.beamPath(), beamOn = () => readFileSync(beam, "utf8");
const be8 = fresh(five);
be8.markFirstIndexDone();
const [n4, n3] = (await listOf(be8)).map((g) => g.id);
const noHome = (await repeatsMarkTool(be8, { id: n4, verdict: "saved", target })) as any;
ok(noHome.marked.length === 1 && noHome.beam === undefined && !existsSync(join(root, "claude")), "with no Claude Code home, a saved verdict writes no rules file");
mkdirSync(join(root, "claude"));
writeFileSync(target, "---\nname: board\ndescription: 'Show the board: open it in the viewer.'\n---\n# Board\n");
const told = (await repeatsMarkTool(be8, { id: n4, verdict: "saved", target })) as any;
ok(!!told.beam?.includes(beam) && existsSync(beam) && beamOn().startsWith(B.BEAM_MARK) && beamOn().includes(`\n- Show the board: open it in the viewer. · ${target} · asked in 3 chats · saved 2`) && !beamOn().includes("ask number"),
  "a saved verdict writes the rules file: the saved file's own description, its path and its counts, and no chat text");
be8.writeRows([{ source: "transcript", project: "proj", session_id: "Z4", role: "user", ts: "2099-01-01T10:00:00.000Z", path: "/projects/proj/Z4.jsonl", text: "this is ask number 4 about the board", hash: "z4", kind: "conversation", agent: "claude" }],
  [["this is ask number 4 about the board"]], [at(1, 9, 24)]);
await repeatsMarkTool(be8, { id: n3, verdict: "dismissed" });
ok(/ · asked in 4 chats · asked 1 time\(s\) since it was saved on \d{4}-\d\d-\d\d\n/.test(beamOn()), "a save that was asked again says so at the next verdict");
writeFileSync(beam, "# my own notes\n");
const mine = (await repeatsMarkTool(be8, { id: n3, verdict: "clear" })) as any;
ok(/is not memhole's file/.test(mine.beam) && beamOn() === "# my own notes\n", "a file at that path that memhole did not write is left as it is");
rmSync(beam);
await repeatsMarkTool(be8, { id: n3, verdict: "seen" });
const back = existsSync(beam);
await repeatsMarkTool(be8, { id: n4, verdict: "clear" });
ok(back && !existsSync(beam), "the rules file goes when no saved repeat is left to list");
writeFileSync(target, "# Board rule\n\nAlways open the viewer.\n");
const many = new Map(Array.from({ length: 12 }, (_, i) => [`s${i}`, { verdict: "saved" as const, at: `2026-11-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`, target }]));
const capped = B.beamText([], many)!.split("\n").filter((l) => l.startsWith("- "));
ok(capped.length === 10 && capped[0] === `- Board rule · ${target} · saved 2026-11-12`, "the rules file lists ten saved repeats at most, the newest save first, and a file with no description by its first words");

const { repeatsOfferTool, repeatsSaveTool } = await import("../core/tools.ts");
const Drafts = await import("../core/repeat-drafts.ts");
rmSync(marksFile, { force: true });
const be9 = fresh(five);
be9.markFirstIndexDone();
const [o4, o3, o2] = (await listOf(be9)).map((g) => g.id);
const markOf = (id: number) => (marksOn().marks as Record<string, { verdict: string; target?: string }>)[be9.docHashes([id]).get(id)!];
const draftAt = (kind: string, name: string) => join(root, "repeats-drafts", kind, `${name}.md`);
const skill = "---\nname: show-board\ndescription: Show the board in the viewer.\n---\n# Show the board\n";
const offer = (await repeatsOfferTool(be9, { id: o4 + 1, kind: "workflow", name: "show-board", text: skill })) as any;
const waiting = (await listed(be9)).list.find((g: any) => g.id === o4);
ok(offer.file === draftAt("workflow", "show-board") && readFileSync(offer.file, "utf8") === skill && /^offered \d{4}-\d\d-\d\d$/.test(waiting?.mark ?? "") && waiting.file === offer.file && !existsSync(join(root, "claude", "skills")),
  "an offer keeps its draft in the data folder and lists the group as offered with the draft's path, and writes nothing in the Claude home");
const refuses = async (a: object) => "error" in (await repeatsOfferTool(be9, { id: o3, kind: "rule", name: "ask-first", text: "Ask before a merge.\n", ...a }));
ok(await refuses({ kind: "skill" }) && await refuses({ name: "../up" }) && await refuses({ name: "Ask First" }) && await refuses({ text: " " }) && await refuses({ kind: "workflow" }) && await refuses({ id: 999999 })
  && !existsSync(join(root, "repeats-drafts", "rule")), "an unknown kind, a name that is no plain slug, an empty text, a workflow with no frontmatter or an id in no group keeps no draft");
await repeatsOfferTool(be9, { id: o3, kind: "rule", name: "ask-first", text: "Ask before a merge.\n" });
const swept = (await repeatsMarkTool(be9, { verdict: "seen" })) as any, afterSetup = await listed(be9);
ok(swept.marked.length === 3 && markOf(o4).verdict === "offered" && afterSetup.list.length === 2 && afterSetup.setup === marksOn().setup && R.renderRepeats(afterSetup).includes(", new repeats offered since 2"),
  "seen with no id leaves an offered group waiting on the list, and the reply says when new repeats began to be offered");

const skillFile = join(root, "claude", "skills", "show-board", "SKILL.md"), ruleFile = join(root, "claude", "rules", "ask-first.md");
const yes = (await repeatsSaveTool(be9, { id: o4 })) as any;
ok(yes.file === skillFile && readFileSync(skillFile, "utf8") === skill && markOf(o4).verdict === "saved" && markOf(o4).target === skillFile && !existsSync(offer.file) && beamOn().includes(`- Show the board in the viewer. · ${skillFile}`)
  && Drafts.savePath("note", "x").replaceAll("\\", "/").endsWith("/mem/x.md"), "a save writes the draft where its kind goes, marks the group saved with that file, lists it in the rules file and removes the draft");
ok(/no draft waits/.test(((await repeatsSaveTool(be9, { id: o4 })) as any).error ?? "") && "error" in (await repeatsSaveTool(be9, { id: 999999 })), "a group with no offer, or an id in no group, saves nothing");
writeFileSync(ruleFile, "my own rule\n");
await repeatsMarkTool(be9, { id: o2, verdict: "clear" });
const kept = (await repeatsSaveTool(be9, { id: o3 })) as any;
ok(/already exists/.test(kept.error ?? "") && readFileSync(ruleFile, "utf8") === "my own rule\n" && markOf(o3).verdict === "offered" && existsSync(draftAt("rule", "ask-first")) && await refuses({ id: o2 }),
  "a save never writes over a file: the file, the draft and the offer stay, and a new draft under that name is refused");
await repeatsMarkTool(be9, { id: o3, verdict: "dismissed" });
ok(markOf(o3).verdict === "dismissed" && !existsSync(draftAt("rule", "ask-first")) && await refuses({ name: "asked-again" }) && markOf(o3).verdict === "dismissed" && !existsSync(draftAt("rule", "asked-again")),
  "a no to an offer removes its draft, and no later offer replaces the no");
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "first-name", text: "One.\n" });
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "second-name", text: "Two.\n" });
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "second-name", text: "Two, drafted again.\n" });
const renamed = !existsSync(draftAt("rule", "first-name")) && readFileSync(draftAt("rule", "second-name"), "utf8") === "Two, drafted again.\n";
rmSync(draftAt("rule", "second-name"));
ok(renamed && (await listed(be9)).list.find((g: any) => g.id === o2)?.mark === undefined, "a group offered again keeps one draft, the newest, and an offer whose draft is gone is no mark");
const stray = join(root, "rule", "stray.md");
mkdirSync(join(root, "rule"));
writeFileSync(stray, "not a draft\n");
writeFileSync(marksFile, JSON.stringify({ v: 1, marks: { [be9.docHashes([o2]).get(o2)!]: { verdict: "offered", at: "2026-11-01T00:00:00.000Z", target: stray } } }));
const foreign = (await repeatsSaveTool(be9, { id: o2 })) as any;
await repeatsMarkTool(be9, { id: o2, verdict: "dismissed" });
ok(/no draft waits/.test(foreign.error ?? "") && existsSync(stray) && !existsSync(join(root, "claude", "rules", "stray.md")), "an offered mark on a file outside the drafts folder saves nothing, and its answer deletes nothing");
await repeatsMarkTool(be9, { id: o2, verdict: "clear" });
const said = join(root, "claude", "rules", "say-merged.md"), fixAt = draftAt("rule", "say-merged");
writeFileSync(said, "Say merged.\n");
await repeatsMarkTool(be9, { id: o2, verdict: "saved", target: said });
const fixRefused = "error" in (await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "other-name", text: "x\n" })) && "error" in (await repeatsOfferTool(be9, { id: o2, kind: "workflow", name: "say-merged", text: "x\n" }));
const fix = (await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "say-merged", text: "Say merged to main: yes or no.\n" })) as any;
const fixRow = (await listed(be9, true)).list.find((g: any) => g.id === o2), fixFull = ((await repeatsTool(be9, { ids: [o2] })) as any).full[0];
ok(fixRefused && fix.file === fixAt && markOf(o2).verdict === "saved" && (markOf(o2) as any).fix === fixAt && fixRow?.fix === fixAt && / fix offered$/.test(fixRow?.mark ?? "")
  && fixFull.saved_text === "Say merged.\n" && readFileSync(said, "utf8") === "Say merged.\n", "a fix of a saved rule keeps the rule saved and its text, and only a rule under its own name is a fix");
const fixed = (await repeatsSaveTool(be9, { id: o2 })) as any;
ok(fixed.file === said && readFileSync(said, "utf8") === "Say merged to main: yes or no.\n" && markOf(o2).verdict === "saved" && (markOf(o2) as any).fix === undefined && !existsSync(fixAt),
  "a save of a fix writes over its rule, keeps the group saved and removes the draft");
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "say-merged", text: "Another text.\n" });
await repeatsMarkTool(be9, { id: o2, verdict: "saved", target: said });
ok(readFileSync(said, "utf8") === "Say merged to main: yes or no.\n" && (markOf(o2) as any).fix === undefined && !existsSync(fixAt), "a no to a fix keeps the rule as it was and removes the draft");
await repeatsMarkTool(be9, { id: o2, verdict: "clear" });
rmSync(said);
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "gone-turn", text: "Three.\n" });
ok(M.forgetMarks([be9.docHashes([o2]).get(o2)!], () => false).length === 0 && !existsSync(draftAt("rule", "gone-turn")) && markOf(o2) === undefined, "a removed lead's draft goes with its mark, and is no file the person is told to delete");
const { answerOffer } = await import("../core/repeat-answer.ts");
const keyOf = (id: number) => be9.docHashes([id]).get(id)!;
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "keyed-no", text: "No to this.\n" });
const opened = answerOffer(keyOf(o2), "open") as any, dropped = answerOffer(keyOf(o2), "no") as any;
ok(opened.file === draftAt("rule", "keyed-no") && dropped.verdict === "dismissed" && dropped.beam_due === false && markOf(o2).verdict === "dismissed" && !existsSync(draftAt("rule", "keyed-no"))
  && /dismissed already/.test((answerOffer(keyOf(o2), "save") as any).error ?? ""), "open shows the draft, No dismisses it and drops it, and a second answer is refused");
await repeatsMarkTool(be9, { id: o2, verdict: "clear" });
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "keyed-yes", text: "Yes to this.\n" });
const keyedRule = join(root, "claude", "rules", "keyed-yes.md"), saidYes = answerOffer(keyOf(o2), "save") as any;
ok(saidYes.file === keyedRule && readFileSync(keyedRule, "utf8") === "Yes to this.\n" && saidYes.beam_due === true && markOf(o2).verdict === "saved" && markOf(o2).target === keyedRule && !existsSync(draftAt("rule", "keyed-yes")),
  "Save by key writes the draft where its kind goes, marks the group saved and says the rules file is due");
await repeatsOfferTool(be9, { id: o2, kind: "rule", name: "keyed-yes", text: "A sharper rule.\n" });
const viewFix = answerOffer(keyOf(o2), "open") as any, keptRule = answerOffer(keyOf(o2), "no") as any;
ok(viewFix.file === draftAt("rule", "keyed-yes") && keptRule.verdict === "saved" && keptRule.beam_due === true && readFileSync(keyedRule, "utf8") === "Yes to this.\n"
  && markOf(o2).target === keyedRule && (markOf(o2) as any).fix === undefined && !existsSync(draftAt("rule", "keyed-yes")),
  "View on a fix shows the new text, and No keeps the rule as it was, saved again from now");
ok(/is not one/.test((answerOffer("../x", "save") as any).error) && /no offer waits/.test((answerOffer("__proto__", "save") as any).error) && /no offer waits/.test((answerOffer("0123456789abcdef", "save") as any).error)
  && /no draft/.test((answerOffer("0123456789abcdef", "open") as any).error) && /no offer waits/.test((answerOffer("__proto__", "no") as any).error), "a key that is no key, or one with no verdict, saves and opens nothing");
const unsortedNo = answerOffer("0123456789abcdef", "no", undefined, "offer") as any, unsortedMark = M.readMarks().marks["0123456789abcdef"] as any;
ok(unsortedNo.verdict === "dismissed" && unsortedNo.beam_due === false && unsortedMark.verdict === "dismissed" && unsortedMark.via === undefined
  && /dismissed already/.test((answerOffer("0123456789abcdef", "no") as any).error), "No on a new repeat no sort has read dismisses it, counts toward no wait, and a second No is refused");
M.editMarks((f) => { delete f.marks["0123456789abcdef"]; });
await repeatsMarkTool(be9, { id: o2, verdict: "clear" });
rmSync(keyedRule);
ok(Drafts.opener("d.md", "win32").join() === "notepad.exe,d.md" && Drafts.opener("d.md", "darwin").join() === "open,-t,d.md" && Drafts.opener("d.md", "linux").join() === "xdg-open,d.md", "a draft opens in the system's own editor");

const Due = await import("../core/repeat-due.ts");
const { draftOffer } = await import("../core/repeat-answer.ts");
const { repeatsPoolTool } = await import("../core/tools.ts");
const DAY = 86_400_000, nov = (d: number) => `2026-11-${String(d).padStart(2, "0")}T00:00:00.000Z`;
const answers = (vs: string[], via: "offer" | null = "offer") => ({ v: 1 as const, marks: Object.fromEntries(vs.map((v, i) => [`a${i}`, { verdict: v as "dismissed", at: nov(i + 1), ...(via ? { via } : {}) }])) });
const waitAfter = (vs: string[]) => (Date.parse(Due.offerState(answers(vs)).next!) - Date.parse(nov(vs.length))) / DAY;
const no = "dismissed";
ok([[no], [no, no], [no, no, no], [no, no, no, no], [no, no, no, "saved"]].map(waitAfter).join() === "7,14,28,28,7" && Due.offerState(answers([no, no], null)).next === undefined,
  "the wait is a week after one No, two weeks after two in a row, four weeks after three or more, a week after a save, and a verdict given outside an offer moves nothing");
const dueHome = join(root, "due"), t0 = Date.parse(nov(10));
mkdirSync(dueHome);
const firstCheck = Due.claimCheck(false, dueHome, t0), sameMoment = Due.claimCheck(false, dueHome, t0), nextDay = Due.claimCheck(false, dueHome, t0 + DAY);
const weekLater = Due.claimCheck(false, dueHome, t0 + Due.CHECK_DAYS * DAY);
ok(firstCheck.claimed && firstCheck.setup === nov(10) && !sameMoment.claimed && !nextDay.claimed && weekLater.claimed && weekLater.before === nov(10) && weekLater.checked === nov(17),
  "the first check records the start, a second at the same moment or the next day gets no claim, and a week's claim says which stamp it replaced");
const forced = Due.claimCheck(true, dueHome, t0 + 7 * DAY + 1);
ok(forced.claimed && forced.checked === nov(17), "a forced check claims at any time and stamps nothing");
const waitDraft = join(dueHome, "repeats-drafts", "rule", "wait-for-me.md");
mkdirSync(join(waitDraft, ".."), { recursive: true });
writeFileSync(waitDraft, "# Wait for me\n");
M.editMarks((f) => { f.marks.w = { verdict: "offered", at: nov(12), target: waitDraft }; }, dueHome);
const held = Due.claimCheck(false, dueHome, t0 + 3 * DAY);
M.editMarks((f) => { f.marks.w = { verdict: "dismissed", at: nov(13), via: "offer", kind: "rule" }; }, dueHome);
const tooSoon = Due.claimCheck(false, dueHome, t0 + 9 * DAY), weekOn = Due.claimCheck(false, dueHome, t0 + 14 * DAY);
ok(!held.claimed && held.waiting.length === 1 && held.waiting[0].about === "Wait for me" && held.waiting[0].kind === "rule" && !tooSoon.claimed && tooSoon.next === nov(20) && weekOn.claimed,
  "a waiting draft is listed, no check comes before a week after a No has passed, and one comes once it has");
const collectHome = join(root, "collect"), collectDraft = join(collectHome, "repeats-drafts", "rule", "still-here.md");
mkdirSync(join(collectDraft, ".."), { recursive: true });
writeFileSync(collectDraft, "# Still here\n");
M.editMarks((f) => { f.setup = nov(1); f.checked = nov(1); f.marks.w = { verdict: "offered", at: nov(2), target: collectDraft }; }, collectHome);
const withDraft = Due.claimCheck(false, collectHome, Date.parse(nov(9)));
ok(withDraft.claimed && withDraft.waiting.length === 1, "a draft that waits does not stop the weekly check, so drafts collect");

rmSync(marksFile, { force: true });
const grownSaid: Said[] = [...five, ...([["D0", 25, 0], ["D1", 7, 1], ["E1", 26, 1], ["D2", 27, 2], ["D4", 28, 4], ["E4", 29, 4]] as const)
  .map(([chat, day, g]) => ({ chat, day, vec: at(1, 9, 20 + g), text: `this is ask number ${g} about the board` }))];
const beP = fresh(grownSaid);
beP.markFirstIndexDone();
const start = "2026-10-20T00:00:00.000Z", foundP = await R.findRepeats(beP, open, 0.7);
const numberOf = (g: { said: { text: string }[] }) => Number(/number (\d)/.exec(g.said[0].text)![1]);
const four = { ...R.POOL, chats: 4, days: 3650 }, nowP = Date.parse("2026-10-30T00:00:00.000Z");
const poolAll = R.offerPool(beP, open, foundP, new Map(), four, nowP), key2 = poolAll.find((g) => numberOf(g) === 2)!.key;
const poolMarked = R.offerPool(beP, open, foundP, new Map([[key2, { verdict: "dismissed" as const, at: start }]]), four, nowP);
ok(poolAll.map(numberOf).join() === "4,2,1,0" && poolMarked.map(numberOf).join() === "4,1,0" && poolAll[0].chats === 5 && poolAll[0].said.length === 5,
  "the pool holds every group over the bar, newest first, with their asks, even one that was over it before the start; a group with a verdict stays out");
ok(R.offerPool(beP, open, foundP, new Map(), { ...four, days: 4 }, nowP).map(numberOf).join() === "4,2,1",
  "a group last asked more than the window ago stays out");
ok(R.offerPool(beP, open, foundP, new Map(), R.POOL, nowP).length === 0 && R.POOL.chats === 10 && R.POOL.days === 30,
  "the shipped pool waits for ten chats and a last ask within thirty days, so a group of five chats is no draft yet");
writeFileSync(marksFile, JSON.stringify({ v: 1, setup: start, marks: {} }));
const haveAt = join(root, "have");
mkdirSync(join(haveAt, "skills", "show-board"), { recursive: true }); mkdirSync(join(haveAt, "rules"));
writeFileSync(join(haveAt, "skills", "show-board", "SKILL.md"), "---\nname: show-board\ndescription: Show the board in the viewer.\n---\n");
writeFileSync(join(haveAt, "rules", "ask-first.md"), "# Ask before a merge\n");
const havePlaces = [{ kind: "workflow" as const, scope: "every project", dir: join(haveAt, "skills") }, { kind: "rule" as const, scope: "every project", dir: join(haveAt, "rules") }];
const poolNow = (before?: string) => repeatsPoolTool(beP, before, {}, havePlaces, four) as Promise<any>;
const [poolFirst, poolGrew, poolSame] = [await poolNow(), await poolNow("2026-10-28T12:00:00.000Z"), await poolNow("2026-10-30T00:00:00.000Z")];
ok(poolFirst.candidates.length === 4 && poolGrew.candidates.length === 4 && poolSame.candidates.length === 0
  && JSON.stringify(poolFirst.have) === JSON.stringify([{ kind: "workflow", name: "show-board", about: "Show the board in the viewer." }, { kind: "rule", name: "ask-first", about: "Ask before a merge" }]),
  "a check lists the pool with one line per skill and rule, and a pool with no ask since the last check is empty");
const key0 = poolAll.find((g) => numberOf(g) === 0)!.key;
const keyed = draftOffer(key0, "rule", "pool-rule", "Use the pool.\n", root) as any;
ok(keyed.verdict === "offered" && keyed.file === draftAt("rule", "pool-rule") && (marksOn().marks[key0] as any).target === keyed.file && !existsSync(join(root, "index.db"))
  && "error" in draftOffer(key0, "hook", "a-hook", "x\n", root) && "error" in draftOffer("../x", "rule", "x", "x\n", root),
  "a draft by key keeps the draft and marks the group offered with no index, and refuses a hook or a key that is no key");
answerOffer(key0, "no", root, "offer");
ok(JSON.stringify(marksOn().marks[key0]) === JSON.stringify({ verdict: "dismissed", at: (marksOn().marks[key0] as any).at, via: "offer", kind: "rule" }) && Due.offerState(M.readMarks(root)).streak === 1
  && /dismissed already/.test((draftOffer(key0, "rule", "pool-rule", "Again.\n", root) as any).error) && !existsSync(draftAt("rule", "pool-rule")),
  "a No to an offer is stamped as an offer's answer with its kind, and a group with a verdict takes no new draft");
rmSync(marksFile);
const unsureKey = poolAll.find((g) => numberOf(g) === 1)!.key;
const unsureDraft = draftOffer(unsureKey, "note", "unsure-note", "A note.\n", root, true) as any;
const sureDraft = draftOffer(key0, "note", "sure-note", "A note.\n", root) as any;
ok(unsureDraft.verdict === "offered" && (marksOn().marks[unsureKey] as any).unsure === true && sureDraft.verdict === "offered" && !("unsure" in (marksOn().marks[key0] as any)),
  "a draft kept as unsure says so on its mark, and a draft kept without the flag says nothing");
answerOffer(unsureKey, "no", root, "offer");
ok(!("unsure" in (marksOn().marks[unsureKey] as any)), "an answer to an unsure draft leaves a mark with no flag");
answerOffer(key0, "no", root, "offer");
rmSync(marksFile);

const S = await import("../core/saved.ts");
const { savedTool, savedOpenTool, savedRemoveTool, savedMoveTool } = await import("../core/tools.ts");
const put = (file: string, text = "words\n") => { mkdirSync(join(file, ".."), { recursive: true }); writeFileSync(file, text); return file; };
const proj = join(root, "proj"), other = join(root, "other"), claude = join(root, "claude");
const places = [...S.savedPlaces(proj).filter((p) => p.kind !== "note"), { kind: "note" as const, scope: S.EVERY, dir: join(root, "notes") }];
const buildIt = put(join(proj, ".claude", "skills", "build-it", "SKILL.md")), style = put(join(proj, ".claude", "rules", "style.md"));
const deploy = put(join(other, ".claude", "skills", "deploy", "SKILL.md")), otherRules = put(join(other, "CLAUDE.md"));
const whereLogs = put(join(root, "notes", "where-logs.md"));
put(join(root, "notes", "export.txt")); put(join(claude, "skills", "show-board", "helper.py")); mkdirSync(join(claude, "skills", "no-skill-yet"));
put(join(claude, "rules", "repeats.md"), `${B.BEAM_MARK}\n- show-board, a stale line\n`);
rmSync(marksFile, { force: true });
const be10 = fresh(five);
be10.markFirstIndexDone();
const [s4, s3, s2, s1] = (await listOf(be10)).map((g) => g.id);
const hashOf = (id: number) => be10.docHashes([id]).get(id)!;
const savedAt = (at: string, file: string) => ({ verdict: "saved", at, target: file });
const noGroups = JSON.stringify({ v: 1, marks: { gone: { verdict: "dismissed", at: "2026-10-20T00:00:00.000Z" } } });
writeFileSync(marksFile, noGroups);
const svPlain = (await savedTool(null as never, {}, places)) as any;
ok(svPlain.rows.map((r: any) => `${r.kind} ${r.name}`).join() === "workflow show-board,workflow build-it,rule ask-first,rule style,note where-logs" && svPlain.waiting.length === 0 && svPlain.rows.every((r: any) => r.saved === undefined),
  "the saved list holds every skill, rule file and note in its folders, by kind then scope, and leaves out memhole's rules file, a folder with no SKILL.md and a file that is no Markdown");
writeFileSync(marksFile, JSON.stringify({ v: 1, marks: {
  [hashOf(s4)]: savedAt("2026-10-13T12:00:00.000Z", skillFile), [hashOf(s3)]: savedAt("2026-10-20T00:00:00.000Z", deploy),
  [hashOf(s2)]: savedAt("2026-10-20T00:00:00.000Z", otherRules), gone: savedAt("2026-10-21T00:00:00.000Z", ruleFile) } }));
await repeatsOfferTool(be10, { id: s1, kind: "rule", name: "wait-here", text: "Wait.\n" });
const svFull = (await savedTool(be10, {}, places)) as any, rowOf = (name: string) => svFull.rows.find((r: any) => r.name === name);
ok(svFull.rows.map((r: any) => r.name).join() === "show-board,deploy,build-it,ask-first,CLAUDE,style,where-logs" && rowOf("deploy").scope === other && rowOf("CLAUDE").kind === "rule" && rowOf("CLAUDE").path === otherRules && rowOf("build-it").scope === proj && rowOf("ask-first").scope === S.EVERY,
  "a file a saved mark points at in another project is listed under that project, and each kind lists every project's files first");
ok(rowOf("show-board").saved === "2026-10-13" && rowOf("show-board").group === s4 && rowOf("show-board").health === "2 ask(s) since, this does not stop it" && rowOf("deploy").health === "no asks since" && rowOf("deploy").group === s3
  && rowOf("ask-first").saved === "2026-10-21" && rowOf("ask-first").group === undefined && rowOf("ask-first").health === undefined && rowOf("style").saved === undefined,
  "a row saved from a group shows the day, the group and the asks since; a mark whose group is gone shows the day alone, and a file with no mark neither");
ok(svFull.waiting.length === 1 && svFull.waiting[0].id === s1 && svFull.waiting[0].file === draftAt("rule", "wait-here"), "the saved list carries the drafts that wait for an answer");
const svShown = S.renderSaved(svFull);
ok(svShown.startsWith("# saved: 7 file(s) the agent uses, 1 draft(s) waiting") && svShown.includes(`\n\nworkflow · every project\n- show-board · saved 2026-10-13 from repeats group ${s4} · 2 ask(s) since, this does not stop it · ${skillFile}\n\nworkflow · ${other}\n- deploy`)
  && svShown.includes(`- ask-first · saved 2026-10-21 · ${ruleFile}`) && svShown.includes(`- ${s1} · asked in 3 chats · this is ask number 1 about the board · ${draftAt("rule", "wait-here")}`) && S.renderSaved({ error: "no" }) === "error: no",
  "the terminal list has a heading per kind and scope, a line per file, and the waiting drafts with their ids");
ok((savedOpenTool(style, places) as any).opened === style && (savedOpenTool(deploy, places) as any).opened === deploy && "error" in savedOpenTool(join(root, "config.json"), places), "open shows a listed file, and a file the list does not hold is refused");
const refusedRm = [deploy, otherRules, join(root, "config.json"), join(claude, "rules", "repeats.md")].map((f) => S.removeSaved(places, f));
ok(refusedRm.every((r) => "error" in r) && existsSync(deploy) && existsSync(otherRules) && existsSync(join(root, "config.json")) && existsSync(join(claude, "rules", "repeats.md")),
  "remove deletes only a file in one of the folders: a mark's file elsewhere, a CLAUDE.md, any other file and memhole's rules file stay");
ok((S.removeSaved(places, buildIt) as any).removed === buildIt && !existsSync(join(buildIt, "..")) && existsSync(style), "removing a skill takes its file and the folder it leaves empty");
const cleared = (await savedRemoveTool(be10, process.platform === "win32" ? skillFile.toUpperCase() : skillFile, {}, places)) as any;
ok(cleared.cleared === 1 && !existsSync(skillFile) && existsSync(join(claude, "skills", "show-board", "helper.py")) && marksOn().marks[hashOf(s4)] === undefined && !!marksOn().marks[hashOf(s3)]
  && !beamOn().includes("show-board") && beamOn().includes(deploy), "removing a saved file keeps what else its folder holds, forgets the verdict on its group and takes its line out of the rules file");
const unmarked = (await savedRemoveTool(be10, whereLogs, {}, places)) as any;
ok(unmarked.cleared === 0 && unmarked.removed === whereLogs && !existsSync(whereLogs) && Object.keys(marksOn().marks).length === 4, "removing a file with no mark changes no verdict");
const offRule = join(claude, "memhole-disabled", "rules", "ask-first.md");
const offed = (await savedMoveTool(be10, ruleFile, true, {}, places)) as any;
ok(offed.moved === ruleFile && offed.to === offRule && !existsSync(ruleFile) && existsSync(offRule) && !offRule.startsWith(join(claude, "rules")) && marksOn().marks.gone.target === offRule && marksOn().marks.gone.off === true && !beamOn().includes(ruleFile),
  "disabling a rule moves it outside the folder Claude Code reads, points its verdict at the new place and takes its line out of the rules file");
const svOff = (await savedTool(be10, {}, places)) as any, rowOff = svOff.rows.find((r: any) => r.name === "ask-first");
ok(rowOff.disabled === true && rowOff.path === offRule && rowOff.saved === "2026-10-21" && svOff.rows.at(-1).name === "ask-first" && S.renderSaved(svOff).includes(`rule · ${S.EVERY} · disabled, not read by the agent
- ask-first · saved 2026-10-21 · ${offRule}`) && S.renderSaved(svOff).includes(" disabled, "),
  "a disabled file is listed after every active one, keeps its saved day and says so in the terminal list");
ok("error" in (await savedMoveTool(be10, ruleFile, true, {}, places)) && "error" in (await savedMoveTool(be10, otherRules, true, {}, places)) && "error" in (await savedMoveTool(be10, style, false, {}, places)) && existsSync(style),
  "a file that is already off, one outside the listed folders and an active file asked to come back are all refused and moved nowhere");
const onAgain = (await savedMoveTool(be10, offRule, false, {}, places)) as any;
ok(onAgain.to === ruleFile && existsSync(ruleFile) && !existsSync(offRule) && marksOn().marks.gone.target === ruleFile && marksOn().marks.gone.off === undefined && beamOn().includes(ruleFile),
  "enabling brings the file back, points the verdict home and puts its line back in the rules file");
const tidy = put(join(claude, "skills", "tidy", "SKILL.md")), tidyHelper = put(join(claude, "skills", "tidy", "helper.py"));
const tidyOff = (await savedMoveTool(be10, tidy, true, {}, places)) as any;
ok(tidyOff.to === join(claude, "memhole-disabled", "skills", "tidy", "SKILL.md") && !existsSync(join(tidy, "..")) && existsSync(join(tidyOff.to, "..", "helper.py")) && (await savedMoveTool(be10, tidyOff.to, false, {}, places) as any).to === tidy && existsSync(tidyHelper),
  "a skill moves with its whole folder, so what it reads goes with it and comes back with it");
const twin = put(join(claude, "skills", "twin", "SKILL.md")); put(join(claude, "memhole-disabled", "skills", "twin", "SKILL.md"), "older\n");
ok(/exists already/.test(((await savedMoveTool(be10, twin, true, {}, places)) as any).error) && existsSync(twin) && readFileSync(join(claude, "memhole-disabled", "skills", "twin", "SKILL.md"), "utf8") === "older\n",
  "a move never writes over a file already waiting in the other folder");
const scratch = put(join(claude, "rules", "scratch.md")), offStyle = (await savedMoveTool(be10, scratch, true, {}, places)) as any;
ok(offStyle.to !== scratch && (S.removeSaved(places, offStyle.to) as any).removed === offStyle.to && !existsSync(offStyle.to), "a disabled file can still be removed for good");
rmSync(join(claude, "skills", "twin"), { recursive: true }); rmSync(join(claude, "skills", "tidy"), { recursive: true }); rmSync(join(claude, "memhole-disabled"), { recursive: true });
writeFileSync(marksFile, "{ not json");
const unread = (await savedRemoveTool(be10, style, {}, places)) as any;
ok(/does not parse/.test(unread.error ?? "") && existsSync(style), "a verdicts file that does not parse stops a removal before any file goes");
rmSync(marksFile);
process.env.CLAUDE_HOME = join(root, "home", ".claude");
ok(S.savedPlaces(join(root, "home")).length === 3 && S.savedPlaces(proj).length === 5 && S.savedPlaces(proj)[3].dir === join(proj, ".claude", "skills"), "the project's skills and rules are listed beside Claude's own, and once when they are the same folders");
process.env.CLAUDE_HOME = claude;

const { repeatsInboxTool, repeatsInboxDraft } = await import("../core/tools.ts");
const inboxBe = fresh([0, 1, 2].flatMap((group) => Array.from({ length: 10 }, (_, i) => ({
  chat: `inbox-${group}-${i}`, day: 1, vec: at(1, 1, 30 + group), text: `please check inbox item number ${group}`,
  ts: new Date(Date.now() - (i + (group === 2 ? 40 : 0)) * DAY).toISOString(),
}))));
inboxBe.markFirstIndexDone();
const inbox = await repeatsInboxTool(inboxBe);
if (!("candidates" in inbox)) throw new Error(JSON.stringify(inbox));
ok(inbox.candidates.length === 2, "the shared inbox uses the ten-chat and thirty-day offer pool");
const [first, second] = inbox.candidates;
const proposal = { kind: "rule", name: "share-inbox-draft", text: "Read the inbox.\n", unsure: true };
const draftedInbox = await repeatsInboxDraft(inboxBe, first.id, proposal);
const collision = await repeatsInboxDraft(inboxBe, second.id, { ...proposal, text: "Different text.\n" });
const duplicate = draftOffer(first.key, "rule", proposal.name, "A stale Claude draft.\n", root, false, true);
const pendingInbox = await repeatsInboxTool(inboxBe);
const viewInbox = await repeatsInboxTool(inboxBe, { draft_id: first.id });
const claudeInbox = await savedTool(inboxBe, {}, places);
ok("file" in draftedInbox && "error" in collision && "error" in duplicate && "waiting" in pendingInbox && pendingInbox.waiting[0].unsure === true &&
  "text" in viewInbox && viewInbox.text === proposal.text && "waiting" in claudeInbox && claudeInbox.waiting[0].unsure === true,
  "the chat inbox and pane share the draft and its Unsure flag, and a collision cannot change its text");
const codexTarget = put(join(root, "codex", "AGENTS.md"), proposal.text);
await repeatsMarkTool(inboxBe, { inbox: true, id: first.id, verdict: "saved", target: codexTarget });
const savedEvidence = await repeatsInboxTool(inboxBe, { ids: [first.id] });
ok("full" in savedEvidence && savedEvidence.full[0].members.length === 10 && savedEvidence.full[0].saved_text === undefined,
  "inbox evidence contains the original asks and excludes text from the saved file");
await repeatsInboxDraft(inboxBe, second.id, { ...proposal, name: "dismiss-inbox-draft" });
await repeatsMarkTool(inboxBe, { inbox: true, id: second.id, verdict: "dismissed" });
const dismissedInbox = await repeatsInboxTool(inboxBe);
await repeatsMarkTool(inboxBe, { inbox: true, id: second.id, verdict: "clear" });
const restoredInbox = await repeatsInboxTool(inboxBe);
const sharedMarks = M.readMarks(root).marks;
ok(sharedMarks[first.key]?.target === codexTarget && sharedMarks[first.key]?.via === "offer" &&
  "waiting" in dismissedInbox && dismissedInbox.waiting.length === 0 &&
  "candidates" in restoredInbox && restoredInbox.candidates.length === 1 && restoredInbox.candidates[0].key === second.key,
  "saving to a Codex destination, dismissing and undoing all update the same marks");
const evidence = await repeatsInboxTool(inboxBe, { ids: [second.id] });
if (!("full" in evidence)) throw new Error(JSON.stringify(evidence));
config({ private: { turns: [inboxBe.docHashes([evidence.full[0].members[0].id]).values().next().value] } });
const publicInbox = await repeatsInboxTool(inboxBe);
ok("candidates" in publicInbox && publicInbox.candidates.length === 0, "a private turn cannot make a public inbox candidate");
inboxBe.close();

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
