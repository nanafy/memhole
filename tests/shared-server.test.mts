import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import Database from "better-sqlite3";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-shared-"));
const projects = join(root, "projects");
const lifeDir = join(root, "life");
process.env.MEMHOLE_HOME = join(root, "home");
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
process.env.MEMHOLE_DB = join(root, "index.db");
process.env.MEMSEARCH_IDLE_MS = "4000";
writeFileSync(process.env.MEMHOLE_CONFIG, JSON.stringify({ private: { folders: [lifeDir] } }));
(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

const { runIngest } = await import("../core/ingest.ts");
const { projectKey } = await import("../core/harnesses.ts");
const { getConfig } = await import("../core/config.ts");
const { callShared, endpoint, tokenPath } = await import("../core/shared-client.ts");

const turn = (sid: string, n: number, text: string) =>
  JSON.stringify({ type: "user", uuid: `u${n}`, sessionId: sid, timestamp: `2026-08-01T10:${String(n).padStart(2, "0")}:00.000Z`, message: { role: "user", content: text } }) + "\n";
const put = (dir: string, sid: string, text: string, n: number) => {
  mkdirSync(join(projects, projectKey(dir)), { recursive: true });
  writeFileSync(join(projects, projectKey(dir), `${sid}.jsonl`), turn(sid, n, text));
};
put(join(root, "pub"), "P1", "a public note about harbours", 1);
put(lifeDir, "L1", "a private note about the move", 2);
await runIngest({ log: () => {} });

const db = new Database(getConfig().dbPath, { readonly: true });
const idOf = (like: string) => (db.prepare("SELECT id FROM docs WHERE text LIKE ?").get(`%${like}%`) as { id: number }).id;
const pubId = idOf("harbours"), lifeId = idOf("the move");
db.close();

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const call = (tool: string, args: unknown, folder = join(root, "elsewhere"), priv = false) => callShared({ tool, args, private: priv, folder });
const pidOf = () => Number(/pid (\d+)/.exec(readFileSync(join(getConfig().home, "server.log"), "utf8"))?.[1]);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const up = () => new Promise<boolean>((res) => { const s = net.connect(endpoint()); s.once("connect", () => { s.destroy(); res(true); }); s.once("error", () => res(false)); });

try {
  const first = JSON.parse(await call("memory_stats", {}));
  ok(typeof first.total === "number" && first.total >= 2, "a first call starts the server and answers");
  const pid = pidOf();
  await call("memory_stats", {});
  ok(pidOf() === pid && alive(pid), "a second call reaches the same server");

  const zoomText = async (id: number, folder: string, priv = false) => JSON.stringify(JSON.parse(await call("memory_zoom", { id }, folder, priv)));
  ok(/the move/.test(await zoomText(lifeId, join(lifeDir, "sub"))), "a call from a private folder reads the private turn");
  ok(!/the move/.test(await zoomText(lifeId, join(root, "elsewhere"))), "a call from another folder, right after, does not");
  ok(/the move/.test(await zoomText(lifeId, join(root, "elsewhere"), true)), "a call that asks for private mode reads it");
  ok(/harbours/.test(await zoomText(pubId, join(root, "elsewhere"))), "a public turn reads from anywhere");
  const audit = async (folder: string) => JSON.parse(await call("memory_rerank", {
    query: "Any ideas for my move?", ids: [pubId, lifeId], check: { draft: "Try a harbour.", until: "2026-08-02" },
  }, folder));
  ok((await audit(lifeDir)).results.length === 2 && (await audit(join(root, "elsewhere"))).not_found === 1,
    "draft checks on the shared server cannot carry a private source into the next workspace");

  const raw = (req: object) => new Promise<any>((res) => {
    const s = net.connect(endpoint());
    s.once("connect", () => s.write(JSON.stringify(req) + "\n"));
    s.once("data", (d) => { s.destroy(); res(JSON.parse(String(d))); });
  });
  ok((await raw({ op: "call", token: "wrong", tool: "memory_stats" })).reason === "auth", "a wrong token is refused");

  process.kill(pid);
  await sleep(500);
  const again = JSON.parse(await call("memory_stats", {}));
  ok(again.total === first.total && pidOf() !== pid, "a killed server is restarted by the next call");

  const token = readFileSync(tokenPath(), "utf8").trim();
  const stale = await raw({ op: "call", token, version: "0.0.0", tool: "memory_stats", args: {} });
  ok(stale.reason === "stale", "a request from another version is told the server is stale");
  await sleep(1000);
  ok(!(await up()), "and the stale server exits");
  const fresh = JSON.parse(await call("memory_stats", {}));
  ok(fresh.total === first.total, "the next call starts a new one");

  await sleep(6500);
  ok(!(await up()) && !alive(pidOf()), "the server exits after its idle time");
  ok(JSON.parse(await call("memory_stats", {})).total === first.total, "and a later call starts it again");
} finally {
  try { const t = readFileSync(tokenPath(), "utf8").trim(); await new Promise((r) => { const s = net.connect(endpoint()); s.once("connect", () => { s.write(JSON.stringify({ op: "shutdown", token: t }) + "\n"); s.once("data", () => { s.destroy(); r(null); }); }); s.once("close", () => r(null)); s.once("error", r); }); } catch {  }
  await sleep(500);
  rmSync(root, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} check(s) failed` : "\nall shared-server checks passed");
process.exit(failed ? 1 : 0);
