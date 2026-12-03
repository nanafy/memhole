import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, basename } from "node:path";
import { getConfig } from "../core/config.ts";
import { configPath } from "../core/user-config.mjs";

const cfg = getConfig();
const tsx = join(cfg.repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
const sweep = join(cfg.repoRoot, "scripts", "sweep.mjs");

function precondition(ok, msg) {
  if (!ok) {
    console.error(`SMOKE ABORT (precondition): ${msg}`);
    process.exit(2);
  }
}
precondition(existsSync(tsx), `tsx not found at ${tsx} — run 'npm ci' first`);
precondition(existsSync(sweep), `scripts/sweep.mjs missing at ${sweep}`);
precondition(
  cfg.llamaServerBin && existsSync(cfg.llamaServerBin),
  `LLAMA_SERVER_BIN not set or missing (${cfg.llamaServerBin ?? "unset"}). ` +
    `Set it in ${configPath()} ("llamaServerBin") or the LLAMA_SERVER_BIN env var.`,
);
precondition(existsSync(cfg.embedModelPath), `embed model missing at ${cfg.embedModelPath}`);

console.log(`[smoke] platform  = ${process.platform}`);
console.log(`[smoke] repo      = ${cfg.repoRoot}`);
console.log(`[smoke] llama-bin = ${cfg.llamaServerBin}`);
console.log(`[smoke] embed-url = ${cfg.embedUrl}`);
console.log(`[smoke] running the REAL sweep (scripts/sweep.mjs) — first run may be slow...\n`);

let out = "";
const child = spawn(process.execPath, [tsx, sweep], { cwd: cfg.repoRoot });
child.stdout.on("data", (d) => { const s = d.toString(); out += s; process.stdout.write(s); });
child.stderr.on("data", (d) => { const s = d.toString(); out += s; process.stderr.write(s); });
const code = await new Promise((res) => child.on("close", res));

async function serverStillUp() {
  try {
    const r = await fetch(cfg.embedUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: ["x"], model: "e" }),
      signal: AbortSignal.timeout(1500),
    });
    return r.ok;
  } catch {
    return false;
  }
}
const stillUp = await serverStillUp();

const checks = [
  ["sweep exited 0", code === 0],
  ["embed server came up", /\[embed-server\] (ready|already up)/.test(out)],
  ["ingest completed", /done in .*new rows/.test(out)],
  ["no leftover " + basename(cfg.lockPath), !existsSync(cfg.lockPath)],
  ["embed server self-stopped", !stillUp],
];

console.log("\n=== smoke results ===");
let ok = true;
for (const [name, pass] of checks) {
  console.log(`  ${pass ? "PASS" : "FAIL"}  ${name}`);
  ok = ok && pass;
}
if (!ok && stillUp) {
  console.log("  (note: 'self-stopped' fails if another process keeps a shared embed server up.)");
}
console.log(ok ? "\nSMOKE PASS — the sweep works end-to-end on this machine." : "\nSMOKE FAIL");
process.exit(ok ? 0 : 1);
