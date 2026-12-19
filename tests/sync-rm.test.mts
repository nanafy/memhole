import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-sync-rm-"));
const projects = join(root, "projects");
const proj = join(projects, "proj-a");
mkdirSync(proj, { recursive: true });
mkdirSync(join(root, "sessions"), { recursive: true });
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.MEMHOLE_DB = join(root, "index.db");
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { makeBackend } = await import("../core/backend.ts");
const { planRemoval, applyRemoval, scrubWaiting, PIECE } = await import("../core/remove.ts");
const cfg = getConfig();

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const line = (o: object) => JSON.stringify(o) + "\n";
const U = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const COPIED = "cccccccc-0000-4000-8000-000000000001";
const file = join(proj, "S1.jsonl");
const first = "a first turn with a password in it", second = "a second turn with another secret", third = "a third turn to remove twice", fourth = "a fourth turn removed in one go";
writeFileSync(file, [first, second, third, fourth].map((text, i) =>
  line({ type: "user", uuid: U(i), sessionId: "S1", timestamp: `2026-08-01T10:0${i}:00.000Z`, message: { role: "user", content: text } })).join(""));
const old = new Date(Date.now() - 3_600_000);
utimesSync(file, old, old);
await runIngest({ log: () => {} });
const be = makeBackend();
const q = (sql: string, ...a: unknown[]) => (be as any).db.prepare(sql).all(...a) as any[];
const idOf = (text: string) => q("SELECT id FROM docs WHERE text = ?", text)[0]?.id as number;
const hashOf = (id: number) => q("SELECT hash FROM docs WHERE id = ?", id)[0].hash as string;
be.setSyncMeta("sync_machine", "this-machine");
const opts = { projectsDir: projects, redactSecrets: false, syncing: true };
const later = Date.now() + 3_600_000;

const firstId = idOf(first), firstHash = hashOf(firstId);
const plan = await planRemoval(be, [firstId], opts);
const blocker = `${file}.${process.pid}.rm-tmp`;
mkdirSync(blocker);
const res = await applyRemoval(be, plan);
rmSync(blocker, { recursive: true });
const waiting = be.scrubsWaiting();
const slashed = (p: string) => p.replace(/\\/g, "/");
ok(res.waiting.length === 1 && be.isTombed(firstHash) && be.outboxWaiting().del === 1 && waiting.length === 1 && slashed(waiting[0].file) === slashed(file) && q("SELECT 1 FROM docs WHERE id = ?", firstId).length === 0,
  "an rm whose rewrite fails still removes the row, sends the delete and leaves the file waiting, so no rerun can name a reused id");
const scrubbed = await scrubWaiting(be, projects, later);
ok(scrubbed === 1 && !readFileSync(file, "utf8").includes(first) && be.scrubsWaiting().length === 0, "the next sweep scrubs the file");

const thirdId = idOf(third);
be.recordRemoval([{ id: thirdId, key: U(2) }], [{ key: U(2), file }]);
await scrubWaiting(be, projects, later);
const rerun = await planRemoval(be, [thirdId], opts);
ok(rerun.remove.length === 1 && rerun.refused.length === 0, "a rerun counts a tombed turn its file no longer holds as done");
await applyRemoval(be, rerun);
ok(q("SELECT 1 FROM docs WHERE id = ?", thirdId).length === 0, "and its row goes");

utimesSync(file, old, old);
const fourthPlan = await planRemoval(be, [idOf(fourth)], opts);
await applyRemoval(be, fourthPlan);
ok(fourthPlan.remove[0]?.files.length === 1 && be.scrubsWaiting().length === 0 && !readFileSync(file, "utf8").includes(fourth), "an rm that succeeds scrubs its file and leaves nothing waiting");

const rollout = join(root, "codex-rollout.jsonl");
writeFileSync(rollout, "a codex rollout line that keeps its copy\n");
(be as any).db.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent) VALUES ('transcript', 'p', 'c1', 'user', 't', ?, 'codex-hash', 'a codex turn with a secret', 'conversation', 'codex')").run(rollout);
const codexId = idOf("a codex turn with a secret");
const refusedOff = await planRemoval(be, [codexId], { ...opts, syncing: false });
ok(refusedOff.remove.length === 0 && /with sync on/.test(refusedOff.refused[0]?.reason ?? ""), "without sync, a Codex turn is refused, and the reply says what sync would do");
const codexPlan = await planRemoval(be, [codexId], opts);
ok(codexPlan.remove[0]?.indexOnly === true && codexPlan.remove[0].files.length === 0, "with sync on, a Codex turn is planned for the index only");
const delsBefore = be.outboxWaiting().del ?? 0;
await applyRemoval(be, codexPlan);
ok(q("SELECT 1 FROM docs WHERE id = ?", codexId).length === 0 && be.isTombed("codex-hash") && (be.outboxWaiting().del ?? 0) === delsBefore + 1 && readFileSync(rollout, "utf8").includes("keeps its copy"),
  "the Codex turn leaves the index, is tombed and sent as a delete, and its rollout keeps its copy");

const secondId = idOf(second);
const unplugged = join(root, "unplugged", "S3.jsonl");
be.recordRemoval([{ id: secondId, key: U(1) }], [{ key: U(1), file }, { key: U(1), file: join(proj, "gone.jsonl") }, { key: U(1), file: unplugged }]);
utimesSync(file, new Date(), new Date());
const early = await scrubWaiting(be, projects);
const left = be.scrubsWaiting().map((s) => slashed(s.file)).sort();
ok(early === 1 && readFileSync(file, "utf8").includes(second) && left.join() === [slashed(file), slashed(unplugged)].sort().join(),
  "a session file written in the last minute waits, one that is gone is dropped, and one whose folder is gone waits");
await scrubWaiting(be, projects, later);
ok(!readFileSync(file, "utf8").includes(second) && be.scrubsWaiting().length === 1, "once the file is quiet, the next sweep scrubs it");

const tool = join(proj, "S4.jsonl");
writeFileSync(tool, line({ type: "user", uuid: U(9), sessionId: "S4", timestamp: "2026-08-01T11:00:00.000Z", message: { role: "user", content: "a turn whose saved output must go" } }));
utimesSync(tool, old, old);
await runIngest({ log: () => {} });
utimesSync(tool, old, old);
const saved = join(proj, "S4", "tool-results", `${U(9)}.txt`);
mkdirSync(join(saved, "stuck"), { recursive: true });
const toolPlan = await planRemoval(be, [idOf("a turn whose saved output must go")], opts);
const toolRes = await applyRemoval(be, toolPlan);
ok(toolRes.waiting.length === 1 && be.scrubsWaiting().some((s) => slashed(s.file) === slashed(tool)), "a file whose saved output could not be deleted stays waiting");
rmSync(saved, { recursive: true });
writeFileSync(saved, "the saved output");
await scrubWaiting(be, projects, later);
ok(!existsSync(saved) && !be.scrubsWaiting().some((s) => slashed(s.file) === slashed(tool)), "the next sweep deletes the saved output and clears the file");

const copy = join(proj, "S5.jsonl");
writeFileSync(copy, line({ type: "user", uuid: COPIED, sessionId: "S5", timestamp: "2026-08-01T12:00:00.000Z", message: { role: "user", content: "a copied turn" } }));
utimesSync(copy, old, old);
(be as any).db.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent, key, machine) VALUES ('transcript', 'p', 'S5', 'user', 't', '/elsewhere/S5.jsonl', 'copied-hash', 'a copied turn from elsewhere', 'conversation', 'claude', ?, 'mB')").run(COPIED);
const copyPlan = await planRemoval(be, [idOf("a copied turn from elsewhere")], opts);
await applyRemoval(be, copyPlan);
ok(copyPlan.remove[0]?.files.length === 1 && !readFileSync(copy, "utf8").includes("a copied turn"), "a pulled turn is found by its key in this machine's own session files and scrubbed there");

const pulledRow = (hash: string, text: string, key: string) => (be as any).db.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent, key, machine) VALUES ('transcript', 'p', 'S6', 'user', 't', '/elsewhere/S6.jsonl', ?, ?, 'conversation', 'claude', ?, 'mB')").run(hash, text, key);
pulledRow("odd-word-hash", "a turn a peer keyed as a word", "message");
pulledRow("odd-form-hash", "a turn a peer keyed as no id", '"role":"user"');
const sessions = () => [file, tool, copy].map((f) => readFileSync(f, "utf8")).join("");
const untouched = sessions();
const oddPlan = await planRemoval(be, [idOf("a turn a peer keyed as a word"), idOf("a turn a peer keyed as no id")], opts);
const oddRes = await applyRemoval(be, oddPlan);
ok(oddPlan.refused.length === 0 && oddPlan.remove.length === 2 && oddPlan.remove.every((p) => p.files.length === 0) && oddRes.files.length === 0 && sessions() === untouched
  && q("SELECT 1 FROM docs WHERE hash IN ('odd-word-hash', 'odd-form-hash')").length === 0,
  `a key that is a plain word or no id at all plans no file, changes no file, and leaves the index (${oddPlan.refused.map((r) => r.reason).join("; ")})`);

const proxied = join(proj, "S11.jsonl");
writeFileSync(proxied,
  line({ type: "assistant", uuid: U(11), sessionId: "S11", timestamp: "2026-08-01T13:00:00.000Z", message: { role: "assistant", content: [{ type: "tool_use", id: "call_x7Kp2mQ9", name: "Bash", input: { command: "cat .env" } }] }, wireToolInputs: { call_x7Kp2mQ9: { command: "cat .env" } } }) +
  line({ type: "user", uuid: U(12), sessionId: "S11", timestamp: "2026-08-01T13:00:01.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "call_x7Kp2mQ9", content: "AWS_SECRET=hunter2-proxied" }] } }));
utimesSync(proxied, old, old);
await runIngest({ log: () => {} });
utimesSync(proxied, old, old);
const proxiedId = q("SELECT id FROM docs WHERE source = 'tool' AND text LIKE '%hunter2-proxied%'")[0]?.id as number;
const proxiedPlan = await planRemoval(be, [proxiedId], opts);
await applyRemoval(be, proxiedPlan);
const proxiedText = readFileSync(proxied, "utf8");
ok(!!proxiedId && proxiedPlan.remove[0]?.files.length === 1 && !proxiedText.includes("hunter2-proxied") && !proxiedText.includes("cat .env"),
  "a tool call whose id a proxy gave in another form is found by that id, and its result, input and the input's copy are scrubbed");

const big = join(proj, "S10.jsonl");
const pad = PIECE - 34 - JSON.stringify({ type: "summary", summary: "" }).length;
writeFileSync(big, JSON.stringify({ type: "summary", summary: "x".repeat(pad) }) + "\n" + line({ type: "user", uuid: U(10), sessionId: "S10", message: { role: "user", content: "a turn past the first piece" } }));
utimesSync(big, old, old);
const at = readFileSync(big, "latin1").indexOf(U(10));
pulledRow("edge-hash", "a turn past the first piece, pulled", U(10));
const edgePlan = await planRemoval(be, [idOf("a turn past the first piece, pulled")], opts);
rmSync(big);
ok(at < PIECE && at + U(10).length > PIECE && edgePlan.remove[0]?.files.map(slashed).includes(slashed(big)) === true, `a key across the edge of two pieces is found (at ${at})`);

(be as any).db.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent, key, machine) VALUES ('transcript', 'p', 'S8', 'user', 't', '/elsewhere/S8.jsonl', 'linked-hash', 'a turn behind a broken link', 'conversation', 'claude', ?, 'mB')").run(U(8));
symlinkSync(join(root, "nowhere"), join(projects, "broken"), "junction");
const linked = await planRemoval(be, [idOf("a turn behind a broken link")], opts).then(() => "", (e: Error) => e.message);
rmSync(join(projects, "broken"), { recursive: true, force: true });
ok(/could not read .*broken/.test(linked), `rm refuses when part of the session folder cannot be read (${linked.slice(0, 80)})`);

const liveFile = join(proj, "S20.jsonl"), forked = join(proj, "S21.jsonl"), pidFile = join(root, "sessions", `${process.pid}.json`);
const liveText = "a turn removed while its chat still runs", replyText = "a reply the chat wrote after the rm";
const liveLine = line({ type: "user", uuid: U(20), sessionId: "S20", timestamp: "2026-08-01T14:00:00.000Z", message: { role: "user", content: liveText } });
const token = "ghp_" + "Ab3".repeat(12);
writeFileSync(liveFile, liveLine
  + line({ type: "assistant", uuid: U(24), sessionId: "S20", timestamp: "2026-08-01T14:00:10.000Z", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_live1", name: "Bash", input: { command: "cat token.txt" } }] } })
  + line({ type: "user", uuid: U(25), sessionId: "S20", timestamp: "2026-08-01T14:00:11.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_live1", content: `the token is ${token}` }] } }));
await runIngest({ log: () => {} });
const liveId = idOf(liveText), liveToolId = q("SELECT id FROM docs WHERE source = 'tool' AND text LIKE ?", `%${token}%`)[0]?.id as number;
writeFileSync(pidFile, JSON.stringify({ pid: process.pid, sessionId: "S20" }));
const livePlan = await planRemoval(be, [liveId, liveToolId], opts);
const liveRes = await applyRemoval(be, livePlan);
ok(!!liveId && !!liveToolId && livePlan.refused.length === 0 && livePlan.remove.length === 2 && livePlan.remove.every((p) => p.files.length === 0 && p.waits?.map(slashed).join() === slashed(liveFile))
  && liveRes.waiting.map(slashed).join() === slashed(liveFile) && q("SELECT 1 FROM docs WHERE id IN (?, ?)", liveId, liveToolId).length === 0 && readFileSync(liveFile, "utf8").includes(liveText),
  "a turn and a tool call in a running chat are removed from the index at once, and the chat's file waits with the text still in it");
writeFileSync(join(root, "config.json"), JSON.stringify({ index: { redactSecrets: true } }));
await runIngest({ log: () => {} });
writeFileSync(join(root, "config.json"), "{}");
ok(q("SELECT 1 FROM docs WHERE session_id = 'S20'").length === 0, "a sweep under the other redaction setting stores neither removed row again");
appendFileSync(liveFile, line({ type: "assistant", uuid: U(21), sessionId: "S20", timestamp: "2026-08-01T14:01:00.000Z", message: { role: "assistant", content: replyText } }));
writeFileSync(forked, liveLine);
utimesSync(forked, old, old);
await runIngest({ log: () => {} });
await scrubWaiting(be, projects, later);
ok(q("SELECT 1 FROM docs WHERE text = ?", liveText).length === 0 && readFileSync(liveFile, "utf8").includes(liveText) && readFileSync(forked, "utf8").includes(liveText),
  "while the chat runs, no sweep stores the turn again, its file is left alone, and no search for copies runs");
rmSync(pidFile);
await scrubWaiting(be, projects, Date.now());
ok(readFileSync(liveFile, "utf8").includes(liveText), "a file its chat wrote to in the last minute still waits after the chat closes");
await scrubWaiting(be, projects, later);
const liveAfter = readFileSync(liveFile, "utf8");
ok(!liveAfter.includes(liveText) && !liveAfter.includes(token) && liveAfter.includes(replyText) && !readFileSync(forked, "utf8").includes(liveText)
  && !be.scrubsWaiting().some((s) => s.key === U(20) || s.key === "toolu_live1"),
  "once the chat has closed and been quiet, one sweep scrubs its file and the fork made meanwhile, keeps the reply, and leaves nothing waiting");

const movedFile = join(proj, "S22.jsonl"), movedText = "a turn whose chat goes on while rm asks", meanwhile = "a line the chat wrote meanwhile";
writeFileSync(movedFile, line({ type: "user", uuid: U(22), sessionId: "S22", timestamp: "2026-08-01T15:00:00.000Z", message: { role: "user", content: movedText } }));
utimesSync(movedFile, old, old);
await runIngest({ log: () => {} });
const movedId = idOf(movedText);
const movedPlan = await planRemoval(be, [movedId], opts);
appendFileSync(movedFile, line({ type: "assistant", uuid: U(23), sessionId: "S22", timestamp: "2026-08-01T15:01:00.000Z", message: { role: "assistant", content: meanwhile } }));
const movedRes = await applyRemoval(be, movedPlan);
ok(movedPlan.remove[0]?.files.length === 1 && movedRes.waiting.map(slashed).join() === slashed(movedFile) && q("SELECT 1 FROM docs WHERE id = ?", movedId).length === 0
  && readFileSync(movedFile, "utf8").includes(movedText), "a file that grew after the plan waits, and the turn still leaves the index");
await scrubWaiting(be, projects, later);
const movedAfter = readFileSync(movedFile, "utf8");
ok(!movedAfter.includes(movedText) && movedAfter.includes(meanwhile), "the next quiet sweep scrubs it and keeps the line written meanwhile");

be.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
