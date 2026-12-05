import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const work = mkdtempSync(join(tmpdir(), "ms-addons-"));
process.env.MEMHOLE_HOME = join(work, "home");
process.env.PI_CODING_AGENT_DIR = join(work, "pi");
process.env.XDG_CONFIG_HOME = join(work, "xdg");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(work, "gemini", "antigravity-cli");
const { addAddon, addonPath, addonState, removeAddon } = await import("../core/addons.ts");
const { parseArgs } = await import("../core/cli.ts");

const piFile = join(work, "pi", "extensions", "memhole.js");
const ocFile = join(work, "xdg", "opencode", "plugins", "memhole.js");
ok(addonPath("pi") === piFile && addonPath("opencode") === ocFile, `each add-on goes in its agent's own folder (${addonPath("pi")}, ${addonPath("opencode")})`);
ok(addonState("pi") === "off" && addonState("opencode") === "off", "both start off");

const cli = (s: string) => { try { return JSON.stringify(parseArgs(s.split(" "))); } catch (e) { return `throws: ${(e as Error).message}`; } };
ok(cli("hooks") === JSON.stringify({ cmd: "hooks", verb: "list", agent: "", json: false }), `"hooks" alone lists (${cli("hooks")})`);
ok(cli("hooks add opencode --json") === JSON.stringify({ cmd: "hooks", verb: "add", agent: "opencode", json: true }), `"hooks add opencode" adds (${cli("hooks add opencode --json")})`);
ok(/throws: hooks add takes pi, opencode or antigravity/.test(cli("hooks add claude")), `an agent with no add-on is refused by name (${cli("hooks add claude")})`);
ok(cli("recap") === JSON.stringify({ cmd: "recap" }) && JSON.parse(cli("recap notes")).cmd === "search", `"recap" alone recaps and "recap notes" searches`);
ok(cli("handles") === JSON.stringify({ cmd: "handles" }) && JSON.parse(cli("handles of mem")).cmd === "search", `"handles" alone resolves handles and "handles of mem" searches`);
ok(cli("compacted") === JSON.stringify({ cmd: "compacted" }) && JSON.parse(cli("compacted chats")).cmd === "search", `"compacted" alone lists dropped searches and "compacted chats" searches`);
ok(cli("index") === JSON.stringify({ cmd: "index" }) && JSON.parse(cli("index file")).cmd === "search", `"index" alone indexes and "index file" searches`);

mkdirSync(join(work, "pi", "extensions"), { recursive: true });
writeFileSync(piFile, "export default function () {}\n");
let refused = "";
try { addAddon("pi"); } catch (e) { refused = (e as Error).message; }
ok(/did not write/.test(refused) && readFileSync(piFile, "utf8") === "export default function () {}\n", `add leaves the person's own file (${refused})`);
try { removeAddon("pi"); refused = ""; } catch (e) { refused = (e as Error).message; }
ok(/did not write/.test(refused) && existsSync(piFile), "remove leaves it too");
rmSync(piFile);

ok(addAddon("pi") === piFile && addAddon("opencode") === ocFile && addonState("pi") === "on" && addonState("opencode") === "on", "add writes both, and a second add replaces its own copy");

const bin = join(work, "bin"), runs = join(work, "runs");
mkdirSync(bin); mkdirSync(runs);
const stub = (head: string) => {
  if (process.platform === "win32") writeFileSync(join(bin, "memhole.cmd"), `@echo off\r\necho %* > "${runs}\\%1-%RANDOM%"\r\n${head ? `echo ${head} %1\r\n` : ""}echo stub output\r\n`);
  else { writeFileSync(join(bin, "memhole"), `#!/bin/sh\necho "$@" > "${runs}/$1-$$"\n${head ? `echo ${head} $1\n` : ""}echo stub output\n`); chmodSync(join(bin, "memhole"), 0o755); }
};
stub("memhole");
process.env.PATH = bin + delimiter + process.env.PATH;
const ran = async () => {
  for (let i = 0; i < 50; i++) {
    const { readdirSync } = await import("node:fs");
    const seen = readdirSync(runs);
    if (seen.length) { for (const f of seen) rmSync(join(runs, f)); return seen.map((f) => f.replace(/-\d+$/, "")); }
    await new Promise((r) => setTimeout(r, 100));
  }
  return [];
};

const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
(await import(pathToFileURL(piFile).href)).default({ on: (name: string, fn: (e: unknown, c: unknown) => unknown) => handlers.set(name, fn) });
ok([...handlers.keys()].join() === "agent_settled", `the pi add-on listens to agent_settled only (${[...handlers.keys()].join()})`);
await handlers.get("agent_settled")!({ aborted: false }, {});
const piRan = await ran();
ok(piRan.join() === "index", `after a pi reply it runs memhole index (${piRan.join() || "nothing ran"})`);

const oc = await import(pathToFileURL(ocFile).href);
ok(Object.keys(oc).join() === "MemholePlugin", `the opencode add-on exports one plugin (${Object.keys(oc).join()})`);
const hooks = await oc.MemholePlugin({});
await hooks.event({ event: { type: "message.updated", properties: {} } });
const early = await ran();
ok(early.length === 0, `another opencode event runs nothing (${early.join() || "nothing ran"})`);
await hooks.event({ event: { type: "session.idle", properties: { sessionID: "s1" } } });
const ocRan = await ran();
ok(ocRan.join() === "index", `after an opencode reply it runs memhole index (${ocRan.join() || "nothing ran"})`);

const agyDir = join(work, "gemini", "config", "plugins", "memhole");
ok(addAddon("antigravity") === join(agyDir, "hook.mjs") && addonState("antigravity") === "on", `the agy plugin goes in agy's plugins folder (${addonPath("antigravity")})`);
const agyHooks = JSON.parse(readFileSync(join(agyDir, "hooks.json"), "utf8")).memhole;
const agyMcp = JSON.parse(readFileSync(join(agyDir, "mcp_config.json"), "utf8")).mcpServers.memhole;
ok(["checkpoint", "private", "repeats", "save", "setup"].every((s) => existsSync(join(agyDir, "skills", s, "SKILL.md"))), "it carries memhole's five skills");
ok(agyHooks.SessionStart[0].command === "node ./hook.mjs start" && agyHooks.Stop[0].command === "node ./hook.mjs stop" && agyMcp.command === "memhole" && agyMcp.args.join() === "mcp" && agyMcp.env?.MEMHOLE_SAVE_FOR === "antigravity"
  && JSON.parse(readFileSync(join(agyDir, "plugin.json"), "utf8")).name === "memhole", "it runs the hook as a chat starts and stops, and memhole mcp as its tool server");
const { spawnSync } = await import("node:child_process");
const hook = (event: string, prompt = "") => spawnSync(process.execPath, ["hook.mjs", event], { cwd: agyDir, input: JSON.stringify({ cwd: "C:/work", conversationId: `c-${process.pid}`, lastUserInput: prompt }), encoding: "utf8", env: process.env }).stdout;
const stopOut = hook("stop");
const stopRan = await ran();
ok(stopOut === "{}" && stopRan.join() === "index", `when agy stops it runs memhole index and answers {} (${stopRan.join() || "nothing ran"}, ${stopOut})`);
const startOut = JSON.parse(hook("start"));
const startRan = await ran();
ok(startRan.join() === "recap" && /^memhole, from earlier chats in this folder:\nstub output$/.test(startOut.injectSteps?.[0]?.systemMessage?.systemMessage ?? ""),
  `as a chat starts it passes memhole recap on as a system message (${JSON.stringify(startOut)})`);
const plain = hook("turn", "what did we decide");
ok(plain === "{}" && (await ran()).length === 0, `a prompt with no handle runs nothing (${plain})`);
const turnOut = JSON.parse(hook("turn", 'see @mem:42 and @mem:"the plan"'));
const turnRan = await ran();
ok(turnRan.join() === "handles" && turnOut.injectSteps?.[0]?.systemMessage?.systemMessage === "stub output", `a prompt's handles are passed on as a system message (${turnRan.join()}, ${JSON.stringify(turnOut)})`);
const again = hook("turn", 'see @mem:42 and @mem:"the plan"');
ok(again === "{}" && (await ran()).length === 0, `the next model call of the same prompt adds nothing (${again})`);
ok(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8").includes("call the memory_search tool on its topic"), "it carries the memory reminder as an always-on rule");
stub("");
const oldTurn = hook("turn", "now @mem:43");
await ran();
ok(oldTurn === "{}", `an older memhole that searches for "handles" adds nothing (${oldTurn})`);
const oldOut = hook("start");
await ran();
ok(oldOut === "{}", `an older memhole that searches for "recap" injects nothing (${oldOut})`);
const agyData = join(work, "plugin-data"), agyId = "11111111-2222-4333-8444-555555555555";
const agyHook = (event: string) => spawnSync(process.execPath, ["hook.mjs", event], { cwd: agyDir, input: "{}", encoding: "utf8", env: { ...process.env, PLUGIN_DATA: agyData, ANTIGRAVITY_CONVERSATION_ID: agyId } }).stdout;
const mark = () => JSON.parse(readFileSync(join(agyData, "turns", agyId), "utf8")).open;
agyHook("turn");
ok(mark() === true, "before a model call the hook marks the chat's turn as running");
agyHook("stop"); await ran();
ok(mark() === false, "when agy stops the hook marks it as done");
stub("memhole");
const agyHome = join(work, "agy-home"), cData = join(agyHome, "plugin_data", "memhole"), cId = "22222222-3333-4444-8555-666666666666";
const cLog = join(agyHome, "brain", cId, ".system_generated", "logs", "transcript_full.jsonl");
mkdirSync(dirname(cLog), { recursive: true });
writeFileSync(cLog, JSON.stringify({ step_index: 0, type: "USER_INPUT", content: "hi" }) + "\n");
const cHook = () => JSON.parse(spawnSync(process.execPath, ["hook.mjs", "turn"], { cwd: agyDir, input: "{}", encoding: "utf8", env: { ...process.env, PLUGIN_DATA: cData, ANTIGRAVITY_CONVERSATION_ID: cId } }).stdout);
const cNone = cHook();
ok(!cNone.injectSteps && (await ran()).length === 0, `a chat with no compaction runs nothing (${JSON.stringify(cNone)})`);
appendFileSync(cLog, JSON.stringify({ step_index: 1, source: "SYSTEM", type: "CHECKPOINT", content: "# Resuming from a compaction" }) + "\n");
const cOut = cHook();
const cRan = await ran();
ok(cRan.join() === "compacted" && cOut.injectSteps?.[0]?.systemMessage?.systemMessage === "stub output", `after a compaction the dropped searches are passed on as a system message (${cRan.join()}, ${JSON.stringify(cOut)})`);
appendFileSync(cLog, JSON.stringify({ step_index: 2, type: "PLANNER_RESPONSE", content: "ok" }) + "\n");
const cAgain = cHook();
ok(!cAgain.injectSteps && (await ran()).length === 0, `later model calls add nothing for the same compaction (${JSON.stringify(cAgain)})`);
mkdirSync(join(agyData, "sealed"), { recursive: true }); writeFileSync(join(agyData, "sealed", agyId), "x");
const sealedOut = JSON.parse(agyHook("turn"));
ok(sealedOut.terminationBehavior === "terminate" && /forgotten and sealed/.test(sealedOut.injectSteps?.[0]?.errorMessage?.userMessage ?? ""), "a sealed chat ends the turn before the model is called");
ok(removeAddon("antigravity") && !existsSync(agyDir), "remove deletes the agy plugin folder");

ok(removeAddon("pi") && removeAddon("opencode") && !existsSync(piFile) && !existsSync(ocFile) && removeAddon("pi") === false, "remove deletes both, and a second remove says it was not there");

const { HANDLE } = await import("../core/mem-handles.ts");
ok(readFileSync(new URL("../hooks/mod.ts", import.meta.url), "utf8").includes("const HANDLE = " + String(HANDLE)), "the mod reads the same @mem handles as memhole handles");
rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
