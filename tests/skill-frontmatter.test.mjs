import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = join(dirname(fileURLToPath(import.meta.url)), "..", "skills");
const CODEX_SKILLS = join(SKILLS, "..", "codex", "skills");

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const read = (...p) => readFileSync(join(...p), "utf8").split("\r\n").join("\n");

function entries(block) {
  const out = [];
  for (const line of block.split("\n")) {
    const m = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/.exec(line);
    if (m) out.push({ key: m[1], value: m[2] });
    else if (out.length && line.trim()) out[out.length - 1].value += " " + line.trim();
  }
  return out;
}

const quoted = (v) =>
  (v.startsWith("'") && v.endsWith("'") && v.length > 1) ||
  (v.startsWith('"') && v.endsWith('"') && v.length > 1);

const front = (text) => /^---\n([\s\S]*?)\n---\n/.exec(text);

const dirs = [SKILLS, CODEX_SKILLS].flatMap((root) => readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => ({ root, name: d.name })));
ok(dirs.length > 0, `found ${dirs.length} skill(s) under skills/ and codex/skills/`);

for (const d of dirs) {
  const m = front(read(d.root, d.name, "SKILL.md"));
  ok(!!m, `${d.name}: has a frontmatter block`);
  if (!m) continue;

  const found = entries(m[1]);
  const byKey = Object.fromEntries(found.map((e) => [e.key, e.value]));

  ok(byKey.name === d.name, `${d.name}: name matches its directory`);
  ok(!!byKey.description, `${d.name}: carries a description`);

  for (const { key, value } of found) {
    if (value.includes(": ")) ok(quoted(value), `${d.name}: '${key}' holds ": " and is quoted`);
  }
}

const cpWhen = entries(front(read(SKILLS, "checkpoint", "SKILL.md"))[1])
  .find((e) => e.key === "when_to_use");
ok(!!cpWhen, "checkpoint: carries when_to_use");
ok(!!cpWhen && /without being asked/i.test(cpWhen.value), "checkpoint: when_to_use says fire unprompted");

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
