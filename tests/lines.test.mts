import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "ms-lines-"));
process.env.MEMHOLE_HOME = join(root, "home");
const { linesOf } = await import("../core/lines.mjs");
const { READERS } = await import("../core/harnesses.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const read = async (...chunks: Buffer[]) => { const out: string[] = []; for await (const l of linesOf((async function* () { yield* chunks; })())) out.push(l); return out; };

const text = "one\u2028still one\n\ntwo é 漢\u2029\r\nlast", bytes = Buffer.from(text), want = JSON.stringify(text.split("\n"));
ok(JSON.stringify(await read(bytes)) === want, "a line ends at the line feed and nowhere else");
ok(JSON.stringify(await read(...[...bytes].map((b) => Buffer.from([b])))) === want, "the same lines come out of one-byte chunks, characters whole");
ok(JSON.stringify(await read(Buffer.from("a\nb\n"))) === '["a","b"]' && (await read()).length === 0, "a last line feed starts no empty line");

const said = "before\u2028between\u2029after", at = "2026-12-25T10:00:00.000Z";
const codexTurn = (text: string) => ({ type: "response_item", timestamp: at, payload: { type: "message", role: "assistant", content: [{ type: "output_text", text }] } });
const files: Record<string, [string, object[]]> = {
  claude: ["p/s.jsonl", [{ type: "user", uuid: "u1", sessionId: "s", timestamp: at, message: { role: "user", content: said } }]],
  codex: ["rollout-s.jsonl", [{ type: "session_meta", timestamp: at, payload: { id: "s", cwd: "/w" } }, codexTurn(said)]],
  pi: ["s.jsonl", [{ type: "session", id: "s", cwd: "/w", timestamp: at }, { type: "message", id: "m", timestamp: at, message: { role: "user", content: said } }]],
  antigravity: ["agy/brain/c/.system_generated/logs/transcript_full.jsonl", [{ type: "USER_INPUT", step_index: 0, created_at: at, content: said }]],
};
const rowsOf = (id: string, name: string, events: readonly object[]) => {
  const fp = join(root, id, name);
  mkdirSync(dirname(fp), { recursive: true });
  writeFileSync(fp, events.map((e) => JSON.stringify(e) + "\n").join(""));
  return READERS.find((r) => r.id === id)!.rows(fp, { redactSecrets: false });
};
for (const [id, [name, events]] of Object.entries(files)) {
  const rows = await rowsOf(id, name, events);
  if (id === "antigravity") ok(rows[0]?.project === "?" && rows[0].folder === undefined, "a home without a workspace list keeps the chat with an unknown folder");
  ok(rows.length === 1 && rows[0].text === said, `the ${id} reader keeps a turn that holds U+2028 and U+2029`);
}

for (const [id, events] of [["codex", [codexTurn("chat")]], ["claude", files.claude[1]]] as const) {
  const [row] = await rowsOf(id, "unknown.jsonl", events);
  ok(row && row.folder === undefined, id + " without cwd leaves the folder unknown");
}
const hooks = await rowsOf("codex-hooks", "s.events.jsonl", [{ event: "PostToolUse", session: "s", tool: "mcp__mem__memory_private", at, action: "start" }]);
ok(hooks.length === 1 && hooks[0].project === "?" && !hooks[0].folder, "a Codex hook without a cwd keeps its private marker under an unknown folder");

const header = (id: string, cwd: string) => ({ type: "session_meta", payload: { id, cwd } });
const [copyRow] = await rowsOf("codex", "rollout-fork.jsonl", [header("fork-1", "C:/pub"), header("parent-1", "C:/priv"), codexTurn("copied")]);
ok(copyRow.session_id === "fork-1" && copyRow.project === "C--pub" && !!copyRow.folder?.includes("C:/priv"), "a copied turn keeps the fork and the parent's folder");
const path = join(root, "codex", "rollout-parent.jsonl");
await rowsOf("codex", "rollout-parent.jsonl", [header("parent", "C:/priv")]);
const journal = await rowsOf("codex-hooks", "shared.events.jsonl", [
  { event: "SessionStart", session: "s1", path: null, cwd: "C:/pub" },
  ...["s1", "s2"].map(session => ({ event: "ToolOutput", session, call: session, at, path, cwd: "C:/pub", tool: "mcp__demo__read", input: "{}", output: "answer" })),
]);
for (const session of ["s1", "s2"]) ok(journal.find(r => r.session_id === session)?.folder?.[0] === "C:/priv", "the rollout supplies the first folder even after an earlier event or another session: " + session);

const hashes = async (name: string, ...texts: string[]) => new Map((await rowsOf("codex", name, texts.map(codexTurn))).map((r) => [r.text, r.hash]));
const lost = await hashes("rollout-a.jsonl", "first", "third"), found = await hashes("rollout-b.jsonl", "first", said, "third");
ok(found.size === 3 && found.get("first") === lost.get("first") && found.get("third") === lost.get("third"), "a Codex turn found again changes no hash that is stored already");
const twice = async (name: string) => (await rowsOf("codex", name, ["first", said, said, "third"].map(codexTurn))).map((r) => r.hash);
const once = await twice("rollout-c.jsonl"), copy = await twice("rollout-d.jsonl");
ok(new Set(once).size === 4 && once[1] === found.get(said) && once.join() === copy.join(), "the same found turn sent twice is two rows, and a fork's copy of both has their hashes");

rmSync(root, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exit(failed ? 1 : 0);
