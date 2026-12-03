import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";

export const READER_DIR = "core/readers";

export function installedVersionAt(root) {
  try { return String(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ?? "dev"); } catch { return "dev"; }
}

const read = (root, rel) => readFileSync(join(root, rel), "utf8").replace(/\r\n/g, "\n");

const REACHES = [
  /^\s*import\s+(?!type\b)[^;]*?\bfrom\s+(["'])(\.{1,2}\/[^"']+)\1/gm,
  /^\s*export\s+(?!type\b)[^;]*?\bfrom\s+(["'])(\.{1,2}\/[^"']+)\1/gm,
  /^\s*import\s+(["'])(\.{1,2}\/[^"']+)\1/gm,
  /\bimport\(\s*(["'])(\.{1,2}\/[^"']+)\1\s*\)/g,
  /\bnew\s+URL\(\s*(["'])(\.{1,2}\/[^"']+)\1\s*,\s*import\.meta\.url\s*\)/g,
];

export function inputsOf(root, module) {
  const seen = new Set(), todo = [module];
  while (todo.length) {
    const rel = todo.pop();
    if (seen.has(rel)) continue;
    if (!existsSync(join(root, rel))) throw new Error(`${module} reaches ${rel}, which does not exist`);
    seen.add(rel);
    const text = read(root, rel);
    for (const re of REACHES) {
      for (const m of text.matchAll(re)) {
        const to = posix.join(posix.dirname(rel), m[2]);
        todo.push(m[2].endsWith("/") ? posix.join(to, "README.md") : to);
      }
    }
  }
  return [...seen].sort();
}

export function readerModules(root) {
  const out = {};
  for (const name of readdirSync(join(root, READER_DIR)).filter((n) => n.endsWith(".ts")).sort()) {
    const rel = `${READER_DIR}/${name}`;
    for (const m of read(root, rel).matchAll(/^export const \w+: Reader = \{\s*id: "([\w-]+)"/gm)) out[m[1]] = rel;
  }
  return out;
}

export function fingerprintOf(root, module) {
  const inputs = inputsOf(root, module);
  let joined = inputs.map((rel) => `${rel}\0${read(root, rel)}\0`).join("");
  if (inputs.includes("core/pdf.ts")) {
    let unpdf = "none";
    try { unpdf = String(JSON.parse(readFileSync(join(root, "node_modules", "unpdf", "package.json"), "utf8")).version); } catch {  }
    joined += `unpdf ${unpdf}`;
  }
  return `r${createHash("sha256").update(joined).digest("hex").slice(0, 16)}`;
}

/** @param {(id: string, e: Error) => void} [skipped] */
export function fingerprintsAt(root, skipped = () => {}) {
  if (!existsSync(join(root, READER_DIR))) return {};
  const out = {};
  for (const [id, module] of Object.entries(readerModules(root))) {
    try { out[id] = fingerprintOf(root, module); } catch (e) { skipped(id, e); }
  }
  return out;
}
