import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const root = mkdtempSync(join(tmpdir(), "memhole-started-"));
const home = join(root, "switchboard"), config = join(root, "config.json"), list = join(home, "chats.jsonl");
Object.assign(process.env, { MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, MEMHOLE_DB: join(root, "memory.db"), SWITCHBOARD_HOME: home, CLAUDE_PROJECT_DIR: root, TEMP: root, TMP: root, TMPDIR: root });
mkdirSync(home); writeFileSync(config, JSON.stringify({ index: {} }));
const { openDb } = await import("../core/db.ts");
const { EMBED } = await import("../core/models.ts");
const { SqliteBackend } = await import("../core/backend.ts");
const { passagesFor } = await import("../core/ingest.ts");
const { searchTool, zoomTool } = await import("../core/tools.ts");
const { leanReply } = await import("../core/lean-reply.ts");
const { renderTimeline, timelineTool } = await import("../core/timeline.ts");
const { sessionRecap } = await import("../core/session-recap.ts");
const { currentGate } = await import("../core/visibility.ts");
const { projectKey } = await import("../core/harnesses.ts");

let failed = 0;
const check = (name: string, ok: boolean, saw?: unknown) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || saw === undefined ? "" : `: ${JSON.stringify(saw)}`}`); if (!ok) failed++; };

const TOP = "11111111-1111-4111-8111-111111111111", ONE = "22222222-2222-4222-8222-222222222222", TWO = "33333333-3333-4333-8333-333333333333";
const project = projectKey(root);
const said = (session_id: string, path: string, role: string, minute: number, text: string, agent: string) => ({
  source: "transcript", project, session_id, role, ts: `2026-12-24T10:${String(minute).padStart(2, "0")}:00.000Z`, path, text,
  hash: createHash("sha256").update(path + minute + role).digest("hex").slice(0, 16), kind: "conversation" as const, agent, tool: null,
});
const top = `C:/u/.claude/projects/p/${TOP}.jsonl`, helper = `C:/u/.claude/projects/p/${TOP}/subagents/agent-a1.jsonl`;
const live = `C:/u/.codex/sessions/2026/12/24/rollout-${ONE}.jsonl`, archived = `C:/u/.codex/archived_sessions/rollout-${ONE}.jsonl.zst`;
const agy = `C:/u/agy/brain/${TWO}/transcript_full.jsonl`;
const rows = [
  said(TOP, top, "user", 0, "please have the lighthouse text checked by someone", "claude"),
  said(TOP, top, "assistant", 1, "I ask a critic about the lighthouse text", "claude"),
  said(TOP, helper, "user", 2, "native helper: look at the lighthouse text", "claude"),
  said(ONE, live, "user", 3, "find the weakest word of the lighthouse text", "codex"),
  said(ONE, live, "assistant", 4, "the weakest word of the lighthouse text is very", "codex"),
  said(TWO, agy, "user", 5, "count the words of the lighthouse text", "antigravity"),
  said(ONE, archived, "user", 6, "and the second weakest word of the lighthouse text", "codex"),
  said(ONE, archived, "assistant", 7, "the second weakest word of the lighthouse text is really", "codex"),
  said(TOP, top, "user", 8, "thanks, now shorten the lighthouse text", "claude"),
];
const vec = (text: string) => { const v = new Float32Array(EMBED.dim); for (const w of text.toLowerCase().split(/\W+/)) if (w) v[createHash("md5").update(w).digest().readUInt16LE(0) % EMBED.dim] += 1; const n = Math.hypot(...v) || 1; return v.map((x) => x / n); };
const encoder = { embedQuery: async (t: string) => vec(t), rerank: async (_q: string, t: string[]) => t.map((_, i) => -i) } as never;
const db = openDb(process.env.MEMHOLE_DB!), be = new SqliteBackend(db);
const passages = rows.map((r) => passagesFor(r, []));
be.writeRows(rows, passages, passages.flat().map((t) => Array.from(vec(t))));
be.markFirstIndexDone();
const ids = db.prepare("SELECT id FROM docs ORDER BY ts").pluck().all() as number[];
const opened = (id: number) => { const z = zoomTool(be, { id, before: 9, after: 9 }); if ("error" in z) throw new Error(z.error); return z; };
type Lean = { results: { id: number; chat: number; role: string; subagent?: string }[] };
const search = async (): Promise<Lean["results"]> => (JSON.parse(leanReply(await searchTool(be, { query: "weakest word lighthouse text", rerank: false }, {}, encoder))) as Lean).results;
const chat = async (id: number) => { const t = await timelineTool(be, { chat: id }, {}, encoder); if ("error" in t) throw new Error(String(t.error)); return t; };

check("zoom goes on over a chat whose file was moved and compressed", opened(ids[3]).turns.map((t) => t.id).join() === [ids[3], ids[4], ids[6], ids[7]].join() && opened(ids[3]).more_after === 0);
check("zoom keeps a native helper's file apart from the chat that started it", opened(ids[0]).turns.map((t) => t.id).join() === [ids[0], ids[1], ids[8]].join() && opened(ids[2]).turns.length === 1);
let hits = await search();
const of = (i: number) => hits.find((h) => h.id === ids[i])!;
check("hits before and after the move share one chat number", of(3).chat === of(7).chat && of(3).chat !== of(0).chat && of(5).chat !== of(3).chat, hits);
check("without Switchboard nobody started a chat", !hits.some((h) => h.subagent) && of(3).role === "user" && !("subagent" in opened(ids[3])) && !(await chat(ids[0])).subagents);
check("the messages typed in a moved chat are one list", (await chat(ids[7])).lines.map((l) => l.id).join() === [ids[3], ids[6]].join());
check("each chat counts for what the person keeps asking", new Set(be.typed([]).map((r) => r.chat)).size === 3);
const gate = () => currentGate(be, false, root)!;
const recap = () => sessionRecap(db, be, gate(), root, "new", "test", true).find((l) => l.startsWith("Previous session"));

const line = (o: object) => JSON.stringify(o) + "\n";
writeFileSync(list, line({ chat: ONE, cli: "codex", name: "critic-1", by: TOP, at: rows[3].ts }) + line({ what: "else" }) + line({ chat: TWO, cli: "agy", name: "counter-2", by: TOP, under: "critic-1", at: rows[5].ts })
  + line({ chat: ONE, cli: "codex", name: "other", by: TWO, at: rows[5].ts }) + '{"chat":"');
hits = await search();
check("a hit names the subagent, and its prompt is an agent's", of(3).subagent === "critic-1" && of(3).role === "agent-prompt" && of(4).subagent === "critic-1" && of(4).role === "assistant" && !of(0).subagent && of(0).role === "user", hits);
const whole = JSON.parse(leanReply(await searchTool(be, { query: "weakest word lighthouse text", depth: "whole", rerank: false }, {}, encoder))) as { conversations: { subagent?: string; turns: [number, string][] }[] };
check("whole messages say it too", whole.conversations.some((c) => c.subagent === "critic-1" && c.turns.some((t) => t[1] === "agent-prompt")) && whole.conversations.some((c) => !c.subagent && c.turns.some((t) => t[1] === "user")), whole);
const z = opened(ids[6]);
check("zoom names the subagent and the turn that started it", z.subagent?.name === "critic-1" && z.subagent.started_after === ids[1] && z.turns.map((t) => t.role).join() === "agent-prompt,assistant,agent-prompt,assistant", z);
check("a native helper's prompt is an agent's in zoom too", opened(ids[2]).turns[0].role === "agent-prompt" && opened(ids[0]).turns[0].role === "user");
const mine = await chat(ids[0]), theirs = await chat(ids[7]);
check("a chat lists its subagents after what was typed", mine.lines.map((l) => l.id).join() === [ids[0], ids[8]].join() && mine.subagents!.map((s) => [s.id, s.name, s.under].join()).join(" ") === `${ids[3]},critic-1, ${ids[5]},counter-2,critic-1`, mine);
check("a subagent's chat answers with the one that started it", theirs.lines.map((l) => l.id).join() === mine.lines.map((l) => l.id).join() && theirs.subagents!.length === 2 && theirs.note!.includes("critic-1") && !mine.note, theirs);
check("zoom names the subagent that asked for this one", opened(ids[5]).subagent?.under === "critic-1");
check("the text names each with the id that opens it", renderTimeline(mine).includes(`${ids[5]} 2026-12-24 10:05 counter-2, for critic-1`));
const topic = await timelineTool(be, { queries: ["weakest word lighthouse text"] }, {}, encoder);
check("a line by a subagent says so", "lines" in topic && topic.lines.find((l) => l.id === ids[4])!.who === "subagent critic-1" && topic.lines.find((l) => l.id === ids[3])!.who === "agent-prompt" && topic.chats?.length === 1 && topic.chats[0].typed === 2, topic);
check("what agents ask each other is not what the person keeps asking", be.typed([]).map((r) => r.chat).join() === [TOP, TOP].join() && [...be.hydrateDocs(ids, true).keys()].join() === [ids[0], ids[8]].join());
const late = said(TWO, agy, "assistant", 30, "it has nine words", "antigravity");
be.writeRows([late], [[late.text]], [Array.from(vec(late.text))]);
check("the last chat of the person is not a subagent's", recap()?.includes(TOP) === true, recap());

writeFileSync(config, JSON.stringify({ index: {}, private: { sessions: [TOP] } }));
check("a private chat's subagents do not lead to it", opened(ids[3]).subagent?.started_after === undefined && !(await chat(ids[3])).subagents && (await chat(ids[3])).lines.length === 0 && (await chat(ids[3])).note!.includes("not in this index"));
writeFileSync(config, JSON.stringify({ index: {}, private: { sessions: [ONE] } }));
const partly = await chat(ids[0]);
check("a private subagent is left out, also as the one that asked for another", partly.subagents!.map((s) => s.name).join() === "counter-2" && !JSON.stringify([partly, opened(ids[5])]).includes("critic-1"), partly);
writeFileSync(config, JSON.stringify({ index: {} }));

const whole2 = readFileSync(list, "utf8");
rmSync(list); mkdirSync(list);
check("a list that cannot be read now keeps what was known", opened(ids[3]).subagent?.name === "critic-1");
rmSync(list, { recursive: true });
check("without a list nobody was started", !opened(ids[3]).subagent);
writeFileSync(list, whole2);
check("and it is read again once it is back", opened(ids[3]).subagent?.name === "critic-1");

const dir = join(root, "projects", project); mkdirSync(dir, { recursive: true });
const turn = (id: string, text: string, age: number) => { const f = join(dir, `${id}.jsonl`); writeFileSync(f, line({ type: "user", uuid: id, timestamp: rows[0].ts, message: { role: "user", content: text } })); const at = new Date(Date.now() - age); utimesSync(f, at, at); };
const CLAUDE = "44444444-4444-4444-8444-444444444444";
turn(TOP, "typed by the person", 60_000); turn(CLAUDE, "asked by an agent", 0);
const beam = () => spawnSync(process.execPath, ["core/checkpoint-start.mjs"], { encoding: "utf8", input: JSON.stringify({ session_id: "new", transcript_path: join(dir, "new.jsonl"), cwd: root, source: "startup" }), env: { ...process.env, MEMHOLE_RECAP: "on" } }).stdout;
check("without its line the hook takes the newest file", beam().includes("asked by an agent"));
appendFileSync(list, "\n" + line({ chat: CLAUDE, cli: "claude", name: "judge-3", by: TOP, at: rows[5].ts }));
check("the hook shows the person's own last chat", beam().includes("typed by the person") && !beam().includes("asked by an agent"));

db.close();
rmSync(root, { recursive: true, force: true });
if (failed) { console.log(`${failed} failed`); process.exit(1); }
