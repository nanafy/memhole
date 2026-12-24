import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-no-comeback-"));
const projects = join(root, "projects"), proj = join(projects, "proj-a"), temp = join(root, "temp");
for (const d of [proj, join(root, "sessions"), join(temp, "codex-last-session")]) mkdirSync(d, { recursive: true });
writeFileSync(join(root, "config.json"), JSON.stringify({ index: {} }));
Object.assign(process.env, { MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db"), CLAUDE_HOME: root, CLAUDE_CONFIG_DIR: root, CLAUDE_PROJECTS_DIR: projects,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"), TEMP: temp, TMP: temp, TMPDIR: temp });
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};
const { runIngest } = await import("../core/ingest.ts");
const { makeBackend } = await import("../core/backend.ts");
const { planRemoval, removeTurns } = await import("../core/remove.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const S = "aaaaaaaa-0000-4000-8000-00000000000a", NEXT = "aaaaaaaa-0000-4000-8000-00000000000b";
const id = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const line = (o: object) => JSON.stringify(o) + "\n";
const user = (n: number, content: string) => line({ type: "user", uuid: id(n), sessionId: S, timestamp: `2026-08-01T10:0${n}:00.000Z`, message: { role: "user", content } });
const gone = "the spare key is under the blue flowerpot", kept = "please rename the parser function";
const hidden = "the surprise party is on Sunday", searched = "where is the spare key";
const chat = join(proj, `${S}.jsonl`), dump = join(temp, "claude-last-session", "proj-a.md"), codexDump = join(temp, "codex-last-session", "proj-a.md");
writeFileSync(chat, user(1, gone) + user(2, kept) + user(3, hidden));
await runIngest({ log: () => {} });

const hook = (name: string, input: object) => execFileSync(process.execPath, [join(import.meta.dirname, "..", "core", `${name}.mjs`)], { input: JSON.stringify(input), encoding: "utf8" });
const start = () => hook("checkpoint-start", { transcript_path: join(proj, `${NEXT}.jsonl`), source: "startup" });
ok(start().includes("flowerpot") && readFileSync(dump, "utf8").includes("flowerpot"), "before the delete, a new chat is told of the turn");

const off = (env: string, file: object) => { writeFileSync(join(root, "config.json"), JSON.stringify({ index: {}, ...file })); process.env.MEMHOLE_RECAP = env; const out = start(); delete process.env.MEMHOLE_RECAP; return out; };
rmSync(dump);
ok(off("off ", {}) === "" && off("0", {}) === "" && off("", { recap: false }) === "", "with recap off, by the variable or the file, a new chat is told nothing of the last one");
ok(readFileSync(dump, "utf8").includes("flowerpot"), "and the dump that /memhole:checkpoint reads is written all the same");
ok(off("on", { recap: false }).includes("flowerpot") && off("", {}).includes("flowerpot"), "the variable beats the file, and an empty one counts as unset");

writeFileSync(join(root, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: S }));
writeFileSync(codexDump, gone);
const be = makeBackend();
const rows = be.removalRows(be.sessionRows(S).map((r) => r.id));
const rowOf = (text: string) => rows.find((r) => r.text === text)!;
await removeTurns(be, await planRemoval(be, [rowOf(gone).id], { projectsDir: projects, redactSecrets: false }), root, root);
be.close();
ok(!existsSync(dump) && !existsSync(codexDump), "the delete removes the dumps that hold the turn");
ok(readFileSync(chat, "utf8").includes("flowerpot"), "the running chat's file still holds it");
const after = start();
ok(after.includes(kept) && !after.includes("flowerpot") && !readFileSync(dump, "utf8").includes("flowerpot"), "a new chat is told of the rest and never of the deleted turn");

writeFileSync(join(root, "config.json"), JSON.stringify({ index: {}, hidden: [rowOf(hidden).hash] }));
const call = (tid: string, query: string, texts: string[]) => line({ type: "assistant", message: { content: [{ type: "tool_use", id: tid, name: "mcp__x__memory_search", input: { query } }] } }) +
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: tid, content: JSON.stringify(texts.map((text) => ({ id: rowOf(text).id, role: "user", ts: "2026-08-01", text }))) }] } });
const compacted = join(root, "compacted.jsonl");
writeFileSync(compacted, call("toolu_a", "parser work", [kept, gone, hidden]) + call("toolu_b", searched, [gone]));
const listed = hook("compact-hits", { transcript_path: compacted, source: "compact" });
ok(listed.includes(kept) && !listed.includes("flowerpot") && !listed.includes("Sunday"), "after a compaction, a deleted hit and a hidden one are left out");
const { projectKey } = await import("../core/harnesses.ts");
const folder = join(root, "proj-life");
for (const [how, priv] of [["turn", { turns: [rowOf(kept).hash] }], ["chat", { sessions: [S] }], ["project", { projects: ["PROJ-A"] }]] as const) {
  writeFileSync(join(root, "config.json"), JSON.stringify({ index: {}, private: priv }));
  const text = hook("compact-hits", { transcript_path: compacted, source: "compact" });
  ok(text.includes(`id ${rowOf(kept).id} `) && !text.includes(kept), `after a compaction, a hit of a private ${how} is listed without its text`);
}
writeFileSync(join(root, "config.json"), JSON.stringify({ index: {}, private: { folders: [folder] }, aliasPairs: [[projectKey(folder), "proj-a"]] }));
ok(!hook("compact-hits", { transcript_path: compacted, source: "compact" }).includes(kept), "nor the text of a private folder's hit, under the name the folder had before");
writeFileSync(join(root, "config.json"), JSON.stringify({ index: {} }));
const mixed = (tid: string, hits: object[]) => line({ type: "assistant", message: { content: [{ type: "tool_use", id: tid, name: "mcp__x__memory_search", input: { query: "private words" } }] } }) +
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: tid, content: JSON.stringify(hits) }] } });
const listOf = (rows: string) => { writeFileSync(join(root, "mixed.jsonl"), rows); return hook("compact-hits", { transcript_path: join(root, "mixed.jsonl"), source: "compact" }); };
const keptHit = { id: rowOf(kept).id, role: "user", ts: "2026-08-01", text: kept };
const open = listOf(mixed("toolu_m1", [keptHit]));
ok(open.includes(kept) && !open.includes("private words"), "a search is listed by its hits and never by what it asked");
writeFileSync(join(root, "config.json"), JSON.stringify({ index: {}, hidden: [rowOf(hidden).hash] }));
const half = listOf(mixed("toolu_m2", [keptHit, { id: rowOf(hidden).id, role: "user", ts: "2026-08-01", text: hidden }, ...[1, 2, 3, 4].map(() => keptHit)]));
ok(half.includes(kept) && !half.includes("Sunday"), "a hidden hit beside a public one leaves the public one listed");
const reused = listOf(mixed("toolu_m3", [{ ...keptHit, text: gone }]) + mixed("toolu_m4", [{ ...keptHit, ts: "2026-07-01", text: gone }]));
ok(!reused.includes("flowerpot") && reused.split(`id ${rowOf(kept).id} `).length === 2, "a deleted turn's text stays gone when a later row takes its id, and a row of another day is not listed");
writeFileSync(join(proj, `${NEXT}.jsonl`), line({ type: "user", uuid: id(8), sessionId: NEXT, timestamp: "2026-08-02T10:00:00.000Z", message: { role: "user", content: "a gift for Sam" } }) +
  line({ type: "assistant", uuid: id(9), sessionId: NEXT, timestamp: "2026-08-02T10:01:00.000Z", message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_p", name: "mcp__plugin_memhole_memhole__memory_private", input: { action: "start" } }] } }) +
  line({ type: "user", uuid: id(7), sessionId: NEXT, timestamp: "2026-08-02T10:01:01.000Z", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_p", content: "marked" }] } }));
await runIngest({ log: () => {} });
const spanBe = makeBackend(), gift = spanBe.sessionRows(NEXT)[0].id;
spanBe.close();
writeFileSync(join(root, "span.jsonl"), line({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_s", name: "mcp__x__memory_search", input: { query: "gift" } }] } }) +
  line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_s", content: JSON.stringify([{ id: gift, role: "user", ts: "2026-08-02", text: "a gift for Sam" }]) }] } }));
const spanned = hook("compact-hits", { transcript_path: join(root, "span.jsonl"), source: "compact" });
ok(spanned.includes(`id ${gift} `) && !spanned.includes("Sam") && !spanned.includes('"gift"'), "nor the text or the query of a chat that went private");
ok(!listed.includes(searched), "a search whose hits are all deleted is left out with its words");
for (const f of ["index.db", "index.db-wal", "index.db-shm"]) if (existsSync(join(root, f))) renameSync(join(root, f), join(root, `${f}.away`));
writeFileSync(join(root, "index.db"), "not an index");
const blind = hook("compact-hits", { transcript_path: compacted, source: "compact" });
ok(blind.includes(`id ${rowOf(kept).id} `) && ![kept, "flowerpot", "Sunday", searched].some((t) => blind.includes(t)), "with an index that cannot be read, only the ids are listed");
ok(!start().includes(kept), "and a new chat is told nothing of the last one");
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
