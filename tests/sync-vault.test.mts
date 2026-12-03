import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import Database from "better-sqlite3";
import { Vault, type Outcome } from "../server/vault.ts";
import { parseRecord, type LogEntry, type SyncRecord } from "../integrations/sync/wire.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const dir = mkdtempSync(join(tmpdir(), "ms-vault-"));
const file = join(dir, "vault.db");
const v = new Vault(file);

const row = (source: string, text: string) => ({ source, project: "p", session_id: "s", role: "user", ts: "2026-10-26T10:00:00.000Z", path: "/a", text, kind: "conversation", agent: "claude", tool: null });
const put = (hash: string, source = "transcript", text = "turn " + hash): SyncRecord => ({ v: 1, op: "put", hash, key: "k-" + hash, row: row(source, text) });
const del = (hash: string, why: "replace" | "rm"): SyncRecord => ({ v: 1, op: "del", hash, why, key: null });
const rule = (opid: string, value: string): SyncRecord => ({ v: 1, op: "rule", opid, list: "hidden", action: "add", value, hlc: [1, 0] });
const one = (machine: string, r: SyncRecord, rmPerDay = 200): Outcome => v.apply("p1", machine, [r], rmPerDay)[0];
const status = (o: Outcome) => o.status;
const walSize = () => statSync(`${file}-wal`).size;

ok(status(one("A", put("t1"))) === "stored" && status(one("A", put("t1"))) === "known", "a turn is stored once; the same put again is known");
ok(status(one("B", put("t1"))) === "known", "a turn another machine already sent is kept once");
ok(status(one("A", put("n1", "memory"))) === "stored" && status(one("B", put("n1", "memory"))) === "stored", "a note with one hash on two machines is kept for each");
ok(status(one("A", del("n1", "replace"))) === "stored" && status(one("A", del("n1", "replace"))) === "known", "a replace deletes the sender's note once");
ok(v.missing("B", [{ hash: "n1", mirror: true }]).length === 0 && v.missing("A", [{ hash: "n1", mirror: true }])[0] === "n1", "the replace left machine B's copy of the note");
ok(status(one("A", put("n1", "memory"))) === "stored", "a note edited back to old text is stored again after its replace");
ok(!v.pull(0, "B", 10_000_000).entries.some((e) => e.op === "del" && e.hash === "n1"), "storing a note again drops its own earlier replace from the log");

const secretText = randomBytes(450).toString("base64");
const secretPut = put("s1", "transcript", secretText);
one("A", secretPut);
for (let i = 0; i < 5; i++) one("A", put(`after${i}`));
ok(status(one("B", del("s1", "rm"))) === "stored" && walSize() === 0, "an rm deletes a turn and truncates the WAL");
const gz = gzipSync(JSON.stringify(secretPut));
const disk = readFileSync(file);
let pieces = 0;
for (let i = 0; i + 32 <= gz.length; i += 32) if (disk.includes(gz.subarray(i, i + 32))) pieces++;
ok(pieces === 0, `no piece of the deleted record is left in the file (${pieces} of ${Math.floor(gz.length / 32)})`);
ok(status(one("B", del("s1", "rm"))) === "known", "the same rm again is known");
ok(status(one("C", put("s1", "transcript", secretText))) === "tombed", "a turn removed with rm cannot be sent again, even by a machine that was offline");
ok(v.missing("C", [{ hash: "s1", mirror: false }, { hash: "t9", mirror: false }]).join() === "t9", "the server does not want a tombed turn and asks for one it lacks");

const reader = new Database(file);
reader.prepare("BEGIN").run();
reader.prepare("SELECT COUNT(*) FROM log").get();
const t0 = Date.now();
one("A", put("t2"));
one("B", del("t2", "rm"));
const held = walSize();
reader.prepare("COMMIT").run();
reader.close();
one("A", rule("u-0", "h0"));
ok(Date.now() - t0 < 2000 && held > 0 && walSize() === 0, "a truncate a reader blocked does not wait, and the next write finishes it");

const capped = v.apply("p1", "D", [put("c1"), put("c2"), del("c1", "rm"), del("c2", "rm")], 1);
ok(capped[2].status === "stored" && capped[3].status === "refused", "deletes past the daily limit are refused");
ok(v.rmToday("D") === 1 && v.rmToday("B") === 2, "the daily count is per machine");
ok(status(one("A", rule("u-1", "h1"))) === "stored" && status(one("A", rule("u-1", "h1"))) === "known" && status(one("A", rule("u-2", "h1"))) === "stored",
  "a resent rule is known by its id; the same mark made again is a new rule");
ok(status(one("A", { v: 1, op: "retire", retired: "B" })) === "refused", "a push cannot retire a machine");

const all = v.pull(0, "A", 10_000_000);
const seqs = all.entries.map((e) => e.seq);
ok(seqs.every((s, i) => i === 0 || s > seqs[i - 1]) && !all.more, `a pull returns the log in order (${seqs.length} entries)`);
ok(all.entries.filter((e) => e.op === "put" && e.machine === "A").every((e) => "header" in e), "the caller's own puts come as headers");
ok(all.entries.some((e) => e.op === "put" && e.machine === "B" && "row" in e), "other machines' puts come whole");
ok(all.entries.some((e) => "header" in e && e.mirror === true) && all.entries.some((e) => "header" in e && e.mirror === undefined), "a header says when it is a note's, and a turn's does not");
const ownSeq = all.entries.find((e) => e.op === "put" && e.machine === "A")!.seq;
const got = v.fetch([ownSeq], 10_000_000);
ok(got.entries[0]?.op === "put" && "row" in got.entries[0] && !got.more, "a header's body can be fetched by its number");
const ownSeqs = all.entries.filter((e) => "header" in e).map((e) => e.seq);
const firstPart = v.fetch(ownSeqs, 50);
ok(ownSeqs.length > 1 && firstPart.entries.length === 1 && firstPart.more, "a fetch stops at its size and says there is more");
const paged: LogEntry[] = [];
for (let cursor = 0, more = true; more;) {
  const page = v.pull(cursor, "A", 50);
  paged.push(...page.entries);
  cursor = page.entries.at(-1)!.seq;
  more = page.more;
}
ok(paged.map((e) => e.seq).join() === seqs.join(), "small pages walk the whole log, each entry once");
ok(v.pull(0, "A", 10_000_000, ["rule"]).entries.length === 3, "a pull can ask for rules only: u-0, u-1 and u-2");

one("B", put("b1"));
const before = v.highestSeq();
const retiredAt = v.retire("p1", "account", "B");
ok(retiredAt === before + 1 && v.missing("B", [{ hash: "n1", mirror: true }])[0] === "n1", "retiring machine B removes its notes and logs it");
ok(v.missing("B", [{ hash: "b1", mirror: false }]).length === 0, "retiring a machine keeps the chat turns it sent");
const retiredEntry = v.pull(before, "A", 10_000_000).entries[0];
ok(retiredEntry.op === "retire" && retiredEntry.machine === "account" && retiredEntry.retired === "B", "a pulled retire names who retired which machine");

const id = v.logId();
await v.backupTo(join(dir, "copy.db"));
const copyDb = new Database(join(dir, "copy.db"), { readonly: true });
ok(copyDb.prepare("SELECT COUNT(*) FROM meta WHERE key = 'log_id'").pluck().get() === 0, "a backup copy carries no log_id");
copyDb.close();
copyFileSync(join(dir, "copy.db"), join(dir, "restored-1.db"));
copyFileSync(join(dir, "copy.db"), join(dir, "restored-2.db"));
const r1 = new Vault(join(dir, "restored-1.db")), r2 = new Vault(join(dir, "restored-2.db"));
ok(r1.logId() !== id && r2.logId() !== id && r1.logId() !== r2.logId() && r1.highestSeq() === v.highestSeq(), "each restore of one copy starts its own log_id over the same log");
r1.close(); r2.close();
const again = new Vault(file);
ok(again.logId() === id, "the log_id stays the same when the vault is opened again");
again.close();

let threw = "";
try { parseRecord({ v: 2, op: "put" }); } catch (e) { threw = (e as Error).message; }
ok(threw.includes("version 2"), "a record of an unknown version is refused by name");
try { threw = ""; parseRecord({ v: 1, op: "rule", opid: "x", list: "everything", action: "add", value: "h" }); } catch (e) { threw = (e as Error).message; }
ok(threw.includes("list must be"), "a rule for an unknown list is refused");
const noStamp = (hlc: unknown) => { try { parseRecord({ v: 1, op: "rule", opid: "x", list: "hidden", action: "add", value: "h", hlc }); return ""; } catch (e) { return (e as Error).message; } };
ok([undefined, [1], [1.5, 0], [-1, 0], ["1", 0]].every((h) => noStamp(h).includes("hlc must be")) && noStamp([1793000000000, 3]) === "",
  "a rule with no stamp, or a stamp that is not two whole numbers, is refused; a real one passes");
ok(JSON.stringify(parseRecord(JSON.parse(JSON.stringify(put("t5"))))) === JSON.stringify(put("t5")), "a put survives the trip through JSON and the parser");
const history = { v: 1, op: "put", hash: "h1", key: null, row: { ...row("history", "a prompt"), session_id: "", project: "" } };
ok(parseRecord(history).op === "put", "a prompt-history row with an empty session and project is accepted");

v.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
