import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, cpSync, existsSync, readdirSync } from "node:fs";
import { join, posix, relative } from "node:path";
import { tmpdir } from "node:os";
import { build } from "esbuild";
import { readerFingerprints, readerKey } from "../core/ingest.ts";
import { READERS } from "../core/harnesses.ts";
import { fingerprintOf, fingerprintsAt, inputsOf, readerModules } from "../core/reader-fingerprint.mjs";

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const modules = readerModules(".");
for (const r of READERS) {
  const mod = modules[r.id];
  ok(typeof mod === "string", `${r.id} is exported by a file in core/readers (${mod})`);
  if (!mod) continue;
  const exported = Object.values(await import(`../${mod}`));
  ok(exported.includes(r), `READERS holds ${mod}'s own ${r.id} entry, unwrapped`);
}
ok(Object.keys(modules).length === READERS.length, `every reader file's entry is in READERS (${Object.keys(modules).length} of ${READERS.length})`);

for (const mod of new Set(Object.values(modules))) {
  const walk = inputsOf(".", mod);
  const res = await build({ entryPoints: [mod], bundle: true, write: false, metafile: true, platform: "node", format: "esm", packages: "external", logLevel: "silent" });
  for (const input of Object.keys(res.metafile.inputs).map((p) => posix.normalize(p.replace(/\\/g, "/")))) {
    ok(walk.includes(input), `${mod}: the walk holds ${input}, which esbuild bundles`);
  }
}
const notesWalk = inputsOf(".", modules.notes);
for (const byPath of ["core/pdf-child.mjs", "core/pdf-text.mjs", "vendor/pdfjs-cmaps/README.md"]) {
  ok(notesWalk.includes(byPath), `the notes walk holds ${byPath}, which pdf.ts loads by path`);
}
ok(!notesWalk.includes("core/readers/types.ts"), "a type-only import is not in the walk");

const broken = mkdtempSync(join(tmpdir(), "rk-broken-"));
mkdirSync(join(broken, "core", "readers"), { recursive: true });
writeFileSync(join(broken, "core", "readers", "x.ts"), 'import { gone } from "../gone.ts";\n');
let threw = false;
try { inputsOf(broken, "core/readers/x.ts"); } catch { threw = true; }
ok(threw, "an import that does not resolve throws");

const noVendor = mkdtempSync(join(tmpdir(), "rk-novendor-"));
cpSync("core", join(noVendor, "core"), { recursive: true });
const skipped = [];
const partial = fingerprintsAt(noVendor, (id) => skipped.push(id));
ok(skipped.join(",") === "notes" && !("notes" in partial) && READERS.filter((r) => r.id !== "notes").every((r) => /^r[0-9a-f]{16}$/.test(partial[r.id])),
  `a tree with no vendor/ leaves out notes alone and hashes the rest (skipped: ${skipped.join(",")})`);

const here = readerFingerprints(".");
ok(READERS.every((r) => /^r[0-9a-f]{16}$/.test(here[r.id])), `every reader has a hashed fingerprint: ${JSON.stringify(here)}`);
ok(JSON.stringify(here) === JSON.stringify(readerFingerprints(".")), "fingerprints are stable across calls");
const empty = mkdtempSync(join(tmpdir(), "rk-empty-"));
writeFileSync(join(empty, "package.json"), JSON.stringify({ version: "9.9.9" }));
ok(READERS.every((r) => readerFingerprints(empty)[r.id] === "9.9.9"), "no reader source on disk falls back to the version");

const root = mkdtempSync(join(tmpdir(), "rk-root-"));
cpSync("core", join(root, "core"), { recursive: true });
mkdirSync(join(root, "vendor", "pdfjs-cmaps"), { recursive: true });
cpSync("vendor/pdfjs-cmaps/README.md", join(root, "vendor", "pdfjs-cmaps", "README.md"));
writeFileSync(join(root, "package.json"), JSON.stringify({ version: "1.0.0" }));
const at = () => fingerprintsAt(root);
const before = at();
const moved = (after) => Object.keys(before).filter((id) => before[id] !== after[id]).sort().join(",");
const edit = (rel) => writeFileSync(join(root, rel), readFileSync(join(root, rel), "utf8") + "\n// a change\n");

writeFileSync(join(root, "package.json"), JSON.stringify({ version: "2.0.0" }));
ok(moved(at()) === "", "a version bump alone moves no fingerprint");

edit("core/readers/types.ts");
ok(moved(at()) === "", "an edit to the type-only file moves no fingerprint");

edit("core/readers/pi.ts");
ok(moved(at()) === "pi", `an edit to the pi reader moves pi only (moved: ${moved(at())})`);
Object.assign(before, at());

edit("core/pdf-text.mjs");
ok(moved(at()) === "notes", `an edit to pdf-text.mjs, reached only by path, moves notes only (moved: ${moved(at())})`);
Object.assign(before, at());

const usesClassify = Object.keys(before).filter((id) => inputsOf(root, readerModules(root)[id]).includes("core/classify.ts")).sort().join(",");
edit("core/classify.ts");
ok(usesClassify.length > 0 && moved(at()) === usesClassify, `an edit to classify.ts moves exactly the readers that import it (${usesClassify})`);
Object.assign(before, at());

const unpdfDir = join(root, "node_modules", "unpdf");
mkdirSync(unpdfDir, { recursive: true });
writeFileSync(join(unpdfDir, "package.json"), JSON.stringify({ version: "1.9.0" }));
ok(moved(at()) === "notes", `an unpdf upgrade moves notes only (moved: ${moved(at())})`);

const s = { redactSecrets: false, keepToolDays: null };
ok(readerKey(here.claude, s) !== readerKey(here.claude, { ...s, redactSecrets: true }), "redactSecrets is in the key");
ok(readerKey(here.claude, s) !== readerKey(here.claude, { ...s, keepToolDays: 30 }), "keepToolDays is in the key");

if (existsSync("dist")) {
  const bundle = readdirSync("dist").filter((f) => f.endsWith(".mjs")).map((f) => readFileSync(join("dist", f), "utf8")).join("\n");
  const baked = bundle.match(/JSON\.parse\('(\{"[\w-]+":"r[0-9a-f]{16}"[^']*\})'\)/);
  const map = baked ? JSON.parse(baked[1]) : {};
  for (const r of READERS) ok(map[r.id] === here[r.id], `the built package carries ${r.id}'s own fingerprint, ${here[r.id]}`);
} else {
  console.log("skip  no dist/ to check; npm test builds it first");
}

const copyWith = (eol) => {
  const dir = mkdtempSync(join(tmpdir(), "rk-eol-"));
  for (const rel of notesWalk) {
    mkdirSync(join(dir, posix.dirname(rel)), { recursive: true });
    writeFileSync(join(dir, rel), readFileSync(rel, "utf8").replace(/\r?\n/g, eol));
  }
  return dir;
};
ok(fingerprintOf(copyWith("\r\n"), modules.notes) === fingerprintOf(copyWith("\n"), modules.notes), "line endings do not move a fingerprint");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
