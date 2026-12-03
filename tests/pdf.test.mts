import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { pdfText, stopPdfReader, LeftOut, GaveUp, PDF_LIMITS } from "../core/pdf.ts";
import { joinItems, foldCompat, usefulTitle } from "../core/pdf-text.mjs";
import { textPdf, japanesePdf, passwordPdf, bombPdf, manyPiecesPdf } from "./fixture/pdf-make.mts";

const dir = mkdtempSync(join(tmpdir(), "ms-pdf-"));
let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const put = (name: string, data: Buffer | string) => { const fp = join(dir, name); writeFileSync(fp, data); return fp; };
const read = async (fp: string, limits = PDF_LIMITS) => {
  try { return { text: await pdfText(fp, limits) }; } catch (e) {
    return { kind: e instanceof LeftOut ? "left out" : e instanceof GaveUp ? "gave up" : "error", why: (e as Error).message };
  }
};

const two = await read(put("ab1234.pdf", textPdf([["Boost controller with soft-start."], ["Page two talks about compensation."]], { title: "AB1234 - Boost Controller" })));
ok(two.text === "AB1234 - Boost Controller\n\nBoost controller with soft-start.\n\nPage two talks about compensation.", `two pages read in order under the title (${JSON.stringify(two.text ?? two)})`);
const plain = await read(put("notes.pdf", textPdf([["Body words here."]], { title: "notes" })));
const word = await read(put("report.pdf", textPdf([["Body words here."]], { title: "Microsoft Word - report.docx" })));
ok(plain.text === "Body words here." && word.text === "Body words here.", "a title that is the file name or a placeholder is left off");

const ja = await read(put("ja.pdf", japanesePdf("東京の天気")));
ok(ja.text === "東京の天気", `Japanese with no embedded font reads through the CMaps (${JSON.stringify(ja)})`);

const annots = [
  "<< /Type /Annot /Subtype /Text /Rect [72 600 92 620] /Contents (Sticky note about ripple) >>",
  "<< /Type /Annot /Subtype /Widget /FT /Tx /T (part) /V (Filled value LT3757) /Rect [72 500 300 520] >>",
];
const form = await read(put("form.pdf", textPdf([["Body of the form."]], { annots })));
ok(!!form.text?.includes("Sticky note about ripple") && !!form.text?.includes("Filled value LT3757"), `a comment and a filled text field are read (${JSON.stringify(form.text)})`);

const hy = await read(put("hyphen.pdf", textPdf([["The boost con-", "verter keeps the out-", "put steady."]])));
ok(hy.text === "The boost converter keeps the output steady.", `a word split by a line-end hyphen is joined (${JSON.stringify(hy.text)})`);

const left = async (name: string, data: Buffer | string, want: string) => {
  const r = await read(put(name, data));
  ok(r.kind === "left out" && r.why === want, `${name}: left out "${want}" (${JSON.stringify(r)})`);
};
await left("locked.pdf", passwordPdf(), "with a password");
await left("scan.pdf", textPdf([[" "], [" "]]), "with no text (scans)");
await left("long.pdf", textPdf(Array.from({ length: 201 }, (_, i) => [`page ${i}`])), "over 200 pages");
await left("dump.pdf", textPdf(Array.from({ length: 100 }, (_, p) => Array.from({ length: 50 }, (_, l) => `log line ${p}.${l} with some ordinary words to fill it out`))), "over 256 KB of text");
await left("picture.pdf", Buffer.from("\x89PNG\r\n\x1a\nnot a pdf at all", "latin1"), "that are not a readable PDF");
await left("empty.pdf", "", "that are not a readable PDF");
await left("cut.pdf", textPdf([["cut short"]]).subarray(0, 200), "that are not a readable PDF");

const short = await read(put("short.pdf", textPdf([["7"]])));
ok(short.text === "7", "a PDF holding one digit is read, not taken for a scan");

const gone = await read(join(dir, "no such file.pdf"));
ok(gone.kind === "error" && /ENOENT/.test(gone.why ?? ""), `a missing file is a plain error, tried again next sweep (${JSON.stringify(gone)})`);

const lowMemory = { maxMB: 300, maxCpuS: 60, maxWallMs: 60_000 };
const lowCpu = { maxMB: 1024, maxCpuS: 0.2, maxWallMs: 60_000 };
const bomb = await read(put("bomb.pdf", bombPdf(400)), lowMemory);
ok(bomb.kind === "gave up" && /used over 300 MB/.test(bomb.why ?? ""), `a stream that unpacks to 400 MB is given up on at the memory ceiling (${JSON.stringify(bomb)})`);
const after = await read(put("after.pdf", textPdf([["Read by a fresh reader."]])), lowMemory);
ok(after.text === "Read by a fresh reader.", "the next file is read by a fresh reader process");
const spin = await read(put("pieces.pdf", manyPiecesPdf(200_000)), lowCpu);
ok(spin.kind === "gave up" && /CPU/.test(spin.why ?? ""), `a page of 200,000 pieces is given up on at the CPU ceiling (${JSON.stringify(spin).slice(0, 120)})`);

const [slow, quick] = await Promise.all([read(join(dir, "pieces.pdf"), lowCpu), read(put("quick.pdf", textPdf([["Quick file."]])), lowCpu)]);
ok(slow.kind === "gave up" && quick.text === "Quick file.", `two files at once: the slow one is given up on, the quick one is read (${JSON.stringify(quick)})`);
stopPdfReader();

const exitScript = put("exit-check.mts", `import { pdfText } from ${JSON.stringify(new URL("../core/pdf.ts", import.meta.url).href)};\n` +
  `console.log(await pdfText(${JSON.stringify(join(dir, "ab1234.pdf"))}).then((t) => t.length));\n`);
const t0 = Date.now();
const exited = spawnSync(process.execPath, ["--import", "tsx", exitScript], { encoding: "utf8", timeout: 60_000, cwd: new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1") });
ok(exited.status === 0 && Number(exited.stdout.trim()) > 0, `a process that read a PDF exits on its own (status ${exited.status}, ${Date.now() - t0} ms${exited.stderr ? `, ${exited.stderr.trim().slice(0, 120)}` : ""})`);

const piece = (str: string, x: number, y: number, size = 12, eol = false, dir = "ltr", w = str.length * size * 0.5) =>
  ({ str, transform: [size, 0, 0, size, x, y], width: w, hasEOL: eol, dir });
const heb = joinItems([piece("ה", 100, 700, 12, false, "rtl", 6), piece(" ", 106, 700, 12, false, "ltr", 3), piece("גד", 109, 700, 12, false, "rtl", 12), piece(" ", 121, 700, 12, false, "ltr", 3), piece("אב", 124, 700, 12, true, "rtl", 12),
  piece("ג", 100, 680, 12, false, "rtl", 6), piece(" ", 106, 680, 12, false, "ltr", 3), piece("אב", 109, 680, 12, true, "rtl", 12)]);
ok(heb === "אב גד ה\nאב ג\n", `right-to-left pieces read in order and break at their line's end (${JSON.stringify(heb)})`);
const vert = joinItems([..."東京の天気"].map((c, i) => piece(c, 72, 700 - i * 13.5, 13.5, true, "ltr", 13.5)));
ok(vert.trimEnd() === "東京の天気", `vertical Japanese joins into one run (${JSON.stringify(vert)})`);
const bold = joinItems([piece("Absolute Ratings", 72, 700, 14), piece("Absolute Ratings", 72.4, 700, 14), piece("Next line", 72, 680, 11, true)]);
ok(bold.trimEnd() === "Absolute Ratings\nNext line", `text drawn twice on itself is kept once (${JSON.stringify(bold)})`);
const hyphens = joinItems([piece("the con-", 72, 700, 12, true), piece("verter and the x-", 72, 686, 12, true), piece("axis", 72, 672, 12, true)]);
ok(hyphens.trimEnd() === "the converter and the x-\naxis", `a word of two or more letters joins over a line-end hyphen, x-axis does not (${JSON.stringify(hyphens)})`);
ok(foldCompat("⼀ ｆｕｌｌ ﬁt 1½ 10² ｶﾞｷﾞ ﾊﾟ") === "一 full fit 1½ 10² ガギ パ", "compatibility forms that hide words fold, half-width kana with their voicing marks too; fractions and powers stay");
ok(usefulTitle("東京", "x") === "東京" && usefulTitle("Line one\nline two", "x") === "Line one line two" && usefulTitle("Microsoft Excel - a.xlsx", "x") === null &&
  usefulTitle("Untitled Symphony", "x") === "Untitled Symphony" && usefulTitle("Untitled 3", "x") === null, "titles: short CJK kept, one line, office placeholders dropped");

rmSync(dir, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
