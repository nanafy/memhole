import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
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
const { ADDONS, addAddon, addonPath, addonState, agyStatusLineCommand, lastAgyStatusLineResult, removeAddon, syncAddons } = await import("../core/addons.ts");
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
const PI_ID = "01a28bed-633e-75b8-9b62-99cc138aa84d", OC_ID = "ses_d740aca3bffe6mZ1lV0g8dJ2kQ";
ok(cli(`forget pi ${PI_ID} --yes`) === JSON.stringify({ cmd: "forget", agent: "pi", chat: PI_ID, yes: true, json: false }) &&
  JSON.parse(cli(`forget opencode ${OC_ID}`)).yes === false, `"forget pi|opencode <chat>" previews, and --yes forgets (${cli(`forget pi ${PI_ID} --yes`)})`);
ok(cli(`forget pi ${OC_ID} --yes`).startsWith("throws: forget needs"), "pi cannot forget an opencode id");
ok(/throws: forget needs the pi chat's id.*put -- before them/.test(cli("forget pi hello")), `a word that is no chat id is refused with the way to search for it (${cli("forget pi hello")})`);
ok(JSON.parse(cli(`forget codex ${PI_ID}`)).cmd === "search" && JSON.parse(cli("forget this chat")).cmd === "search", `"forget" with another agent or other words is a search`);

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
  if (process.platform === "win32") writeFileSync(join(bin, "memhole.cmd"), `@echo off\r\nmkdir "${runs}\\%1-%RANDOM%"\r\n${head ? `echo ${head} %1\r\n` : ""}echo stub output\r\n`);
  else { writeFileSync(join(bin, "memhole"), `#!/bin/sh\nmkdir "${runs}/$1-$$"\n${head ? `echo ${head} $1\n` : ""}echo stub output\n`); chmodSync(join(bin, "memhole"), 0o755); }
};
stub("memhole");
process.env.PATH = bin + delimiter + process.env.PATH;
const ran = async () => {
  for (let i = 0; i < 50; i++) {
    const { readdirSync } = await import("node:fs");
    const seen = readdirSync(runs);
    if (seen.length) { for (const f of seen) rmdirSync(join(runs, f)); return seen.map((f) => f.replace(/-\d+$/, "")); }
    await new Promise((r) => setTimeout(r, 100));
  }
  return [];
};

const { useFirstText } = await import("../core/use-first.mjs");
const optionalReminder = useFirstText({ whenAvailable: true });

const handlers = new Map<string, (event: any, ctx?: any) => any>();
(await import(pathToFileURL(piFile).href)).default({ on: (name: string, fn: (e: any, c?: any) => any) => handlers.set(name, fn) });
ok([...handlers.keys()].sort().join() === "agent_settled,before_agent_start,input,session_shutdown,session_start",
  `the pi add-on listens to before_agent_start, input, session_start, agent_settled, and session_shutdown (${[...handlers.keys()].join()})`);
const piBefore = handlers.get("before_agent_start")!;
const piOpts = { sections: {} as Record<string, string> };
const piSectionRes = piBefore({ systemPrompt: "base", systemPromptOptions: piOpts });
ok(piSectionRes === undefined && piOpts.sections.memhole === optionalReminder, "pi sets systemPromptOptions.sections.memhole without returning forceSystemPrompt");
const piForcedOpts = { sections: {}, forceSystemPrompt: "sibling prompt" };
const piForcedRes = piBefore({ systemPrompt: "base", systemPromptOptions: piForcedOpts });
piBefore({ systemPrompt: "base", systemPromptOptions: piForcedOpts });
ok(piForcedRes === undefined && piForcedOpts.forceSystemPrompt === `sibling prompt\n\n${optionalReminder}`, "pi appends once to an existing sibling forceSystemPrompt");
const piLegacyRes = piBefore({ systemPrompt: "legacy base" });
ok(piLegacyRes?.systemPrompt === `legacy base\n\n${optionalReminder}` && piBefore({ systemPrompt: piLegacyRes.systemPrompt }) === undefined, "pi falls back to returning systemPrompt on older pi and stays idempotent");
const piDb = join(work, "pi-footer.db");
const prevDb = process.env.MEMHOLE_DB;
process.env.MEMHOLE_DB = piDb;
const { sweepPaths } = await import("../core/sweep-queue.mjs");
const piSweep = sweepPaths(piDb);
const piStatuses: Array<{ key: string; text: string | undefined }> = [];
const piTheme = { fg: (role: string, text: string) => `<${role}:${text}>` };
handlers.get("session_start")!({}, { hasUI: false, ui: { theme: piTheme, setStatus: (key: string, text: string | undefined) => piStatuses.push({ key, text }) } });
ok(piStatuses.length === 0, "pi footer status is a no-op when hasUI is false");
handlers.get("session_start")!({}, { hasUI: true, ui: { theme: piTheme, setStatus: (key: string, text: string | undefined) => piStatuses.push({ key, text }) } });
ok(piStatuses.length === 1 && piStatuses[0].key === "memhole" && piStatuses[0].text === undefined, "pi clears footer status before any sweep exists");
const reqTok = `${Date.now() + 5000}:pi-req`;
writeFileSync(piSweep.request, reqTok + "\n");
writeFileSync(piSweep.worker, String(process.pid));
await handlers.get("agent_settled")!({ aborted: false }, {});
const piRan = await ran();
ok(piRan.join() === "index", `after a pi reply it runs memhole index (${piRan.join() || "nothing ran"})`);
ok(piStatuses.at(-1)?.text === "<warning:mem: indexing>", `pi footer shows themed indexing status (${piStatuses.at(-1)?.text})`);
writeFileSync(piSweep.done, reqTok);
for (let i = 0; i < 20 && !/^<success:mem \u2713 \d{2}:\d{2}>$/.test(piStatuses.at(-1)?.text ?? ""); i++) {
  await new Promise((r) => setTimeout(r, 100));
}
ok(/^<success:mem \u2713 \d{2}:\d{2}>$/.test(piStatuses.at(-1)?.text ?? ""), `pi footer flips live to mem ✓ HH:MM (${piStatuses.at(-1)?.text})`);
handlers.get("session_shutdown")!({ reason: "quit" }, { hasUI: true, ui: { theme: piTheme, setStatus: (key: string, text: string | undefined) => piStatuses.push({ key, text }) } });
ok(piStatuses.at(-1)?.text === undefined, "pi session_shutdown clears footer status and stops watcher");
const piCountAfterStop = piStatuses.length;
writeFileSync(piSweep.request, `${Date.now() + 9000}:after-shutdown\n`);
await handlers.get("agent_settled")!({ aborted: false }, {});
await ran();
await new Promise((r) => setTimeout(r, 350));
ok(piStatuses.length === piCountAfterStop, "pi emits no further footer updates after session_shutdown");
if (prevDb === undefined) delete process.env.MEMHOLE_DB; else process.env.MEMHOLE_DB = prevDb;

const oc = (await import(pathToFileURL(ocFile).href)).default;
ok(oc?.id === "memhole" && typeof oc?.server === "function" && typeof oc?.setup === "function", `the opencode add-on exports dual V1+V2 default { id, server, setup }`);
const hooks = await oc.server({});
const v1Out = { system: ["existing"] };
await hooks["experimental.chat.system.transform"]({}, v1Out);
await hooks["experimental.chat.system.transform"]({}, v1Out);
await hooks["experimental.chat.system.transform"]({}, {});
ok(v1Out.system.length === 2 && v1Out.system[1] === optionalReminder, "opencode V1 server() appends the shared reminder once and ignores missing output.system");
await hooks.event({ event: { type: "message.updated", properties: {} } });
const early = await ran();
ok(early.length === 0, `another opencode V1 event runs nothing (${early.join() || "nothing ran"})`);
await hooks.event({ event: { type: "session.idle", properties: { sessionID: "s1" } } });
const ocRan = await ran();
ok(ocRan.join() === "index", `after an opencode V1 reply it runs memhole index (${ocRan.join() || "nothing ran"})`);
const v2Hooks = new Map<string, (event: any) => any>();
await oc.setup({ session: { hook: async (name: string, fn: (event: any) => any) => { v2Hooks.set(name, fn); } } });
await oc.setup({});
ok([...v2Hooks.keys()].sort().join() === "context,experimental.idle", `opencode V2 setup() registers context and experimental.idle (${[...v2Hooks.keys()].join()})`);
const v2Event = { system: [{ type: "text", text: "existing" }] };
await v2Hooks.get("context")!(v2Event);
await v2Hooks.get("context")!(v2Event);
await v2Hooks.get("context")!({});
ok(v2Event.system.length === 2 && v2Event.system[1]?.type === "text" && v2Event.system[1]?.text === optionalReminder, "opencode V2 context hook appends one SystemPart and ignores missing event.system");
await v2Hooks.get("experimental.idle")!({ sessionID: "s1", background: [] });
const ocV2Ran = await ran();
ok(ocV2Ran.join() === "index", `after an opencode V2 idle event it runs memhole index (${ocV2Ran.join() || "nothing ran"})`);

if (process.platform === "win32") writeFileSync(join(bin, "memhole.cmd"), "@echo off\r\necho This chat is forgotten. %*\r\n");
else { writeFileSync(join(bin, "memhole"), `#!/bin/sh\necho This chat is forgotten. "$@"\n`); chmodSync(join(bin, "memhole"), 0o755); }
const piTools: any[] = [];
(await import(pathToFileURL(piFile).href)).default({ on: () => {}, registerTool: (t: any) => piTools.push(t) });
const piForget = piTools.find((t) => t.name === "memhole_forget");
ok(piForget?.parameters?.properties?.preview?.type === "boolean" && Object.keys(piForget.parameters.properties).sort().join() === "about,minutes,parts,preview",
  `the pi add-on registers memhole_forget, with preview and part selection (${piTools.map((t) => t.name).join()})`);
const piCtx = { sessionManager: { getSessionId: () => PI_ID } };
const piRun = (params: object, ctx: object) => piForget.execute("call", params, undefined, undefined, ctx);
const piSays = async (params: object, ctx: object) => (await piRun(params, ctx)).content[0].text;
const piPreviewRun = await piRun({ preview: true, chat: OC_ID }, piCtx);
const piPreview = piPreviewRun.content[0].text;
ok(piPreview === `This chat is forgotten. forget pi ${PI_ID}` && !piPreviewRun.terminate, `a pi preview names pi's own chat, not one in the arguments, and the turn goes on (${piPreview})`);
const piYesRun = await piRun({}, piCtx);
ok(piYesRun.content[0].text === `This chat is forgotten. forget pi ${PI_ID} --yes` && piYesRun.terminate === true,
  `without preview it passes --yes, and once the chat is forgotten pi calls the model no more (${piYesRun.content[0].text})`);
ok((await piSays({ about: ["hello & world"] }, piCtx)).endsWith("--selection"), "pi sends the topic separately from the shell command");
const piNone = await piSays({ preview: true }, { sessionManager: { getSessionId: () => "a b&c" } });
ok(/named no chat/.test(piNone), `an id that is no chat id never reaches a shell (${piNone})`);
const piInput = handlers.get("input")!, notes: string[] = [];
const inChat = (id: string) => ({ sessionManager: { getSessionId: () => id }, ui: { notify: (text: string) => notes.push(text) } });
const memholeConfig = join(work, "home", "config.json");
const configBefore = existsSync(memholeConfig) ? readFileSync(memholeConfig, "utf8") : null;
ok(piInput({ text: "hi", source: "interactive" }, inChat(PI_ID)) === undefined, "a prompt in a chat memhole never forgot goes on");
mkdirSync(dirname(memholeConfig), { recursive: true });
writeFileSync(memholeConfig, JSON.stringify({ forget: [{ session: PI_ID, agent: "pi", scope: "index", at: "2026-12-19T10:00:00.000Z" }] }));
const sealedRes = piInput({ text: "what did we say", source: "interactive" }, inChat(PI_ID));
ok(sealedRes?.action === "handled" && /forgotten and sealed/.test(notes.at(-1) ?? ""), `a prompt in a forgotten pi chat is answered by the add-on, never the model (${notes.at(-1)})`);
ok(piInput({ text: "hi", source: "interactive" }, inChat("01a28bed-0000-75b8-9b62-99cc138aa84d")) === undefined, "a prompt in another chat goes on");
if (configBefore === null) rmSync(memholeConfig); else writeFileSync(memholeConfig, configBefore);

const ocHooksBare = await oc.server({});
ok(JSON.stringify(ocHooksBare.tool) === "{}" && typeof ocHooksBare.event === "function", "without @opencode-ai/plugin the opencode add-on loads with no forget tool");
const ocPlugin = join(work, "xdg", "opencode", "node_modules", "@opencode-ai", "plugin");
mkdirSync(ocPlugin, { recursive: true });
writeFileSync(join(ocPlugin, "package.json"), JSON.stringify({ name: "@opencode-ai/plugin", type: "module", exports: "./index.js" }));
writeFileSync(join(ocPlugin, "index.js"), `const field = (kind) => ({ kind, int() { return this; }, min() { return this; }, optional() { this.optional = true; return this; }, describe(d) { this.description = d; return this; } });
const schema = Object.fromEntries(["boolean", "array", "number", "string"].map((k) => [k, () => field(k)]));
export const tool = Object.assign((t) => t, { schema });`);
const ocForget = (await oc.server({})).tool?.memhole_forget;
ok(ocForget?.args?.preview?.kind === "boolean" && Object.keys(ocForget.args).sort().join() === "about,minutes,parts,preview", "the opencode add-on gives memhole_forget, with preview and part selection");
const ocPreview = await ocForget.execute({ preview: true }, { sessionID: OC_ID });
const ocYes = await ocForget.execute({}, { sessionID: OC_ID });
ok(ocPreview === `This chat is forgotten. forget opencode ${OC_ID}` && ocYes === `This chat is forgotten. forget opencode ${OC_ID} --yes`, `opencode's call names opencode's own session (${ocPreview} / ${ocYes})`);
ok((await ocForget.execute({ parts: ["abcd"] }, { sessionID: OC_ID })).endsWith("--selection --yes"), "opencode confirms the selected parts only");
const toasts: string[] = [];
const ocSeal = (await oc.server({ client: { tui: { showToast: async (t: any) => { toasts.push(t?.body?.message); } } } }))["chat.message"];
const ocConfigBefore = existsSync(memholeConfig) ? readFileSync(memholeConfig, "utf8") : null;
const ocMessage = async (id: string) => { try { await ocSeal({ sessionID: id }, { message: {}, parts: [] }); return "went on"; } catch (e) { return (e as Error).message; } };
ok(await ocMessage(OC_ID) === "went on", "a prompt in an opencode chat memhole never forgot goes on");
mkdirSync(dirname(memholeConfig), { recursive: true });
writeFileSync(memholeConfig, JSON.stringify({ forget: [{ session: OC_ID, agent: "opencode", scope: "index", at: "2026-12-19T10:00:00.000Z" }] }));
const ocRefused = await ocMessage(OC_ID);
ok(/forgotten and sealed/.test(ocRefused) && /forgotten and sealed/.test(toasts.at(-1) ?? ""), `a prompt in a forgotten opencode chat stops before opencode saves it, with a toast saying why (${ocRefused})`);
ok(await ocMessage("ses_ffffffffffff0000000000000F") === "went on", "a prompt in another opencode chat goes on");
if (ocConfigBefore === null) rmSync(memholeConfig); else writeFileSync(memholeConfig, ocConfigBefore);
stub("memhole");

const ocFooterDir = join(work, "xdg", "opencode", "plugins", "memhole-footer");
const ocFooterPkg = JSON.parse(readFileSync(join(ocFooterDir, "package.json"), "utf8"));
const ocFooterServer = (await import(pathToFileURL(join(ocFooterDir, "server.js")).href)).default;
ok(ocFooterPkg.type === "module" && typeof ocFooterPkg.memhole === "string" && ocFooterServer?.id === "memhole.footer" && typeof ocFooterServer?.setup === "function",
  "opencode installs memhole-footer/package.json (type: module) and no-op V2 server.js shim with distinct id");

const ocHarness = join(work, "oc-tui-harness");
mkdirSync(join(ocHarness, "node_modules", "solid-js"), { recursive: true });
mkdirSync(join(ocHarness, "node_modules", "@opentui", "solid"), { recursive: true });
writeFileSync(join(ocHarness, "package.json"), JSON.stringify({ type: "module" }));
writeFileSync(join(ocHarness, "node_modules", "solid-js", "package.json"), JSON.stringify({ name: "solid-js", type: "module", exports: "./index.js" }));
writeFileSync(join(ocHarness, "node_modules", "solid-js", "index.js"), `
let active = null;
export function __runEffect(fn) { const prev = active; active = fn; try { fn(); } finally { active = prev; } }
export function createSignal(init) {
  let v = init;
  const subs = new Set();
  const read = () => { if (active) subs.add(active); return v; };
  const write = (next) => { v = typeof next === "function" ? next(v) : next; for (const fn of [...subs]) __runEffect(fn); };
  return [read, write];
}
export function Show(props) {
  let shown = false;
  let cached = null;
  return () => {
    const cond = Boolean(props.when);
    if (!cond) { shown = false; cached = null; return null; }
    if (!shown) { shown = true; cached = props.children(); }
    return cached;
  };
}
export function createComponent(fn, props) { return fn(props); }
`);
writeFileSync(join(ocHarness, "node_modules", "@opentui", "solid", "package.json"), JSON.stringify({ name: "@opentui/solid", type: "module", exports: "./index.js" }));
writeFileSync(join(ocHarness, "node_modules", "@opentui", "solid", "index.js"), `
import { __runEffect } from "solid-js";
export function createElement(tag) { return { tag, props: {}, text: "" }; }
export function setProp(el, key, value) { el.props[key] = value; }
export function insert(el, fn) { __runEffect(() => { el.text = typeof fn === "function" ? fn() : String(fn ?? ""); }); }
export function effect(fn) { __runEffect(fn); }
`);
const ocTuiCopy = join(ocHarness, "tui.js");
writeFileSync(ocTuiCopy, readFileSync(join(ocFooterDir, "tui.js"), "utf8"));
const ocDb = join(work, "oc-footer.db");
const prevOcDb = process.env.MEMHOLE_DB;
process.env.MEMHOLE_DB = ocDb;
const ocSweep = sweepPaths(ocDb);
const ocTuiMod = (await import(pathToFileURL(ocTuiCopy).href)).default;
const ocSlots: Array<{ append?: string; render: () => () => any; disposed: boolean }> = [];
const ocDataListeners: Array<(ev: any) => void> = [];
let ocDataUnsubbed = false;
const ocDispose = ocTuiMod.setup({
  theme: { text: { feedback: { success: { base: "#11aa22" }, warning: { base: "#ddaa00" }, error: { base: "#ee2222" } } } },
  ui: {
    slot: (claim: any) => {
      const entry = { ...claim, disposed: false };
      ocSlots.push(entry);
      return () => { entry.disposed = true; };
    },
  },
  data: {
    listen: (fn: (ev: any) => void) => {
      ocDataListeners.push(fn);
      return () => { ocDataUnsubbed = true; ocDataListeners.length = 0; };
    },
  },
});
ok(ocTuiMod.id === "memhole.footer" && ocSlots.map((s) => s.append).join() === "prompt.footer,home.footer.status",
  `opencode V2 tui.js registers prompt.footer and home.footer.status slots (${ocSlots.map((s) => s.append).join()})`);
const promptView = ocSlots[0].render();
ok(promptView() === null, "opencode V2 footer hides cleanly via Show before first sweep");
const ocTok = `${Date.now() + 5000}:oc-req`;
writeFileSync(ocSweep.request, ocTok + "\n");
writeFileSync(ocSweep.worker, String(process.pid));
for (const fn of ocDataListeners) fn({ details: { type: "session.idle" } });
const ocIndexingEl = promptView();
ok(ocIndexingEl?.tag === "text" && ocIndexingEl.text === "mem: indexing" && ocIndexingEl.props.fg === "#ddaa00" && ocIndexingEl.props.wrapMode === "none" && ocIndexingEl.props.flexShrink === 0,
  `opencode V2 footer renders themed indexing node (${JSON.stringify(ocIndexingEl)})`);
writeFileSync(ocSweep.done, ocTok);
for (let i = 0; i < 20 && !/^mem \u2713 \d{2}:\d{2}$/.test(promptView()?.text ?? ""); i++) {
  await new Promise((r) => setTimeout(r, 100));
}
const ocDoneEl = promptView();
ok(ocDoneEl === ocIndexingEl && /^mem \u2713 \d{2}:\d{2}$/.test(ocDoneEl?.text ?? "") && ocDoneEl?.props.fg === "#11aa22",
  `opencode V2 footer updates the same text element in place to mem ✓ HH:MM with theme success color (${JSON.stringify(ocDoneEl)})`);
ocDispose();
ok(ocSlots.every((s) => s.disposed) && ocDataUnsubbed, "opencode V2 cleanup disposes slots, data listener, and watcher");
const ocTextAfterDispose = ocDoneEl?.text;
writeFileSync(ocSweep.request, `${Date.now() + 9000}:oc-after-dispose\n`);
await new Promise((r) => setTimeout(r, 350));
ok(ocDoneEl?.text === ocTextAfterDispose, "opencode V2 emits no further updates after dispose");
let firstSlotCleaned = false;
let setupThrew = false;
try {
  let slotCalls = 0;
  ocTuiMod.setup({
    ui: {
      slot: () => {
        if (++slotCalls === 1) return () => { firstSlotCleaned = true; };
        throw new Error("slot registration boom");
      },
    },
  });
} catch { setupThrew = true; }
ok(setupThrew && firstSlotCleaned, "opencode V2 rolls back earlier slot registrations if setup throws");
if (prevOcDb === undefined) delete process.env.MEMHOLE_DB; else process.env.MEMHOLE_DB = prevOcDb;

const agyDir = join(work, "gemini", "config", "plugins", "memhole");
ok(addAddon("antigravity") === join(agyDir, "hook.mjs") && addonState("antigravity") === "on", `the agy plugin goes in agy's plugins folder (${addonPath("antigravity")})`);
const agyHooks = JSON.parse(readFileSync(join(agyDir, "hooks.json"), "utf8")).memhole;
const agyMcp = JSON.parse(readFileSync(join(agyDir, "mcp_config.json"), "utf8")).mcpServers.memhole;
ok(["checkpoint", "private", "repeats", "save", "setup"].every((s) => existsSync(join(agyDir, "skills", s, "SKILL.md"))), "it carries memhole's five skills");
ok(agyHooks.SessionStart[0].command === "node ./hook.mjs start" && agyHooks.Stop[0].command === "node ./hook.mjs stop" && agyMcp.command === "memhole" && agyMcp.args.join() === "mcp" && agyMcp.env?.MEMHOLE_SAVE_FOR === "antigravity"
  && JSON.parse(readFileSync(join(agyDir, "plugin.json"), "utf8")).name === "memhole", "it runs the hook as a chat starts and stops, and memhole mcp as its tool server");
const { spawnSync } = await import("node:child_process");
const hookEnv = { ...process.env, MEMHOLE_DB: join(work, "absent.db") };
const hook = (event: string, prompt = "") => spawnSync(process.execPath, ["hook.mjs", event], { cwd: agyDir, input: JSON.stringify({ cwd: "C:/work", conversationId: `c-${process.pid}`, lastUserInput: prompt }), encoding: "utf8", env: hookEnv }).stdout;
const stopOut = hook("stop");
const stopRan = await ran();
ok(stopOut === "{}" && stopRan.join() === "index", `when agy stops it runs memhole index and answers {} (${stopRan.join() || "nothing ran"}, ${stopOut})`);
const throttledDb = join(work, "throttled.db");
writeFileSync(throttledDb + ".sweep-request", `${Date.now()}:recent\n`);
const stopThrottled = spawnSync(process.execPath, ["hook.mjs", "stop"], { cwd: agyDir, input: "{}", encoding: "utf8", env: { ...hookEnv, MEMHOLE_DB: throttledDb, MEMHOLE_SWEEP_INTERVAL_MIN: "10" } }).stdout;
ok(stopThrottled === "{}" && (await ran()).length === 0, "when agy stops within sweepIntervalMinutes of a recent sweep it skips memhole index");
const stopForced = spawnSync(process.execPath, ["hook.mjs", "stop"], { cwd: agyDir, input: "{}", encoding: "utf8", env: { ...hookEnv, MEMHOLE_DB: throttledDb, MEMHOLE_SWEEP_INTERVAL_MIN: "0" } }).stdout;
ok(stopForced === "{}" && (await ran()).join() === "index", "MEMHOLE_SWEEP_INTERVAL_MIN=0 lets agy stop sweep immediately");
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
ok(readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8").includes(useFirstText()), "it carries the shared memory reminder as an always-on rule");
stub("");
const oldTurn = hook("turn", "now @mem:43");
await ran();
ok(oldTurn === "{}", `an older memhole that searches for "handles" adds nothing (${oldTurn})`);
const oldOut = hook("start");
await ran();
ok(oldOut === "{}", `an older memhole that searches for "recap" injects nothing (${oldOut})`);
const agyData = join(work, "plugin-data"), agyId = "11111111-2222-4333-8444-555555555555";
const agyHook = (event: string) => spawnSync(process.execPath, ["hook.mjs", event], { cwd: agyDir, input: "{}", encoding: "utf8", env: { ...hookEnv, PLUGIN_DATA: agyData, ANTIGRAVITY_CONVERSATION_ID: agyId } }).stdout;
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

const agySettings = join(work, "gemini", "antigravity-cli", "settings.json");
const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "").trim();
const readAgySettings = () => JSON.parse(readFileSync(agySettings, "utf8"));
mkdirSync(dirname(agySettings), { recursive: true });
writeFileSync(agySettings, JSON.stringify({ theme: "dark" }, null, 2) + "\n");
addAddon("antigravity");
const wiredSettings = readAgySettings();
ok(lastAgyStatusLineResult() === "wired" && wiredSettings.theme === "dark" && wiredSettings.statusLine?.stack_with_default === true
  && wiredSettings.statusLine?.command === agyStatusLineCommand(), "add wires agy statusLine with stack_with_default and keeps other keys");

const slScript = join(agyDir, "statusline.mjs"), slDb = join(work, "sl-db", "memory.db");
mkdirSync(dirname(slDb), { recursive: true });
const runSl = (envExtra: Record<string, string>) => spawnSync(process.execPath, [slScript], { encoding: "utf8", env: { ...process.env, ...envExtra } });
const slEmpty = runSl({ MEMHOLE_DB: slDb });
ok(slEmpty.status === 0 && slEmpty.stdout === "", `statusline prints nothing before first sweep (${JSON.stringify(slEmpty.stdout)})`);
const t0 = Date.now() - 10_000, t1 = Date.now() - 5_000, t2 = Date.now(), tok0 = `${t0}:old`, tok1 = `${t1}:fail`, tok2 = `${t2}:ok`;
writeFileSync(slDb + ".sweep-request", `${tok0}\n${tok1}\n`);
writeFileSync(slDb + ".sweep-done", tok0);
ok(stripAnsi(runSl({ MEMHOLE_DB: slDb }).stdout) === "mem: pending", "a queued request has no live worker yet");
writeFileSync(slDb + ".sweep-failed", `${tok1} 1`);
ok(stripAnsi(runSl({ MEMHOLE_DB: slDb }).stdout) === "mem: index failed", "failed sweep shows mem: index failed");
appendFileSync(slDb + ".sweep-request", `${tok2}\n`);
writeFileSync(slDb + ".sweep-done", tok2);
ok(/^mem ✓ \d\d:\d\d$/.test(stripAnsi(runSl({ MEMHOLE_DB: slDb }).stdout)), "caught-up sweep clears old failure and shows mem ✓ HH:MM");
const slRight = spawnSync(process.execPath, [slScript], { encoding: "utf8", input: JSON.stringify({ terminal_width: 80 }), env: { ...process.env, MEMHOLE_DB: slDb, COLUMNS: "" } });
const rightPlain = slRight.stdout.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r?\n$/, "");
ok(slRight.status === 0 && rightPlain.length === 80 && / +mem ✓ \d\d:\d\d$/.test(rightPlain), `statusline right-aligns to terminal_width (${rightPlain.length})`);
const cfgHome = join(work, "cfg-home");
mkdirSync(cfgHome, { recursive: true });
writeFileSync(join(cfgHome, "config.json"), JSON.stringify({ dbPath: slDb }));
ok(/^mem ✓ \d\d:\d\d$/.test(stripAnsi(runSl({ MEMHOLE_HOME: cfgHome, MEMHOLE_DB: "", MEMORY_DB: "", MEMHOLE_CONFIG: "", MEMORY_SEARCH_CONFIG: "" }).stdout)), "statusline honors config.json dbPath");

wiredSettings.statusLine.enabled = false; wiredSettings.statusLine.padding = 1;
writeFileSync(agySettings, JSON.stringify(wiredSettings, null, 2) + "\n");
const unchangedMtime = statSync(agySettings).mtimeMs;
addAddon("antigravity");
const unchanged = readAgySettings();
ok(lastAgyStatusLineResult() === "unchanged" && statSync(agySettings).mtimeMs === unchangedMtime && unchanged.statusLine?.enabled === false && unchanged.statusLine?.padding === 1,
  "re-adding does zero writes and preserves user tweaks when memhole statusLine already matches");
writeFileSync(agySettings, JSON.stringify({ ...wiredSettings, statusLine: { ...wiredSettings.statusLine, type: "legacy", command: `node "${slScript}"` } }, null, 2) + "\n");
addAddon("antigravity");
const upgraded = readAgySettings();
ok(lastAgyStatusLineResult() === "updated" && upgraded.statusLine?.type === "command" && upgraded.statusLine?.command === agyStatusLineCommand() && upgraded.statusLine?.enabled === false && upgraded.statusLine?.padding === 1,
  "re-adding repairs outdated memhole statusLine while preserving user tweaks");
ok(removeAddon("antigravity") && lastAgyStatusLineResult() === "removed" && readAgySettings().theme === "dark" && readAgySettings().statusLine === undefined, "remove unwires memhole statusLine and keeps other keys");
addAddon("antigravity"); rmSync(agyDir, { recursive: true, force: true });
ok(removeAddon("antigravity") === true && lastAgyStatusLineResult() === "removed" && readAgySettings().statusLine === undefined, "remove cleans up orphaned statusLine when plugin folder is already gone");

const customBar = { type: "command", command: "node C:/Users/me/.claude/agy-statusline.mjs", enabled: true };
writeFileSync(agySettings, JSON.stringify({ statusLine: customBar }, null, 2) + "\n");
addAddon("antigravity");
ok(lastAgyStatusLineResult() === "custom" && JSON.stringify(readAgySettings().statusLine) === JSON.stringify(customBar), "add leaves custom statusLine untouched");
removeAddon("antigravity");
ok(lastAgyStatusLineResult() === "custom" && JSON.stringify(readAgySettings().statusLine) === JSON.stringify(customBar), "remove leaves custom statusLine untouched");
writeFileSync(agySettings, JSON.stringify({ statusLine: false }) + "\n");
addAddon("antigravity");
ok(lastAgyStatusLineResult() === "custom" && readAgySettings().statusLine === false, "add leaves explicit statusLine: false untouched");
removeAddon("antigravity");
writeFileSync(agySettings, "{ not valid json");
addAddon("antigravity");
ok(lastAgyStatusLineResult() === "invalid-json" && readFileSync(agySettings, "utf8") === "{ not valid json", "add leaves invalid settings.json untouched");
removeAddon("antigravity");

const spacedFile = join(work, "dir with spaces", "statusline.mjs");
mkdirSync(dirname(spacedFile), { recursive: true });
addAddon("antigravity"); writeFileSync(spacedFile, readFileSync(slScript, "utf8"));
const spacedCmd = agyStatusLineCommand(spacedFile);
const direct = spawnSync(process.execPath, spacedCmd.split(" ").slice(1), { encoding: "utf8", env: { ...process.env, MEMHOLE_DB: slDb } });
ok(direct.status === 0 && stripAnsi(direct.stdout) === stripAnsi(runSl({ MEMHOLE_DB: slDb }).stdout), "Agy can launch the tick without shell quoting");
const shellRun = process.platform === "win32"
  ? spawnSync("cmd.exe", ["/c", spacedCmd], { encoding: "utf8", windowsVerbatimArguments: true, env: { ...process.env, MEMHOLE_DB: slDb } })
  : spawnSync("sh", ["-c", spacedCmd], { encoding: "utf8", env: { ...process.env, MEMHOLE_DB: slDb } });
ok(shellRun.status === 0 && /^mem ✓ \d\d:\d\d$/.test(stripAnsi(shellRun.stdout)), `shell command with spaces works under ${process.platform} (${shellRun.status})`);

const waitDb = join(work, "wait-db", "memory.db"), fastStubBin = join(work, "fast-bin"), fastScript = join(fastStubBin, "fast-memhole.mjs");
mkdirSync(dirname(waitDb), { recursive: true }); mkdirSync(fastStubBin, { recursive: true });
const prevTok = `${Date.now() - 5000}:prev`;
writeFileSync(waitDb, ""); writeFileSync(waitDb + ".sweep-request", `${prevTok}\n`); writeFileSync(waitDb + ".sweep-done", prevTok);
writeFileSync(fastScript, `import { appendFileSync, writeFileSync } from "node:fs";\nconst db = process.env.MEMHOLE_DB, tok = Date.now() + ":fast";\nappendFileSync(db + ".sweep-request", tok + "\\n");\nsetTimeout(() => writeFileSync(db + ".sweep-done", tok), 250);\n`);
if (process.platform === "win32") writeFileSync(join(fastStubBin, "memhole.cmd"), `@"${process.execPath}" "${fastScript}" %*\r\n`);
else writeFileSync(join(fastStubBin, "memhole"), `#!/bin/sh\nexec "${process.execPath}" "${fastScript}" "$@"\n`, { mode: 0o755 });
const runWaitStop = (ms: string) => {
  const t = Date.now();
  const r = spawnSync(process.execPath, ["hook.mjs", "stop"], { cwd: agyDir, input: "{}", encoding: "utf8", env: { ...process.env, PATH: `${fastStubBin}${delimiter}${process.env.PATH ?? ""}`, MEMHOLE_DB: waitDb, MEMHOLE_STOP_WAIT_MS: ms } });
  return { r, ms: Date.now() - t, sl: stripAnsi(runSl({ MEMHOLE_DB: waitDb }).stdout) };
};
const fast = runWaitStop("3000");
ok(fast.r.status === 0 && fast.r.stdout === "{}" && fast.ms >= 200 && fast.ms < 2500 && /^mem ✓ \d\d:\d\d$/.test(fast.sl), `stop hook waits for fast sweep (${fast.ms}ms, ${fast.sl})`);
writeFileSync(fastScript, `import { appendFileSync } from "node:fs";\nappendFileSync(process.env.MEMHOLE_DB + ".sweep-request", Date.now() + ":slow\\n");\n`);
writeFileSync(waitDb + ".sweep-worker", String(process.pid));
const slow = runWaitStop("500");
ok(slow.r.status === 0 && slow.r.stdout === "{}" && slow.ms >= 400 && slow.ms < 2500 && slow.sl === "mem: indexing", `stop hook exits at cap on slow sweep (${slow.ms}ms, ${slow.sl})`);
removeAddon("antigravity");

writeFileSync(agySettings, JSON.stringify({ theme: "dark" }, null, 2) + "\n");
addAddon("pi"); addAddon("opencode"); addAddon("antigravity");
const foreignFile = join(agyDir, "custom-note.txt");
writeFileSync(foreignFile, "keep me\n");
writeFileSync(piFile, "// Written by memhole hooks add pi\n// stale\n");
writeFileSync(ocFile, "// Written by memhole hooks add opencode\n// stale\n");
writeFileSync(join(agyDir, "rules", "AGENTS.md"), "<!-- stale -->\n");
writeFileSync(agySettings, JSON.stringify({ theme: "dark", statusLine: { type: "legacy", command: `node "${slScript}"`, enabled: true } }, null, 2) + "\n");
const synced1 = syncAddons();
ok(synced1.updated.map((r) => r.agent).sort().join() === "antigravity,opencode,pi" && synced1.failed.length === 0
  && readFileSync(piFile, "utf8") === ADDONS.pi.files["memhole.js"]
  && readFileSync(ocFile, "utf8") === ADDONS.opencode.files["memhole.js"]
  && readFileSync(join(agyDir, "rules", "AGENTS.md"), "utf8") === ADDONS.antigravity.files["rules/AGENTS.md"]
  && readAgySettings().statusLine?.command === agyStatusLineCommand() && readAgySettings().statusLine?.type === "command"
  && readFileSync(foreignFile, "utf8") === "keep me\n",
  "syncAddons updates stale pi/opencode/antigravity files, repairs outdated agy statusLine, and keeps foreign files untouched");

const managedPaths = [piFile, ocFile, agySettings, ...Object.keys(ADDONS.antigravity.files).map((f) => join(agyDir, f)), join(agyDir, "skills", "checkpoint", "SKILL.md")];
const beforeMtimes = managedPaths.map((p) => statSync(p).mtimeMs);
await new Promise((r) => setTimeout(r, 25));
const synced2 = syncAddons();
const afterMtimes = managedPaths.map((p) => statSync(p).mtimeMs);
ok(synced2.updated.length === 0 && synced2.current.map((r) => r.agent).sort().join() === "antigravity,opencode,pi"
  && beforeMtimes.every((t, i) => t === afterMtimes[i]),
  "repeat syncAddons reports current and performs zero writes (mtimeMs unchanged on all files + settings.json)");

writeFileSync(agySettings, JSON.stringify({ theme: "dark" }, null, 2) + "\n");
const syncedNoBar = syncAddons();
ok(syncedNoBar.failed.length === 0 && readAgySettings().statusLine === undefined, "syncAddons does not resurrect a user-deleted agy statusLine");

const agentsPath = join(agyDir, "rules", "AGENTS.md");
rmSync(agentsPath); mkdirSync(agentsPath);
const syncedFail = syncAddons();
const rulesTmp = readdirSync(join(agyDir, "rules")).filter((f) => f.endsWith(".tmp"));
ok(syncedFail.failed.length === 1 && syncedFail.failed[0].agent === "antigravity" && rulesTmp.length === 0 && existsSync(join(agyDir, "hook.mjs")),
  "mid-sync failure reports failed agent, cleans up temp files, and leaves sibling files intact");
rmdirSync(agentsPath);
const syncedRecover = syncAddons();
ok(syncedRecover.failed.length === 0 && syncedRecover.updated.some((r) => r.agent === "antigravity") && readFileSync(agentsPath, "utf8") === ADDONS.antigravity.files["rules/AGENTS.md"],
  "rerun after fixing failure converges cleanly");

rmSync(piFile); mkdirSync(piFile);
writeFileSync(ocFile, "// Written by memhole hooks add opencode\n// stale again\n");
const syncedOneBad = syncAddons();
ok(syncedOneBad.failed.length === 1 && syncedOneBad.failed[0].agent === "pi" && syncedOneBad.updated.some((r) => r.agent === "opencode") && readFileSync(ocFile, "utf8") === ADDONS.opencode.files["memhole.js"],
  "broken main file fails only that agent and still syncs remaining agents");
rmdirSync(piFile); addAddon("pi");

rmSync(slScript); rmSync(agySettings); mkdirSync(agySettings);
const syncedBarFail = syncAddons();
ok(syncedBarFail.failed.some((r) => r.agent === "antigravity") && !existsSync(slScript),
  "failed first status-line upgrade (unwritable settings) reports failure and defers statusline.mjs");
rmdirSync(agySettings);
writeFileSync(agySettings, "{ not valid json");
const syncedBarInvalid = syncAddons();
ok(syncedBarInvalid.failed.length === 0 && !existsSync(slScript),
  "first status-line upgrade with invalid settings.json defers statusline.mjs");
writeFileSync(agySettings, JSON.stringify({ theme: "dark" }, null, 2) + "\n");
rmSync(agentsPath); mkdirSync(agentsPath);
const syncedBarMidFail = syncAddons();
ok(syncedBarMidFail.failed.some((r) => r.agent === "antigravity") && !existsSync(slScript),
  "first status-line upgrade failing on a sibling file defers statusline.mjs");
rmdirSync(agentsPath);
const syncedBarRetry = syncAddons();
ok(syncedBarRetry.failed.length === 0 && syncedBarRetry.updated.some((r) => r.agent === "antigravity") && existsSync(slScript) && readAgySettings().statusLine?.command === agyStatusLineCommand(),
  "retry after all first-upgrade blockers clear installs statusline.mjs and wires statusLine");

const realPi = join(work, "dotfiles-pi.js");
writeFileSync(realPi, "// Written by memhole hooks add pi\n// stale dotfile\n");
rmSync(piFile);
let canSymlink = true;
try { symlinkSync(realPi, piFile, "file"); } catch { canSymlink = false; }
if (canSymlink) {
  const syncedLink = syncAddons();
  ok(syncedLink.failed.length === 0 && lstatSync(piFile).isSymbolicLink() && readFileSync(realPi, "utf8") === ADDONS.pi.files["memhole.js"],
    "syncAddons updates symlinked target in place and preserves the symlink");
  rmSync(realPi);
  let linkErr = "";
  try { addAddon("pi"); } catch (e) { linkErr = (e as Error).message; }
  ok(/broken symlink/.test(linkErr) && lstatSync(piFile).isSymbolicLink(),
    "addAddon refuses to overwrite a dangling symlink");
  rmSync(piFile);
  rmSync(agentsPath);
  symlinkSync(join(work, "missing-agents.md"), agentsPath, "file");
  const syncedDangling = syncAddons();
  ok(syncedDangling.failed.some((r) => r.agent === "antigravity" && /broken symlink/.test(r.error)) && lstatSync(agentsPath).isSymbolicLink(),
    "syncAddons fails cleanly on a dangling symlink without destroying the symlink");
  rmSync(agentsPath);
  syncAddons();
}
addAddon("pi");

if (process.platform !== "win32") {
  writeFileSync(agySettings, JSON.stringify({ theme: "dark", statusLine: { type: "legacy", command: `node "${slScript}"`, enabled: true } }, null, 2) + "\n");
  chmodSync(agySettings, 0o600);
  syncAddons();
  ok((statSync(agySettings).mode & 0o777) === 0o600, "atomic settings update preserves 0600 permissions on POSIX");
}

writeFileSync(join(ocFooterDir, "tui.js"), "// user-owned opencode footer\n");
let ocForeignAdd = "";
try { addAddon("opencode"); } catch (e) { ocForeignAdd = (e as Error).message; }
ok(/did not write/.test(ocForeignAdd) && readFileSync(join(ocFooterDir, "tui.js"), "utf8") === "// user-owned opencode footer\n",
  "addAddon refuses to overwrite a user-owned memhole-footer/tui.js");
const ocForeignSync = syncAddons();
ok(ocForeignSync.failed.some((r) => r.agent === "opencode" && /did not write/.test(r.error))
  && readFileSync(join(ocFooterDir, "tui.js"), "utf8") === "// user-owned opencode footer\n",
  "syncAddons fails opencode cleanly without touching a user-owned memhole-footer/tui.js");
let ocForeignRm = "";
try { removeAddon("opencode"); } catch (e) { ocForeignRm = (e as Error).message; }
ok(/did not write/.test(ocForeignRm) && existsSync(join(ocFooterDir, "tui.js")) && existsSync(ocFile),
  "removeAddon refuses to delete opencode when memhole-footer/tui.js is user-owned");
rmSync(join(ocFooterDir, "tui.js"));
addAddon("opencode");

if (canSymlink) {
  const ocServerPath = join(ocFooterDir, "server.js");
  const ocMainBefore = readFileSync(ocFile, "utf8");
  rmSync(ocServerPath);
  symlinkSync(ocFile, ocServerPath, "file");
  let aliasErr = "";
  try { addAddon("opencode"); } catch (e) { aliasErr = (e as Error).message; }
  const aliasSync = syncAddons();
  ok(/aliases another managed file/.test(aliasErr)
    && aliasSync.failed.some((r) => r.agent === "opencode" && /aliases another managed file/.test(r.error))
    && readFileSync(ocFile, "utf8") === ocMainBefore,
    "addAddon and syncAddons reject aliased symlink between memhole-footer/server.js and memhole.js without overwriting memhole.js");
  rmSync(ocServerPath);
  addAddon("opencode");

  const outsideDir = join(work, "outside-oc");
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(outsideDir, "keep.txt"), "keep");
  rmSync(ocFooterDir, { recursive: true, force: true });
  let canDirLink = true;
  try { symlinkSync(outsideDir, ocFooterDir, "junction"); } catch { canDirLink = false; }
  if (canDirLink) {
    let dirLinkErr = "";
    try { addAddon("opencode"); } catch (e) { dirLinkErr = (e as Error).message; }
    ok(/is a symlink/.test(dirLinkErr) && !existsSync(join(outsideDir, "tui.js")) && existsSync(join(outsideDir, "keep.txt")),
      "addAddon refuses a symlinked memhole-footer directory without writing outside");
    rmSync(ocFooterDir, { recursive: true, force: true });
    addAddon("opencode");
  }
}

rmSync(ocFile);
ok(addonState("opencode") === "off" && existsSync(ocFooterDir), "deleting memhole.js alone leaves orphaned memhole-footer");
ok(removeAddon("opencode") && !existsSync(ocFooterDir), "removeAddon('opencode') cleans up orphaned memhole-footer even when memhole.js is already gone");
addAddon("opencode");

rmSync(foreignFile);
removeAddon("antigravity"); removeAddon("opencode");
ok(!existsSync(ocFooterDir), "removeAddon('opencode') deletes memhole-footer files and empty directory");
writeFileSync(piFile, "// user-owned extension\n");
const syncedSkip = syncAddons();
ok(syncedSkip.skipped.find((r) => r.agent === "pi")?.reason === "other"
  && syncedSkip.skipped.find((r) => r.agent === "opencode")?.reason === "off"
  && syncedSkip.skipped.find((r) => r.agent === "antigravity")?.reason === "off"
  && readFileSync(piFile, "utf8") === "// user-owned extension\n",
  "syncAddons skips off and foreign add-ons without touching them");
rmSync(piFile);
ok(addAddon("pi") === piFile && addAddon("opencode") === ocFile, "re-add restores pi and opencode before cleanup check");
ok(removeAddon("pi") && removeAddon("opencode") && !existsSync(piFile) && !existsSync(ocFile) && !existsSync(ocFooterDir) && removeAddon("pi") === false, "remove deletes both, cleans up memhole-footer/, and a second remove says it was not there");

const { HANDLE } = await import("../core/mem-handles.ts");
ok(readFileSync(new URL("../hooks/mod.ts", import.meta.url), "utf8").includes("const HANDLE = " + String(HANDLE)), "the mod reads the same @mem handles as memhole handles");
rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
