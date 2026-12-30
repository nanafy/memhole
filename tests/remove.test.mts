import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, utimesSync, rmSync, unlinkSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-remove-"));
const projects = join(root, "projects");
const proj = join(projects, "proj-a");
mkdirSync(join(proj, "S1", "subagents"), { recursive: true });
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
const { planRemoval, applyRemoval, removeTurns, scrubEvent } = await import("../core/remove.ts");
const { READERS, REMOVED } = await import("../core/harnesses.ts");
const { chatText } = await import("../core/cascade.ts");
const { parseArgs } = await import("../core/cli.ts");
const cfg = getConfig();

const line = (o: object) => JSON.stringify(o) + "\n";
const S1 = "S1";
const U0 = "aaaaaaaa-0000-4000-8000-000000000000", A1 = "aaaaaaaa-0000-4000-8000-000000000001", A2 = "aaaaaaaa-0000-4000-8000-000000000002";
const U3 = "aaaaaaaa-0000-4000-8000-000000000003", A4 = "aaaaaaaa-0000-4000-8000-000000000004", SUB1 = "aaaaaaaa-0000-4000-8000-000000000005";
const parent = join(proj, `${S1}.jsonl`);
const fork = join(proj, "S2.jsonl");
const secret = "the EULA sits at C:/Program Files/Acme/App/EULA.pdf";
const keepText = "an unrelated turn\u2028about the reranker that must survive";
const turnLine = line({ type: "assistant", uuid: A1, parentUuid: U0, sessionId: S1, timestamp: "2026-08-01T10:01:00.000Z", message: { role: "assistant", content: [{ type: "thinking", thinking: "the licence says 3.3", signature: "sig" }, { type: "text", text: secret }] } });
writeFileSync(parent,
  line({ type: "user", uuid: U0, sessionId: S1, timestamp: "2026-08-01T10:00:00.000Z", message: { role: "user", content: "where is the licence file" } }) +
  turnLine +
  line({ type: "assistant", uuid: A2, parentUuid: A1, sessionId: S1, timestamp: "2026-08-01T10:02:00.000Z", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_1", name: "Read", input: { file_path: "C:/Program Files/Acme/App/EULA.pdf" } }] }, wireToolInputs: { toolu_1: { file_path: "C:/Program Files/Acme/App/EULA.pdf" } } }) +
  line({ type: "user", uuid: U3, parentUuid: A2, sessionId: S1, timestamp: "2026-08-01T10:03:00.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "section 3.3 lists the support hours" }] }, toolUseResult: { file: { content: "section 3.3 lists the support hours" } },
    mcpMeta: { structuredContent: { result: "section 3.3 lists the support hours" }, _meta: { serverInfo: "docs-server" } }, classifierMetaLines: "read: section 3.3 lists the support hours", userFeedback: "keep section 3.3 out of the summary" }) +
  line({ type: "assistant", uuid: A4, parentUuid: U3, sessionId: S1, timestamp: "2026-08-01T10:04:00.000Z", message: { role: "assistant", content: [{ type: "text", text: keepText }] } }),
);
writeFileSync(fork, turnLine);
writeFileSync(join(proj, S1, "subagents", "agent-x.jsonl"),
  line({ type: "user", uuid: SUB1, sessionId: S1, timestamp: "2026-08-01T10:05:00.000Z", message: { role: "user", content: "a subagent turn in the same session" } }));
mkdirSync(join(proj, S1, "tool-results"), { recursive: true });
writeFileSync(join(proj, S1, "tool-results", "toolu_1.txt"), "section 3.3 lists the support hours, in full");
writeFileSync(join(proj, S1, "tool-results", "toolu_2.txt"), "another call's output");
const old = new Date(Date.now() - 3_600_000);
for (const fp of [parent, fork]) utimesSync(fp, old, old);

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const q = <T = any,>(sql: string, ...a: unknown[]): T[] => {
  const db = new Database(cfg.dbPath, { readonly: true }); sqliteVec.load(db);
  try { return db.prepare(sql).all(...a) as T[]; } finally { db.close(); }
};
const idOf = (like: string, source = "transcript") => q<{ id: number }>("SELECT id FROM docs WHERE source = ? AND text LIKE ?", source, like)[0]?.id;
const opts = { projectsDir: projects, redactSecrets: false };
const quiet = { log: () => {} };
const planFor = async (ids: number[], o: typeof opts & { now?: number } = opts) => {
  const b = makeBackend();
  try { return await planRemoval(b, ids, o); } finally { b.close(); }
};

await runIngest(quiet);
const turnId = idOf(`%${secret}%`), toolId = idOf("%EULA.pdf%", "tool"), keepId = idOf(`%${keepText}%`);
ok(!!turnId && !!toolId && !!keepId, "the sweep stored the turn, the tool pair and the turn that must survive");

const names = (fps: string[] | undefined) => (fps ?? []).map((fp) => basename(fp)).sort().join();
const busy = await planFor([turnId], { ...opts, now: Date.now() });
ok(busy.remove.length === 1 && names(busy.remove[0].files) === "S1.jsonl,S2.jsonl" && names(busy.remove[0].waits) === "", "a session file last written an hour ago is rewritten at once");
writeFileSync(join(root, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: S1 }));
const live = await planFor([turnId], opts);
ok(live.refused.length === 0 && names(live.remove[0]?.files) === "S2.jsonl" && names(live.remove[0]?.waits) === "S1.jsonl",
  "a turn whose session is running is planned: that session's file waits for it to close, and a quiet copy is rewritten at once");
rmSync(join(root, "sessions", `${process.pid}.json`));
const fresh = await planFor([turnId], { ...opts, now: old.getTime() + 10_000 });
ok(names(fresh.remove[0]?.files) === "" && names(fresh.remove[0]?.waits) === "S1.jsonl,S2.jsonl", "a session file written in the last minute waits too");
const odd = await planFor([999_999], opts);
ok(odd.refused[0]?.reason === "no row with this id", "an unknown id is refused");
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const piped = spawnSync(process.execPath, ["--import", "tsx", join(repoRoot, "bin", "memhole.ts"), "rm", String(turnId)], { cwd: repoRoot, encoding: "utf8", input: "no\n", env: { ...process.env, MEMHOLE_HOME: root } });
ok(piped.status === 1 && piped.stdout.includes(`id ${turnId} ·`) && !piped.stdout.includes("EULA sits") && readFileSync(parent, "utf8").includes(secret),
  `piped rm output names the turn without its text, and removes nothing (exit ${piped.status}${piped.stderr.trim() ? `, ${piped.stderr.trim().slice(0, 120)}` : ""})`);

const turnHash = q<{ hash: string }>("SELECT hash FROM docs WHERE id = ?", turnId)[0].hash;
const w = new Database(cfg.dbPath);
w.pragma("secure_delete = ON");
w.prepare("UPDATE docs SET key = NULL WHERE id = ?").run(turnId);
w.prepare("INSERT INTO docs(source, project, session_id, role, ts, path, hash, text, kind, agent, machine) VALUES ('transcript', 'proj-a', ?, 'assistant', '2026-08-01T10:01:00.000Z', '/elsewhere/S1.jsonl', ?, 'the same turn, pulled from another machine', 'conversation', 'claude', 'mB')").run(S1, turnHash);
const highest = w.prepare("SELECT max(id) FROM docs").pluck().get() as number;
w.close();
const be = makeBackend();
const plan = await planRemoval(be, [turnId, toolId], opts);
ok(plan.remove.length === 2 && plan.refused.length === 0, "both rows are planned");
ok(plan.remove.find((p) => p.id === turnId)!.files.length === 2, "the turn is found in its own file and in the resumed copy");
const indexBytes = () => Buffer.concat([cfg.dbPath, `${cfg.dbPath}-wal`].flatMap((f) => (existsSync(f) ? [readFileSync(f)] : [])));
ok(indexBytes().includes("EULA sits at"), "before the delete, the index file holds the turn's words");
writeFileSync(join(dirname(cfg.dbPath), "recall.jsonl"), "a log line that quotes the turn\n");
const res = await removeTurns(be, plan, dirname(cfg.dbPath), dirname(cfg.projectsDir));
be.close();
ok(res.removed.length === 2, "removeTurns reports both rows");
ok(!indexBytes().includes("EULA sits at") && !res.logStays && res.keywordsStay === null, "its words leave the index file and its write log");
ok(!existsSync(join(dirname(cfg.dbPath), "recall.jsonl")), "the recall log, which can quote the turn, is dropped");
ok(res.outputs.length === 1 && !existsSync(join(proj, S1, "tool-results", "toolu_1.txt")) && existsSync(join(proj, S1, "tool-results", "toolu_2.txt")), "the removed call's saved output is deleted, and no other");

const body = readFileSync(parent, "utf8");
ok(!body.includes(secret) && !readFileSync(fork, "utf8").includes(secret), "the turn's text is gone from both session files");
ok(!body.includes("EULA.pdf") && !body.includes("section 3.3"), "the tool call's input, its result and its structured copy are gone");
ok(body.includes(keepText) && body.split("\n").length === 6, "every other line is still there, and the line count is the same");
const lines = body.trim().split("\n").map((l) => JSON.parse(l));
ok(lines[1].uuid === A1 && lines[1].parentUuid === U0 && lines[1].message.content[0].text === REMOVED && lines[1].message.content.length === 1, "the scrubbed line keeps its uuid and parent link, with REMOVED as its only block, the thinking gone too");
ok(lines[3].message.content[0].content === REMOVED && lines[3].toolUseResult === REMOVED && JSON.stringify(lines[2].message.content[0].input) === "{}" && JSON.stringify(lines[2].wireToolInputs) === '{"toolu_1":{}}', "the tool result, its copy, the call's input and its id-keyed copy are replaced");
ok(lines[3].mcpMeta.structuredContent === REMOVED && lines[3].mcpMeta._meta.serverInfo === "docs-server" && lines[3].classifierMetaLines === REMOVED && lines[3].userFeedback === REMOVED,
  "an MCP tool's structured output, the classifier's line and the person's note on the call go too, and the server's own metadata stays");

ok(q("SELECT id FROM docs WHERE id IN (?, ?)", turnId, toolId).length === 0, "both rows are gone from docs");
ok(q("SELECT id FROM chunks WHERE doc_id IN (?, ?)", turnId, toolId).length === 0, "and their chunks are gone");
ok(q("SELECT id FROM docs WHERE id = ?", keepId).length === 1, "the surviving turn is still indexed");
ok(q<{ key: string }>("SELECT key FROM sync_tomb WHERE hash = ?", turnHash)[0]?.key === A1, "rm tombs the turn under the key it found in the session file");
ok(q("SELECT id FROM docs WHERE hash = ?", turnHash).length === 0, "rm also deletes the copy of the turn pulled from another machine");

await runIngest(quiet);
ok(q("SELECT id FROM docs WHERE text LIKE ? OR text LIKE '%EULA.pdf%'", `%${secret}%`).length === 0, "a sweep after the rewrite does not store the text again");
ok(q("SELECT id FROM docs WHERE text = ?", REMOVED).length === 0, "and stores no placeholder row either");

const keepPlan = await planFor([keepId], { ...opts, now: Date.now() + 120_000 });
rmSync(parent); rmSync(fork);
const gone = await planFor([keepId], opts);
ok(keepPlan.remove[0].files.length === 1 && gone.remove[0].files.length === 0, "a turn whose file is gone is planned for the index alone");
const be2 = makeBackend(); await applyRemoval(be2, gone); be2.close();
ok(q("SELECT id FROM docs WHERE id = ?", keepId).length === 0, "and its row is deleted");

writeFileSync(join(root, "config.json"), "{}");
mkdirSync(join(proj, "memory"), { recursive: true });
writeFileSync(join(proj, "memory", "note.md"), "---\nname: n\n---\n\nA memory note.\n");
await runIngest(quiet);
const noteId = idOf("%A memory note%", "memory");
const notePlan = await planFor([noteId], opts);
ok(noteId > highest, "a row stored after a delete never takes a deleted row's number, which an old list could still name");
ok(/note mirrors its file/.test(notePlan.refused[0]?.reason ?? ""), "a memory note is refused with the file to edit");

const nested = { type: "progress", data: { message: { uuid: "zz", message: { role: "assistant", content: [{ type: "text", text: "nested" }] } } } };
ok(scrubEvent(nested, "zz") && (nested.data.message.message.content[0] as any).text === REMOVED, "a nested copy of the turn is scrubbed too");

const boxFile = join(proj, "77777777-7777-4777-8777-777777777777.jsonl");
const boxLine = (o: object) => JSON.stringify({ sessionId: "77777777-7777-4777-8777-777777777777", timestamp: "2026-08-02T10:00:00.000Z", ...o }) + "\n";
writeFileSync(boxFile, boxLine({ type: "assistant", uuid: "b1", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_box", name: "AskUserQuestion", input: { questions: [{ question: "Which wombatgate?" }] } }] } })
  + boxLine({ type: "user", uuid: "b2", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_box", content: 'Your questions have been answered: "Which wombatgate?"="the numbatgate"' }] }, toolUseResult: { questions: [{ question: "Which wombatgate?" }], answers: { "Which wombatgate?": "the numbatgate" } } }));
const oldBox = new Date(Date.now() - 3600_000); utimesSync(boxFile, oldBox, oldBox);
await runIngest(quiet);
const boxText = chatText(await READERS[0].rows(boxFile, { redactSecrets: true } as any) as any, () => true);
ok(boxText.sources.some((s) => s.text.includes("numbatgate")) && !boxText.foreign.some((s) => s.text.includes("numbatgate")), "a forget takes copies of an answer, as of any words of the person");
const boxRows = () => q<{ id: number; tool: string }>("SELECT id, tool FROM docs WHERE text LIKE '%numbatgate%' ORDER BY tool DESC");
const boxed = boxRows(), beBox = makeBackend(); await applyRemoval(beBox, await planFor([boxed[0].id], opts)); beBox.close();
utimesSync(boxFile, oldBox, oldBox);
await runIngest(quiet); await runIngest({ ...quiet, force: true } as any);
ok(boxed.map((r) => r.tool).join() === "said in a call,AskUserQuestion" && !boxRows().length && !readFileSync(boxFile, "utf8").includes("numbatgate"), `rm of an answer takes the call's row too, and the file loses both (${boxed.map((r) => r.tool).join()})`);

const goneFile = join(proj, "88888888-8888-4888-8888-888888888888.jsonl");
writeFileSync(goneFile, readFileSync(boxFile, "utf8").replaceAll("77777777-7777-4777-8777-777777777777", "88888888-8888-4888-8888-888888888888").replaceAll("toolu_box", "toolu_gone").replace(/"content":"\[removed\]"/, '"content":"Your questions have been answered: numbatgate"').replace(/"toolUseResult":"\[removed\]"/, '"toolUseResult":{"questions":[],"answers":{"Which wombatgate?":"the numbatgate"}}'));
utimesSync(goneFile, oldBox, oldBox); await runIngest(quiet);
const goneRows = boxRows(); unlinkSync(goneFile);
const beGone = makeBackend(); await applyRemoval(beGone, await planFor([goneRows[0].id], opts)); beGone.close();
ok(goneRows.length === 2 && !boxRows().length, `rm of an answer whose file is gone takes both rows too (${goneRows.length}, ${boxRows().length})`);

const typedFile = join(proj, "S9.jsonl"), typedLine = (text: string, uuid: string) => line({ type: "attachment", uuid, sessionId: "S9", timestamp: "2026-08-03T10:00:00.000Z",
  attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: [{ type: "text", text }, { type: "text", text: `${text}, second part` }] } });
writeFileSync(typedFile, typedLine("platypus while working", "w1") + typedLine("a kept one", "w2"));
const old9 = new Date(Date.now() - 3600_000); utimesSync(typedFile, old9, old9);
await runIngest(quiet);
const typedId = idOf("platypus while working%");
const be9 = makeBackend(); await applyRemoval(be9, await planFor([typedId], opts)); be9.close();
utimesSync(typedFile, old9, old9);
await runIngest(quiet); await runIngest({ ...quiet, force: true } as any);
ok(!!typedId && !readFileSync(typedFile, "utf8").includes("platypus") && !idOf("%platypus%") && !idOf("%[removed]%") && !!idOf("a kept one%"), "a message typed while Claude worked leaves the file and the index with rm, and stays away");

const cli = parseArgs(["rm", "12", "13", "12", "--yes"]);
ok(cli.cmd === "rm" && cli.yes && cli.ids.join(",") === "12,13", "`rm 12 13 12 --yes` parses to two ids, confirmed");
ok(parseArgs(["rm", "the", "licence"]).cmd === "search", "`rm` followed by words is a search");
let threw = false; try { parseArgs(["rm"]); } catch { threw = true; }
ok(threw, "`rm` alone asks for ids");

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} remove check(s) failed`); process.exit(1); }
console.log("\nall remove checks passed");
