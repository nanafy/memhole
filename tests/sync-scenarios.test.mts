import { World } from "./sim/world.ts";
import { Model } from "./sim/model.ts";
import * as inv from "./sim/invariants.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

for (const accounts of [false, true]) {
  const w = await World.create({ machines: 3 });
  const model = new Model();
  try {
    await w.sync(0); await w.sync(1);
    w.write(0, "c0"); model.make("c0");
    await w.sync(0); await w.sync(1);
    const backup = await w.backup();
    w.mark(0, "hide", "c0"); model.mark("hidden", "c0", true, Date.now());
    await w.sync(0); await w.sync(1);
    ok(w.view(1).rules.hidden.includes("c0"), "B holds the hide it pulled from A");
    await w.retire(0); model.retire(w.machines[0].id);
    await w.restore(backup, accounts);
    if (accounts) { await w.login(1); await w.login(2); }
    ok(!w.serverView().rules.hidden.includes("c0"), `the restored server does not know the hide (accounts restored: ${accounts})`);
    await w.sync(1); await w.sync(2); await w.sync(1);
    const views = [w.view(0), w.view(1), w.view(2)], server = w.serverView();
    ok(server.rules.hidden.includes("c0"), "after B syncs, the restored server holds the hide again");
    ok(views[2].rules.hidden.includes("c0"), "a machine that joins after the restore hides the turn too");
    ok(inv.marks(model, views).length === 0 && inv.restoreLosesNothing(model, views, server).length === 0, "marks and restore: nothing the live machines hold is lost");
  } finally { await w.close(); }
}

{
  const w = await World.create({ machines: 3 });
  try {
    await w.sync(0); await w.sync(1);
    w.write(0, "c1");
    await w.sync(0); await w.sync(1);
    const backup = await w.backup();
    const a = w.machines[0].be, b = w.machines[1].be;
    a.purgeDocs([a.db.prepare("SELECT id FROM docs WHERE hash = 'c1'").pluck().get()], "rm", ["k-c1"]);
    await w.sync(0); await w.sync(1);
    ok(!b.hasHash("c1") && b.db.prepare("SELECT 1 FROM sync_tomb WHERE hash = 'c1'").get() !== undefined, "B pulled the delete and holds its tomb");
    await w.retire(0);
    await w.restore(backup, false);
    ok(w.serverView().puts.some((p) => p.hash === "c1"), "the restored server holds the removed turn again");
    await w.sync(1); await w.sync(2); await w.sync(1);
    const server = w.serverView();
    ok(server.tombs.includes("c1") && !server.puts.some((p) => p.hash === "c1"), "after B syncs, the server has the tomb and not the turn");
    ok(!w.view(2).chats.includes("c1"), "a machine that joins after the restore does not get the removed turn back");
  } finally { await w.close(); }
}

{
  const w = await World.create({ machines: 3 });
  try {
    await w.sync(0); await w.sync(1);
    w.write(0, "lo");
    await w.sync(0);
    const backup = await w.backup();
    w.machines[1].be.db.prepare("INSERT INTO sync_tomb(hash, key) VALUES ('lo', 'k-lo')").run();
    await w.restore(backup, false);
    await w.sync(1); await w.sync(2); await w.sync(1);
    const server = w.serverView();
    ok(server.puts.some((p) => p.hash === "lo") && !server.tombs.includes("lo"), "a tomb B made before it logged in is not sent after a restore");
    ok(w.view(2).chats.includes("lo"), "a machine that joins after the restore still gets the turn");
  } finally { await w.close(); }
}

{
  const w = await World.create({ machines: 2 });
  const model = new Model();
  try {
    await w.sync(0); await w.sync(1);
    w.write(0, "c0"); model.make("c0");
    await w.sync(0); await w.sync(1);
    w.limit = 20_000;
    w.write(1, "big", { bytes: 60_000 }); model.make("big"); model.drop("big");
    w.write(1, "small"); model.make("small");
    w.mark(0, "hide", "c0"); model.mark("hidden", "c0", true, Date.now());
    await w.sync(0);
    await w.sync(1, /bytes/);
    const views = [w.view(0), w.view(1)], server = w.serverView();
    ok(/put big is \d+ bytes/.test(w.machines[1].result?.error ?? ""), "the sync status names the turn that is too large for the proxy");
    ok(server.puts.some((p) => p.hash === "small") && !server.puts.some((p) => p.hash === "big"), "the small turn reached the server and the large one did not");
    ok(views[1].rules.hidden.includes("c0"), "B still pulled A's hide after its push was refused");
    await w.sync(0); await w.sync(1);
    ok(inv.noStuck(model, w.machines.map((_, i) => w.view(i)), w.serverView()).length === 0, "the large turn left the outbox, so nothing stays stuck");
    ok(inv.chats(model, w.machines.map((_, i) => w.view(i)), w.serverView()).length === 0 && inv.marks(model, w.machines.map((_, i) => w.view(i))).length === 0, "chats and marks end as the user made them");
  } finally { await w.close(); }
}

const DAY = 86_400_000;
const settleAll = async (w: World, rounds = 3) => { for (let r = 0; r < rounds; r++) for (let i = 0; i < w.machines.length; i++) await w.sync(i); };
const views = (w: World) => w.machines.map((_, i) => w.view(i));
const endsRight = (name: string, w: World, model: Model) => {
  const bad = inv.all(model, views(w), w.serverView());
  ok(bad.length === 0, `${name}: every machine ends as the user's actions say${bad.length ? " (" + bad.join("; ") + ")" : ""}`);
};
const together = async (w: World, i: number, j: number, order: number[]) => {
  await w.startSync(i); await w.startSync(j);
  const [x, y] = [w.machines[i], w.machines[j]];
  for (let n = 0; !(x.done && y.done); n++) {
    if (n > 400) throw new Error("two syncs did not finish");
    await w.release(x.done ? j : y.done ? i : order[n % order.length] ? j : i);
  }
  w.checkResult(i); w.checkResult(j);
};
async function started(turns: string[], machines = 3) {
  const w = await World.create({ machines, skew: [0, 45_000, -30_000] });
  const model = new Model();
  for (let i = 0; i < machines; i++) await w.sync(i);
  for (const h of turns) { w.write(0, h); model.make(h); }
  await settleAll(w);
  return { w, model };
}

for (const order of [[0, 1], [1, 0], [0]]) {
  const w = await World.create({ machines: 2 });
  const model = new Model();
  try {
    await w.sync(0); await w.sync(1);
    w.write(0, "both"); w.write(1, "both"); w.write(0, "a1"); w.write(1, "b1");
    for (const h of ["both", "a1", "b1"]) model.make(h);
    await together(w, 0, 1, order);
    await settleAll(w, 2);
    endsRight(`pushes at the same moment, order ${order.join("")}`, w, model);
    ok(views(w).every((v) => v.chats.filter((h) => h === "both").length === 1) && w.serverView().puts.filter((p) => p.hash === "both").length === 1, "the turn both machines hold is one turn on each machine and on the server");
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1", "c2", "c3"]);
  try {
    w.write(1, "n1"); model.make("n1");
    await w.startSync(1);
    for (let n = 0; w.held(1) !== "/push" && !w.machines[1].done && n < 10; n++) await w.release(1);
    ok(w.held(1) === "/push", "m1 is held between its offer and its push");
    await w.remove(0, "c1"); model.remove("c1");
    await w.sync(0);
    while (!w.machines[1].done) await w.release(1);
    w.checkResult(1);
    await settleAll(w);
    endsRight("a delete while the other machine's push is on its way", w, model);
  } finally { await w.close(); }
}
{
  const { w, model } = await started(["c1", "c2", "c3"]);
  try {
    await w.remove(0, "c1"); model.remove("c1");
    await w.remove(1, "c2"); model.remove("c2");
    await together(w, 0, 1, [0, 1]);
    await settleAll(w);
    endsRight("two machines removing different turns at once", w, model);
    ok(views(w).every((v) => v.chats.join() === "c3"), "only the turn nobody removed is left on each machine");
  } finally { await w.close(); }
}
{
  const { w, model } = await started(["c1", "c2"]);
  try {
    w.mark(1, "private", "c1"); model.mark("private.turns", "c1", true, Date.now());
    await w.remove(0, "c1"); model.remove("c1");
    await together(w, 0, 1, [1, 0]);
    await settleAll(w);
    endsRight("a delete of a turn the other machine just made private", w, model);
  } finally { await w.close(); }
}
{
  const { w, model } = await started(["c1"], 2);
  try {
    w.mark(1, "private", "c1"); model.mark("private.turns", "c1", true, Date.now());
    w.mark(0, "unprivate", "c1"); model.mark("private.turns", "c1", false, Date.now());
    await together(w, 0, 1, [0, 1]);
    await settleAll(w);
    endsRight("opposite marks at the same moment", w, model);
    ok(views(w).every((v) => !v.rules["private.turns"].includes("c1")), "the later unprivate won on both machines");
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1", "c2"], 2);
  try {
    const backup = await w.backup();
    await w.remove(0, "c1"); model.remove("c1");
    await w.sync(0);
    await w.restore(backup, false);
    ok(w.serverView().puts.some((p) => p.hash === "c1"), "the restored server holds the turn removed after the backup (m1 never pulled the delete: only m0 can send it)");
    await settleAll(w);
    endsRight("a delete made after the backup, the machine that ran rm still here", w, model);
  } finally { await w.close(); }
}
{
  const { w, model } = await started(["c1"], 2);
  try {
    w.mark(0, "hide", "c1"); model.mark("hidden", "c1", true, Date.now());
    await w.sync(0); await w.sync(1);
    const backup = await w.backup();
    w.mark(1, "unhide", "c1"); model.mark("hidden", "c1", false, Date.now());
    await w.sync(1); await w.sync(0);
    await w.restore(backup, false);
    await settleAll(w);
    endsRight("the newest mark after a restore", w, model);
    ok(views(w).every((v) => !v.rules.hidden.includes("c1")) && !w.serverView().rules.hidden.includes("c1"), "the unhide made after the backup won again, on the machines and on the server");
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1", "c2"], 2);
  try {
    w.mark(0, "private", "c1"); model.mark("private.turns", "c1", true, Date.now());
    await w.sync(0);
    const seq = w.inject({ v: 2, op: "rule", opid: "from-the-future", list: "hidden", action: "add", value: "c2", hlc: [Date.now(), 0] });
    w.mark(0, "hide", "c2"); model.mark("hidden", "c2", true, Date.now());
    await w.sync(0, /version 2|update mem/);
    await w.sync(1, /version 2|update mem/);
    ok(/version 2/.test(w.machines[1].result?.error ?? "") && /update mem/.test(w.machines[1].result?.error ?? ""), "the pull stops at a record of a newer version and says to update mem");
    ok(w.view(1).rules["private.turns"].includes("c1") && !w.view(1).rules.hidden.includes("c2"), "what came before the record is applied and what came after waits");
    ok(w.view(1).cursor === seq - 1, "the cursor stays on the record right before it");
    ok(inv.noStuck(model, views(w), w.serverView()).every((x) => !x.includes("records waiting")), "nothing is waiting in an outbox: only the pull is held");
    w.uninject(seq);
    await w.sync(1);
    await settleAll(w, 2);
    endsRight("a record of a newer version, once understood", w, model);
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1"], 2);
  try {
    w.write(1, "late"); model.make("late"); model.attempted.add("late");
    await w.startSync(1);
    for (let n = 0; w.held(1) !== "/push" && !w.machines[1].done && n < 20; n++) await w.release(1);
    ok(w.held(1) === "/push", "the machine's push is held on the way");
    await w.retire(1); model.retire(w.machines[1].id);
    while (!w.machines[1].done) await w.release(1);
    ok(/unknown or retired machine token/.test(w.machines[1].result?.error ?? ""), "the retired machine's sync ends with the retired-token refusal");
    ok(!w.serverView().puts.some((p) => p.hash === "late"), "the server applied nothing of the refused push");
    await w.sync(0);
    ok(!w.view(0).chats.includes("late"), "the other machine never received it");
    endsRight("a retire before a held push arrives", w, model);
  } finally { await w.close(); }
}

for (const how of ["next day", "account token"]) {
  const w = await World.create({ machines: 2, rmPerDay: 2 });
  const model = new Model();
  try {
    await w.sync(0); await w.sync(1);
    for (const h of ["d1", "d2", "d3"]) { w.write(0, h); model.make(h); }
    await settleAll(w, 2);
    for (const h of ["d1", "d2", "d3"]) { await w.remove(0, h); model.remove(h); }
    await w.sync(0, /refused 1 record\(s\)|--account-token sends it/);
    await w.sync(1);
    ok(/refused 1 record/.test(w.machines[0].result?.error ?? "") && w.view(1).chats.join() === "d3", `the third delete of a day is refused and the other machine still holds that turn (${how})`);
    if (how === "next day") { w.tick(DAY); await w.sync(0); } else { await w.sync(0, null, w.accountToken); }
    await settleAll(w, 2);
    endsRight(`the delete past the daily limit, sent ${how === "next day" ? "the next day" : "with the account token"}`, w, model);
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1"], 2);
  try {
    const twin = await w.copyHome(1);
    let stopped = -1;
    for (let n = 0; n < 8 && stopped < 0; n++) {
      const who = n % 2 ? twin : 1;
      const h = `t${n}`;
      w.write(who, h); model.make(h);
      await w.sync(who, /two places|unknown or retired machine token|used from two places|run memhole sync login/);
      if (/two places|unknown or retired/.test(w.machines[who].result?.error ?? "")) stopped = n;
    }
    ok(stopped >= 0, `a token used from two places stops the copies within a few syncs (after ${stopped + 1})`);
    for (const who of [1, twin]) await w.sync(who, /two places|unknown or retired machine token|run memhole sync login/);
    ok([1, twin].every((who) => /two places|unknown or retired/.test(w.machines[who].result?.error ?? "")), "both copies are stopped");
    await w.loginAs(1, "laptop");
    await w.loginAs(twin, "laptop-copy");
    await settleAll(w, 3);
    endsRight("a copied home folder, after each copy logs in under its own name", w, model);
  } finally { await w.close(); }
}

{
  const w = await World.create({ machines: 2, rmPerDay: 2 });
  try {
    await w.sync(0); await w.sync(1);
    for (const h of ["d1", "d2", "d3"]) w.write(0, h);
    await settleAll(w, 2);
    const backup = await w.backup();
    await w.remove(0, "d1"); await w.remove(0, "d2");
    await w.sync(0);
    w.tick(DAY);
    await w.restore(backup, false);
    await w.remove(0, "d3");
    await w.sync(0, /refused 1 record\(s\)|--account-token sends it/);
    const tombs = w.serverView().tombs;
    ok(tombs.includes("d3") && tombs.length === 2, `after a restore the new delete is sent first and one resent delete waits for the limit (the server holds tombs for ${tombs.join(", ")})`);
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1", "c2"], 2);
  try {
    w.write(1, "m1a"); model.make("m1a");
    await w.sync(1); await w.sync(0);
    await w.remove(0, "c1"); model.remove("c1");
    await w.sync(0);
    w.loseIndex(1);
    await settleAll(w);
    endsRight("a machine whose index was lost", w, model);
    ok(w.view(1).chats.sort().join() === "c2,m1a", "it holds its own turn and the other machine's again, and not the removed one");
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1", "c2"], 2);
  try {
    const old = await w.saveIndex(1);
    w.write(0, "n2"); model.make("n2");
    await w.remove(0, "c1"); model.remove("c1");
    w.mark(0, "hide", "c2"); model.mark("hidden", "c2", true, Date.now());
    await settleAll(w);
    w.rollBack(1, old);
    ok(w.view(1).chats.includes("c1") && !w.view(1).chats.includes("n2"), "the rolled-back index holds the old state");
    await settleAll(w);
    endsRight("a machine whose index was rolled back to an older copy", w, model);
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1", "c2", "c3"], 2);
  try {
    w.mark(0, "hide", "c1"); model.mark("hidden", "c1", true, Date.now());
    w.mark(0, "private", "c2"); model.mark("private.turns", "c2", true, Date.now());
    await settleAll(w, 2);
    ok(w.view(1).rules.hidden.includes("c1"), "the other machine holds the marks");
    w.loseConfig(1);
    w.relogin(1);
    ok(w.view(1).rules.hidden.length === 0, "the lost config.json took the lists with it");
    await settleAll(w, 2);
    endsRight("a machine whose config.json was lost", w, model);
  } finally { await w.close(); }
}

{
  const { w, model } = await started(["c1"], 2);
  try {
    w.write(1, "x"); model.make("x");
    await w.sync(1);
    w.slow = 40_000;
    await w.sync(0);
    ok(!w.view(0).chats.includes("x"), "a sync that runs past its network time leaves the pull for the next one");
    w.slow = 0;
    await settleAll(w, 2);
    endsRight("a sync cut short by a slow link", w, model);
  } finally { await w.close(); }
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
