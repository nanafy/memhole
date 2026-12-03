import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { Agent, request } from "node:http";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { addUser, backup, resetUser, serve } from "../server/main.ts";
import { Vault } from "../server/vault.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const dir = mkdtempSync(join(tmpdir(), "ms-server-"));
const data = join(dir, "data");
const alice = addUser(data, "alice");
const bob = addUser(data, "bob");
const lines: string[] = [];
const srv = await serve({ data, port: 0, rmPerDay: 2, log: (l) => lines.push(l) });

type Reply = { status: number; json: any };
async function call(method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const res = await fetch(srv.url + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" || body instanceof Uint8Array ? (body as any) : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}
const rawGet = (path: string) => new Promise<number>((resolve, reject) => {
  const u = new URL(srv.url);
  request({ host: u.hostname, port: u.port, path, method: "GET" }, (res) => { res.resume(); resolve(res.statusCode ?? 0); }).on("error", reject).end();
});
const accountsDb = () => new Database(join(data, "accounts.db"), { readonly: true });
const tokenHashOf = (machine: string) => { const db = accountsDb(); try { return db.prepare("SELECT token_hash FROM machines WHERE id = ?").pluck().get(machine); } finally { db.close(); } };
const sha = (t: string) => createHash("sha256").update(t).digest("hex");
const row = (text: string) => ({ source: "transcript", project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: "/a", text, kind: "conversation", agent: "claude", tool: null });
const put = (hash: string) => ({ v: 1, op: "put", hash, key: "k-" + hash, row: row("turn " + hash) });
const rm = (hash: string) => ({ v: 1, op: "del", hash, why: "rm", key: null });

ok((await call("POST", "/v1/login", "msa_wrong", { name: "x".repeat(40_000) })).status === 401, "a wrong account token is refused before its body is read");
ok((await call("POST", "/v1/login", alice.accountToken, { name: "x".repeat(40_000) })).status === 413, "a login body past 16 KB is refused");
const a = (await call("POST", "/v1/login", alice.accountToken, { name: "laptop" })).json;
const b = (await call("POST", "/v1/login", alice.accountToken, { name: "desktop" })).json;
const w = (await call("POST", "/v1/login", bob.accountToken, { name: "bob-pc" })).json;
ok(a.vault === alice.vault && b.vault === alice.vault && a.machine !== b.machine && a.versions?.includes(1), "two machines of one person log in to the same vault");
const V = `/v1/vaults/${alice.vault}`;
let ta: string = a.token, tb: string = b.token;

const st = await call("GET", `${V}/status`, ta);
ok(st.status === 200 && typeof st.json.log_id === "string" && st.json.highest === 0 && st.json.machines.length === 2, "status gives the log_id, the highest number and the person's machines");
ok((await call("GET", `${V}/status`, null)).status === 401, "a call with no token is refused");
const strangers = [
  await call("GET", `${V}/status`, w.token), await call("GET", `${V}/pull?after=0`, w.token),
  await call("POST", `${V}/push`, w.token, { records: [put("w1")] }), await call("POST", `${V}/offer`, w.token, { offers: [] }),
  await call("POST", `${V}/fetch`, w.token, { seqs: [1] }), await call("POST", `${V}/retire/${a.machine}`, bob.accountToken),
];
ok(strangers.every((r) => r.status === 403), `another person cannot read, write, offer, fetch or retire in this vault (${strangers.map((r) => r.status).join()})`);
const madeUp = randomUUID();
ok((await call("GET", `/v1/vaults/${madeUp}/status`, w.token)).status === 403 && !existsSync(join(data, "vaults", `${madeUp}.db`)), "a made-up vault id creates no file");

const p1 = await call("POST", `${V}/push`, ta, { records: [put("t1"), put("t2")] });
ok(p1.status === 200 && p1.json.results.every((r: any) => r.status === "stored") && typeof p1.json.token === "string" && p1.json.token !== ta, "a push stores records and hands back a new token");
const old = ta;
ta = p1.json.token;
ok((await call("GET", `${V}/status`, ta)).status === 200, "the new token works");
const clash = await call("GET", `${V}/status`, old);
ok(clash.status === 401 && /two places/.test(clash.json.error) && (await call("GET", `${V}/status`, ta)).status === 401, "the old token used after the new one stops both");
ok((await call("POST", "/v1/login", alice.accountToken, { name: "laptop" })).status === 409, "a login for a live machine's name, from a caller that does not hold it, is refused");
const re = (await call("POST", "/v1/login", alice.accountToken, { name: "laptop", machine: a.machine })).json;
ok(re.machine === a.machine, "logging in again keeps the machine");
ta = re.token;

const bad = await call("POST", `${V}/push`, ta, { records: [put("t3"), { v: 1, op: "put", hash: "x" }] });
ok(bad.status === 400 && /record 1/.test(bad.json.error) && tokenHashOf(a.machine) === sha(ta), "a push with a bad record is refused whole, names the record, and keeps the token");
ok((await call("POST", `${V}/push`, ta, "null")).status === 400, "a body that is not a JSON object is refused");
const gz = await call("POST", `${V}/push`, ta, gzipSync(JSON.stringify({ records: [put("t3")] })), { "content-encoding": "gzip" });
ok(gz.status === 200 && gz.json.results[0].status === "stored", "a gzip body is read");
ta = gz.json.token;
const bomb = gzipSync(Buffer.alloc(200 * 1024 * 1024, 32));
ok((await call("POST", `${V}/push`, ta, bomb, { "content-encoding": "gzip" })).status === 413, `a small body that unpacks past the limit is refused (${(bomb.length / 1024).toFixed(0)} KB packed)`);
ok((await call("POST", `${V}/push`, ta, Buffer.alloc(17 * 1024 * 1024, 32))).status === 413, "a plain body past 16 MB is refused");

const offer = await call("POST", `${V}/offer`, tb, { offers: [{ hash: "t1", mirror: false }, { hash: "t9", mirror: false }] });
ok(offer.status === 200 && offer.json.missing.join() === "t9", "an offer asks only for what the vault lacks");
const pb = await call("GET", `${V}/pull?after=0`, tb);
ok(pb.status === 200 && pb.json.entries.length === 3 && pb.json.entries.every((e: any) => "row" in e) && pb.json.more === false, "another machine pulls the turns whole");
const pa = await call("GET", `${V}/pull?after=0`, ta);
ok(pa.json.entries.length === 3 && pa.json.entries.every((e: any) => e.header === true), "the sender pulls its own turns as headers");
ok((await call("GET", `${V}/pull?after=0&ops=put,drop`, ta)).status === 400, "a pull for an unknown kind of record is refused");
const f = await call("POST", `${V}/fetch`, ta, { seqs: pa.json.entries.map((e: any) => e.seq) });
ok(f.status === 200 && f.json.entries.length === 3 && f.json.entries[0].row?.text === "turn t1" && f.json.more === false, "the sender can fetch its own bodies by number");

const r1 = await call("POST", `${V}/push`, tb, { records: [rm("t1"), rm("t2"), rm("t3")] });
ok(r1.json.results.map((r: any) => r.status).join() === "stored,stored,refused", "deletes past the daily limit are refused");
tb = r1.json.token;
const r2 = await call("POST", `${V}/push`, tb, { records: [rm("t3")] }, { "x-account-token": alice.accountToken });
ok(r2.json.results[0].status === "stored", "the account token lifts the limit");
tb = r2.json.token;
ok((await call("POST", `${V}/push`, tb, { records: [rm("t4")] }, { "x-account-token": bob.accountToken })).json.results[0].status === "refused",
  "another person's account token does not lift it");

ok((await call("POST", `${V}/retire/${b.machine}`, ta)).status === 401, "a machine token cannot retire a machine");
const ret = await call("POST", `${V}/retire/${b.machine}`, alice.accountToken);
ok(ret.status === 200 && typeof ret.json.seq === "number", "the account token retires a machine");
ok((await call("GET", `${V}/status`, tb)).status === 401, "a retired machine's token is refused");
ok((await call("GET", "/v1/nothing", ta)).status === 404 && (await call("GET", `${V}/status/${randomUUID()}`, ta)).status === 404, "an unknown route is a 404");
ok((await rawGet("//")) === 400 && (await call("GET", `${V}/status`, ta)).status === 200, "a path that is not a valid address gets 400, and the server keeps answering");
ok(lines.some((l) => /^GET \/v1\/vaults\/.+\/status 200 \d+ ms$/.test(l)) && !lines.some((l) => /t1|turn /.test(l)), "the log names each request and never its body");
const health = await call("GET", "/health", null);
ok(health.status === 200 && JSON.stringify(health.json) === '{"ok":true}' && !lines.some((l) => l.includes("/health")), "the health check needs no token, tells nothing about the data and stays out of the log");
const agent = new Agent({ keepAlive: true, maxSockets: 1 });
const reused = () => new Promise<boolean>((resolve, reject) => {
  const u = new URL(srv.url);
  const r = request({ host: u.hostname, port: u.port, path: "/health", agent }, (res) => { res.resume(); res.on("end", () => resolve(r.reusedSocket)); });
  r.on("error", reject).end();
});
await reused();
await new Promise((r) => setTimeout(r, 7_000));
ok(await reused(), "a connection left idle past Node's own 6 s is still open for the next request");
agent.destroy();

const limited = await serve({ data: join(dir, "data2"), port: 0, perMinute: 2 });
const hits: number[] = [];
for (let i = 0; i < 5; i++) hits.push((await fetch(`${limited.url}/v1/vaults/${alice.vault}/status`, { headers: { authorization: "Bearer msm_x" } })).status);
ok(hits.includes(429), `one token's requests past the limit a minute get 429 (${hits.join()})`);
limited.close();

const reset = resetUser(data, "bob")!;
ok((await call("POST", "/v1/login", bob.accountToken, { name: "w2" })).status === 401 && (await call("POST", "/v1/login", reset, { name: "w2" })).status === 200,
  "a reset account token replaces the old one on the running server");

let refusedInside = "";
try { await backup(data, join(data, "copy")); } catch (e) { refusedInside = (e as Error).message; }
ok(/outside/.test(refusedInside), "a backup into the data folder is refused");
const [copies, during] = await Promise.all([backup(data, join(dir, "backup")), call("POST", `${V}/push`, ta, { records: [put("t5")] })]);
ok(copies.includes("accounts.db") && copies.includes(`vaults/${alice.vault}.db`) && during.status === 200, "a backup copies the accounts and every vault while the server takes a push");
const restoredAccounts = new Database(join(dir, "backup", "accounts.db"), { readonly: true });
ok(restoredAccounts.prepare("SELECT COUNT(*) FROM machines WHERE token_hash IS NOT NULL OR prev_hash IS NOT NULL").pluck().get() === 0, "the account copy holds no machine token, so every machine logs in again after a restore");
restoredAccounts.close();
const restored = new Vault(join(dir, "backup", "vaults", `${alice.vault}.db`));
ok(restored.logId() !== st.json.log_id && restored.highestSeq() > 0, "a vault restored from the backup gets a new log_id");
restored.close();

{
  const c = (await call("POST", "/v1/login", alice.accountToken, { name: "slow" })).json;
  const payload = Buffer.from(JSON.stringify({ records: [put("slow1")] }));
  const u = new URL(srv.url);
  const answer = new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = request({ host: u.hostname, port: u.port, path: `${V}/push`, method: "POST", headers: { authorization: `Bearer ${c.token}`, "content-type": "application/json", "content-length": String(payload.length) } }, (res) => {
      let text = "";
      res.on("data", (d) => { text += d; });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
    });
    req.on("error", reject);
    req.write(payload.subarray(0, 10));
    setTimeout(async () => {
      await call("POST", `${V}/retire/${c.machine}`, alice.accountToken);
      req.end(payload.subarray(10));
    }, 150);
  });
  const slow = await answer;
  ok(slow.status === 401 && /retired or stopped while it sent/.test(slow.text), `a machine retired while its push arrives is refused before anything is applied (${slow.status})`);
  const seen = (await call("GET", `${V}/pull?after=0`, ta)).json.entries ?? [];
  ok(!seen.some((e: any) => e.hash === "slow1"), "none of the refused push was applied");
}

srv.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
