import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Accounts, NameTaken } from "./accounts.ts";
import { Vault } from "./vault.ts";
import { MAX_LIST, WIRE_VERSIONS, parseRecord, type SyncRecord } from "../integrations/sync/wire.ts";

export type ServerOptions = {
  data: string;
  rmPerDay?: number;
  perMinute?: number;
  log?: (line: string) => void;
};

const MAX_BODY = 16 * 1024 * 1024;
const MAX_UNPACKED = 32 * 1024 * 1024;
const LOGIN_BODY = 16 * 1024;
const PAGE_CHARS = 8 * 1024 * 1024;
const KEEP_ALIVE = 130_000;
const OPS = new Set(["put", "del", "rule", "retire"]);

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const VAULT = /^\/v1\/vaults\/([0-9a-f-]{36})\/(status|offer|push|pull|fetch)$/;
const RETIRE = /^\/v1\/vaults\/([0-9a-f-]{36})\/retire\/([0-9a-f-]{36})$/;

export function syncServer(opts: ServerOptions): { server: Server; close: () => void } {
  mkdirSync(join(opts.data, "vaults"), { recursive: true });
  const accounts = new Accounts(join(opts.data, "accounts.db"));
  const vaults = new Map<string, Vault>();
  const vaultOf = (id: string) => vaults.get(id) ?? vaults.set(id, new Vault(join(opts.data, "vaults", `${id}.db`))).get(id)!;
  let minuteOf = 0;
  const counts = new Map<string, number>();

  const limit = (token: string) => {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minuteOf) { minuteOf = now; counts.clear(); }
    const n = (counts.get(token) ?? 0) + 1;
    counts.set(token, n);
    if (n > (opts.perMinute ?? 600)) throw new HttpError(429, "too many requests from this token; wait a minute");
  };

  const bearer = (req: IncomingMessage): string => {
    const t = /^Bearer (\S{1,200})$/.exec(req.headers.authorization ?? "")?.[1];
    if (!t) throw new HttpError(401, "missing token; run memhole sync login");
    limit(t);
    return t;
  };

  async function readBody(req: IncomingMessage, max = MAX_BODY, maxUnpacked = MAX_UNPACKED): Promise<Record<string, unknown>> {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req as AsyncIterable<Buffer>) {
      size += part.length;
      if (size > max * 4) { req.destroy(); break; }
      if (size <= max) parts.push(part);
    }
    if (size > max) throw new HttpError(413, "request too large");
    let buf = Buffer.concat(parts);
    if (req.headers["content-encoding"] === "gzip") {
      try { buf = gunzipSync(buf, { maxOutputLength: maxUnpacked }); }
      catch (e) { throw (e as NodeJS.ErrnoException | null)?.code === "ERR_BUFFER_TOO_LARGE" ? new HttpError(413, "request too large once unpacked") : new HttpError(400, "body is not valid gzip"); }
    }
    let body: unknown;
    try { body = buf.length ? JSON.parse(buf.toString("utf8")) : {}; } catch { throw new HttpError(400, "body is not JSON"); }
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "body must be a JSON object");
    return body as Record<string, unknown>;
  }

  const list = (x: unknown, name: string): unknown[] => {
    if (!Array.isArray(x) || x.length > MAX_LIST) throw new HttpError(400, `${name} must be a list of at most ${MAX_LIST}`);
    return x;
  };

  function send(req: IncomingMessage, res: ServerResponse, status: number, obj: unknown) {
    let out = Buffer.from(JSON.stringify(obj));
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (!req.complete) headers.connection = "close";
    if (out.length > 1024 && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""))) { out = gzipSync(out); headers["content-encoding"] = "gzip"; }
    res.writeHead(status, headers).end(out);
  }

  async function route(req: IncomingMessage, path: string, query: URLSearchParams): Promise<[number, unknown]> {
    if (req.method === "GET" && path === "/health") return [200, { ok: true }];
    if (req.method === "POST" && path === "/v1/login") {
      const token = bearer(req);
      if (!accounts.person(token)) throw new HttpError(401, "unknown account token");
      const { name, machine, replace } = await readBody(req, LOGIN_BODY, LOGIN_BODY);
      if (typeof name !== "string" || !/^[\w .-]{1,64}$/.test(name)) throw new HttpError(400, "name must be 1 to 64 letters, digits, spaces, dots or dashes");
      if ((machine !== undefined && typeof machine !== "string") || (replace !== undefined && typeof replace !== "boolean")) throw new HttpError(400, "machine must be a string and replace a boolean");
      let login;
      try {
        login = accounts.login(token, name, (machine as string | undefined) ?? null, replace === true);
      } catch (e) {
        if (e instanceof NameTaken) throw new HttpError(409, e.message);
        throw e;
      }
      if (!login) throw new HttpError(401, "unknown account token");
      return [200, { ...login, versions: WIRE_VERSIONS }];
    }

    const retire = RETIRE.exec(path);
    if (retire && req.method === "POST") {
      const [, vaultId, target] = retire;
      const person = accounts.person(bearer(req));
      if (!person) throw new HttpError(401, "retiring a machine takes the account token");
      if (!accounts.isMember(person, vaultId)) throw new HttpError(403, "not a member of this vault");
      if (!accounts.retire(person, target)) throw new HttpError(404, "no such machine");
      return [200, { seq: vaultOf(vaultId).retire(person, "account", target) }];
    }

    const m = VAULT.exec(path);
    if (!m) throw new HttpError(404, "no such route");
    const [, vaultId, action] = m;
    const token = bearer(req);
    const auth = accounts.machine(token, false);
    if (!auth.ok) throw new HttpError(401, auth.reason);
    const { machine } = auth;
    if (!accounts.isMember(machine.person, vaultId)) throw new HttpError(403, "not a member of this vault");
    const vault = vaultOf(vaultId);
    const stamp = () => ({ log_id: vault.logId(), highest: vault.highestSeq() });

    if (action === "status" && req.method === "GET") {
      return [200, { ...stamp(), versions: WIRE_VERSIONS, machine: machine.id, machines: accounts.machines(machine.person), now: Date.now() }];
    }
    if (action === "pull" && req.method === "GET") {
      const after = Number(query.get("after") ?? 0);
      if (!Number.isInteger(after) || after < 0) throw new HttpError(400, "after must be a whole number");
      const ops = query.get("ops")?.split(",").filter(Boolean);
      if (ops && (ops.length > OPS.size || !ops.every((o) => OPS.has(o)))) throw new HttpError(400, "ops must name put, del, rule or retire");
      return [200, { ...vault.pull(after, machine.id, PAGE_CHARS, ops), ...stamp() }];
    }
    if (req.method !== "POST" || action === "status" || action === "pull") throw new HttpError(404, "no such route");
    const body = await readBody(req);
    if (!accounts.machine(token, false).ok) throw new HttpError(401, "this machine was retired or stopped while it sent");
    if (action === "offer") {
      const offers = list(body.offers, "offers").map((x) => {
        const o = x as { hash?: unknown; mirror?: unknown } | null;
        if (typeof o?.hash !== "string" || o.hash.length > 64 || typeof o.mirror !== "boolean") throw new HttpError(400, "each offer is { hash, mirror }");
        return { hash: o!.hash as string, mirror: o!.mirror as boolean };
      });
      return [200, { missing: vault.missing(machine.id, offers) }];
    }
    if (action === "fetch") {
      const seqs = list(body.seqs, "seqs");
      if (!seqs.every((s) => Number.isInteger(s))) throw new HttpError(400, "seqs must be whole numbers");
      return [200, vault.fetch(seqs as number[], PAGE_CHARS)];
    }
    const records: SyncRecord[] = list(body.records, "records").map((r, i) => {
      try { return parseRecord(r); } catch (e) { throw new HttpError(400, `record ${i}: ${(e as Error).message}`); }
    });
    const account = req.headers["x-account-token"];
    const lifted = typeof account === "string" && accounts.person(account) === machine.person;
    const results = vault.apply(machine.person, machine.id, records, lifted ? Number.MAX_SAFE_INTEGER : opts.rmPerDay ?? 200);
    const turned = accounts.machine(token, true);
    return [200, { results, token: turned.ok ? turned.next : undefined, ...stamp() }];
  }

  const server = createServer((req, res) => {
    const t0 = Date.now();
    let path = "?";
    const answer = async (): Promise<number> => {
      let url: URL;
      try { url = new URL(req.url ?? "/", "http://server"); } catch { throw new HttpError(400, "not a valid path"); }
      path = url.pathname;
      const [status, obj] = await route(req, url.pathname, url.searchParams);
      send(req, res, status, obj);
      return status;
    };
    answer()
      .catch((e) => {
        const status = e instanceof HttpError ? e.status : 500;
        if (status === 500) opts.log?.(`server error: ${(e as Error).message}`);
        if (!res.headersSent) send(req, res, status, { error: status === 500 ? "server error" : (e as Error).message });
        else res.destroy();
        return status;
      })
      .then((status) => { if (path !== "/health") opts.log?.(`${req.method} ${path} ${status} ${Date.now() - t0} ms`); })
      .catch(() => res.destroy());
  });
  server.keepAliveTimeout = KEEP_ALIVE;
  const close = () => {
    server.close();
    for (const v of vaults.values()) v.close();
    accounts.close();
  };
  return { server, close };
}
