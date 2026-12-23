import { spawn } from "node:child_process";
import { existsSync, openSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { getConfig } from "../core/config.ts";
import { embedServerReady, foreignPortLine, probeEmbedServer } from "../core/ingest.ts";
import { EMBED } from "../core/models.ts";
import { recordOwnedServer, stopEmbedServer } from "../core/embed-stop.mjs";
import { configPath } from "../core/user-config.mjs";

const cfg = getConfig();
const NEEDLE = basename(cfg.embedModelPath);
const LOG_CAP = 8 * 1024 * 1024;

const up = () => embedServerReady(cfg.embedUrl);

async function start() {
  const probe = await probeEmbedServer(cfg.embedUrl);
  if (probe.state === "ready") {
    console.log(`[embed-server] already up on ${cfg.embedUrl}`);
    return;
  }
  if (probe.state === "foreign") {
    console.error(`[embed-server] ${foreignPortLine(cfg.embedUrl, probe.answer)}`);
    process.exit(1);
  }
  const bin = cfg.llamaServerBin;
  if (!bin || !existsSync(bin)) {
    console.error(
      `[embed-server] llama-server not found (${bin ?? "unset"}). Set LLAMA_SERVER_BIN, or ` +
        `"llamaServerBin" in ${configPath()}, to an absolute llama-server path.`,
    );
    process.exit(1);
  }
  const args = ["-m", cfg.embedModelPath, "--embeddings", "-ngl", "99", "-c", String(EMBED.ctx),
    "-b", String(EMBED.ctx), "-ub", String(EMBED.ctx), "--cache-ram", "0", "-np", "32", "-kvu", "-lv", "2", "--port", String(cfg.embedPort)];
  if (EMBED.llamaPooling) args.push("--pooling", EMBED.llamaPooling);
  console.log(`[embed-server] starting ${bin} (${EMBED.id}${EMBED.llamaPooling ? `, pooling ${EMBED.llamaPooling}` : ""}) on :${cfg.embedPort}...`);
  const logPath = join(cfg.home, "llama-server.log");
  let out;
  try {
    const stale = existsSync(logPath) && statSync(logPath).size > LOG_CAP;
    out = openSync(logPath, stale ? "w" : "a");
  } catch {
    out = "ignore";
  }
  const child = spawn(bin, args, { detached: true, stdio: ["ignore", out, out], windowsHide: true });
  if (typeof out === "number") console.log(`[embed-server] log: ${logPath}`);
  child.on("error", (e) => {
    console.error(`[embed-server] failed to launch ${bin}: ${e.message}`);
    process.exit(1);
  });
  child.unref();
  if (child.pid) recordOwnedServer(cfg.dbPath, child.pid);
  const spin = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
  const t0 = Date.now();
  let f = 0;
  for (let i = 0; i < 30; i++) {
    for (let j = 0; j < 4; j++) {
      process.stdout.write(
        `\r  ${spin[f++ % spin.length]} warming up the GPU (embedding model)…  ${Math.round((Date.now() - t0) / 1000)}s   `,
      );
      await sleep(250);
    }
    if (await up()) {
      process.stdout.write("\r" + " ".repeat(52) + "\r");
      console.log(`[embed-server] ready on ${cfg.embedUrl}`);
      return;
    }
  }
  process.stdout.write("\n");
  console.error("[embed-server] WARNING: did not become ready in 30s");
}

function stop() {
  stopEmbedServer(NEEDLE);
  console.log(`[embed-server] stop signal sent to llama-server(s) matching "${NEEDLE}"`);
}

const cmd = process.argv[2];
if (cmd === "start") await start();
else if (cmd === "stop") stop();
else if (cmd === "status") console.log((await up()) ? "up" : "down");
else {
  console.error("usage: embed-server.mjs start|stop|status");
  process.exit(1);
}
