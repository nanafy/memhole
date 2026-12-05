import Database from "better-sqlite3";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const work = mkdtempSync(join(tmpdir(), "ms-agy-pane-"));
process.env.MEMHOLE_HOME = join(work, "home");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(work, "gemini", "antigravity-cli");
const { startPane, agyProject } = await import("../core/agy-pane.ts");
const { PAGE } = await import("../core/agy-pane-page.ts");
const { parseArgs } = await import("../core/cli.ts");
const { addAddon, removeAddon, ADDONS } = await import("../core/addons.ts");

const ran: string[][] = [];
const run = async (args: string[]) => { ran.push(args); return args[0] === "saved" && args.length === 3 ? { rows: [{ name: "x" }], waiting: [] } : { done: true }; };
const project = join(work, "repo");
const server = await startPane({ port: 0, token: "tok-123", project, run, preload: undefined });
const port = (server.address() as { port: number }).port;
const at = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
const post = (path: string, body: unknown, token = "tok-123") =>
  at(path, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { "X-Sidecar-Token": token } : {}) }, body: JSON.stringify(body) });

const page = await (await at("/")).text();
ok(page.includes('"token":"tok-123"') && page.includes(JSON.stringify(project).slice(1, -1)), "the page carries agy's token and the chat's folder");
ok((await at("/preload.js")).status === 200, "preload.js answers even where agy wrote none");
ok((await post("/api/list", {}, "")).status === 401 && (await post("/api/list", {}, "wrong")).status === 401 && ran.length === 0, "a press with no token or a wrong one runs nothing");
const list = await post("/api/list", {});
ok(list.status === 200 && (await list.json()).rows?.[0]?.name === "x" && JSON.stringify(ran.at(-1)) === JSON.stringify(["saved", "--project", project]), "the list is memhole saved for the chat's folder");
ran.length = 0;
await post("/api/answer", { key: "3f754f47a9e11e41", verb: "save" });
await post("/api/remove", { path: "C:/x/SKILL.md" });
await post("/api/undo", { id: 74166 });
await post("/api/due", {});
ok(JSON.stringify(ran) === JSON.stringify([["repeats", "answer", "3f754f47a9e11e41", "save"], ["saved", "remove", "C:/x/SKILL.md", "--yes", "--project", project], ["repeats", "mark", "74166", "clear"], ["repeats", "due", "--now", "--project", project]]),
  `each button runs its memhole command (${JSON.stringify(ran)})`);
ran.length = 0;
const bad = [await post("/api/answer", { key: "--json; rm", verb: "save" }), await post("/api/answer", { key: "3f754f47a9e11e41", verb: "delete" }), await post("/api/undo", { id: "1; x" }), await post("/api/open", {})];
ok(bad.every((r) => r.status === 400) && ran.length === 0, "a value outside a command's shape runs nothing");
ok((await post("/api/shell", {})).status === 404 && (await at("/api/list")).status === 404, "only the listed commands answer, and only to POST");
const failing = await startPane({ port: 0, project, run: async () => { throw new Error("no index"); } });
const fport = (failing.address() as { port: number }).port;
const said = await fetch(`http://127.0.0.1:${fport}/api/list`, { method: "POST", body: "{}" });
ok(said.status === 500 && (await said.json()).error === "no index", "a refusal reaches the page in the command's own words, with no token asked where agy gave none");
failing.close(); server.close();

const script = /<script>\n([\s\S]*?)<\/script>/.exec(PAGE)?.[1] ?? "";
let parses = true;
try { new Function(script.replace("__MEMHOLE_PANE__", "{}")); } catch (e) { parses = false; console.log(e); }
ok(script.length > 1000 && parses, "the page's script parses");

const home = process.env.MEMHOLE_ANTIGRAVITY_HOME!;
ok(agyProject(home) === undefined, "with no agy chats there is no folder");
mkdirSync(home, { recursive: true });
const db = new Database(join(home, "conversation_summaries.db"));
db.exec("CREATE TABLE conversation_summaries (conversation_id text PRIMARY KEY, last_modified_time datetime NOT NULL, workspace_uris text NOT NULL)");
const a = join(work, "a"), b = join(work, "b");
db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run("chat-a", "2026-12-05 10:00:00", JSON.stringify([pathToFileURL(a).href]));
db.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?)").run("chat-b", "2026-12-05 11:00:00", JSON.stringify([pathToFileURL(b).href]));
db.close();
ok(agyProject(home, "chat-a") === a && agyProject(home) === b && agyProject(home, "gone") === b, `the named chat's folder, else the newest (${agyProject(home, "chat-a")}, ${agyProject(home)})`);

const cli = (s: string) => { try { return JSON.stringify(parseArgs(s.split(" "))); } catch (e) { return `throws: ${(e as Error).message}`; } };
ok(cli("pane") === JSON.stringify({ cmd: "pane" }) && JSON.parse(cli("pane --port 4777")).port === 4777 && JSON.parse(cli("pane of glass")).cmd === "search", `"pane" serves, "pane --port N" picks the port, "pane of glass" searches`);
ok(/throws: pane needs --port/.test(cli("pane --port x")), "a port that is no number is refused");
ok(JSON.parse(cli("pane --agent claude")).agent === "claude" && /throws: pane needs --agent/.test(cli("pane --agent cursor")), "--agent names claude or antigravity, and nothing else");

const named = async (agent?: "claude" | "antigravity") => {
  const s = await startPane({ port: 0, project, run, agent });
  const text = await (await fetch(`http://127.0.0.1:${(s.address() as { port: number }).port}/`)).text();
  s.close();
  return /"agent":"([^"]+)"/.exec(text)?.[1];
};
ok(await named("claude") === "Claude Code" && await named("antigravity") === "agy" && await named() === "agy", "the page names Claude Code for a Claude pane, and agy otherwise");
const { browser } = await import("../core/repeat-drafts.ts");
ok(browser("http://127.0.0.1:1/", "win32")[0] === "rundll32.exe" && browser("u", "darwin").join() === "open,u" && browser("u", "linux").join() === "xdg-open,u", "the browser opens with each system's own opener");

const dir = ADDONS.antigravity.dir();
addAddon("antigravity");
const car = JSON.parse(readFileSync(join(dir, "sidecars", "pane", "sidecar.json"), "utf8"));
ok(car.command === "memhole" && car.args?.[0] === "pane" && car.has_web_ui === true && car.ui_config?.views?.[0]?.entrypoint === "SIDECAR_UI_ENTRYPOINT_AUX_PANE", "the plugin has a sidecar with a side-pane view");
ok(readFileSync(join(dir, "rules", "AGENTS.md"), "utf8").includes("sidecar://memhole/pane/"), "agy's rule names the link that opens the pane");
writeFileSync(join(dir, "keep.txt"), "the person's own");
removeAddon("antigravity");
ok(!existsSync(join(dir, "sidecars")) && !existsSync(join(dir, "rules")) && existsSync(join(dir, "keep.txt")), "removing the plugin takes its sidecar folders and keeps the person's file");

rmSync(work, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
