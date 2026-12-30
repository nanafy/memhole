import { rmSync, chmodSync, readFileSync, writeFileSync, realpathSync } from "node:fs";
import { join, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ENTRIES, PLUGIN_PROGRAMS } from "../core/entries.mjs";
import { fingerprintsAt } from "../core/reader-fingerprint.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outdir = join(root, "dist");
const commands = [join(outdir, "memhole.mjs"), join(outdir, "memsearch.mjs")];

let build;
try {
  ({ build } = await import("esbuild"));
} catch {
  console.log("esbuild is not installed; skipping the bundle");
  process.exit(0);
}
const real = (path) => (process.platform === "win32" ? realpathSync.native(path).toLowerCase() : realpathSync.native(path));
if (!real(fileURLToPath(import.meta.resolve("esbuild"))).startsWith(real(join(root, "node_modules")) + sep)) {
  throw new Error(`esbuild resolves from outside ${root}, so the bundle would name packages by a path outside it: run npm ci in this checkout`);
}

let version;
try {
  version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
} catch {  }
if (typeof version !== "string") {
  console.log("no version in package.json; --version will report 'dev'");
  version = undefined;
}

const OPTIONAL_PEERS = ["effect", "sury", "@valibot/to-json-schema", "jose"];
const EXTERNAL = ["better-sqlite3", "sqlite-vec", "@huggingface/transformers", "onnxruntime-node", "usearch", "unpdf", ...OPTIONAL_PEERS];

const fingerprints = fingerprintsAt(root, (id, e) => console.log(`${id} reader gets the version as its mark: ${e.message}`));

rmSync(outdir, { recursive: true, force: true });
const result = await build({
  entryPoints: {
    memhole: join(root, "bin", "memhole.ts"),
    memsearch: join(root, "bin", "memsearch.ts"),
    "onnx-worker": join(root, "core", "onnx-worker.ts"),
    "pdf-child": join(root, "core", "pdf-child.mjs"),
    ...Object.fromEntries(Object.entries({ ...PLUGIN_PROGRAMS, ...ENTRIES }).map(([name, rel]) => [name, join(root, rel)])),
  },
  outdir,
  entryNames: "[name]",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  splitting: true,
  format: "esm",
  platform: "node",
  target: "node20",
  external: EXTERNAL,
  banner: { js: 'import { createRequire as __memholeCreateRequire } from "node:module"; const require = __memholeCreateRequire(import.meta.url);' },
  define: { __MEMHOLE_READER_FINGERPRINTS__: JSON.stringify(JSON.stringify(fingerprints)), ...(version ? { __MEMSEARCH_VERSION__: JSON.stringify(version) } : {}) },
  inject: [join(root, "scripts", "lease-at-start.mjs")],
  legalComments: "none",
  metafile: true,
});

await build({
  entryPoints: ["agy-statusline", "terminal-footer", "pi-addon"].map(name => join(root, "scripts", name + ".mjs")),
  outdir, outExtension: { ".js": ".mjs" }, bundle: true, minify: true, platform: "node", format: "esm", target: "node22",
});
await build({
  entryPoints: [join(root, "scripts", "opencode-footer.mjs")],
  outdir, outExtension: { ".js": ".mjs" }, bundle: true, minify: true, platform: "node", format: "esm", target: "node22",
  external: ["solid-js", "@opentui/solid"],
});

for (const entry of commands) {
  writeFileSync(entry, "#!/usr/bin/env node\n" + readFileSync(entry, "utf8"));
  chmodSync(entry, 0o755);
}

for (const [file, out] of Object.entries(result.metafile.outputs)) {
  console.log(`${file.replace(/\\/g, "/")}  ${(out.bytes / 1024).toFixed(1)} KB`);
}
console.log(`external: ${EXTERNAL.join(", ")}`);
console.log(`reader fingerprints: ${JSON.stringify(fingerprints)}`);
