import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gitLines, gitState, indexCoverage } from "../core/checkpoint-facts.mjs";
import { projectKey } from "../core/harnesses.ts";

const [cwd, sessionId] = process.argv.slice(2);
const at = (ms) => new Date(ms).toISOString().slice(0, 16).replace("T", " ");


const lines = [`**Live facts, read at ${at(Date.now())} UTC when this skill expanded:**`, ""];
const git = gitLines(gitState(cwd), false);
if (git.length) lines.push(...git, "");
const cov = sessionId ? indexCoverage(sessionId) : null;
if (cov) lines.push(`**Memory index:** this session has ${cov.n} row(s)${cov.through ? `, through ${cov.through.slice(0, 16).replace("T", " ")} UTC` : ""}. A memory_search waits for the sweep of any turn not in it yet.`);
const dump = cwd ? join(tmpdir(), "claude-last-session", `${projectKey(cwd)}.md`) : undefined;
if (dump && existsSync(dump)) lines.push(`**Dump of the previous session:** \`${dump}\`, written ${at(statSync(dump).mtimeMs)} UTC.`);
else lines.push("**Dump of the previous session:** none; this project had no earlier session when this one started.");
process.stdout.write(lines.join("\n") + "\n");
