import { World } from "./sim/world.ts";
import { Model } from "./sim/model.ts";
import * as inv from "./sim/invariants.ts";

const realFetch = globalThis.fetch, RealDate = Date;
let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

async function script() {
  const w = await World.create({ machines: 2, skew: [0, 90_000] });
  const model = new Model();
  try {
    await w.sync(0); await w.sync(1);
    w.write(0, "c1"); model.make("c1");
    w.write(1, "c2"); model.make("c2");
    const queued = [w.view(0).outboxWaiting, w.view(1).outboxWaiting];
    await w.startSync(0); await w.startSync(1);
    const first = [w.held(0), w.held(1)];
    for (let n = 0; n < 40 && !(w.machines[0].done && w.machines[1].done); n++) {
      for (const i of [1, 0]) if (!w.machines[i].done) await w.release(i);
    }
    w.checkResult(0); w.checkResult(1);
    await w.sync(0); await w.sync(1);
    w.mark(0, "hide", "c2"); model.mark("hidden", "c2", true, Date.now());
    w.mark(1, "unhide", "c2"); model.mark("hidden", "c2", false, Date.now());
    w.mark(0, "private", "c1"); model.mark("private.turns", "c1", true, Date.now());
    await w.sync(0); await w.sync(1); await w.sync(0);
    return { w, model, queued, first, views: [w.view(0), w.view(1)], server: w.serverView(), digest: w.digest(), now: Date.now() };
  } catch (e) { await w.close(); throw e; }
}

const a = await script();
ok(a.queued[0] > 0 && a.queued[1] > 0, "a chat written after the first sync waits in the outbox");
ok(a.first[0] === "/status" && a.first[1] === "/status", "two machines hold their first request at the same moment");
ok(a.w.trace.some((t, i) => i > 0 && t[0] !== a.w.trace[i - 1][0]), "the server saw the two machines' requests interleaved, one at a time");
ok(a.now > Date.parse("2027-01-01") && a.now < Date.parse("2027-01-02"), "the clock is the test's, not the real date");
ok(Math.abs(Number(a.w.machines[1].be.syncMeta("sync_clock_offset")) + 90_000) < 50, "the fast machine measured its clock as 90 s ahead of the server");
ok(a.views[0].chats.length === 2 && a.views[1].chats.length === 2, "both machines hold both chats");
ok(inv.chats(a.model, a.views, a.server).length === 0, "chats: the end state equals what the user made");
ok(inv.marks(a.model, a.views).length === 0, "marks: the fast machine's unhide, made after the hide, won on both machines");
ok(!a.views[0].rules.hidden.includes("c2") && a.views[1].rules["private.turns"].includes("c1"), "the unhide and the private mark both reached the other machine");
ok(a.views[1].rows.find((r) => r.hash === "c1")?.visible === false && a.views[1].rows.find((r) => r.hash === "c2")?.visible === true,
  "the other machine's gate hides the private turn and shows the other one");
ok(inv.noPrivateLeak(a.views).length === 0, "leak: no private turn passes a gate");
{ const leak = structuredClone(a.views); leak[1].rows.find((r) => r.hash === "c1")!.visible = true;
  ok(inv.noPrivateLeak(leak).length === 1, "leak: the check does find a private turn that passes (the views carry real visibility)"); }
ok(inv.noStuck(a.model, a.views, a.server).length === 0 && inv.noDoubles(a.views, a.server).length === 0 && inv.restoreLosesNothing(a.model, a.views, a.server).length === 0,
  "nothing is stuck, doubled or missing on the server");
const first = a.digest;
await a.w.close();
ok(globalThis.Date === RealDate && globalThis.fetch === realFetch, "the real Date and fetch are back after close");

{ const w = await World.create({ machines: 1 });
  let threw = "";
  try { w.mark(0, "hide", "x"); } catch (e) { threw = (e as Error).message; }
  ok(/marks before its first status call/.test(threw), "a machine cannot mark before its first status call");
  w.machines[0].be.close();
  await w.close(); }

{ const w = await World.create({ machines: 1 });
  w.machines[0].be.setSyncMeta("sync_machine", "someone-else");
  w.mods.config.writeUserConfig({ sync: { machine: w.machines[0].id, vault: w.vault, index: "elsewhere.db" } }, w.machines[0].home);
  let threw = "";
  try { await w.sync(0); } catch (e) { threw = (e as Error).message; }
  ok(/did not sync/.test(threw), "a sync that never ran fails the run instead of passing quietly");
  await w.close(); }

const b = await script();
ok(b.digest === first, "the same script gives the same digest twice, trace and stamps included");
await b.w.close();

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
