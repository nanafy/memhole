import { existsSync, readFileSync } from "node:fs";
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

const server = json("server.json");
const npmEntry = server.packages?.[0] ?? {};
ok(server.name === pkg.mcpName && npmEntry.registryType === "npm" && npmEntry.identifier === pkg.name, `server.json lists the npm package ${pkg.name} as ${pkg.mcpName} (${server.name})`);
ok(server.version === pkg.version && npmEntry.version === pkg.version, `server.json lists version ${pkg.version} (server ${server.version}, package ${npmEntry.version})`);
ok(server.description.length <= 100, `server.json's description fits the registry's 100 characters (${server.description.length})`);
ok((npmEntry.packageArguments ?? []).map((a) => a.value).join(" ") === "mcp", "server.json starts the package as memhole mcp");

ok(pkg.name === "memhole" && pkg.bin.memhole === "dist/memhole.mjs" && pkg.bin.memsearch === "dist/memsearch.mjs",
  "package.json is memhole and installs memhole, plus memsearch from its own entry");

const names = Object.keys(claudeServers);
ok(typeof codex.mcpServers === "object" && Object.keys(codex.mcpServers).join() === names.join(), `both declare the same MCP servers: ${names.join(", ")}`);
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

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
