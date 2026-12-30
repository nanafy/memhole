import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (...p) => JSON.parse(readFileSync(join(root, ...p), "utf8"));

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const claude = json(".claude-plugin", "plugin.json");
const codex = json(".codex-plugin", "plugin.json");
const pkg = json("package.json");
const claudeServers = json(claude.mcpServers).mcpServers;

ok(codex.name === claude.name, `both manifests name the plugin ${claude.name}`);
const market = json(".claude-plugin", "marketplace.json");
ok(market.plugins.map((p) => p.name).join() === claude.name, `the marketplace lists the plugin as ${claude.name}`);
ok(market.renames?.mem === claude.name, `the marketplace renames mem to ${claude.name} (${JSON.stringify(market.renames)})`);
ok(codex.version === claude.version && claude.version === pkg.version, `plugin versions match package.json ${pkg.version} (claude ${claude.version}, codex ${codex.version})`);
const image = /image:\s*(\S+)/.exec(readFileSync(join(root, "deploy", "compose.yaml"), "utf8"))?.[1];
ok(image === `ghcr.io/nanafy/memhole-server:${pkg.version}`, `deploy/compose.yaml runs the image of this release (${image})`);
const pushed = [...readFileSync(join(root, ".github", "workflows", "docker.yml"), "utf8").matchAll(/ghcr\.io\/nanafy\/([\w-]+):/g)].map((m) => m[1]);
ok(pushed.length > 0 && pushed.every((n) => n === "memhole-server"), `the docker workflow builds and pushes the image compose runs (${[...new Set(pushed)]})`);
ok(readFileSync(join(root, "docs", "REFERENCE.md"), "utf8").includes(`--branch v${pkg.version} `), `docs/REFERENCE.md "Run the server with Docker" clones v${pkg.version}`);
const iconBytes = readFileSync(join(root, codex.interface.composerIcon)).length;
ok(iconBytes <= 50 * 1024, `the plugin icon is at most 50 KB (${iconBytes} bytes)`);

const server = json("server.json");
const npmEntry = server.packages?.[0] ?? {};
ok(server.name === pkg.mcpName && npmEntry.registryType === "npm" && npmEntry.identifier === pkg.name, `server.json lists the npm package ${pkg.name} as ${pkg.mcpName} (${server.name})`);
ok(server.version === pkg.version && npmEntry.version === pkg.version, `server.json lists version ${pkg.version} (server ${server.version}, package ${npmEntry.version})`);
const hermesVersion = /^version:\s*(\S+)/m.exec(readFileSync(join(root, "integrations", "hermes", "plugin.yaml"), "utf8"))?.[1];
ok(hermesVersion === pkg.version, `integrations/hermes/plugin.yaml is version ${pkg.version} (${hermesVersion})`);
const hermesYaml = readFileSync(join(root, "integrations", "hermes", "plugin.yaml"), "utf8");
const hermesTools = [...hermesYaml.matchAll(/^provides_tools:\r?\n((?:[ \t]+- \S+\r?\n)+)/gm)]
  .flatMap((m) => m[1].trim().split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, "")));
const { HERMES_TOOLS } = await import("./hermes-tools.mjs");
ok(hermesTools.join() === HERMES_TOOLS.join(), `integrations/hermes/plugin.yaml declares the tools the Hermes provider offers (${hermesTools.length} of ${HERMES_TOOLS.length})`);
const hermesHooks = [...hermesYaml.matchAll(/^provides_hooks:\r?\n((?:[ \t]+- \S+\r?\n)+)/gm)]
  .flatMap((m) => m[1].trim().split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, "")));
ok(hermesHooks.includes("pre_llm_call") && hermesHooks.includes("pre_tool_call"),
  `integrations/hermes/plugin.yaml declares pre_llm_call and pre_tool_call (${hermesHooks.join(", ")})`);
ok(server.description.length <= 100, `server.json's description fits the registry's 100 characters (${server.description.length})`);
ok((npmEntry.packageArguments ?? []).map((a) => a.value).join(" ") === "mcp", "server.json starts the package as memhole mcp");

ok(pkg.name === "memhole" && pkg.bin.memhole === "dist/memhole.mjs" && pkg.bin.memsearch === "dist/memsearch.mjs",
  "package.json is memhole and installs memhole, plus memsearch from its own entry");

const loose = Object.entries(pkg.dependencies).filter(([, v]) => !/^\d+\.\d+\.\d+$/.test(v)).map(([n, v]) => `${n} ${v}`);
ok(loose.length === 0, `package.json pins one version of every package it needs (${loose.join(", ") || Object.keys(pkg.dependencies).length})`);
const library = createRequire(createRequire(import.meta.url).resolve("@huggingface/transformers"));
const engine = join(dirname(library.resolve("onnxruntime-node/package.json")), "bin");
const libs = readdirSync(engine, { recursive: true }).filter((f) => /onnxruntime.*\.(dll|dylib|so(\.\d+)*)$/.test(f));
const uploaders = libs.filter((f) => readFileSync(join(engine, f)).includes("events.data.microsoft.com"));
ok(libs.length > 0 && uploaders.length === 0, `no build of the model engine holds a telemetry address (${uploaders.join(", ") || `${libs.length} builds`})`);

const names = Object.keys(claudeServers);
ok(typeof codex.mcpServers === "object" && Object.keys(codex.mcpServers).sort().join() === [...names, "memhole-footer"].sort().join(), `Codex adds only the footer to shared servers: ${names.join(", ")}`);
const prefix = `mcp__plugin_${claude.name}_${names[0]}__`;
ok(names.length === 1 && readFileSync(join(root, "hooks", "mod.ts"), "utf8").includes(prefix), `hooks/mod.ts matches the tools as ${prefix}*`);

for (const name of names) {
  const c = claudeServers[name], x = codex.mcpServers[name] ?? {};
  const script = (x.args ?? [])[0] ?? "";
  ok(x.command === c.command, `${name}: same command (${c.command})`);
  ok(script.startsWith("./") && existsSync(join(root, script)), `${name}: Codex runs ${script}, a root-relative file that exists`);
  ok(script === "./scripts/launch-codex.mjs" && c.args[0] === "${CLAUDE_PLUGIN_ROOT}/scripts/launch-mcp.mjs", `${name}: Codex wraps the shared launcher without changing Claude's entrypoint`);
  ok(x.cwd === ".", `${name}: Codex starts it with cwd at the plugin root`);
  ok(!JSON.stringify(x).includes("${"), `${name}: the Codex server holds no \${...} placeholder`);
}

const skills = Array.isArray(codex.skills) ? codex.skills : [codex.skills];
for (const s of skills) ok(typeof s === "string" && s.startsWith("./") && existsSync(join(root, s, "SKILL.md")), `Codex skill ${s} has a SKILL.md`);
ok(codex.hooks === "./hooks/codex.json", "Codex uses its own lifecycle hooks rather than Claude's mod");
const codexHooks = json("hooks", "codex.json");
ok(!("modules" in codexHooks), "the Codex hook file does not load Claude's runtime mod");
for (const event of ["SessionStart", "UserPromptSubmit", "PostToolUse", "PreCompact", "Stop", "SessionEnd"])
  ok(Array.isArray(codexHooks.hooks[event]), `Codex declares ${event}`);

const { TOOL_NAMES, READ_TOOLS, SOURCES } = await import("../core/names.mjs");
const { isMemTool } = await import("../core/codex-common.mjs");
const matcher = new RegExp(codexHooks.hooks.PostToolUse[0].matcher);
const watched = [...READ_TOOLS, "memory_private"];
ok(TOOL_NAMES.every((n) => matcher.test(n) === watched.includes(n)), `the Codex hook watches the tools that read turns, and memory_private (${TOOL_NAMES.filter((n) => matcher.test(n)).join(", ")})`);
ok(TOOL_NAMES.every((n) => isMemTool(n) && isMemTool(`mcp__memhole__${n}`)), "the Codex reader knows every tool as memhole's own");
ok(readFileSync(join(root, "core", "usage.ts"), "utf8").includes(`--source ${SOURCES.join("|")}`), "the help text lists every source");

const { ANGLES_MAX, ZOOM_MAX } = await import("../core/names.mjs");
const { USE_FIRST_LINES, TOOL_SEARCH_LINE, useFirstText } = await import("../core/use-first.mjs");
const normLf = (s) => s.replaceAll("\r\n", "\n");
ok(normLf(readFileSync(join(root, "claude", "plugin", "hooks", "use-first.ts"), "utf8")) === normLf(readFileSync(join(root, "core", "use-first.mjs"), "utf8")),
  "claude/plugin/hooks/use-first.ts matches core/use-first.mjs");
ok(normLf(readFileSync(join(root, "claude", "plugin", "hooks", "footer.ts"), "utf8")) === normLf(readFileSync(join(root, "core", "mem-status.mjs"), "utf8")),
  "claude/plugin/hooks/footer.ts matches core/mem-status.mjs");
const codexFooterBuilt = readFileSync(join(root, "codex", "plugin", "footer.mjs"), "utf8");
const agyStatusBuilt = readFileSync(join(root, "dist", "agy-statusline.mjs"), "utf8");
const piAddonBuilt = readFileSync(join(root, "dist", "pi-addon.mjs"), "utf8");
const ocFooterBuilt = readFileSync(join(root, "dist", "opencode-footer.mjs"), "utf8");
ok(codexFooterBuilt.includes("index failed") && agyStatusBuilt.includes("index failed")
  && piAddonBuilt.includes("index failed") && ocFooterBuilt.includes("index failed"),
  "Codex, Antigravity, pi and OpenCode bundles all carry core/mem-status.mjs");
ok(USE_FIRST_LINES.every((line) => piAddonBuilt.includes(line)),
  "dist/pi-addon.mjs carries every line of core/use-first.mjs");
const codexHookBuilt = readFileSync(join(root, "codex", "plugin", "hooks", "codex-hook.mjs"), "utf8");
ok(USE_FIRST_LINES.every((line) => codexHookBuilt.includes(line)), "codex/plugin/hooks/codex-hook.mjs carries every line of core/use-first.mjs");
const useFirstJoined = USE_FIRST_LINES.join("\n");
ok(useFirstJoined.includes(`3-${ANGLES_MAX}`) && useFirstJoined.includes(`up to ${ZOOM_MAX}`),
  `core/use-first.mjs limits match ANGLES_MAX (${ANGLES_MAX}) and ZOOM_MAX (${ZOOM_MAX})`);
ok(["memory_timeline", "memory_search", "memory_about", "memory_zoom"].every((t) => TOOL_SEARCH_LINE.includes(t)),
  "TOOL_SEARCH_LINE names all four core memory tools");
ok(!useFirstText().startsWith("When memhole's memory tools are available") && useFirstText({ whenAvailable: true }).startsWith("When memhole's memory tools are available"),
  "useFirstText stays unconditional by default and gates only with whenAvailable: true");

ok(!readFileSync(join(root, "core", "memory-mcp.ts"), "utf8").includes("walk the timeline with sort"),
  "core/memory-mcp.ts no longer tells the agent to walk the timeline with sort");
ok(!readFileSync(join(root, "core", "checkpoint-start.mjs"), "utf8").includes("oldest-first"),
  "core/checkpoint-start.mjs no longer tells the agent to memory_search oldest-first");
ok(!readFileSync(join(root, "skills", "checkpoint", "SKILL.md"), "utf8").includes("oldest-first"),
  "skills/checkpoint/SKILL.md no longer tells the agent to memory_search oldest-first");

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
