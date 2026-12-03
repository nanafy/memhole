import { closeSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { renameRetrying } from "../../core/rename.mjs";
import type { LogEntry, SyncRecord } from "./wire.ts";

export class SyncError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function serverOrigin(address: string): string {
  let u: URL;
  try { u = new URL(address); } catch { throw new Error(`syncServer ${JSON.stringify(address)} is not an address such as https://sync.example.com`); }
  if (u.protocol === "https:" || (u.protocol === "http:" && LOCAL.has(u.hostname))) return u.origin;
  throw new Error(`syncServer ${address} must use https; plain http is allowed only to this machine`);
}

export type TokenStore = { read(): string | null; write(token: string): void };

export function tokenFile(path: string): TokenStore {
  return {
    read: () => {
      try { return readFileSync(path, "utf8").trim() || null; }
      catch (e) { if ((e as NodeJS.ErrnoException | null)?.code === "ENOENT") return null; throw e; }
    },
    write: (token) => {
      const tmp = `${path}.tmp`;
      const fd = openSync(tmp, "w", 0o600);
      try { writeSync(fd, token + "\n"); fsyncSync(fd); } finally { closeSync(fd); }
      renameRetrying(tmp, path);
    },
  };
}

type Push = { results: { status: string; seq?: number; reason?: string }[]; log_id: string; highest: number };
type Pull = { entries: LogEntry[]; more: boolean; log_id: string; highest: number };

export class SyncClient {
  private origin: string;
  deadline = Infinity;

  constructor(server: string, private tokens: TokenStore) {
    this.origin = serverOrigin(server);
  }

  private static async request(origin: string, method: string, path: string, token: string, body: unknown, extra: Record<string, string>, deadline: number): Promise<any> {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, "accept-encoding": "gzip", ...extra };
    let payload: Uint8Array<ArrayBuffer> | undefined;
    if (body !== undefined) {
      const raw = Buffer.from(JSON.stringify(body));
      headers["content-type"] = "application/json";
      const packed = raw.length > 1024 ? gzipSync(raw) : raw;
      if (packed !== raw) headers["content-encoding"] = "gzip";
      payload = new Uint8Array(packed);
    }
    const wait = Math.max(1000, Math.min(60_000, deadline - Date.now()));
    let res: Response;
    try {
      res = await fetch(origin + path, { method, headers, body: payload, redirect: "error", signal: AbortSignal.timeout(wait) });
    } catch (e) {
      const cause = (e as Error).cause as { message?: unknown } | undefined;
      throw new SyncError(0, `could not reach the sync server at ${origin}: ${cause ? String(cause.message ?? cause) : (e as Error).message}`);
    }
    let json: any;
    try { json = await res.json(); } catch { json = undefined; }
    if (!res.ok) throw new SyncError(res.status, json?.error ?? `the sync server answered ${res.status}`);
    if (!json || typeof json !== "object") throw new SyncError(res.status, `the sync server at ${origin} answered ${res.status} with something that is not its JSON`);
    return json;
  }

  private async call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<any> {
    const token = this.tokens.read();
    if (!token) throw new SyncError(401, "this machine has no sync token; run memhole sync login");
    return SyncClient.request(this.origin, method, path, token, body, extra, this.deadline);
  }

  static login(server: string, accountToken: string, name: string, previous: string | null = null, replace = false): Promise<{ machine: string; token: string; vault: string; versions: number[] }> {
    return SyncClient.request(serverOrigin(server), "POST", "/v1/login", accountToken, { name, machine: previous ?? undefined, replace: replace || undefined }, {}, Infinity);
  }

  static retire(server: string, accountToken: string, vault: string, machine: string): Promise<{ seq: number }> {
    return SyncClient.request(serverOrigin(server), "POST", `/v1/vaults/${vault}/retire/${machine}`, accountToken, undefined, {}, Infinity);
  }

  status(vault: string): Promise<{ log_id: string; highest: number; versions: number[]; machine: string; machines: { id: string; name: string; active: boolean }[]; now?: number }> {
    return this.call("GET", `/v1/vaults/${vault}/status`);
  }

  async offer(vault: string, offers: { hash: string; mirror: boolean }[]): Promise<string[]> {
    const res = await this.call("POST", `/v1/vaults/${vault}/offer`, { offers });
    if (!Array.isArray(res.missing)) throw new SyncError(200, "the sync server's offer answer has no list of missing rows");
    return res.missing;
  }

  async push(vault: string, records: SyncRecord[], accountToken?: string): Promise<Push> {
    const res = await this.call("POST", `/v1/vaults/${vault}/push`, { records }, accountToken ? { "x-account-token": accountToken } : {});
    if (typeof res.token === "string") this.tokens.write(res.token);
    if (!Array.isArray(res.results) || res.results.length !== records.length) throw new SyncError(200, "the sync server's push answer does not match the records sent");
    return res;
  }

  pull(vault: string, after: number, ops?: string[]): Promise<Pull> {
    return this.call("GET", `/v1/vaults/${vault}/pull?after=${after}${ops?.length ? `&ops=${ops.join(",")}` : ""}`);
  }

  fetch(vault: string, seqs: number[]): Promise<{ entries: LogEntry[]; more: boolean }> {
    return this.call("POST", `/v1/vaults/${vault}/fetch`, { seqs });
  }
}
