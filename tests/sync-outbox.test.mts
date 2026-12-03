import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "ms-outbox-"));
const configFile = join(root, "config.json");
writeFileSync(configFile, "{}");
process.env.MEMHOLE_CONFIG = configFile;
process.env.MEMHOLE_DB = join(root, "index.db");
const { makeBackend } = await import("../core/backend.ts");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const be = makeBackend();
const row = (hash: string, source: string, agent = "claude", tool: string | null = null) =>
  ({ source, project: "p", session_id: "s", role: "user", ts: "2026-10-27T10:00:00.000Z", path: `/x/${hash}`, text: `text of ${hash}`, hash, kind: source === "tool" ? "tool" : "conversation", agent, tool, key: `k-${hash}` });
const write = (rows: ReturnType<typeof row>[], machine: string | null = null) => be.writeRows(rows, rows.map(() => []), [], { queue: machine === null, machine });
const queued = () => be.outboxPending(1000).filter((o) => o.op === "put").map((o) => o.hash).sort().join();

write([row("t1", "transcript")]);
ok(queued() === "" && be.syncMeta("sync_machine") === null, "with no sync account nothing is queued");
be.setSyncMeta("sync_machine", "mA");
write([
  row("t2", "transcript"), row("n1", "memory"), row("f1", "memory", "notes"), row("p1", "document", "notes"),
  row("b1", "tool", "claude", "Bash"), row("m1", "tool", "claude", "mcp__mem__memory_private"), row("h1", "history"),
]);
ok(queued() === "h1,m1,n1,t2", "by default a turn, a prompt, a Claude note and a private marker queue; notes folders, PDFs and tool output do not");
process.env.MEMHOLE_SYNC_NOTES = "on";
process.env.MEMHOLE_SYNC_TOOLS = "on";
write([row("f2", "memory", "notes"), row("p2", "document", "notes"), row("b2", "tool", "claude", "Bash")]);
ok(queued() === "f2,h1,m1,n1,p2,t2", "syncNotes adds notes folders and PDFs; syncTools alone adds nothing");
writeFileSync(configFile, JSON.stringify({ index: { redactSecrets: true } }));
write([row("b3", "tool", "claude", "Read")]);
ok(queued().split(",").includes("b3"), "syncTools adds tool output once redactSecrets is on");
delete process.env.MEMHOLE_SYNC_NOTES; delete process.env.MEMORY_SYNC_NOTES;
delete process.env.MEMHOLE_SYNC_TOOLS; delete process.env.MEMORY_SYNC_TOOLS;

write([row("x1", "transcript")], "mB");
ok(!queued().split(",").includes("x1"), "a row pulled from another machine queues nothing");
const id = (hash: string) => (be as any).db.prepare("SELECT id FROM docs WHERE hash = ? AND machine IS NULL").pluck().get(hash) as number;
be.purgeDocs([id("n1")], "replace");
be.purgeDocs([id("t2")], "rm");
(be as any).db.prepare("INSERT INTO sync_out(opid, op, body) VALUES ('u-1', 'rule', '{}')").run();
const order = be.outboxPending(1000).map((o) => (o.op === "put" ? `put:${o.hash}` : o.op === "del" ? `del:${o.hash}` : "rule"));
ok(order[0] === "rule" && order[1] === "put:m1" && order[2] === "del:n1" && order[3] === "del:t2" && order.slice(4).every((o) => o.startsWith("put:")),
  `a push sends rules, then private markers, then deletes, then rows (${order.slice(0, 5).join(" ")})`);

const pending = be.outboxPending(1000);
be.outboxAccepted(pending.filter((o) => o.op !== "put" || o.hash === "h1").map((o) => o.seq));
const left = be.outboxPending(1000);
ok(left.every((o) => o.op === "put") && !left.some((o) => o.hash === "h1"), "accepted records leave the waiting list");
const kept = (be as any).db.prepare("SELECT op FROM sync_out WHERE sent = 1 ORDER BY seq").pluck().all().join();
ok(kept === "del,del,rule", "accepted rules and deletes are kept, marked sent, for a server reset; an accepted put is gone");

write([row("t3", "transcript")]);
write([row("t3", "transcript")], "mB");
const own = be.ownRows(["t3", "x1", "h1"]);
ok(own.map((r) => r.hash).sort().join() === "h1,t3,x1" && own.find((r) => r.hash === "t3")?.key === "k-t3",
  "put records are built once per hash, with their key, from own rows and from turns any machine sent");
const offers = be.ownOffers({ notes: false, tools: false });
ok(offers.some((o) => o.hash === "n1") === false && offers.find((o) => o.hash === "t3")?.mirror === false && !offers.some((o) => o.hash === "x1" || o.hash === "f1"),
  "a re-offer lists this machine's own rows that sync, each marked chat or note");
ok(offers.filter((o) => o.mirror).length === 0 && be.ownOffers({ notes: true, tools: false }).some((o) => o.hash === "f1" && o.mirror),
  "notes count as notes, and notes folders join the offer only with syncNotes");
const before = be.outboxPending(1000).length;
be.queuePuts(["t3", "t3", "h1"]);
ok(be.outboxPending(1000).length === before + 1, "a re-offer queues each missing row once, beside the puts already waiting");
be.setSyncMeta("sync_cursor", "42");
be.setSyncMeta("sync_cursor", "43");
ok(be.syncMeta("sync_cursor") === "43", "a sync value is kept and replaced");
be.setSyncMeta("sync_cursor", null);
ok(be.syncMeta("sync_cursor") === null, "and removed");

const puts = (hash: string) => (be as any).db.prepare("SELECT COUNT(*) FROM sync_out WHERE op = 'put' AND hash = ?").pluck().get(hash);
write([row("q1", "transcript")]);
be.purgeDocs([(be as any).db.prepare("SELECT id FROM docs WHERE hash = 'q1'").pluck().get()], "local");
write([row("q1", "transcript")]);
be.queuePuts(["q1", "q1"]);
ok(puts("q1") === 1, "a hash waits as one put, however often it is stored or offered");
be.close();

const old = new (await import("better-sqlite3")).default(join(root, "index.db"));
old.exec("DROP INDEX sync_out_put; INSERT INTO sync_out(op, hash) VALUES ('put', 'q1'), ('put', 'q1');");
old.close();
const again = makeBackend();
const kept1 = (again as any).db.prepare("SELECT COUNT(*) FROM sync_out WHERE op = 'put' AND hash = 'q1'").pluck().get();
const indexed = (again as any).db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sync_out_put'").get() !== undefined;
ok(kept1 === 1 && indexed, "an older outbox is opened with one put per hash and the index in place");
again.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
