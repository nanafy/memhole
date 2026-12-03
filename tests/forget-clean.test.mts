import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "ms-forget-clean-"));
const claudeHome = join(root, "claude");
const projects = join(claudeHome, "projects");
const config = join(root, "config.json");
const temp = join(root, "tmp");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = config;
process.env.TEMP = temp; process.env.TMP = temp; process.env.TMPDIR = temp;

const { cleanForgotten, dropHistory } = await import("../core/forget-clean.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const A = "aaaaaaaa-1111-4111-8111-111111111111";
const B = "bbbbbbbb-2222-4222-8222-222222222222";
const touch = (p: string, body = "x") => { mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, body); };
const dir = (p: string) => { mkdirSync(p, { recursive: true }); writeFileSync(join(p, "f"), "x"); };

mkdirSync(join(projects, "C--work"), { recursive: true });
mkdirSync(join(claudeHome, "sessions"), { recursive: true });
const h = (sid: string, display: string, paste?: string) =>
  JSON.stringify({ display, pastedContents: paste ? { "1": { id: 1, type: "text", contentHash: paste } } : {}, timestamp: 1, project: "C:\\work", sessionId: sid });
const history = join(claudeHome, "history.jsonl");
const kept = [h(B, "kept prompt one"), h(B, "kept prompt with a shared paste", "2222222222222222"), h(B, "kept prompt two")];
writeFileSync(history, [kept[0], h(A, "forgotten prompt", "1111111111111111"), kept[1], h(A, "forgotten prompt with the shared paste", "2222222222222222"), kept[2], ""].join("\n"));
touch(join(claudeHome, "paste-cache", "1111111111111111.txt"));
touch(join(claudeHome, "paste-cache", "2222222222222222.txt"));
const gone = [join(claudeHome, "file-history", A), join(claudeHome, "session-env", A), join(claudeHome, "tasks", A)];
for (const g of gone) dir(g);
const goneFiles = [join(claudeHome, "debug", `${A}.txt`), join(claudeHome, ".now", `${A}.txt`), join(claudeHome, "todos", `${A}-agent-${A}.json`)];
for (const g of goneFiles) touch(g);
const stays = [join(claudeHome, "file-history", B, "f"), join(claudeHome, "plans", "other-plan.md"), join(claudeHome, "debug", `${B}.txt`), join(claudeHome, "escape.md")];
for (const s of stays) touch(s);
dir(join(temp, "claude", "c0ffee", A));
dir(join(temp, "claude", "c0ffee", B));
touch(join(temp, "claude-last-session", "C--work.md"), "# Last session, quoting the forgotten chat");
touch(join(temp, "claude-last-session", "C--other.md"));
touch(join(claudeHome, "plans", "lonely-plan-words.md"));
touch(join(claudeHome, "escape.md"));
writeFileSync(config, JSON.stringify({ forget: [{ session: A, transcript: join(projects, "C--work", A, "subagents", "agent-1.jsonl") , plans: ["lonely-plan-words", "../escape"] }] }));

const whole = readFileSync(config, "utf8");
writeFileSync(config, JSON.stringify({ forget: [{ ...JSON.parse(whole).forget[0], from: "2026-08-01T10:00:00.000Z" }] }));
ok(cleanForgotten(projects, () => true).length === 0 && readFileSync(history, "utf8").includes("forgotten prompt") && existsSync(gone[0]),
  "a chat forgotten from a time on keeps its earlier part's files and history");
writeFileSync(config, whole);
ok(cleanForgotten(projects, () => false).length === 0 && readFileSync(history, "utf8").includes("forgotten prompt"), "a chat the sweep has not finished with is left alone");

const lock = `${history}.lock`;
mkdirSync(lock);
const logs: string[] = [];
ok(cleanForgotten(projects, () => true, (s) => logs.push(s)).length === 0 && readFileSync(history, "utf8").includes("forgotten prompt") && existsSync(gone[0]) && /locked/.test(logs.join("")),
  "while Claude Code holds the history lock, nothing is removed and the chat waits");

const old = new Date(Date.now() - 60_000);
utimesSync(lock, old, old);
const before = readFileSync(history, "utf8");
ok(cleanForgotten(projects, () => true).join() === A, "a stale lock is taken over and the chat is cleaned");
const after = readFileSync(history, "utf8");
ok(after === [...kept, ""].join("\n") && before.split("\n").length === after.split("\n").length + 2, "history.jsonl loses exactly the chat's two lines, and every other byte stays");
ok(!existsSync(lock), "the lock folder is gone after the rewrite");
ok(!existsSync(join(claudeHome, "paste-cache", "1111111111111111.txt")) && existsSync(join(claudeHome, "paste-cache", "2222222222222222.txt")),
  "a pasted text only the chat named is deleted; one a kept prompt also names stays");
ok([...gone, ...goneFiles].every((g) => !existsSync(g)), "file history, session env, tasks, debug log, the hooks' file and the todo file named for the chat are gone");
ok(!existsSync(join(claudeHome, "plans", "lonely-plan-words.md")), "the plan file the delete job recorded is gone");
ok(stays.every(existsSync), "another chat's entries and unrelated files stay, the path a bad slug names among them");
ok(!existsSync(join(temp, "claude", "c0ffee", A)) && existsSync(join(temp, "claude", "c0ffee", B)), "the chat's temp folder is gone; another chat's stays");
ok(!existsSync(join(temp, "claude-last-session", "C--work.md")) && existsSync(join(temp, "claude-last-session", "C--other.md")), "the summary dump of the chat's project is gone; another project's stays");
ok(typeof JSON.parse(readFileSync(config, "utf8")).forget[0].cleaned === "string", "the chat is marked cleaned");

dir(join(claudeHome, "tasks", A));
ok(cleanForgotten(projects, () => true).length === 0 && existsSync(join(claudeHome, "tasks", A)), "a cleaned chat is not cleaned again");
ok(dropHistory(claudeHome, B)?.join() === "2222222222222222" && !readFileSync(history, "utf8").includes(B),
  "the same rewrite removes any one chat's lines, and names the paste no line names any more");

rmSync(root, { recursive: true, force: true, maxRetries: 5 });
if (failed) { console.error(`\n${failed} forget-clean check(s) failed`); process.exit(1); }
console.log("\nall forget-clean checks passed");
