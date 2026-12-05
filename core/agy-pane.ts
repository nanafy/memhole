import Database from "better-sqlite3";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PAGE } from "./agy-pane-page.ts";

export type Run = (args: string[]) => Promise<unknown>;

export const runSelf: Run = (args) => new Promise((resolve, reject) => {
  execFile(process.execPath, [...process.execArgv, process.argv[1], "--json", ...args],
    { env: { ...process.env, MEMHOLE_TRAIL_CHAT: "" }, timeout: 120_000, windowsHide: true, maxBuffer: 64 << 20 },
    (err, stdout, stderr) => {
      let said: any;
      try { said = JSON.parse(stdout); } catch {  }
      if (!err && said !== undefined) return resolve(said);
      reject(new Error(said?.error ?? (stderr.trim() || err?.message || "no answer")));
    });
});

export function agyProject(agyHome: string, chat?: string): string | undefined {
  const file = join(agyHome, "conversation_summaries.db");
  if (!existsSync(file)) return undefined;
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    const row: any = (chat && db.prepare("SELECT workspace_uris w FROM conversation_summaries WHERE conversation_id = ?").get(chat))
      || db.prepare("SELECT workspace_uris w FROM conversation_summaries ORDER BY last_modified_time DESC LIMIT 1").get();
    const uri = row ? JSON.parse(row.w)?.[0] : undefined;
    return typeof uri === "string" && uri.startsWith("file:") ? fileURLToPath(uri) : undefined;
  } catch { return undefined; } finally { db.close(); }
}

const str = (v: unknown, re: RegExp) => (typeof v === "string" && re.test(v) ? v : undefined);
const ACTIONS: Record<string, (b: any, project: string) => string[] | undefined> = {
  list: (_b, p) => ["saved", "--project", p],
  due: (_b, p) => ["repeats", "due", "--now", "--project", p],
  open: (b, p) => (str(b.path, /./) ? ["saved", "open", b.path, "--project", p] : undefined),
  off: (b, p) => (str(b.path, /./) ? ["saved", "disable", b.path, "--project", p] : undefined),
  on: (b, p) => (str(b.path, /./) ? ["saved", "enable", b.path, "--project", p] : undefined),
  remove: (b, p) => (str(b.path, /./) ? ["saved", "remove", b.path, "--yes", "--project", p] : undefined),
  answer: (b) => (str(b.key, /^[0-9a-f]{6,64}$/) && ["save", "open", "no"].includes(b.verb) ? ["repeats", "answer", b.key, b.verb] : undefined),
  undo: (b) => (Number.isInteger(b.id) ? ["repeats", "mark", String(b.id), "clear"] : undefined),
  beam: () => ["repeats", "beam"],
};

export type PaneOptions = { port: number; token?: string; project: string; agent?: "claude" | "antigravity"; run?: Run; preload?: string; host?: string };

export function startPane(o: PaneOptions): Promise<Server> {
  const run = o.run ?? runSelf;
  const preload = o.preload ?? (["preload.js", "../preload.js"].map((f) => join(process.cwd(), f)).find(existsSync));
  const page = PAGE.replace("__MEMHOLE_PANE__", JSON.stringify({ token: o.token ?? "", project: o.project, agent: o.agent === "claude" ? "Claude Code" : "agy" }).replace(/</g, "\\u003c"));
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, type: string, body: string) => { res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" }); res.end(body); };
    if (req.method === "GET" && url.pathname === "/") return send(200, "text/html; charset=utf-8", page);
    if (req.method === "GET" && url.pathname === "/preload.js") return send(200, "application/javascript", preload ? readFileSync(preload, "utf8") : "");
    const act = url.pathname.startsWith("/api/") ? ACTIONS[url.pathname.slice(5)] : undefined;
    if (req.method !== "POST" || !act) return send(404, "text/plain", "Not found");
    if (o.token && req.headers["x-sidecar-token"] !== o.token) return send(401, "application/json", JSON.stringify({ error: "unauthorized" }));
    let body = "";
    req.on("data", (c) => { body += c; if (body.length > 65_536) req.destroy(); });
    req.on("end", () => {
      let b: any = {};
      try { b = body ? JSON.parse(body) : {}; } catch { return send(400, "application/json", JSON.stringify({ error: "bad JSON" })); }
      const args = act(b, o.project);
      if (!args) return send(400, "application/json", JSON.stringify({ error: "bad request" }));
      run(args).then((got) => send(200, "application/json", JSON.stringify(got ?? {})),
        (err) => send(500, "application/json", JSON.stringify({ error: err instanceof Error ? err.message : String(err) })));
    });
  });
  return new Promise((resolve) => server.listen(o.port, o.host ?? "127.0.0.1", () => resolve(server)));
}
