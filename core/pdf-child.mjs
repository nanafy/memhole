import { readFileSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { foldCompat, joinItems, usefulTitle } from "./pdf-text.mjs";

const [CMAPS, MAX_MB = "1024", MAX_CPU_S = "60"] = process.argv.slice(2);
const MAX_PAGES = 200;
const MAX_TEXT = 256 * 1024;

const watch = new Worker(
  `const { parentPort } = require("node:worker_threads");
   const { writeSync } = require("node:fs");
   let start = null;
   parentPort.on("message", (m) => { start = m === "start" ? process.cpuUsage() : null; });
   setInterval(() => {
     // Only while a file is being read, so memory a finished file left behind never ends an idle reader;
     // the sweep replaces a reader that kept much of it (core/pdf.ts).
     if (!start) return;
     const used = process.cpuUsage(start);
     const over = process.memoryUsage().rss > ${Number(MAX_MB)} * 1048576 ? "used over ${MAX_MB} MB"
       : (used.user + used.system) / 1e6 > ${Number(MAX_CPU_S)} ? "took over ${MAX_CPU_S} s of CPU" : null;
     if (over) { writeSync(2, "pdf-reader: " + over + "\\n"); process.kill(process.pid, "SIGKILL"); }
   }, 25);`,
  { eval: true },
);
watch.unref();

const { getDocumentProxy } = await import("unpdf");

async function read(fp, stem) {
  let pdf;
  try {
    const buf = readFileSync(fp);
    pdf = await getDocumentProxy(new Uint8Array(buf.buffer, buf.byteOffset, buf.length), { cMapUrl: CMAPS, cMapPacked: true, verbosity: 0 });
    if (pdf.numPages > MAX_PAGES) return { leftOut: `over ${MAX_PAGES} pages` };
    let text = "", bytes = 0;
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      let t = joinItems((await page.getTextContent()).items);
      const extra = [];
      for (const a of await page.getAnnotations()) {
        if (a.subtype === "Widget") { if (a.fieldType === "Tx" && typeof a.fieldValue === "string" && a.fieldValue.trim()) extra.push(a.fieldValue); }
        else if (a.subtype !== "Popup" && a.contentsObj?.str?.trim()) extra.push(a.contentsObj.str);
      }
      if (extra.length) t += "\n" + foldCompat(extra.join("\n"));
      page.cleanup();
      text += (i > 1 ? "\n\n" : "") + t;
      bytes += Buffer.byteLength(t);
      if (bytes > MAX_TEXT) return { leftOut: `over ${MAX_TEXT / 1024} KB of text` };
    }
    if (!/[\p{L}\p{N}]/u.test(text)) return { leftOut: "with no text (scans)" };
    const info = await pdf.getMetadata().catch(() => null);
    return { title: usefulTitle(info?.info?.Title, stem), text: text.trim() };
  } catch (e) {
    if (typeof e?.code === "string") return { error: String(e.message).slice(0, 300) };
    if (e?.name === "PasswordException") return { leftOut: "with a password" };
    return { leftOut: "that are not a readable PDF" };
  } finally {
    await pdf?.loadingTask?.destroy();
  }
}

process.on("message", async ({ id, fp, stem }) => {
  watch.postMessage("start");
  const r = await read(fp, stem);
  watch.postMessage("stop");
  process.send({ id, ...r, rssMB: Math.round(process.memoryUsage().rss / 1048576) });
});
process.send({ ready: true });
