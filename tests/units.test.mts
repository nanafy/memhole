import { writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { homedir, tmpdir } from "node:os";

const cfgDir = mkdtempSync(join(tmpdir(), "ms-units-"));
process.env.MEMHOLE_CONFIG = join(cfgDir, "config.json");
writeFileSync(process.env.MEMHOLE_CONFIG, JSON.stringify({ ticketPrefixes: ["SHA", "eng", "ENG"] }));
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;

const { parseIdentifier, scanIdentifiers } = await import("../core/about.ts");
const { chunkText, CHUNK_SIZE, CHUNK_OVERLAP } = await import("../core/chunk.ts");
const { ftsQuery } = await import("../core/search.ts");
const { namedDays } = await import("../core/named-days.ts");
const { classify } = await import("../core/classify.ts");
const { INJECTED, NOTIFICATION, isHarnessText, messageText } = await import("../core/markers.mjs");
const { getConfig } = await import("../core/config.ts");
const { parseDevices, LLAMA_ASSETS, LLAMA_BUILD } = await import("../core/gpu.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

ok(parseDevices("load_backend: loaded CUDA backend\nAvailable devices:\n  CUDA0: NVIDIA GeForce RTX 3060 (12287 MiB, 11253 MiB free)\n").join() === "CUDA0", "a listed CUDA device is a GPU");
ok(parseDevices("Available devices:\n  (none)\n").length === 0 && parseDevices("").length === 0, "(none), or no output at all, is no GPU");
ok(parseDevices("Available devices:\r\n  BLAS: Accelerate (0 MiB, 0 MiB free)\r\n  Vulkan0: Some GPU (8000 MiB, 7000 MiB free)\r\n").join() === "Vulkan0", "BLAS is not a GPU, and CRLF output parses");
ok(Object.values(LLAMA_ASSETS).every((a) => /^[0-9a-f]{64}$/.test(a.sha256) && a.file.includes(LLAMA_BUILD)), "every pinned llama.cpp build names the pinned tag and a full sha256");

ok(getConfig().ticketPrefixes.join(",") === "SHA,ENG", `ticketPrefixes from config = ${getConfig().ticketPrefixes.join(",")} (lower-case entry dropped)`);

ok(parseIdentifier("SHA-417")?.kind === "ticket", "configured prefix parses as a ticket");
ok(parseIdentifier("ENG-12")?.kind === "ticket", "second configured prefix parses as a ticket");
ok(parseIdentifier("JIRA-99") === null, "unconfigured prefix is not a ticket");
for (const s of ["UTF-8", "ISO-8601", "AES-256", "RFC-2119", "COVID-19"]) ok(parseIdentifier(s) === null, `"${s}" is not an identifier`);
ok(parseIdentifier("SHA-256")?.kind === "ticket", "a configured prefix accepts every number after it (SHA-256 with SHA configured)");
ok(parseIdentifier("#164")?.kind === "pr", "#164 is a PR");
ok(parseIdentifier("https://example.com/x")?.kind === "url", "URL parses as url");
const f = parseIdentifier("apps/server/src/index.ts:127-140");
ok(f?.kind === "file" && f.path === "apps/server/src/index.ts" && f.line === 127 && f.endLine === 140, "file:line-line parses path, line, endLine");
ok(parseIdentifier("permissions.json")?.kind === "file" && (parseIdentifier("permissions.json") as any).path === "permissions.json", "longest-first extension keeps .json whole");
ok(parseIdentifier("just words") === null, "prose is not an identifier");

const scanned = scanIdentifiers("see SHA-417 and #164 in core/search.ts:210, not UTF-8 or permissions.json; JIRA-5 is not ours");
ok(scanned.includes("SHA-417") && scanned.includes("#164") && scanned.includes("core/search.ts:210") && scanned.includes("permissions.json"), `scan finds ticket, PR, file:line, file: ${scanned.join(" | ")}`);
ok(!scanned.some((s) => s.includes("JIRA") || s === "UTF-8" || s.endsWith("permissions.js")), "scan skips unconfigured prefixes, version strings, and never truncates .json to .js");
ok(scanIdentifiers("a.ts ".repeat(50)).length <= 24, "scan is capped");

ok(chunkText("").length === 0 && chunkText("   \n ").length === 0, "empty / whitespace -> no chunks");
ok(chunkText("short message").join() === "short message", "text under the size is one chunk, byte-identical (trimmed)");
const long = Array.from({ length: 120 }, (_, i) => `Sentence number ${i} says something distinct about topic ${i % 7}.`).join(" ");
const chunks = chunkText(long);
ok(chunks.length > 1 && chunks.every((c) => c.length <= CHUNK_SIZE), `long text splits into ${chunks.length} chunks, each <= ${CHUNK_SIZE}`);
ok(chunks.every((c) => c.length > 0 && c === c.trim()), "every chunk is non-empty and trimmed");
ok(chunks.slice(1).every((c, i) => long.indexOf(c) < long.indexOf(chunks[i]) + chunks[i].length), `consecutive chunks overlap (~${CHUNK_OVERLAP} chars)`);
ok(chunks.every((c) => /[.!?]$/.test(c) || c === chunks[chunks.length - 1]), "chunks end on a sentence boundary when one is available");
const noSpaces = "x".repeat(5000);
ok(chunkText(noSpaces).length >= 3 && chunkText(noSpaces).join("").length >= 5000, "text with no boundaries still splits (hard cut) and never stalls");

const days = (q: string) => { const w = namedDays(q, Date.parse("2026-12-25T08:00:00Z")); return w ? `${w.since.slice(0, 13)} ${w.until.slice(0, 13)}` : "none"; };
const sept22 = "2026-09-21T12 2026-09-24T12";
ok(["on September 22", "Sept. 22nd", "the 22nd of September", "22 sep 2026", "2026-09-22-notes.md"].every((q) => days(q) === sept22), "a day is read in each of its forms, from noon before it to noon two days after");
ok(days("Dec 30") === "2025-12-29T12 2026-01-01T12", "a date with no year is the last one that has come");
ok(days("in July 2023") === "2023-06-30T12 2023-08-02T12" && days("from Dec 3 to Dec 9") === "2026-12-02T12 2026-12-11T12", "a month is a stretch, and so are two days");
ok(["in Sept. 2025", "in September of 2025", "September 2025", "in September last year"].every((q) => days(q) === "2025-08-31T12 2025-10-02T12"), "a month takes its year from behind it, whatever stands between them");
ok(["September 3-9, 2025", "3 to 9 September 2025", "from September 3 to September 9, 2025"].every((q) => days(q) === "2025-09-02T12 2025-09-11T12"), "a stretch of days takes the year it gives once");
ok(["on may 7th", "the 7th of may", "May 7", "on may 7"].every((q) => days(q) === "2026-05-06T12 2026-05-09T12"), "May and March count in small letters where they are plainly a date");
ok(["it may 10 times fail", "march 3 steps", "Jan 2025 and Dec 2026", "version 1.2 decimals", "2026-13-40", "email from April", "what did we decide"].every((q) => days(q) === "none"), "a verb, a name, a wide stretch and a number that is no date name none");
ok(["since July", "before May 3", "until the 3rd of May", "since mid-September 2026", "since early July"].every((q) => days(q) === "none"), "nor does a stretch with one end");
ok(["the 2000 token limit on September 22", "port 2049 on September 22"].every((q) => days(q) === sept22), "a number that no chat is from is no year");
ok(days("from Dec 20 to Jan 5") === "2025-12-19T12 2026-01-07T12" && days("Dec 28, 2025 to Jan 3") === "2025-12-27T12 2026-01-05T12", "a stretch can run over New Year");

ok(ftsQuery("hello world") === '"hello" OR "world"', `ftsQuery quotes + ORs terms: ${ftsQuery("hello world")}`);
ok(ftsQuery('a "quoted" (thing) AND/OR') === '"a" OR "quoted" OR "thing" OR "AND" OR "OR"', "punctuation and FTS operators cannot break the MATCH");
ok(ftsQuery("!!! ???") === '""', "no terms -> empty phrase, not a syntax error");
ok(ftsQuery("café_x 42") === '"café_x" OR "42"', "unicode letters, underscore and digits are terms");
ok(ftsQuery("数据库 fix") === '"数 据" OR "据 库" OR "fix"', "a word in a script without spaces is asked for by its pairs of neighbours");
ok(ftsQuery("useEffect无限2次 字") === '"useEffect" OR "无 限" OR "2" OR "次" OR "字"', "it ends where another script begins, and one character stands alone");
ok(ftsQuery("เดี๋ยว") === '"เ ดี๋" OR "ดี๋ ย" OR "ย ว"' && ftsQuery("हिन्दी") === '"हिन्दी"', "a mark stays with its letter, and a script with spaces keeps its words whole");

ok(classify("hello", true) === "injected", "isMeta wins regardless of text");
ok(classify("<task-notification>\nfoo") === "notification", "notification marker at start");
for (const m of INJECTED) ok(classify(m + " body") === "injected", `injected marker: ${m}`);
ok(classify("I quoted <command-name> mid-sentence") === "conversation", "a marker mid-text is a quote, not an injection");
ok(classify("<artifact-content-authored-by-others/>\nThe summarized conversation included Artifact content written by people other than you, which the summary may restate.\nThis session is being continued from a previous conversation that ran out of context.") === "injected",
  "a compaction summary that opens with the artifact line is injected");
ok(classify("<bash-input>ls -la</bash-input>") === "conversation", "<bash-input> (the user's own command) is kept");
ok(NOTIFICATION.every(isHarnessText) && INJECTED.every(isHarnessText) && !isHarnessText("plain"), "isHarnessText agrees with both lists");
ok(messageText({ content: "s" }) === "s" && messageText({ content: [{ type: "text", text: "a" }, { type: "tool_use" }, { type: "text", text: "b" }] }) === "a\nb" && messageText({}) === "", "messageText: string, text blocks joined, tool blocks skipped, empty otherwise");

const { toolEmbedded, passagesFor } = await import("../core/ingest.ts");
const { redactSecrets } = await import("../core/redact.ts");
ok(toolEmbedded("mcp__web-readers__web_read", ["mcp__*"]) && !toolEmbedded("Read", ["mcp__*"]), "mcp__* matches connected apps only");
ok(toolEmbedded("Read", ["*"]) && !toolEmbedded("read", ["Read"]), "* matches every tool; names are case-sensitive");
ok(!toolEmbedded("mcp__plugin_mem_memory-search__memory_zoom", ["*"]), "mem's own tools are never embedded, even under *");
for (const name of ["memory_rerank", "mcp__memory_search__memory_rerank", "mcp__plugin_mem_memory-search__memory_rerank", "mcp__memhole__memory_rerank", "mcp__plugin_memhole_memhole__memory_rerank"]) {
  ok(!toolEmbedded(name, ["*", "mcp__*"]) && passagesFor({ kind: "tool", text: "recalled memory hits", tool: name }, ["*"]).length === 0,
    `${name} cannot feed recalled hits back into search`);
}
const { isMemTool } = await import("../core/codex-common.mjs");
ok(["mcp__memhole__memory_config", "mcp__memhole__memory_search", "mcp__mem__memory_search", "mcp__memory_search__memory_zoom"].every(isMemTool) && !isMemTool("mcp__memhole__web_read"),
  "Codex knows memhole's own tools under the new server name and every older one");
ok(toolEmbedded("a.b(c)", ["a.b(c)"]) && !toolEmbedded("aXb(c)", ["a.b(c)"]), "regex characters in a pattern are literal");
const readRow = { kind: "tool", text: "Read\n{}\nok", tool: "Read" };
ok(passagesFor(readRow, []).length === 0 && passagesFor(readRow, ["Read"]).length === 1, "a tool row gets passages only when its tool is chosen");
ok(passagesFor({ kind: "injected", text: "x", tool: null }, ["*"]).length === 0, "an injected row never gets passages");
const pem = "-----BEGIN RSA PRIVATE KEY-----\n" + "A".repeat(80) + "\n-----END RSA PRIVATE KEY-----";
ok(redactSecrets(`key ${pem} end`) === "key [REDACTED:private-key] end", "a PEM private key is redacted whole");
ok(redactSecrets(`"npm_${"a".repeat(36)}"`) === `"[REDACTED:npm-access-token]"`, "a rule with a trailing delimiter keeps the delimiter");
ok(redactSecrets("AKIAIOSFODNN7EXAMPLE and ghp_short") === "[REDACTED:aws-access-token] and ghp_short", "an AWS key id is redacted; a short ghp_ string is not");

const throws = (fn: () => unknown, re: RegExp) => { try { fn(); return false; } catch (e) { return re.test((e as Error).message); } };
const { settingText, settingFlag, settingSource, parseSetting } = await import("../core/settings.ts");
const { readUserConfig, writeUserConfig } = await import("../core/user-config.mjs");
const { runConfig, configStatus } = await import("../core/config-cmd.ts");

ok(settingText("checkpointLevel") === null && settingSource("checkpointLevel").from === "default", "a setting nothing sets reads as null, from the default");
writeUserConfig({ checkpointLevel: "heavy" });
ok(settingText("checkpointLevel") === "heavy" && settingSource("checkpointLevel").from === "file", "the file answers once it holds the key");
ok((readUserConfig() as { ticketPrefixes?: string[] }).ticketPrefixes?.join() === "SHA,eng,ENG", "saving one setting keeps every other key in the file");
process.env.CHECKPOINT_LEVEL = "skim";
ok(settingText("checkpointLevel") === "skim" && settingSource("checkpointLevel").from === "env", "the environment beats the file");
process.env.CHECKPOINT_LEVEL = "";
ok(settingText("checkpointLevel") === "heavy", "an environment variable set to nothing counts as unset, not as an empty value");
delete process.env.CHECKPOINT_LEVEL;
writeUserConfig({ checkpointLevel: undefined });
ok(settingText("checkpointLevel") === null, "a setting removed from the file is back to its default");

writeUserConfig({ searchFast: true });
ok(settingFlag("searchFast") && settingText("searchFast") === "on", "a flag stored as a JSON boolean reads as on");
writeUserConfig({ searchFast: undefined });
ok(parseSetting("searchFast", "on") === true && parseSetting("searchFast", "off") === false, "a flag takes on and off");
ok(throws(() => parseSetting("searchFast", "maybe"), /must be on or off/), "a flag refuses anything else");
ok(throws(() => parseSetting("embedBackend", "gpu"), /must be one of auto, server, onnx/), "a choice refuses a value outside its list");
ok(throws(() => parseSetting("home", "/tmp/x"), /can only be set as MEMHOLE_HOME/), "a setting the file cannot answer refuses to be saved");
ok(throws(() => settingText("nope"), /unknown setting/), "an unknown setting names the known ones");

const saved = runConfig(["dbPath", "C:/tmp/other.db"]);
ok(settingText("dbPath") === "C:/tmp/other.db" && saved.startsWith("Saved to "), "the config command saves a value and says where");
ok(runConfig([]).includes("dbPath") && configStatus().settings.length >= 15, "the command with no argument lists every setting");
ok(runConfig(["dbPath"]).includes("MEMHOLE_TRACE") === false && runConfig(["dbPath"]).includes("MEMHOLE_DB"), "one setting shows that setting only, with its environment variable");

const { codexContextHome } = await import("../core/codex-context.mjs");
writeUserConfig({ dbPath: "~/ms-units/memory.db", claudeHome: "~", embedUrl: "~/not-a-path" });
ok(settingText("dbPath") === join(homedir(), "ms-units", "memory.db") && settingSource("dbPath").from === "file", "a path in the file that starts with ~/ is under the home folder");
ok(settingText("claudeHome") === homedir() && codexContextHome() === join(homedir(), "ms-units"), "~ alone is the home folder, and the hooks' own reader agrees");
ok(settingText("embedUrl") === "~/not-a-path", "a setting that is not a path keeps its ~");
process.env.MEMHOLE_DB = "~/as-given.db";
ok(settingText("dbPath") === "~/as-given.db", "a path in the environment is used as given, because a shell expands ~ there");
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;
writeUserConfig({ dbPath: undefined, claudeHome: undefined, embedUrl: undefined });

const errs: string[] = [], logErr = console.error;
console.error = (...a: unknown[]) => { errs.push(a.join(" ")); };
process.env.MEMORY_DB = join(cfgDir, "old.db");
ok(settingText("dbPath") === join(cfgDir, "old.db") && settingSource("dbPath").from === "env", "an old variable name still sets its setting");
settingText("dbPath");
ok(errs.length === 1 && errs[0].includes("MEMORY_DB is now MEMHOLE_DB"), "the old name says its new name, once per process");
ok(runConfig(["dbPath", "C:/tmp/saved.db"]).includes("but MEMORY_DB is set in this shell"), "saving under an old name tells the user to unset the name that is set");
writeUserConfig({ dbPath: undefined });
process.env.MEMHOLE_DB = join(cfgDir, "new.db");
ok(settingText("dbPath") === join(cfgDir, "new.db"), "the new name wins when both are set");
delete process.env.MEMHOLE_DB; delete process.env.MEMORY_DB;
console.error = logErr;

const { configHome } = await import("../core/user-config.mjs");
const homeWas = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, MEMHOLE_HOME: process.env.MEMHOLE_HOME, MEMORY_SEARCH_HOME: process.env.MEMORY_SEARCH_HOME };
const fakeHome = join(cfgDir, "home");
mkdirSync(fakeHome);
process.env.HOME = process.env.USERPROFILE = fakeHome;
delete process.env.MEMHOLE_HOME; delete process.env.MEMORY_SEARCH_HOME;
ok(configHome() === join(fakeHome, ".memhole"), "a machine with neither folder gets ~/.memhole");
mkdirSync(join(fakeHome, ".memory-search"));
ok(configHome() === join(fakeHome, ".memory-search"), "a machine that has ~/.memory-search keeps it");
mkdirSync(join(fakeHome, ".memhole"));
ok(configHome() === join(fakeHome, ".memory-search"), "a ~/.memhole made beside it, by hand or by following the docs, moves nothing");
process.env.MEMORY_SEARCH_HOME = join(cfgDir, "old-home");
ok(configHome() === join(cfgDir, "old-home"), "the old variable name still names the data folder");
process.env.MEMHOLE_HOME = join(cfgDir, "new-home");
ok(configHome() === join(cfgDir, "new-home"), "and the new name beats it");
for (const [k, v] of Object.entries(homeWas)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }

writeUserConfig({ index: { agents: "all", tools: [], redactSecrets: true, keepToolDays: 30, gpu: "off" }, ticketPrefixes: ["SHA", "ABC"] });
const shown = configStatus();
const row = (k: string) => shown.settings.find((r) => r.key === k)!;
ok(row("index.gpu").value === "off" && row("index.gpu").from === "file" && row("index.keepToolDays").value === "30" && row("index.redactSecrets").value === "on" && row("index.tools").value === "none",
  "the command shows the setup answers saved in the file");
ok(shown.data.find((d) => d.key === "ticketPrefixes")!.entries === 2 && runConfig([]).includes("also in the file:"), "the command counts the lists the file holds");
ok(throws(() => runConfig(["index.gpu", "on"]), /memhole setup --gpu/), "a setup answer is set with setup, and the error says how");
writeUserConfig({ index: undefined, ticketPrefixes: undefined });
ok(configStatus().settings.find((r) => r.key === "index.gpu")!.from === "default","with no index block the setup answers read as defaults");
const { GPU_ABOVE } = await import("../core/config.ts");
ok(configStatus().settings.find((r) => r.key === "index.gpuAbove")!.value === String(GPU_ABOVE), "the command shows the gpuAbove default the sweep uses");

const { depthK } = await import("../core/deep-directive.ts");
const { settingNumber } = await import("../core/settings.ts");
ok(depthK(undefined, undefined) === 20 && depthK("normal", undefined) === 8 && settingNumber("snippetChars", 1200) === 1200, "with nothing set the number settings keep the numbers the code had");
runConfig(["deepResults", "12"]);
ok(depthK("deep", undefined) === 12 && depthK("deep", 5) === 5 && depthK("normal", undefined) === 8, "a saved result count applies to its depth and an explicit k still wins");
ok(throws(() => runConfig(["deepResults", "31"]), /whole number from 1 to 30/) && throws(() => runConfig(["snippetChars", "12.5"]), /whole number/), "a number outside its range or not whole is refused");
writeUserConfig({ aboutLines: 999 });
ok(settingNumber("aboutLines", 15) === 15, "a hand-edited value outside the range falls back to the default");
writeUserConfig({ deepResults: undefined, aboutLines: undefined });

const { configTool } = await import("../core/config-cmd.ts");
type ToolReply = { settings?: { key: string; value: string; from: string; choices?: string[]; settable: boolean }[]; notes?: string[]; error?: string };
const all = configTool({}) as ToolReply;
ok(all.settings!.length === configStatus().settings.length && all.settings!.some((r) => r.choices?.includes("heavy")), "the tool with no arguments returns every setting, with the values a choice accepts");
const set = configTool({ setting: "checkpointLevel", value: "heavy" }) as ToolReply;
ok(settingText("checkpointLevel") === "heavy" && set.settings!.length === 1 && set.notes!.some((n) => n.includes("next session")), "the tool saves one setting and says when the new value applies");
ok(!!(configTool({ setting: "checkpointLevel", value: "loud" }) as ToolReply).error?.includes("must be one of"), "a bad value comes back as an error field, not a thrown call");
ok(!!(configTool({ value: "x" }) as ToolReply).error?.includes("needs a setting"), "a value with no setting is refused");
ok(!!(configTool({ setting: "home", value: "/tmp/x" }) as ToolReply).error?.includes("MEMHOLE_HOME"), "the tool refuses a setting the file cannot answer");
process.env.CHECKPOINT_LEVEL = "skim";
ok((configTool({ setting: "checkpointLevel", value: "balanced" }) as ToolReply).notes!.some((n) => n.includes("still wins")), "saving under a set environment variable says the environment still wins");
delete process.env.CHECKPOINT_LEVEL;
writeUserConfig({ checkpointLevel: undefined });

rmSync(cfgDir, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
