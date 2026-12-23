import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { spawnSync } from "node:child_process";
import { getConfig } from "./config.ts";
import { tryLock } from "./file-lock.mjs";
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
  const part = `${dest}.${process.pid}.${randomUUID()}.part`;
  const hash = createHash("sha256");
  const tap = new Transform({ transform(chunk, _enc, done) { hash.update(chunk); done(null, chunk); } });
  try {
    await pipeline(Readable.fromWeb(res.body as never), tap, createWriteStream(part));
    const got = hash.digest("hex");
    if (got !== sha256) throw new Error(`sha256 mismatch for ${url}: expected ${sha256}, got ${got}`);
    renameRetrying(part, dest);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
}

export function parseDevices(stdout: string): string[] {
  const after = stdout.split(/Available devices:\r?\n/)[1] ?? "";
  return [...after.matchAll(/^\s+([^\s:(]+):/gm)].map((m) => m[1]).filter((name) => !/^(BLAS|RPC)/.test(name));
}

const tar = () => (process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar");

const CACHE_LOCK_WAIT_MS = 300_000;

async function withCacheLock<T>(lockPath: string, fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + CACHE_LOCK_WAIT_MS;
  let release: (() => void) | null = null;
  while (!(release = tryLock(lockPath, 0))) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for GPU cache lock ${lockPath}`);
    await new Promise((r) => setTimeout(r, 200));
  }
  try { return await fn(); } finally { release(); }
}

export async function installRuntimeArchive(
  dir: string, binRel: string, url: string, sha256: string, log: (s: string) => void, lockPath = join(dirname(dir), ".gpu-cache.lock"),
): Promise<string> {
  const bin = join(dir, binRel);
  if (existsSync(bin)) return bin;
  return withCacheLock(lockPath, async () => {
    if (existsSync(bin)) return bin;
    const parent = dirname(dir);
    mkdirSync(parent, { recursive: true });
    const tag = `${process.pid}.${randomUUID()}`;
    const stage = join(parent, `.stage-${tag}`);
    const archive = join(parent, `.archive-${tag}`);
    mkdirSync(stage, { recursive: true });
    try {
      await download(url, archive, sha256, log);
      const r = spawnSync(tar(), ["-xf", archive, "-C", stage], { windowsHide: true });
      if (r.status !== 0 || !existsSync(join(stage, binRel))) {
        throw new Error(`could not unpack ${url.split("/").pop()}: ${r.stderr?.toString().trim() || `exit ${r.status}`}`);
      }
      if (!existsSync(bin)) {
        rmSync(dir, { recursive: true, force: true });
        renameRetrying(stage, dir);
      }
    } finally {
      rmSync(archive, { force: true });
      rmSync(stage, { recursive: true, force: true });
    }
    return bin;
  });
}

export async function ensureGpuRuntime(log: (s: string) => void): Promise<string | null> {
  const cfg = getConfig();
  const lockPath = join(cfg.cacheDir, ".gpu-cache.lock");
  let bin = cfg.llamaServerBin;
  if (!bin) {
    const asset = LLAMA_ASSETS[`${process.platform}-${process.arch}`];
    if (!asset) {
      log(`no pinned llama.cpp build for ${process.platform}-${process.arch}; indexing on CPU\n`);
      return null;
    }
    const dir = join(cfg.cacheDir, "llama.cpp", LLAMA_BUILD);
    bin = await installRuntimeArchive(dir, asset.bin, `https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_BUILD}/${asset.file}`, asset.sha256, log, lockPath);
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
    await withCacheLock(lockPath, async () => {
      if (!existsSync(cfg.embedModelPath)) {
        await download(`https://huggingface.co/${g.repo}/resolve/${g.revision}/${EMBED.ggufFile}`, cfg.embedModelPath, g.sha256, log);
      }
    });
  }
  return bin;
}
