import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const root = mkdtempSync(join(tmpdir(), "ms-agent-places-"));
const claude = join(root, "claude"), agyData = join(root, "gemini", "antigravity-cli"), agyConfig = join(root, "gemini", "config");
for (const k of ["MEMHOLE_HOME", "MEMORY_HOME", "MEMHOLE_CONFIG", "MEMORY_CONFIG", "MEMHOLE_SAVE_FOR", "MEMORY_SAVE_FOR"]) delete process.env[k];
process.env.MEMHOLE_HOME = join(root, "mem");
process.env.CLAUDE_HOME = claude;
process.env.MEMHOLE_ANTIGRAVITY_HOME = agyData;
mkdirSync(claude, { recursive: true }); mkdirSync(agyConfig, { recursive: true });

const { places, AGY_RULE_HEAD } = await import("../core/agent-places.ts");
const { draftOffer, answerOffer } = await import("../core/repeat-answer.ts");
const { savedPlaces } = await import("../core/saved.ts");
const { beamPath, writeBeam, BEAM_MARK } = await import("../core/repeat-beam.ts");
const { liveMarks, readMarks } = await import("../core/repeat-marks.ts");

ok(places().agent === "claude" && places().rules === join(claude, "rules"), "with no setting memhole saves for Claude Code");

process.env.MEMHOLE_SAVE_FOR = "antigravity";
ok(places().agent === "antigravity" && places().skills === join(agyConfig, "skills") && places().rules === join(agyConfig, "rules"), "the agy setting picks agy's config folder beside its data folder");

const rule = "# Answer first\n\nLead with the answer.\n";
const skill = "---\nname: land-it\ndescription: Land a branch.\n---\n\nSteps.\n";
ok(!("error" in draftOffer("k-rule", "rule", "answer-first", rule)) && !("error" in draftOffer("k-skill", "workflow", "land-it", skill)), "a rule and a skill are drafted");
const savedRule = answerOffer("k-rule", "save") as { file?: string }, savedSkill = answerOffer("k-skill", "save") as { file?: string };
ok(savedRule.file === join(agyConfig, "rules", "answer-first.md") && savedSkill.file === join(agyConfig, "skills", "land-it", "SKILL.md"), `Save writes into agy's folders (${savedRule.file}, ${savedSkill.file})`);
ok(readFileSync(savedRule.file!, "utf8") === AGY_RULE_HEAD + rule, "a rule saved for agy opens with agy's always-on frontmatter");
ok(readFileSync(savedSkill.file!, "utf8") === skill, "a skill is saved as drafted");
ok(!existsSync(join(claude, "rules")) && !existsSync(join(claude, "skills")), "nothing is written into Claude Code's folders");

const project = join(root, "repo");
const dirs = savedPlaces(project).map((p) => p.dir);
ok(dirs.includes(join(agyConfig, "skills")) && dirs.includes(join(agyConfig, "rules")) && dirs.includes(join(project, ".agents", "skills")) && dirs.includes(join(project, ".agents", "rules")),
  "the saved list reads agy's folders and the project's .agents folders");

const marks = liveMarks(readMarks());
const said = writeBeam([], marks);
const beam = beamPath();
ok(beam === join(agyConfig, "rules", "repeats.md") && readFileSync(beam, "utf8").startsWith(AGY_RULE_HEAD + BEAM_MARK), `the repeats rules file is agy's, with agy's frontmatter (${said})`);
ok(!/not memhole's file/.test(writeBeam([], marks)), "a second write knows agy's copy as memhole's own");
ok(!dirs.some((d) => d === join(claude, "rules")), "Claude Code's folders are not listed for agy");

delete process.env.MEMHOLE_SAVE_FOR;
ok(beamPath() === join(claude, "rules", "repeats.md") && savedPlaces(project).some((p) => p.dir === join(project, ".claude", "skills")), "without the setting the list and the rules file are Claude Code's again");

rmSync(root, { recursive: true, force: true });
console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
