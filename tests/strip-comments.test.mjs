import { readFileSync, readdirSync } from "node:fs";
import ts from "typescript6";
import { kindOf, sameProgram, stripComments } from "../scripts/strip-comments.mjs";

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const JS = ts.ScriptKind.JS, TS = ts.ScriptKind.TS, TSX = ts.ScriptKind.TSX;
const same = (input, want, kind = TS, msg = JSON.stringify(input)) => {
  const got = stripComments(input, kind);
  ok(got === want, `${msg} -> ${JSON.stringify(got)}`);
};

same('const url = "http://x"; // a note\n', 'const url = "http://x";\n');
same("// alone\nconst a = 1;\n", "const a = 1;\n");
same("const a = 1;\n\n// alone\n\nconst b = 2;\n", "const a = 1;\n\nconst b = 2;\n");
same("const r = /\\/\\/ not a comment/;\n", "const r = /\\/\\/ not a comment/;\n");
same("const t = `/* in a template */ // too`;\n", "const t = `/* in a template */ // too`;\n");
same("const s = '/* in a string */';\n", "const s = '/* in a string */';\n");
same("const n = a/* gone */+b;\n", "const n = a+b;\n");
same("const n = typeof/* gone */b;\n", "const n = typeof b;\n", TS, "two words stay apart");
same("const n = a+/* gone */+b;\n", "const n = a+ +b;\n", TS, "two operators stay apart");
same("#!/usr/bin/env node\n// note\nrun();\n", "#!/usr/bin/env node\nrun();\n");
same("// @ts-expect-error a reason\nx();\n", "// @ts-expect-error a reason\nx();\n");
same("/**\n * Many lines.\n * Of prose.\n */\nexport function f() {}\n", "export function f() {}\n");
same("const el = <div>{/* gone */}</div>;\n", "const el = <div>{}</div>;\n", TSX);
same("/** The cb.\n *  @param {(id: string) => void} [skipped] said when one fails */\nexport function f(skipped) {}\n",
  "/** @param {(id: string) => void} [skipped] */\nexport function f(skipped) {}\n", JS, "a JSDoc block in JavaScript keeps its type tag only");
same("/** Prose that ends a line, then.  @param {(a: string) => { ok: boolean }} [cb] its use */\nexport function f(cb) {}\n",
  "/** @param {(a: string) => { ok: boolean }} [cb] */\nexport function f(cb) {}\n", JS, "a type tag after prose, with braces inside its type, is kept whole");
same("/**\n * @param {string} a the first\n * @returns {number} a count\n */\nexport function f(a) {}\n",
  "/**\n * @param {string} a\n * @returns {number}\n */\nexport function f(a) {}\n", JS, "two type tags stay on lines of their own");
same("/** Mail me@example.com. */\nexport function f() {}\n", "export function f() {}\n", JS, "an @ inside a word is no tag");
same("/** Prose only. */\nexport function f() {}\n", "export function f() {}\n", JS, "a JSDoc block with no type tag goes");
same("const a = 1; // x\r\nconst b = 2;\r\n", "const a = 1;\r\nconst b = 2;\r\n", TS, "CRLF stays CRLF");
same("const a = import(/* @vite-ignore */ p);\n", "const a = import(/* @vite-ignore */ p);\n");

const SKIP = new Set(["node_modules", "vendor", "dist", "_bench", "dev"]);
const files = [];
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
    const p = dir === "." ? e.name : `${dir}/${e.name}`;
    if (e.isDirectory()) walk(p); else if (kindOf(p) !== null) files.push(p);
  }
};
walk(".");
let twice = 0, left = 0;
const bad = [];
for (const f of files) {
  const kind = kindOf(f);
  const text = readFileSync(f, "utf8");
  const out = stripComments(text, kind);
  if (stripComments(out, kind) !== out) twice++;
  if (!sameProgram(text, out, kind)) bad.push(f);
  if (/^\s*\/\/(?!\/\s*<reference| @ts-)/m.test(out.replace(/`[^`]*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, ""))) left++;
}
ok(bad.length === 0, `every one of ${files.length} code files strips to the same program (${bad.slice(0, 3).join(", ")})`);
ok(twice === 0, `stripping a file twice leaves what stripping it once left (${twice} differ)`);
console.log(`note  ${left} file(s) still hold a line that starts with //, inside a string or a kept directive`);

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
