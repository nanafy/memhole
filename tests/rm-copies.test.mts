import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-rm-copies-"));
const projects = join(root, "projects"), proj = join(projects, "proj-a");
const S = "aaaaaaaa-0000-4000-8000-00000000000a", OTHER = "aaaaaaaa-0000-4000-8000-00000000000b";
const saved = join(proj, S, "tool-results");
for (const d of [saved, join(root, "sessions"), join(root, "paste-cache")]) mkdirSync(d, { recursive: true });
writeFileSync(join(root, "config.json"), "{}");
Object.assign(process.env, { MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db"), CLAUDE_HOME: root, CLAUDE_PROJECTS_DIR: projects,
  CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db") });
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};
const { runIngest } = await import("../core/ingest.ts");
const { getConfig } = await import("../core/config.ts");
const { makeBackend } = await import("../core/backend.ts");
const { planRemoval, removeTurns, scrubWaiting } = await import("../core/remove.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const id = (n: number) => `bbbbbbbb-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (n: number) => new Date(Date.parse("2026-08-01T10:00:00.000Z") + n * 60_000).toISOString();
const line = (o: object) => JSON.stringify(o) + "\n";
const user = (n: number, content: unknown) => line({ type: "user", uuid: id(n), sessionId: S, timestamp: at(n), message: { role: "user", content } });

const gone = "the spare key is under the blue flowerpot", kept = "please rename the parser function";
const long = `${"a long plan about the greenhouse ".repeat(8)}and the code 7731`;
const chat = join(proj, `${S}.jsonl`), history = join(root, "history.jsonl");
const copies = (t: string) => line({ type: "queue-operation", operation: "enqueue", content: t }) + line({ type: "last-prompt", lastPrompt: t, sessionId: S }) +
  line({ type: "api-request-blob", sessionId: S, message: { role: "user", content: [{ type: "text", text: t }] } });
const bulk = Array.from({ length: 40 }, (_, i) => `bulk message number ${i} about the walnut table`);
writeFileSync(chat, user(1, gone) + copies(gone) + user(2, kept) + copies(kept) +
  user(3, long) + line({ type: "last-prompt", lastPrompt: `${long.slice(0, 210)} (cut)`, sessionId: S }) +
  user(4, "look at this\nthe whole pasted letter about the vineyard") +
  line({ type: "assistant", uuid: id(5), sessionId: S, timestamp: at(5), message: { role: "assistant", content: [{ type: "tool_use", id: "toolu_big", name: "Bash", input: { command: "cat ledger" } }] } }) +
  line({ type: "attachment", uuid: id(7), sessionId: S, entrypoint: "cli", timestamp: at(7), attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: "and this\na late pasted recipe" } }) +
  user(6, [{ type: "tool_result", tool_use_id: "toolu_big", content: `<persisted-output>\nOutput too large (90KB). Full output saved to: ${join(saved, "bq1w2e3r4.txt")}\n\nPreview: ledger line one` }]) +
  bulk.map((t, i) => user(10 + i, t)).join(""));
writeFileSync(join(saved, "bq1w2e3r4.txt"), "every ledger line");
writeFileSync(join(saved, "bkeep0000.txt"), "another call's output");
const typed = (sessionId: string, display: string, n: number, pastedContents = {}) => line({ display, pastedContents, timestamp: Date.parse(at(n)) + 300, project: "p", sessionId });
writeFileSync(history, typed(S, gone, 1) + typed(OTHER, gone, 1) + typed(S, kept, 2) + typed(S, long, 3) +
  typed(S, "look at this [Pasted text #1 +9 lines]", 4, { 1: { id: 1, type: "text", contentHash: "00aa11bb22cc33dd" } }) +
  typed(S, "and this\n[Pasted text #2]", 9, { 2: { id: 2, type: "text", contentHash: "44aa11bb22cc33dd" } }) + typed(S, "keep this [Pasted text #3]", 9, { 3: { id: 3, type: "text", content: "another paste" } }));
writeFileSync(join(root, "paste-cache", "44aa11bb22cc33dd.txt"), "a late pasted recipe");
writeFileSync(join(root, "paste-cache", "00aa11bb22cc33dd.txt"), "the whole pasted letter");
const age = () => { const old = new Date(Date.now() - 3_600_000); utimesSync(chat, old, old); };
age();

await runIngest({ log: () => {} });
const be = makeBackend();
const stored = be.removalRows(be.sessionRows(S).map((r) => r.id));
const idsOf = (want: (t: string, source: string) => boolean) => stored.filter((r) => want(r.text, r.source)).map((r) => r.id);
const rm = async (ids: number[]) => removeTurns(be, await planRemoval(be, ids, { projectsDir: projects, redactSecrets: false }), dirname(getConfig().dbPath), root);
const text = (path: string) => readFileSync(path, "utf8");
const lines = (path: string) => text(path).split("\n").filter(Boolean).map((l) => JSON.parse(l));

writeFileSync(join(root, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: S }));
const running = await rm(idsOf((t) => t === long));
ok(running.waiting.length === 1 && !text(history).includes("7731"), "a prompt removed from a running chat leaves the typed history at once");
rmSync(join(root, "sessions", `${process.pid}.json`));

const first = await rm(idsOf((t) => t === gone || t.includes("vineyard")));
ok(first.removed.length === 2 && !text(chat).includes("flowerpot"), "every copy of a removed prompt leaves the chat's file");
ok(lines(chat).filter((l) => (l.content ?? l.lastPrompt ?? (l.type === "api-request-blob" && l.message.content[0].text)) === kept).length === 3, "the copies of a prompt that stays are untouched");
const late = await rm(idsOf((t) => t.includes("late pasted recipe")));
const left = lines(history).filter((h) => !h.display.startsWith("keep this"));
ok(late.removed.length === 1 && lines(history).length === left.length + 1 && !existsSync(join(root, "paste-cache", "44aa11bb22cc33dd.txt")), "a prompt typed while Claude worked leaves the history with its paste, however late its line was written");
ok(left.length === 2 && left.some((h) => h.sessionId === OTHER && h.display === gone) && left.some((h) => h.display === kept),
  "the removed prompts leave the typed history, one typed with a paste too; the same words in another chat stay");
ok(!existsSync(join(root, "paste-cache", "00aa11bb22cc33dd.txt")), "the pasted text goes with its prompt");

age();
await scrubWaiting(be, projects);
ok(!text(chat).includes("greenhouse"), "once the chat closed, the sweep removes a long prompt and the copy that differs after its start");

age();
const tool = await rm(idsOf((t, source) => source === "tool" && t.includes("ledger")));
ok(tool.outputs.length === 1 && !existsSync(join(saved, "bq1w2e3r4.txt")) && existsSync(join(saved, "bkeep0000.txt")), "a removed tool output takes the file it was saved to, and no other");

age();
const many = await rm(idsOf((t) => bulk.includes(t)));
ok(many.removed.length === 40 && many.files.length === 1 && !text(chat).includes("walnut"), "40 messages removed at once all leave the file");
ok(text(chat).includes(kept), "a message that was not removed stays");
be.close();
rmSync(root, { recursive: true, force: true, maxRetries: 5 });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
