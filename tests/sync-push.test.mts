import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const root = mkdtempSync(join(tmpdir(), "ms-push-"));
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "index.db");
const { makeBackend } = await import("../core/backend.ts");
const { addUser, serve } = await import("../server/main.ts");
const { SyncClient, SyncError, serverOrigin, tokenFile } = await import("../integrations/sync/client.ts");
const { pushOutbox, reoffer } = await import("../integrations/sync/push.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const srv = await serve({ data: join(root, "srv"), port: 0, rmPerDay: 1 });
const { accountToken } = addUser(join(root, "srv"), "alice");
const laptop = await SyncClient.login(srv.url, accountToken, "laptop");
const desktop = await SyncClient.login(srv.url, accountToken, "desktop");
const tokens = tokenFile(join(root, "sync.token"));
tokens.write(laptop.token);
const client = new SyncClient(srv.url, tokens);
tokenFile(join(root, "desktop.token")).write(desktop.token);
const other = new SyncClient(srv.url, tokenFile(join(root, "desktop.token")));
const vault = laptop.vault;
const soon = () => Date.now() + 30_000;

const calls: string[] = [];
const realOffer = client.offer.bind(client), realPush = client.push.bind(client);
client.offer = async (v, offers) => { calls.push(...offers.map((o) => `offer:${o.hash}`)); return realOffer(v, offers); };
client.push = async (v, recs, acct) => { calls.push(...recs.map((r) => `${r.op}:${"hash" in r ? r.hash : ""}`)); return realPush(v, recs, acct); };

const be = makeBackend();
be.setSyncMeta("sync_machine", laptop.machine);
const row = (hash: string, source = "transcript", tool: string | null = null, text = `text of ${hash}`) =>
  ({ source, project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/x/${hash}`, text, hash, kind: source === "tool" ? "tool" : "conversation", agent: "claude", tool, key: `k-${hash}` });
const write = (...rows: ReturnType<typeof row>[]) => be.writeRows(rows, rows.map(() => []), [], { queue: true });
const idOf = (hash: string) => (be as any).db.prepare("SELECT id FROM docs WHERE hash = ?").pluck().get(hash) as number;
const pulledOps = async () => (await other.pull(vault, 0)).entries.map((e) => (e.op === "put" ? `put:${e.hash}` : e.op === "del" ? `del:${e.hash}` : e.op));
const onServer = async (hash: string, mirror = false) => (await realOffer(vault, [{ hash, mirror }])).length === 0;

write(row("t1"), row("t2", "transcript", null, "x".repeat(3000)), row("n1", "memory"), row("b1", "tool", "Bash"), row("m1", "tool", "mcp__mem__memory_private"));
be.purgeDocs([idOf("t2")], "rm");
const rule = { v: 1, op: "rule", opid: "u-1", list: "hidden", action: "add", value: "zz", hlc: [1, 0] };
(be as any).db.prepare("INSERT INTO sync_out(opid, op, body) VALUES ('u-1', 'rule', ?)").run(JSON.stringify(rule));
const first = await pushOutbox(be, client, vault, soon());
ok(first.done && first.sent === 5 && be.outboxPending(100).length === 0, `the outbox empties: a rule, a marker, a delete and two rows (${first.sent} sent)`);
ok((await pulledOps()).join(" ") === "rule put:m1 del:t2 put:t1 put:n1", "the server logs them in the order sent: rule, marker, delete, rows; tool output stays home");
ok(tokens.read() !== laptop.token, "the push saved the token the server turned over");
calls.length = 0;
ok((await pushOutbox(be, client, vault, soon())).sent === 0 && calls.length === 0, "a push with an empty outbox makes no call");

be.queuePuts(["t1"]);
await pushOutbox(be, client, vault, soon());
ok(calls.includes("offer:t1") && !calls.includes("put:t1") && be.outboxPending(100).length === 0, "a row the server already holds is offered, never uploaded, and cleared");
write(row("t3", "transcript", null, "y".repeat(3000)));
be.purgeDocs([idOf("t3")], "local");
await pushOutbox(be, client, vault, soon());
ok(!(await onServer("t3")) && be.outboxPending(100).length === 0, "a row deleted before it was sent is dropped from the outbox");

write(row("hA", "memory"));
await pushOutbox(be, client, vault, soon());
be.purgeDocs([idOf("hA")], "replace");
write(row("hB", "memory"));
be.purgeDocs([idOf("hB")], "replace");
write(row("hA", "memory"));
await pushOutbox(be, client, vault, soon());
ok(await onServer("hA", true), "a note edited back to its old text before a push is on the server afterwards");

write(row("t4"));
await pushOutbox(be, client, vault, soon());
be.purgeDocs([idOf("t4")], "rm");
write(row("t5"));
const capped = await pushOutbox(be, client, vault, soon());
ok(Object.values(capped.refused).reduce((a, b) => a + b, 0) === 1 && (await onServer("t5")), "a delete past the daily limit is refused and the row behind it still goes");
ok(be.outboxPending(100).map((o) => `${o.op}:${o.hash}`).join() === "del:t4", "the refused delete waits in the outbox for the next sweep");

write(row("big", "transcript", null, "z".repeat(4 * 1024 * 1024 + 1)), row("t6"));
const big = await pushOutbox(be, client, vault, soon());
ok(Object.keys(big.dropped).some((w) => /row\.text/.test(w)) && (await onServer("t6")) && !be.outboxPending(100).some((o) => o.hash === "big"),
  "a turn too long to send leaves the outbox and holds up nothing behind it");

writeFileSync(join(root, "config.json"), JSON.stringify({ index: { redactSecrets: true } }));
process.env.MEMHOLE_SYNC_TOOLS = "on";
write(row("b9", "tool", "Bash"));
delete process.env.MEMHOLE_SYNC_TOOLS; delete process.env.MEMORY_SYNC_TOOLS;
calls.length = 0;
await pushOutbox(be, client, vault, soon());
ok(!calls.includes("put:b9") && !be.outboxPending(100).some((o) => o.hash === "b9"), "a row queued under syncTools stays home once the setting is off");

be.writeRows([row("t7")], [[]], []);
ok(be.outboxPending(100).every((o) => o.hash !== "t7"), "a row stored without queueing, as an older mem would, is not in the outbox");
ok(await reoffer(be, client, vault, soon()), "the re-offer finishes before its deadline");
await pushOutbox(be, client, vault, soon());
ok(await onServer("t7"), "the re-offer finds that row missing on the server, and the next push sends it");
write(row("t8"));
calls.length = 0;
const late = await pushOutbox(be, client, vault, Date.now() - 1);
ok(!late.done && calls.length === 0 && be.outboxPending(100).some((o) => o.hash === "t8"), "a push past its deadline sends nothing and keeps the outbox");

const fake = createServer((req, res) => {
  req.resume();
  if (req.url?.includes("/status")) res.writeHead(302, { location: "http://example.com/steal" }).end();
  else res.writeHead(200, { "content-type": "text/html" }).end("<html>please sign in</html>");
});
await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
const fakeClient = new SyncClient(`http://127.0.0.1:${(fake.address() as AddressInfo).port}`, { read: () => "msm_x", write: () => {} });
const waiting = be.outboxPending(100).length;
let notJson: unknown;
try { await pushOutbox(be, fakeClient, vault, soon()); } catch (e) { notJson = e; }
ok(notJson instanceof SyncError && be.outboxPending(100).length === waiting, "an answer that is not the server's JSON stops the push and clears nothing");
let redirected: unknown;
try { await fakeClient.status(vault); } catch (e) { redirected = e; }
ok(redirected instanceof SyncError, "a redirect is refused, so no token follows it to another address");
fake.close();

let noToken: unknown;
const empty = new SyncClient(srv.url, tokenFile(join(root, "missing.token")));
await empty.status(vault).catch((e) => { noToken = e; });
ok(noToken instanceof SyncError && noToken.status === 401, "a machine with no token file gets a 401 error, not a crash");
const refuses = (addr: string) => { try { serverOrigin(addr); return false; } catch { return true; } };
ok(refuses("http://sync.example.com") && refuses("not an address") && !refuses("http://127.0.0.1:8787") && serverOrigin("https://sync.example.com/x") === "https://sync.example.com",
  "plain http goes only to this machine; anything else must be https");

be.close();
srv.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
