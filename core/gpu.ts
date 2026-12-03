import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { spawnSync } from "node:child_process";
import { getConfig } from "./config.ts";
import { EMBED } from "./models.ts";
import { renameRetrying } from "./rename.mjs";

export const LLAMA_BUILD = "b10970";

export const LLAMA_ASSETS: Record<string, { file: string; sha256: string; bin: string }> = {
  "darwin-arm64": { file: `llama-${LLAMA_BUILD}-bin-macos-arm64.tar.gz`, sha256: "7fa278a70b90afae3c3e5dd33553d4d11ebfde62725a03ff2fe6f0d3d1e29b59", bin: `llama-${LLAMA_BUILD}/llama-server` },
  "linux-x64": { file: `llama-${LLAMA_BUILD}-bin-ubuntu-vulkan-x64.tar.gz`, sha256: "9aa837494b0bae4635c2f4ccc71c829d1fa07cc4b64241d1c890413af4ceaeb2", bin: `llama-${LLAMA_BUILD}/llama-server` },
  "linux-arm64": { file: `llama-${LLAMA_BUILD}-bin-ubuntu-vulkan-arm64.tar.gz`, sha256: "a8f9166c424177ca10106af50508c7440f49b87eb82ccaac101018f5eaa801b0", bin: `llama-${LLAMA_BUILD}/llama-server` },
  "win32-x64": { file: `llama-${LLAMA_BUILD}-bin-win-vulkan-x64.zip`, sha256: "f17091a433feb686d9e17378a8a2fc53a1437d64c1bf302ab6fb3072b4afcf0d", bin: "llama-server.exe" },
};

export async function download(url: string, dest: string, sha256: string, log: (s: string) => void): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`download failed: ${res.status} ${url}`);
  const size = Number(res.headers.get("content-length") ?? 0);
  log(`downloading ${url.split("/").pop()}${size ? ` (${Math.round(size / 1048576)} MB)` : ""}\n`);
  mkdirSync(dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  const hash = createHash("sha256");
  const tap = new Transform({ transform(chunk, _enc, done) { hash.update(chunk); done(null, chunk); } });
  await pipeline(Readable.fromWeb(res.body as never), tap, createWriteStream(part));
  const got = hash.digest("hex");
  if (got !== sha256) {
    rmSync(part, { force: true });
    throw new Error(`sha256 mismatch for ${url}: expected ${sha256}, got ${got}`);
  }
  renameRetrying(part, dest);
}

export function parseDevices(stdout: string): string[] {
  const after = stdout.split(/Available devices:\r?\n/)[1] ?? "";
  return [...after.matchAll(/^\s+([^\s:(]+):/gm)].map((m) => m[1]).filter((name) => !/^(BLAS|RPC)/.test(name));
}

const tar = () => (process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar");

export async function ensureGpuRuntime(log: (s: string) => void): Promise<string | null> {
  const cfg = getConfig();
  let bin = cfg.llamaServerBin;
  if (!bin) {
    const asset = LLAMA_ASSETS[`${process.platform}-${process.arch}`];
    if (!asset) {
      log(`no pinned llama.cpp build for ${process.platform}-${process.arch}; indexing on CPU\n`);
      return null;
    }
    const dir = join(cfg.home, "llama.cpp", LLAMA_BUILD);
    bin = join(dir, asset.bin);
    if (!existsSync(bin)) {
      const archive = join(dir, asset.file);
      await download(`https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_BUILD}/${asset.file}`, archive, asset.sha256, log);
      const r = spawnSync(tar(), ["-xf", archive, "-C", dir], { windowsHide: true });
      rmSync(archive, { force: true });
      if (r.status !== 0 || !existsSync(bin)) throw new Error(`could not unpack ${asset.file}: ${r.stderr?.toString().trim() || `exit ${r.status}`}`);
    }
    const r = spawnSync(bin, ["--list-devices"], { encoding: "utf8", timeout: 60_000, windowsHide: true });
    const devices = parseDevices(r.stdout ?? "");
    if (!devices.length) {
      log(`llama.cpp found no GPU on this machine; indexing on CPU\n`);
      return null;
    }
    log(`GPU for indexing: ${devices.join(", ")}\n`);
  }
  if (!existsSync(cfg.embedModelPath)) {
    const g = EMBED.gguf;
    if (!g) {
      log(`${cfg.embedModelPath} is missing and ${EMBED.id} has no pinned GGUF download; indexing on CPU\n`);
      return null;
    }
    await download(`https://huggingface.co/${g.repo}/resolve/${g.revision}/${EMBED.ggufFile}`, cfg.embedModelPath, g.sha256, log);
  }
  return bin;
}
