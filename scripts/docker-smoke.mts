import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { SyncClient, tokenFile } from "../integrations/sync/client.ts";
import type { PutRecord } from "../integrations/sync/wire.ts";

const repo = join(import.meta.dirname, "..");
const SERVER = "https://localhost:18443";
const PROJECT = "memhole-smoke";
const STEP = 180_000;

let failed = 0;
const ok = (cond: boolean, msg: string, detail = "") => {
  console.log(`${cond ? "ok  " : "FAIL"}  ${msg}${detail ? `  (${detail})` : ""}`);
  if (!cond) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(test: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) {
    try { if (await test()) return true; } catch {  }
  }
  return false;
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

function machineEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, MEMHOLE_HOME: home, CLAUDE_PROJECTS_DIR: join(home, "projects"), CODEX_HOME: join(home, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(home, "agy"), HERMES_HOME: join(home, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(home, "pi"), OPENCODE_DB: join(home, "opencode.db") };
  delete env.MEMHOLE_DB; delete env.MEMORY_DB;
  delete env.MEMHOLE_CONFIG; delete env.MEMORY_SEARCH_CONFIG;
  delete env.ONNX_CACHE_DIR;
  return env;
}

function memhole(home: string, args: string[], input?: string): any {
  const r = spawnSync(process.execPath, [join(repo, "dist", "memhole.mjs"), ...args, "--json"], { env: machineEnv(home), input, encoding: "utf8", timeout: STEP });
  if (r.status !== 0) throw new Error(`memhole ${args.join(" ")} exited ${r.status}: ${r.stderr}${r.stdout}`);
  return JSON.parse(r.stdout.trim().split("\n").at(-1)!);
}

const put = (text: string): PutRecord => ({
  v: 1, op: "put", hash: sha(text), key: null,
  row: { source: "transcript", project: "smoke", session_id: "s1", role: "user", ts: new Date().toISOString(), path: "/smoke/s1.jsonl", text, kind: "conversation", agent: "claude", tool: null },
});

async function machines(work: string, accountToken: string, phase: string) {
  const a = join(work, "laptop"), b = join(work, "desktop");
  const expectFile = join(work, "expect.json");
  if (phase === "first") {
    ok(await until(async () => (await fetch(`${SERVER}/health`)).ok, 30_000), "the health check answers through Caddy over HTTPS");
    const la = memhole(a, ["sync", "login", SERVER, "--name", "laptop"], accountToken + "\n");
    const lb = memhole(b, ["sync", "login", SERVER, "--name", "desktop"], accountToken + "\n");
    ok(la.vault === lb.vault && la.machine !== lb.machine, "two machines log in to one vault with the token add-user printed");
    const names = memhole(a, ["sync", "status"]).machines?.map((m: { name: string }) => m.name).sort().join(",");
    ok(names === "desktop,laptop", "sync status on one machine lists both", names);

    const small = put("the lighthouse keeper's door code is aubergine-417");
    const big = put(randomBytes(2_100_000).toString("base64"));
    const wire = gzipSync(JSON.stringify({ records: [small, big] })).length;
    const pushed = await new SyncClient(SERVER, tokenFile(join(a, "sync.token"))).push(la.vault, [small, big]);
    ok(pushed.results.every((r) => r.status === "stored"), "the laptop pushes a turn and a 2 MB turn through Caddy", `${(wire / 1e6).toFixed(2)} MB on the wire`);
    writeFileSync(expectFile, JSON.stringify({ vault: la.vault, hashes: [small.hash, big.hash] }));
  }
  const want = JSON.parse(readFileSync(expectFile, "utf8")) as { vault: string; hashes: string[] };
  const pulled = await new SyncClient(SERVER, tokenFile(join(b, "sync.token"))).pull(want.vault, 0);
  const got = new Map(pulled.entries.flatMap((e) => (e.op === "put" && "row" in e ? [[e.hash, sha(e.row.text)] as const] : [])));
  ok(want.hashes.every((h) => got.get(h) === h), phase === "first" ? "the desktop pulls both turns, byte for byte" : "in a new container the desktop pulls both turns again, so the volume kept them");
  if (phase === "again") ok(memhole(a, ["sync", "status"]).machines?.length === 2, "in a new container the laptop's rotated token still works, so the volume kept the accounts");
}

async function main() {
  const version = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).version;
  const image = /image:\s*(\S+)/.exec(readFileSync(join(repo, "deploy", "compose.yaml"), "utf8"))?.[1];
  if (image !== `ghcr.io/nanafy/memhole-server:${version}`) throw new Error(`deploy/compose.yaml runs ${image}, but this release is ${version}; change its tag`);

  const work = mkdtempSync(join(tmpdir(), "ms-docker-"));
  const deploy = join(work, "deploy");
  cpSync(join(repo, "deploy"), deploy, { recursive: true });
  const composeFile = join(deploy, "compose.yaml");
  const compose = readFileSync(composeFile, "utf8");
  const patched = compose.replace('"80:80"', '"18080:80"').replace('"443:443"', '"18443:443"');
  if (patched === compose || !patched.includes('"18080:80"') || !patched.includes('"18443:443"')) {
    throw new Error("deploy/compose.yaml did not declare ports 80:80 and 443:443");
  }
  writeFileSync(composeFile, patched);
  writeFileSync(join(deploy, ".env"), "DOMAIN=localhost\n");
  mkdirSync(join(deploy, "backups"));
  execFileSync("sudo", ["-n", "chown", "1000:1000", join(deploy, "backups")], { timeout: STEP });
  const dc = (...args: string[]) => execFileSync("docker", ["compose", "-p", PROJECT, ...args], { cwd: deploy, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], timeout: STEP });
  const inspect = (id: string, format: string) => execFileSync("docker", ["inspect", "-f", format, id], { encoding: "utf8", timeout: STEP }).trim();
  const healthy = (id: string) => until(() => inspect(id, "{{.State.Health.Status}}") === "healthy", 60_000);
  const runMachines = (token: string, phase: string) =>
    spawnSync(process.execPath, ["--import", "tsx", import.meta.filename, "--machines", work, token, phase],
      { cwd: repo, env: { ...process.env, NODE_EXTRA_CA_CERTS: join(work, "root.crt") }, stdio: "inherit", timeout: 2 * STEP }).status === 0;

  try {
    dc("up", "-d");
    let id = dc("ps", "-q", "mem-sync").trim();
    ok(await healthy(id), "the image's health check reports healthy");
    const user = JSON.parse(dc("exec", "-T", "mem-sync", "memhole", "sync", "add-user", "ci", "--json"));
    ok(typeof user.accountToken === "string" && user.accountToken.length > 20, "add-user through docker compose exec prints an account token");
    let cert = "";
    ok(await until(() => (cert = dc("exec", "-T", "caddy", "cat", "/data/caddy/pki/authorities/local/root.crt")).includes("BEGIN CERTIFICATE"), 30_000), "Caddy makes a certificate for the DOMAIN in .env");
    writeFileSync(join(work, "root.crt"), cert);
    if (!runMachines(user.accountToken, "first")) failed++;

    dc("up", "-d", "--force-recreate", "--renew-anon-volumes", "mem-sync");
    const before = id;
    id = dc("ps", "-q", "mem-sync").trim();
    ok(id !== before && (await healthy(id)), "a new container for the server is healthy");
    if (!runMachines(user.accountToken, "again")) failed++;

    const copy = JSON.parse(dc("exec", "-T", "mem-sync", "memhole", "sync", "serve", "--backup", "/backups/smoke", "--json"));
    ok(copy.files.includes("accounts.db") && existsSync(join(deploy, "backups", "smoke", "accounts.db")), "a backup while it runs lands in ./backups on the host", copy.files.join(", "));

    const t0 = Date.now();
    dc("stop", "mem-sync");
    const took = Date.now() - t0, code = inspect(id, "{{.State.ExitCode}}");
    ok(took < 10_000 && code === "0", "docker stop ends the server by SIGTERM, before Docker's 10 s kill", `${took} ms, exit ${code}`);
    const size = Number(execFileSync("docker", ["image", "inspect", "-f", "{{.Size}}", image], { encoding: "utf8", timeout: STEP }));
    console.log(`image ${image}: ${(size / 1e6).toFixed(0)} MB`);
  } catch (e) {
    ok(false, "the run reached its end", (e as Error).message);
  } finally {
    if (failed) {
      try { console.log(dc("logs", "--no-color")); } catch (e) { console.log(`no logs: ${(e as Error).message}`); }
    }
    try { dc("down", "-v"); } catch (e) { console.log(`docker compose down failed: ${(e as Error).message}`); }
    try { rmSync(work, { recursive: true, force: true }); } catch {  }
  }
}

if (process.argv[2] === "--machines") await machines(process.argv[3], process.argv[4], process.argv[5]);
else await main();
if (process.argv[2] !== "--machines") console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
