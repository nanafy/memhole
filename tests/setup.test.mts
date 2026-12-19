import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = mkdtempSync(join(tmpdir(), "ms-setup-"));
const cfgPath = join(root, "config.json");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = cfgPath;
process.env.CLAUDE_PROJECTS_DIR = join(root, "projects");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
mkdirSync(process.env.CLAUDE_PROJECTS_DIR, { recursive: true });
const home = join(root, "home");
mkdirSync(home);
process.env.USERPROFILE = process.env.HOME = home;
process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
mkdirSync(process.env.CLAUDE_CONFIG_DIR);
writeFileSync(cfgPath, JSON.stringify({ repoRoots: { "G--x": "G:/x" }, ticketPrefixes: ["SHA"] }));

const { applySetup, setupStatus, setupTool } = await import("../core/setup.ts");
const { readIndexSettings } = await import("../core/config.ts");
const { parseArgs, renderSetup, renderFolders, askSetup } = await import("../core/cli.ts");
const { PassThrough } = await import("node:stream");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const throws = (fn: () => unknown, re: RegExp) => { try { fn(); return false; } catch (e) { return re.test((e as Error).message); } };
const file = () => JSON.parse(readFileSync(cfgPath, "utf8"));
const repo = join(fileURLToPath(import.meta.url), "..", "..");

const hookOut = (cwd?: string) => spawnSync(process.execPath, [join(repo, "core", "checkpoint-start.mjs")], {
  input: JSON.stringify({ source: "startup", transcript_path: join(root, "projects", "G--new", "first.jsonl"), cwd }),
  env: process.env, encoding: "utf8",
}).stdout;
const context = (cwd?: string) => { const out = hookOut(cwd); return out ? String(JSON.parse(out).hookSpecificOutput.additionalContext) : ""; };

const s0 = setupStatus();
ok(!s0.done && s0.tools === "none" && s0.agents.chosen === "all" && s0.agents.found.join() === "claude" && !s0.redact_secrets && s0.keep_tool_days === null && s0.gpu === "auto",
  `before setup: not done, tools none, agents all, found ${s0.agents.found.join()}`);
ok(context().includes("/memhole:setup"), "SessionStart offers /memhole:setup in a project's first session");
ok(renderSetup(s0).includes("not done yet"), "render says setup is not done");
const shown = renderFolders([{ path: "D:/Vault", found: true, notes: 4 }, { path: "E:/Notes", found: false, notes: 2 }], "Added D:/Vault.");
ok(shown.includes("D:/Vault · 4 note(s) in the index") && shown.includes("E:/Notes · missing; its 2 note(s) stay") && shown.includes("Added D:/Vault."),
  "memsearch folders shows each folder's note count, and a missing folder's notes as kept");
ok(renderFolders([]).includes("none yet") && renderFolders(null).includes("not a list") && renderFolders([{ path: "D:/Vault", found: true, notes: null }], "", "no index").includes("(no note counts: no index)"),
  "memsearch folders says when nothing is listed, when the list is unreadable, and when the index could not be counted");

const s1 = applySetup({ tools: "apps" });
ok(s1.done && s1.tools === "apps" && JSON.stringify(file().index) === '{"agents":"all","tools":["mcp__*"],"redactSecrets":false,"keepToolDays":"forever","gpu":"auto","gpuAbove":3000,"folders":[]}',
  "tools apps writes [\"mcp__*\"], and every other decision is written as its default");
ok(file().repoRoots["G--x"] === "G:/x" && file().ticketPrefixes[0] === "SHA", "every other config key is kept");
ok(hookOut() === "", "SessionStart says nothing once setup is done");

const userSettings = join(process.env.CLAUDE_CONFIG_DIR!, "settings.json");
const project = join(root, "project");
mkdirSync(join(project, ".claude"), { recursive: true });
writeFileSync(userSettings, '{\n  "permissions": {\n    "deny": ["mcp__plugin_mem_memory-search__memory_search"]\n  }\n}\n');
writeFileSync(join(project, ".claude", "settings.local.json"), '{\n  "permissions": {\n    "allow": [\n      "mcp__plugin_mem_memory-search__memory_zoom",\n      "mcp__plugin_mem_memory-search__memory_about"\n    ]\n  }\n}\n');
const told = context(project);
ok(told.includes(`${userSettings} (line 3)`) && told.includes(`${join(project, ".claude", "settings.local.json")} (lines 4, 5)`) && told.includes("mcp__plugin_memhole_memhole__"),
  `SessionStart names each settings file that still names an old tool, with its lines, and the new name (${told.slice(0, 160)})`);
ok(context(home).split(userSettings).length === 2, "a session started in the home folder names the user's settings once");
const agent = join(project, ".claude", "agents", "team", "reader.md");
const skill = join(process.env.CLAUDE_CONFIG_DIR!, "skills", "recall", "SKILL.md");
mkdirSync(dirname(agent), { recursive: true });
mkdirSync(dirname(skill), { recursive: true });
writeFileSync(agent, "---\nname: reader\ntools: Read, mcp__plugin_mem_memory-search__memory_search\n---\n");
writeFileSync(skill, "---\nname: recall\nallowed-tools: mcp__plugin_mem_memory-search__memory_zoom\n---\n");
const listed = context(project);
ok(listed.includes(`${agent} (line 3)`) && listed.includes(`${skill} (line 3)`), `SessionStart names an agent's and a skill's tool list that names an old tool (${listed.slice(0, 160)})`);
writeFileSync(userSettings, '{"permissions":{"deny":["mcp__plugin_memhole_memhole__memory_search"]}}');
rmSync(join(project, ".claude", "settings.local.json"));
rmSync(join(project, ".claude", "agents"), { recursive: true });
rmSync(join(process.env.CLAUDE_CONFIG_DIR!, "skills"), { recursive: true });
ok(hookOut(project) === "", "settings that name only the new tools say nothing");

const alone = applySetup({ agents: ["claude"] });
ok(alone.agents.chosen === "all" && file().index.agents === "all", "the only agent found, chosen, is stored as all, so an agent installed later is read");

renameSync(process.env.CLAUDE_PROJECTS_DIR!, `${process.env.CLAUDE_PROJECTS_DIR}-away`);
const none = applySetup({ agents: ["codex"] });
renameSync(`${process.env.CLAUDE_PROJECTS_DIR}-away`, process.env.CLAUDE_PROJECTS_DIR!);
ok(none.agents.found.length === 0 && JSON.stringify(none.agents.chosen) === '["codex"]', "with no agent found, a chosen agent is stored as chosen, not as all");
ok(renderSetup(none, true).includes("Saved.") && !renderSetup(none).includes("Saved."), "render says Saved only after answers were written");
const hint = "Look for mem ✓ in your footer after each reply. When you see it, you're safe to /clear or close the terminal."
const savedFor = (agent: string) => renderSetup({ ...none, agents: { ...none.agents, chosen: [agent] } }, true)
ok(["claude", "codex", "antigravity", "pi", "opencode"].every(agent => savedFor(agent).endsWith(hint)) &&
  renderSetup(alone, true).endsWith(hint), "saved setup teaches the footer for selected and detected agents")
ok(!savedFor("hermes").includes(hint) && !renderSetup(none).includes(hint), "Hermes and read-only setup skip the footer hint")

mkdirSync(join(root, "codex", "sessions"), { recursive: true });
const s2 = applySetup({ agents: ["claude"], redactSecrets: true });
ok(s2.agents.found.join() === "claude,codex" && s2.tools === "apps" && JSON.stringify(s2.agents.chosen) === '["claude"]' && s2.redact_secrets && readIndexSettings().agents?.join() === "claude",
  "with codex found, choosing claude alone is stored, and a later answer keeps the earlier ones");
const s3 = applySetup({ agents: ["codex", "claude"] });
ok(s3.agents.chosen === "all" && file().index.agents === "all", "choosing every agent found is stored as all");

ok(throws(() => applySetup({ agents: ["gemini"] }), /unknown agent gemini/), "an unknown agent is refused");
ok(throws(() => applySetup({ agents: [] }), /at least one agent/), "an empty agent list is refused");
ok(throws(() => applySetup({ tools: "some" as never }), /tools must be one of/), "an unknown tool choice is refused");

const kept = applySetup({ keepToolDays: 180 });
ok(kept.keep_tool_days === 180 && file().index.keepToolDays === 180 && kept.tools === "apps", "keepToolDays 180 is saved and keeps the other answers");
const forever = applySetup({ keepToolDays: null });
ok(forever.keep_tool_days === null && file().index.keepToolDays === "forever", "keepToolDays null is written as forever");
const gpuOn = applySetup({ gpu: "on" });
ok(gpuOn.gpu === "on" && file().index.gpu === "on" && gpuOn.tools === "apps", "gpu on is saved and keeps the other answers");
ok(throws(() => applySetup({ gpu: "sometimes" as never }), /gpu must be one of/), "an unknown gpu answer is refused");
const above = applySetup({ gpuAbove: 500 });
ok(above.gpu_above === 500 && file().index.gpuAbove === 500 && above.gpu === "on", "gpuAbove 500 is saved and keeps the other answers");
ok(throws(() => applySetup({ gpuAbove: -1 }), /gpuAbove must be a whole number/) && throws(() => applySetup({ gpuAbove: 1.5 }), /gpuAbove must be a whole number/) && file().index.gpuAbove === 500,
  "a negative or fractional gpuAbove is refused and saves nothing");

const vault = join(root, "My Vault");
const other = join(root, "Other Notes");
mkdirSync(vault, { recursive: true });
mkdirSync(other, { recursive: true });
const withVault = applySetup({ addFolders: [vault] });
ok(withVault.folders?.length === 1 && withVault.folders[0].found && file().index.folders.join() === vault && withVault.tools === "apps",
  "a notes folder is added as typed, shows as found, and keeps the other answers");
const both = applySetup({ addFolders: [other] });
ok(both.folders?.length === 2 && file().index.folders.join("|") === [vault, other].join("|"), "adding a second folder keeps the first");
ok(throws(() => applySetup({ addFolders: [vault] }), /already listed/) && file().index.folders.length === 2, "a folder already listed is refused");
const caseless = process.platform === "win32" || process.platform === "darwin";
ok(throws(() => applySetup({ addFolders: [vault.toUpperCase()] }), caseless ? /already listed/ : /no folder at/),
  "a folder typed in other letter case is the same folder on Windows and macOS, and another one on Linux");
renameSync(vault, `${vault}-away`);
const unplugged = applySetup({ removeFolders: [vault] });
renameSync(`${vault}-away`, vault);
ok(unplugged.folders?.length === 1 && file().index.folders.join() === other, "a listed folder that is missing now, such as an unplugged drive, can still be removed");
ok(throws(() => applySetup({ removeFolders: [vault] }), /not in the list: .*Listed: /) && file().index.folders.join() === other, "removing a folder that is not listed is refused, and the list is named");
ok(applySetup({ gpu: "off" }).folders?.length === 1 && file().index.folders.length === 1, "a later answer keeps the folders");
ok(throws(() => applySetup({ addFolders: ["notes"] }), /absolute path/), "a relative folder is refused");
ok(throws(() => applySetup({ addFolders: [join(root, "nope")] }), /no folder at/) && file().index.folders.length === 1, "a folder that does not exist is refused and nothing is saved");
ok(applySetup({ removeFolders: [other] }).folders?.length === 0 && JSON.stringify(file().index.folders) === "[]", "removing the last folder leaves an empty list, which reads no folder");
const viaTool = setupTool({ addFolders: [vault] }) as { note?: string };
ok(viaTool.note?.startsWith("saved") === true && file().index.folders.join() === vault, "Claude's setup tool saves a call that only adds a folder");
const oldField = setupTool({ folders: [other] }) as { error?: string };
ok(/addFolders or removeFolders/.test(oldField.error ?? "") && file().index.folders.join() === vault, "the old folders field is refused and saves nothing");
ok("questions" in setupTool({}) && file().index.folders.join() === vault, "a tool call with no answer shows the status and saves nothing");
applySetup({ removeFolders: [vault] });
ok(throws(() => applySetup({ addFolders: [""] }), /cannot be empty/) && throws(() => applySetup({ removeFolders: ["  "] }), /cannot be empty/),
  "an empty folder is refused, since it would mean the current folder");
const cwdWas = process.cwd();
process.chdir(root);
writeFileSync(cfgPath, JSON.stringify({ index: { folders: ["My Vault"] } }));
applySetup({ addFolders: [vault] });
process.chdir(cwdWas);
ok(JSON.stringify(file().index.folders) === JSON.stringify(["My Vault", vault]), "a hand-written relative entry does not make the real folder a repeat");
writeFileSync(cfgPath, JSON.stringify({ index: { folders: [vault, vault.toUpperCase()] } }));
ok(applySetup({ removeFolders: [vault, vault.toUpperCase()] }).folders?.length === 0, "one call can remove two spellings of a folder, since each is matched against the list as saved");

const mem = join(home, "mem");
writeFileSync(cfgPath, JSON.stringify({ index: { folders: [vault] } }));
const wsOn = applySetup({ workspace: true });
ok(existsSync(mem) && JSON.stringify(file().index.folders) === JSON.stringify([vault, "~/mem"]) && wsOn.workspace.listed && wsOn.folders?.length === 2,
  "workspace yes makes ~/mem, adds it as typed after the folders already listed, and shows it as listed");
applySetup({ workspace: true });
ok(file().index.folders.filter((p: string) => p === "~/mem").length === 1, "workspace yes again lists it once");
ok(renderSetup(setupStatus()).includes("drop-in folder:") && renderSetup(setupStatus()).includes(`notes folders indexed: ${vault}`) && renderFolders([{ path: mem, found: true, notes: 0 }]).includes("(drop-in folder)"),
  "setup and memsearch folders name the drop-in folder");
writeFileSync(join(mem, "dropped.md"), "a dropped note\n");
const wsOff = applySetup({ workspace: false });
ok(JSON.stringify(file().index.folders) === JSON.stringify([vault]) && existsSync(join(mem, "dropped.md")) && !wsOff.workspace.listed && wsOff.workspace.state === "holds" && wsOff.workspace.items === 1,
  "workspace no takes ~/mem off the list, keeps the folder and its files, and reports what it holds");
applySetup({ workspace: true });
rmSync(mem, { recursive: true });
ok(applySetup({ workspace: true }).workspace.state === "empty" && existsSync(mem) && file().index.folders.filter((p: string) => p === "~/mem").length === 1,
  "workspace yes makes a listed ~/mem again after it was deleted, and lists it once");
applySetup({ workspace: false });
rmSync(mem, { recursive: true });
writeFileSync(mem, "a file, not a folder\n");
const gpuBefore = file().index.gpu;
ok(setupStatus().workspace.state === "blocked" && throws(() => applySetup({ workspace: true, gpu: "on" }), /is a file, not a folder/) && file().index.gpu === gpuBefore,
  "a file named ~/mem is shown as blocked, and yes is refused without saving the other answers");
rmSync(mem);
ok(throws(() => applySetup({ workspace: true, addFolders: [join(root, "nope")] }), /no folder at/) && !existsSync(mem) && JSON.stringify(file().index.folders) === JSON.stringify([vault]),
  "a refused answer beside workspace yes saves nothing and makes no folder");
ok((setupTool({ workspace: true }) as { note?: string }).note?.startsWith("saved") === true && file().index.folders.includes("~/mem"), "Claude's setup tool saves a call that only sets workspace");
applySetup({ workspace: false });
rmSync(mem, { recursive: true });

const edited = file();
edited.index = { agents: ["codex"], tools: ["mcp__*"], redactSecrets: true, keepToolDays: 90, gpu: "off" };
writeFileSync(cfgPath, JSON.stringify(edited));
const byHand = readIndexSettings();
ok(byHand.agents?.join() === "codex" && byHand.tools.join() === "mcp__*" && byHand.redactSecrets && byHand.keepToolDays === 90 && byHand.gpu === "off", "a hand-edited index block is read as written");
edited.index = { tools: [], gpu: "fast", gpuAbove: "lots" };
writeFileSync(cfgPath, JSON.stringify(edited));
const sparse = readIndexSettings();
ok(sparse.agents === null && !sparse.redactSecrets && sparse.keepToolDays === null && sparse.gpu === "auto" && sparse.gpuAbove === 3000 && sparse.folders?.length === 0,
  "a missing key, or a gpu or gpuAbove value it does not know, reads as its default");

const typedFolders = ["~/Vault", "relative/notes", "~/Vault/"];
edited.index = { folders: typedFolders };
writeFileSync(cfgPath, JSON.stringify(edited));
applySetup({ gpu: "on" });
ok(JSON.stringify(file().index.folders) === JSON.stringify(typedFolders), "another setup answer writes the folders back as typed: ~ kept, nothing dropped or merged");
ok(readIndexSettings().folders?.join("|") === join(homedir(), "Vault"), "a sweep reads them with ~ expanded, a relative folder dropped and one folder once");
applySetup({ addFolders: [vault] });
ok(JSON.stringify(file().index.folders) === JSON.stringify([...typedFolders, vault]), "adding a folder writes every other entry back as typed: ~ kept, nothing dropped or merged");
applySetup({ removeFolders: ["~/Vault"] });
ok(JSON.stringify(file().index.folders) === JSON.stringify(["relative/notes", vault]), "removing a folder takes off every spelling of it and leaves the rest as typed");
edited.index = { folders: ["/Notes", "//server/share/notes"] };
writeFileSync(cfgPath, JSON.stringify(edited));
const driveless = readIndexSettings().folders ?? [];
ok(process.platform === "win32" ? driveless.length === 1 && driveless[0].startsWith("\\\\server") : driveless.length === 2,
  "on Windows a folder with no drive letter is dropped, since it means a different folder per drive; a \\\\server share is kept");
edited.index = { folders: ["~/notes", "relative/notes", join(root, "abs")] };
writeFileSync(cfgPath, JSON.stringify(edited));
ok(readIndexSettings().folders?.join("|") === [join(homedir(), "notes"), resolve(root, "abs")].join("|"),
  "a hand-edited folder list expands ~ and drops a relative folder, which would mean a different place per sweep");
edited.index = { folders: vault };
writeFileSync(cfgPath, JSON.stringify(edited));
ok(readIndexSettings().folders?.join() === resolve(vault), "a hand-edited single folder written as a string is that one folder, spelled as written");
applySetup({ addFolders: [other] });
ok(JSON.stringify(file().index.folders) === JSON.stringify([vault, other]), "adding to a folder written as one string makes a list of the two");
edited.index = { folders: 7 };
writeFileSync(cfgPath, JSON.stringify(edited));
ok(readIndexSettings().folders === null, "a folders value that is neither a list nor a string is unread, so a sweep leaves its notes alone");
ok(throws(() => applySetup({ addFolders: [other] }), /not a list of folder paths/) && file().index.folders === 7, "adding to a folders value that is not a list is refused, and the value is left as it was");
applySetup({ gpu: "on" });
ok(file().index.folders === 7, "another setup answer writes an unread folders value back as it was, never as none");
applySetup({ agents: ["codex", "claude"], tools: "apps", keepToolDays: null });
ok(["0", "1.5", "36501"].every((d) => throws(() => applySetup({ keepToolDays: Number(d) }), /whole number of days from 1 to 36500/)),
  "keepToolDays 0, 1.5 or 36501 is refused");

writeFileSync(cfgPath, "{ not json");
ok(throws(() => applySetup({ tools: "all" }), /does not parse/) && readFileSync(cfgPath, "utf8") === "{ not json",
  "a config that does not parse is refused and left as it was");
ok(hookOut() === "", "a config that does not parse gets no setup line");
ok(throws(() => applySetup({ addFolders: [vault] }), /config.json does not parse/) && readFileSync(cfgPath, "utf8") === "{ not json",
  "adding a folder to a config that does not parse says so, and leaves the file as it was");
ok(readIndexSettings().folders === null, "a config that does not parse reads its folders as unknown, not as none");

const c = parseArgs(["setup", "--tools", "all", "--agents", "claude, codex", "--redact-secrets", "no", "--keep-tool-days", "90", "--gpu", "off", "--gpu-above", "0", "--json"]);
ok(c.cmd === "setup" && c.args.tools === "all" && c.args.agents?.join() === "claude,codex" && c.args.redactSecrets === false && c.args.keepToolDays === 90 && c.args.gpu === "off" && c.args.gpuAbove === 0 && c.json,
  "every setup flag lands");
const cf = parseArgs(["setup", "--keep-tool-days", "forever"]);
ok(cf.cmd === "setup" && cf.args.keepToolDays === null, "--keep-tool-days forever is null");
ok(throws(() => parseArgs(["setup", "--keep-tool-days", "0"]), /whole number of days/) && throws(() => parseArgs(["setup", "--keep-tool-days", "1e2"]), /whole number of days/),
  "a bad --keep-tool-days throws");
const bare = parseArgs(["setup"]);
ok(bare.cmd === "setup" && Object.keys(bare.args).length === 0, "bare setup carries no answers");
ok(parseArgs(["setup", "wizard"]).cmd === "search" && parseArgs(["--", "setup"]).cmd === "search", "setup with more words, or after --, is a search");
ok(throws(() => parseArgs(["setup", "--tools", "some"]), /--tools must be one of/), "a bad --tools throws");
ok(throws(() => parseArgs(["setup", "--redact-secrets", "maybe"]), /yes or no/), "a bad --redact-secrets throws");
ok(throws(() => parseArgs(["setup", "--gpu", "yes"]), /--gpu must be one of auto\|on\|off/), "a bad --gpu throws");
ok(throws(() => parseArgs(["setup", "--gpu-above", "-5"]), /--gpu-above must be a whole number/) && throws(() => parseArgs(["setup", "--gpu-above", "3e3"]), /--gpu-above must be a whole number/),
  "a bad --gpu-above throws");
ok(throws(() => parseArgs(["setup", "--folders", vault]), /unknown flag --folders/), "--folders is gone, since it replaced the whole list");
const cw = parseArgs(["setup", "--workspace", "yes"]), cwn = parseArgs(["setup", "--workspace", "no"]);
ok(cw.cmd === "setup" && cw.args.workspace === true && cwn.cmd === "setup" && cwn.args.workspace === false && throws(() => parseArgs(["setup", "--workspace", "maybe"]), /yes or no/),
  "--workspace yes|no lands, and another value is refused");
const fl = parseArgs(["folders", "--json"]);
ok(fl.cmd === "folders" && fl.verb === "list" && fl.json, "folders alone lists the notes folders");
const fa = parseArgs(["folders", "add", "My", "Vault"]);
ok(fa.cmd === "folders" && fa.verb === "add" && fa.folder === "My Vault", "a folder name the shell split at a space is joined back");
const fr = parseArgs(["folders", "remove", "~/Vault"]);
ok(fr.cmd === "folders" && fr.verb === "remove" && fr.folder === "~/Vault", "folders remove carries the folder as typed");
ok(throws(() => parseArgs(["folders", "add"]), /needs a folder/), "folders add with no folder says how to use it");
ok(throws(() => parseArgs(["folders", "add", ""]), /needs a folder/) && throws(() => parseArgs(["folders", "remove", " "]), /needs a folder/),
  "an empty folder (an unset shell variable) is refused, since it would resolve to the current folder");
ok(parseArgs(["folders", "of", "mine"]).cmd === "search" && parseArgs(["--", "folders"]).cmd === "search", "folders with other words, or after --, is a search");

writeFileSync(cfgPath, "{}");
const typed = async (answers: string[], endEarly = false) => {
  const input = new PassThrough(), output = new PassThrough();
  const printed: string[] = [];
  output.on("data", (d) => {
    printed.push(String(d));
    if (!String(d).endsWith("]: ")) return;
    if (endEarly && !answers.length) input.end();
    else input.write(`${answers.shift() ?? ""}\n`);
  });
  try { return { answers: await askSetup(input, output), printed: printed.join("") }; }
  catch (e) { return { error: (e as Error).message, printed: printed.join("") }; }
};
const t1 = await typed(["claude", "some", "all", "yes", "90", "on"]);
ok("answers" in t1 && t1.answers?.tools === "all" && t1.answers.redactSecrets === true && t1.answers.keepToolDays === 90 && t1.answers.gpu === "on" && t1.answers.agents?.join() === "claude" && t1.printed.includes("tools must be one of"),
  "a typo in the terminal asks that question again and keeps the answers before it");
const t2 = await typed(["", "", "", "", ""]);
ok("answers" in t2 && t2.answers?.tools === "none" && t2.answers.redactSecrets === false && t2.answers.keepToolDays === null && t2.answers.gpu === "auto" && t2.answers.agents?.join() === "claude,codex",
  "Enter takes every default: the agents found, tools none, secrets no, keep forever, gpu auto");
ok("answers" in t2 && t2.answers?.addFolders === undefined, "Enter on the folders question adds nothing, so the saved list stays as written");
ok("answers" in t2 && t2.answers?.workspace === true && t2.printed.includes("drop-in folder ~/mem [yes]"), "Enter makes the drop-in folder when no ~/mem exists yet");
const t4 = await typed(["", "", "", "", "", "", join(root, "nope"), vault]);
ok("answers" in t4 && t4.answers?.addFolders?.join() === vault && t4.printed.includes("no folder at"), "a folder that does not exist asks again, and the answer is added as typed");
const t6 = await typed(["", "", "", "", "", "", vault, vault, other]);
ok("answers" in t6 && t6.answers?.addFolders?.join("|") === [vault, other].join("|") && t6.printed.includes("already listed"), "the folders question takes one folder per answer and refuses a repeat");
const tpaste = await typed(["", "", "", "", "", "", `${vault}\n${other}`]);
ok("answers" in tpaste && tpaste.answers?.addFolders?.join("|") === [vault, other].join("|"), "two folders pasted at once are both added");
mkdirSync(mem);
writeFileSync(join(mem, "theirs.txt"), "not mine\n");
const tfull = await typed(["", "", "", "", ""]);
rmSync(mem, { recursive: true });
ok("answers" in tfull && tfull.answers?.workspace === undefined && tfull.printed.includes("already holds 1 item(s)") && tfull.printed.includes("drop-in folder ~/mem [no]"),
  "a ~/mem that already holds files is named with its count, and Enter leaves it unindexed");
writeFileSync(cfgPath, JSON.stringify({ index: { folders: [] } }));
const tagain = await typed(["", "", "", "", ""]);
ok("answers" in tagain && tagain.answers?.workspace === undefined && tagain.printed.includes("drop-in folder ~/mem [no]"), "a later setup run defaults the drop-in folder to no");
mkdirSync(mem);
writeFileSync(cfgPath, JSON.stringify({ index: { folders: ["~/mem"] } }));
const tlisted = await typed(["", "", "", "", ""]);
rmSync(mem, { recursive: true });
ok("answers" in tlisted && tlisted.answers?.workspace === undefined && tlisted.printed.includes("is indexed; turn it off with memhole setup --workspace no") && !tlisted.printed.includes("drop-in folder ~/mem ["),
  "a listed ~/mem is not asked about, and setup says how to turn it off");
const tgone = await typed(["", "", "", "", ""]);
ok("answers" in tgone && tgone.answers?.workspace === true && tgone.printed.includes("listed but missing"), "a listed ~/mem that was deleted is offered again, with yes as the default");
const keptFolders = ["~/an unplugged vault", vault.toLowerCase()];
writeFileSync(cfgPath, JSON.stringify({ index: { folders: keptFolders } }));
const tkeep = await typed(["", "", "", "", ""]);
if ("answers" in tkeep && tkeep.answers) applySetup(tkeep.answers);
ok("answers" in tkeep && tkeep.answers?.addFolders === undefined && tkeep.answers?.workspace === undefined && tkeep.printed.includes("~/an unplugged vault") && JSON.stringify(file().index.folders) === JSON.stringify(keptFolders),
  "the folders question shows the list, and Enter keeps it exactly as written through the save");
writeFileSync(cfgPath, JSON.stringify({ index: { folders: 7 } }));
const t5 = await typed(["", "", "", "", ""]);
ok("answers" in t5 && t5.answers?.addFolders === undefined && t5.answers?.workspace === undefined && t5.printed.includes("is not a list of folder paths"), "an unread folders value is not asked about, nor is the drop-in folder, so no answer can replace it");
ok(setupStatus().folders === null && renderSetup(setupStatus()).includes("unreadable"), "the status shows an unread folders value as unreadable, never as none");
writeFileSync(cfgPath, "{}");
const t3 = await Promise.race([typed(["claude"], true), new Promise<{ error: string }>((r) => setTimeout(() => r({ error: "HUNG" }), 5000))]);
ok("error" in t3 && t3.error !== "HUNG", `input that ends mid-setup stops instead of asking forever (${"error" in t3 ? t3.error : "returned answers"})`);

const bundle = join(repo, "dist", "memhole.mjs");
if (existsSync(bundle)) {
  writeFileSync(cfgPath, "{}");
  const r = spawnSync(process.execPath, [bundle, "setup", "--tools", "apps", "--json"], { env: process.env, encoding: "utf8" });
  let out: { tools?: string } = {};
  try { out = JSON.parse(r.stdout); } catch {  }
  ok(r.status === 0 && out.tools === "apps" && JSON.stringify(file().index.tools) === '["mcp__*"]',
    `dist/memhole.mjs setup --tools apps: exit ${r.status}, config ${JSON.stringify(file().index ?? null)}${r.stderr ? `, stderr ${r.stderr.slice(0, 120)}` : ""}`);
} else {
  console.log("skip  dist/memhole.mjs is not built; npm test builds it first");
}

if (process.platform === "win32") {
  const { writeUserConfig } = await import("../core/user-config.mjs");
  if (!existsSync(cfgPath)) writeFileSync(cfgPath, "{}\n");
  const holder = spawn("powershell", ["-NoProfile", "-Command",
    `$f = [System.IO.File]::Open('${cfgPath}', 'Open', 'Read', 'ReadWrite'); 'held'; Start-Sleep -Milliseconds 1500; $f.Close()`],
    { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((done) => holder.stdout.on("data", (d) => { if (String(d).includes("held")) done(); }));
  const t0 = Date.now();
  let refused = "";
  try { writeUserConfig({ heldProbe: 1 }); } catch (e) { refused = (e as Error).message; }
  const waited = Date.now() - t0;
  await new Promise((done) => holder.once("exit", done));
  ok(!refused && file().heldProbe === 1 && waited >= 500, `a settings write waits while another process holds config.json (${waited} ms${refused ? `, ${refused}` : ""})`);
}

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
