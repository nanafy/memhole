import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const work = mkdtempSync(join(tmpdir(), "ms-addons-"));
process.env.MEMHOLE_HOME = join(work, "home");
process.env.PI_CODING_AGENT_DIR = join(work, "pi");
process.env.XDG_CONFIG_HOME = join(work, "xdg");
const { addAddon, addonPath, addonState, removeAddon } = await import("../core/addons.ts");
const { parseArgs } = await import("../core/cli.ts");

const piFile = join(work, "pi", "extensions", "memhole.js");
const ocFile = join(work, "xdg", "opencode", "plugins", "memhole.js");
ok(addonPath("pi") === piFile && addonPath("opencode") === ocFile, `each add-on goes in its agent's own folder (${addonPath("pi")}, ${addonPath("opencode")})`);
ok(addonState("pi") === "off" && addonState("opencode") === "off", "both start off");

const cli = (s: string) => { try { return JSON.stringify(parseArgs(s.split(" "))); } catch (e) { return `throws: ${(e as Error).message}`; } };
ok(cli("hooks") === JSON.stringify({ cmd: "hooks", verb: "list", agent: "", json: false }), `"hooks" alone lists (${cli("hooks")})`);
ok(cli("hooks add opencode --json") === JSON.stringify({ cmd: "hooks", verb: "add", agent: "opencode", json: true }), `"hooks add opencode" adds (${cli("hooks add opencode --json")})`);
ok(/throws: hooks add takes pi or opencode/.test(cli("hooks add claude")), `an agent with no add-on is refused by name (${cli("hooks add claude")})`);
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
if (process.platform === "win32") writeFileSync(join(bin, "memhole.cmd"), `@echo off\r\necho %* > "${runs}\\%1-%RANDOM%"\r\n`);
else { writeFileSync(join(bin, "memhole"), `#!/bin/sh\necho "$@" > "${runs}/$1-$$"\n`); chmodSync(join(bin, "memhole"), 0o755); }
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

ok(removeAddon("pi") && removeAddon("opencode") && !existsSync(piFile) && !existsSync(ocFile) && removeAddon("pi") === false, "remove deletes both, and a second remove says it was not there");

rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
