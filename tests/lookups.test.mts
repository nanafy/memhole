import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-lookups-"));
writeFileSync(join(root, "config.json"), "{}");
Object.assign(process.env, { MEMHOLE_HOME: root, MEMHOLE_CONFIG: join(root, "config.json"), MEMHOLE_DB: join(root, "index.db") });
const { makeBackend } = await import("../core/backend.ts"), { valuesOf } = await import("../core/index-values.mjs"), { render } = await import("../core/compact-list.mjs");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const be = makeBackend(), db = (be as any).db;
db.exec("DROP INDEX docs_agent; CREATE INDEX docs_agent ON docs(agent)");
let made = 0;
const say = (chat: string, text: string, over = {}) => {
  be.writeRows([{ source: "transcript", project: "p", session_id: chat, role: "user", ts: "2026-10-01T10:00:00.000Z", path: `/c/${chat}.jsonl`, text, hash: `h${++made}`, kind: "conversation" as const, agent: "claude", tool: null, ...over }], [[text]], [Array.from(fakeEmbed(text))]);
  return db.prepare("SELECT MAX(id) FROM docs").pluck().get() as number;
};
const open = say("open", "The boat is blue."), shy = say("shy", "The boat is a present.");
say("shy", "mcp__mem__memory_private\n{\"action\":\"start\"}", { role: "assistant", kind: "tool", tool: "mcp__mem__memory_private" });
say("open", "Bash\n{}", { role: "assistant", kind: "tool", tool: "Bash" });
const note = say("", "The key is behind the door.", { source: "memory", session_id: null, role: null, path: "/notes/key.md" });
say("", "The key is behind the door.", { source: "memory", session_id: null, role: null, path: "/notes/key.md", agent: "notes" });

const Database = createRequire(import.meta.url)("better-sqlite3"), prepare = Database.prototype.prepare;
const plans = <T,>(run: () => T): [T, string[]] => {
  const said: string[] = [];
  Database.prototype.prepare = function (sql: string) { said.push(sql); return prepare.call(this, sql); };
  try { const out = run(); return [out, said.flatMap((sql) => (prepare.call(db, `EXPLAIN QUERY PLAN ${sql}`).all(...Array((sql.match(/\?/g) ?? []).length).fill("[]")) as { detail: string }[]).map((r) => r.detail))]; }
  finally { Database.prototype.prepare = prepare; }
};
const readsAll = (plan: string[]) => plan.filter((d) => /^SCAN docs/.test(d) || /INDEX docs_(agent|source|kind|project) /.test(d));

const [held, byPath] = plans(() => be.memRowsByPath("/notes/key.md", "claude"));
ok(held.map((r) => Number(r.id)).join() === `${note}` && byPath.some((d) => d.includes("docs_path")) && !readsAll(byPath).length, `the rows of one note file come by its path (${byPath})`);
const [listed, byTool] = plans(() => render([{ hits: [open, shy].map((id) => ({ id, role: "user", ts: "2026-10-01" })) }]));
ok(listed.includes("The boat is blue.") && listed.includes(`id ${shy} `) && !listed.includes("present") && byTool.length > 2 && !readsAll(byTool).length, `the list after a compaction leaves out the text of a chat that was private, and reads no chat for it (${byTool.length} steps)`);
const { currentGate } = await import("../core/visibility.ts");
const [projects, byProject] = plans(() => be.projects(currentGate(be)!));
ok(projects.includes("p") && byProject.some((d) => d.includes("INDEX docs_project (project=?)")) && !byProject.some((d) => d.includes("docs_kind")), "visible names seek each project, never all conversations");
const [marks, names] = plans(() => be.markerRows("memory_private"));
ok(marks.length === 1 && marks[0].session_id === "shy" && !readsAll(names).length, "so do the calls that made a chat private");
ok(valuesOf(db, "tool").join() === "Bash,mcp__mem__memory_private" && valuesOf(db, "agent").join() === "claude,notes" && be.distinctAgents().join() === "claude,notes", "each value of a column comes once, and a row without one adds none");

const { IN_CALL } = await import("../core/markers.mjs");
const long = Array.from({ length: 40 }, (_, i) => say("long", `Step ${i}.`, { key: `k${i}` })), said = say("long", "Tea.", { key: "k3", tool: IN_CALL });
const both = (ids: number[]) => be.withTwins(ids).sort((a, b) => a - b).join();
ok(both([long[3]]) === `${long[3]},${said}` && both([said]) === `${long[3]},${said}` && both([long[4], open]) === `${open},${long[4]}`, "an answer brings its other row from either side, and no other message does");
const hashes = be.docHashes([...long, open]), [found, byChat] = plans(() => be.twinsOfHashes(hashes.values()));
ok([...found].join() === `${said}` && byChat.filter((d) => d.includes("docs_session")).length === 1 && !readsAll(byChat).length, `forty marks in one chat read it once (${byChat})`);
const asks = say("", "Milk?", { session_id: null, key: "k-none" }), milk = say("", "Yes.", { session_id: null, key: "k-none", tool: IN_CALL });
say("", "Bash", { session_id: null, key: "k-none", path: "/c/another.jsonl", tool: "Bash" });
ok(both([asks]) === `${asks},${milk}` && both([milk]) === `${asks},${milk}`, "an answer with no chat id brings its other row too, and nothing of another file");
const { visibleProjects } = await import("../core/index-values.mjs");
const asked = new Set<number>(), notes = db.prepare("SELECT id FROM docs WHERE session_id IS NULL OR session_id='open' ORDER BY id").pluck().all();
const names2 = visibleProjects(db, { closed: ["long", "shy", null as any], visible: (ids: number[]) => { for (const id of ids) asked.add(id); return new Set<number>(); } }, new Set(["p"]));
ok(!names2.length && [...asked].join() === notes.join() && notes.length > 4, "a chat that is private as a whole is passed over with no check of its messages, and a note or an open chat beside it is still checked, also when the list has a wrong value");

const { folderFilter, folderRule } = await import("../core/index-values.mjs");
for (let i = 0; i < 60; i++) say(`c${i}`, `Note ${i}.`, { project: `C--w-p${i}` });
db.prepare("INSERT INTO folders(project, paths) VALUES (?, ?)").run("C--w-p7", JSON.stringify(["C:/w-p7"]));
const f = folderFilter(db, folderRule({ folders: ["C:/w/p7"] }))!, all = (ids: number[]) => new Set(be.docMeta(ids, f as any).map((m) => m.id));
const [open60, perProject] = plans(() => visibleProjects(db, { folders: f, visible: all }));
ok(f.candidates.has("C--w-p7") && open60.length === 60 && !open60.includes("C--w-p7") && !perProject.some((d) => d.includes("json_each")), "one private folder hides its project, and no project reads the list of the others");
const older = makeBackend();
db.exec("DROP INDEX docs_session");
ok([...older.twinsOfHashes(hashes.values())].join() === `${said}`, "an index without the index on chats still finds the other row");
older.close();
be.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
