import net from "node:net";
import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { getConfig } from "./config.ts";
import { endpoint, serverVersion, tokenPath, type Call, type Reply } from "./shared-client.ts";

const IDLE_MS = Number(process.env.MEMSEARCH_IDLE_MS) || 10 * 60_000;
const MAX_WAITING = 16;
const version = serverVersion();
const token = randomBytes(24).toString("hex");

let connections = 0;
let idle: NodeJS.Timeout | undefined;
let waiting = 0;
let queue: Promise<unknown> = Promise.resolve();
let schema: number | undefined;

const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); };
const armIdle = () => { clearTimeout(idle); if (connections === 0) idle = setTimeout(shutdown, IDLE_MS); };

function schemaMoved(): boolean {
  const { dbPath } = getConfig();
  if (!existsSync(dbPath)) return false;
  const db = new Database(dbPath, { readonly: true });
  try {
    const now = db.pragma("schema_version", { simple: true }) as number;
    schema ??= now;
    return now !== schema;
  } finally { db.close(); }
}

type Request = { op: "shutdown"; token: string } | ({ op: "call"; token: string; version: string } & Call);

async function handle(req: Request): Promise<Reply> {
  if (req.token !== token) return { ok: false, reason: "auth" };
  if (req.op === "shutdown") { setImmediate(shutdown); return { ok: true, text: "bye" }; }
  if (req.version !== version || schemaMoved()) { setImmediate(shutdown); return { ok: false, reason: "stale" }; }
  const { runTool } = await import("./tool-run.ts");
  const run = async (): Promise<Reply> => {
    try { return { ok: true, text: await runTool(req.tool, req.args, { private: req.private, folder: req.folder }, req.chat) }; }
    catch (e) { return { ok: false, reason: "error", message: (e as Error).message }; }
  };
  if (req.tool === "memory_refresh") return run();
  if (waiting >= MAX_WAITING) return { ok: false, reason: "busy" };
  waiting++;
  const turn = queue.then(run);
  queue = turn.finally(() => { waiting--; });
  return turn;
}

const server = net.createServer((sock) => {
  connections++;
  clearTimeout(idle);
  let buf = "";
  sock.on("data", (d) => {
    buf += d;
    for (let nl = buf.indexOf("\n"); nl >= 0; nl = buf.indexOf("\n")) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      handle(JSON.parse(line))
        .catch((e): Reply => ({ ok: false, reason: "error", message: String(e?.message ?? e) }))
        .then((r) => sock.write(JSON.stringify(r) + "\n"));
    }
  });
  sock.on("error", () => {});
  sock.on("close", () => { connections--; armIdle(); });
});

server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(`search server cannot listen: ${e.code} ${e.message}`);
  process.exit(e.code === "EADDRINUSE" ? 3 : 4);
});

server.listen(endpoint(), () => {
  mkdirSync(dirname(tokenPath()), { recursive: true });
  writeFileSync(tokenPath(), token, { mode: 0o600 });
  console.error(`search server ${version} pid ${process.pid} listening on ${endpoint()}`);
  armIdle();
});
