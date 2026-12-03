import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Accounts } from "../server/accounts.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const dir = mkdtempSync(join(tmpdir(), "ms-accounts-"));
const a = new Accounts(join(dir, "accounts.db"));
const works = (t: string) => a.machine(t, false).ok;
const push = (t: string) => { const r = a.machine(t, true); return r.ok ? r.next! : ""; };
const twoPlaces = (t: string, rotate = true) => { const r = a.machine(t, rotate); return !r.ok && r.reason.includes("two places"); };

const alice = a.addPerson("alice");
const bob = a.addPerson("bob");
ok(a.person(alice.accountToken) === alice.person && a.person("msa_wrong") === null, "an account token names its person, and a wrong one names nobody");
ok(a.isMember(alice.person, alice.vault) && !a.isMember(bob.person, alice.vault), "a person belongs to their own vault and not to another's");

const first = a.login(alice.accountToken, "laptop")!;
ok(first.vault === alice.vault && works(first.token), "a login gives a machine token for the person's vault");
ok(a.login("msa_wrong", "laptop") === null, "a wrong account token cannot add a machine");
const pushed = push(first.token);
const again = a.login(alice.accountToken, "laptop", first.machine)!;
ok(again.machine === first.machine && !works(first.token) && !works(pushed), "logging in again by name keeps the machine id and stops both earlier tokens");

const t0 = again.token;
push(t0); push(t0);
const t3 = push(t0);
ok(!!t3 && works(t3), "the token keeps working while the replies with its successors are lost");
const t4 = push(t3);
ok(works(t3), "after a push the token before still works until its successor is used");
ok(works(t4) && twoPlaces(t3), "once the successor was used, the token before means two copies");
ok(!works(t4) && a.machines(alice.person).find((m) => m.name === "laptop")?.active === false, "both copies stop, and the machine shows as stopped");

const relog = a.login(alice.accountToken, "laptop", first.machine)!;
ok(relog.machine === first.machine && works(relog.token), "a fresh login brings the machine back");
const r1 = push(relog.token);
works(r1);
const r2 = push(r1);
works(r2);
ok(twoPlaces(relog.token), "a copy holding a token two turnovers old is caught too");
const relog2 = a.login(alice.accountToken, "laptop", first.machine)!;
const s1 = push(relog2.token);
works(s1);
ok(twoPlaces(relog2.token, false), "the previous token is caught on a call that does not turn the token over");

const live = a.login(alice.accountToken, "laptop", first.machine)!;
const taken = (() => { try { a.login(alice.accountToken, "laptop"); return ""; } catch (e) { return (e as Error).message; } })();
ok(taken.includes("--replace") && works(live.token), "a live machine's name goes to no other machine, and that machine keeps working");
const replaced = a.login(alice.accountToken, "laptop", null, true)!;
ok(replaced.machine === first.machine && !works(live.token) && works(replaced.token), "--replace takes the name over on purpose");

const desk = a.login(alice.accountToken, "desktop")!;
const d1 = push(desk.token);
ok(!a.retire(bob.person, desk.machine), "a person cannot retire another person's machine");
ok(a.retire(alice.person, desk.machine) && !works(d1) && !works(desk.token), "a retired machine's tokens stop, the previous one too");
ok(a.machines(alice.person).find((m) => m.name === "desktop")?.retired === true, "the machine list shows a retired machine");
const back = a.login(alice.accountToken, "desktop")!;
ok(back.machine === desk.machine && works(back.token), "logging a retired machine in again brings it back");

const fresh = a.resetAccountToken("alice")!;
ok(!!fresh && a.person(alice.accountToken) === null && a.person(fresh) === alice.person && a.login(alice.accountToken, "x") === null,
  "a reset account token stops the old one at once");

a.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
