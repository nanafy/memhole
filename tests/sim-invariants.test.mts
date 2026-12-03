import { Model } from "./sim/model.ts";
import * as inv from "./sim/invariants.ts";
import type { MachineView, ServerView } from "./sim/invariants.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const rules = (o: Partial<MachineView["rules"]> = {}) => ({ hidden: ["h1"], "private.turns": ["t1"], "private.sessions": [], "private.projects": [], ...o });
const view = (id: string, other: string, mine: string, theirs: string): MachineView => ({
  id, chats: ["c1", "c2"],
  notes: [{ owner: null, hash: mine }, { owner: other, hash: theirs }],
  rules: rules(), folderKeys: [], files: [], tombs: ["c3"],
  rows: [{ hash: "t1", session: "s1", project: "p1", visible: false }, { hash: "c1", session: "s1", project: "p1", visible: true }],
  outboxWaiting: 0, unknownVersion: false, cursor: 10, stopped: false,
});
function good() {
  const model = new Model();
  for (const h of ["c1", "c2", "c3"]) model.make(h);
  model.remove("c3");
  model.setNotes("A", ["nA"]);
  model.setNotes("B", ["nB"]);
  model.mark("hidden", "h1", true, 1);
  model.mark("private.turns", "t1", true, 2);
  const ms = [view("A", "B", "nA", "nB"), view("B", "A", "nB", "nA")];
  const server: ServerView = {
    puts: [{ hash: "c1", machine: null }, { hash: "c2", machine: null }, { hash: "nA", machine: "A" }, { hash: "nB", machine: "B" }],
    tombs: ["c3"], rules: rules(), maxSeq: 10,
  };
  return { model, ms, server };
}
type G = ReturnType<typeof good>;
const A = (g: G) => g.ms[0];
const has = (v: string[], text: string) => v.some((x) => x.includes(text));

{ const g = good();
  ok(inv.all(g.model, g.ms, g.server).length === 0, "a good state passes every check"); }

{ const g = good(); A(g).chats = ["c1"];
  ok(has(inv.chats(g.model, g.ms), "lost chat c2"), "chats: a lost chat is found"); }
{ const g = good(); A(g).chats = ["c1", "c2", "c3"];
  ok(has(inv.chats(g.model, g.ms), "unexpected chat c3"), "chats: a removed chat that is back is found"); }
{ const g = good(); A(g).chats = ["c1", "c2", "zz"];
  ok(has(inv.chats(g.model, g.ms), "unexpected chat zz"), "chats: a chat nobody made is found"); }
{ const g = good(); A(g).notes = A(g).notes.filter((n) => n.owner === null);
  ok(has(inv.chats(g.model, g.ms), "notes from B"), "chats: a missing note of another machine is found"); }
{ const g = good(); A(g).notes[0].hash = "other";
  ok(has(inv.chats(g.model, g.ms), "A own notes differ"), "chats: an own note that differs from the sweep is found"); }
{ const g = good(); A(g).notes.push({ owner: "A", hash: "nA2" });
  ok(has(inv.chats(g.model, g.ms), "unknown owner A"), "chats: an own note fetched back as another machine's is found");
  const h = good(); h.ms[0].notes.push({ owner: "Z", hash: "nz" });
  ok(has(inv.chats(h.model, h.ms), "unknown owner Z"), "chats: a note of a machine nobody knows is found"); }
{ const g = good(); g.model.retire("B");
  ok(has(inv.chats(g.model, g.ms), "note of retired B"), "chats: a note of a retired machine is found");
  A(g).notes = A(g).notes.filter((n) => n.owner === null); g.ms[1].chats = [];
  ok(inv.chats(g.model, g.ms).length === 0 && inv.deletesStick(g.model, g.ms, g.server).length === 0 && inv.noStuck(g.model, g.ms, g.server).length === 0,
    "a retired machine's notes may be gone, and it is left out of the chats, delete and stuck checks"); }
{ const g = good(); g.model.make("c4"); g.model.attempted.add("c4"); A(g).chats = ["c1", "c2", "c4"];
  ok(has(inv.chats(g.model, g.ms), "attempted chat c4"), "chats: an attempted chat on some machines only is found");
  g.ms[1].chats = ["c1", "c2", "c4"]; g.server.puts.push({ hash: "c4", machine: null });
  ok(inv.chats(g.model, g.ms, g.server).length === 0, "chats: an attempted chat everywhere is allowed");
  g.ms.forEach((m) => (m.chats = ["c1", "c2"]));
  ok(has(inv.chats(g.model, g.ms, g.server), "attempted chat c4"), "chats: an attempted chat on the server alone is found"); }
{ const g = good(); g.model.make("c9"); g.model.drop("c9"); A(g).chats = ["c1", "c2", "c9"];
  ok(inv.chats(g.model, g.ms).length === 0 && inv.restoreLosesNothing(g.model, g.ms, g.server).length === 0,
    "a chat dropped after a size refusal may stay on its own machine only"); }

{ const g = good(); A(g).rules = rules({ hidden: [] });
  ok(has(inv.marks(g.model, g.ms), "hidden"), "marks: a hide that did not arrive is found"); }
{ const g = good(); A(g).rules = rules({ "private.projects": ["p9"] });
  ok(has(inv.marks(g.model, g.ms), "private.projects"), "marks: a project key that should not be private is found"); }
{ const g = good(); g.model.mark("hidden", "h1", false, 5);
  ok(inv.marks(g.model, g.ms).length === 2, "marks: an older mark that outlived the last one is found on both machines"); }
{ const g = good(); let threw = false;
  try { g.model.mark("hidden", "h1", false, 1); } catch { threw = true; }
  ok(threw, "model: two marks of one value at one millisecond are refused"); }

{ const g = good(); g.server.puts.push({ hash: "c3", machine: null });
  ok(has(inv.deletesStick(g.model, g.ms, g.server), "server log"), "deletes stick: a removed turn in the server log is found");
  ok(has(inv.nothingComesBack(g.model, g.ms, g.server), "beside its tomb"), "nothing comes back: a live put beside its tomb is found"); }
{ const g = good(); g.ms[1].chats.push("c3");
  ok(has(inv.deletesStick(g.model, g.ms, g.server), "still on B"), "deletes stick: a removed turn that returns to a machine is found");
  ok(has(inv.nothingComesBack(g.model, g.ms, g.server), "beside its tomb"), "nothing comes back: a machine holding a turn beside its tomb is found"); }
{ const g = good(); g.model.remove("c1");
  ok(inv.nothingComesBack(g.model, g.ms, g.server).length === 0, "nothing comes back: a delete that has not reached the others yet is not a violation"); }
{ const g = good(); g.model.remove("c1"); g.server.puts = g.server.puts.filter((p) => p.hash !== "c1");
  ok(inv.nothingComesBack(g.model, g.ms, g.server).length === 0, "nothing comes back: a machine that never held the turn, and a restored server that holds it again, are not violations"); }
{ const g = good(); A(g).files = ["c3"];
  ok(has(inv.deletesStick(g.model, g.ms, g.server), "session file"), "deletes stick: a copy left in a session file is found");
  g.model.indexOnly.add("c3");
  ok(inv.deletesStick(g.model, g.ms, g.server).length === 0, "deletes stick: an index-only delete leaves its file by design"); }

{ const g = good(); g.server.puts = g.server.puts.filter((p) => p.hash !== "c2");
  ok(has(inv.restoreLosesNothing(g.model, g.ms, g.server), "turn c2"), "restore: a turn a machine holds that the server lost is found"); }
{ const g = good(); g.server.tombs = [];
  ok(has(inv.restoreLosesNothing(g.model, g.ms, g.server), "delete c3"), "restore: a delete the server lost is found"); }
{ const g = good(); g.server.rules = rules({ "private.turns": [] });
  ok(has(inv.restoreLosesNothing(g.model, g.ms, g.server), "server private.turns"), "restore: a mark the server lost is found"); }
{ const g = good(); g.model.mark("hidden", "h1", false, 5); g.ms.forEach((m) => (m.rules = rules({ hidden: [] })));
  ok(has(inv.restoreLosesNothing(g.model, g.ms, g.server), "server hidden"), "restore: an old mark the server brought back after an unmark is found"); }

{ const g = good(); A(g).chats = ["c1", "c1", "c2"];
  ok(has(inv.noDoubles(g.ms, g.server), "A holds c1 twice"), "doubles: a turn held twice by a machine is found"); }
{ const g = good(); g.server.puts.push({ hash: "c1", machine: null });
  ok(has(inv.noDoubles(g.ms, g.server), "server holds c1 twice"), "doubles: a turn held twice by the server is found");
  const h = good(); h.server.puts.push({ hash: "nA", machine: "A" });
  ok(has(inv.noDoubles(h.ms, h.server), "nA twice for A"), "doubles: one note stored twice for one machine is found");
  const k = good(); k.server.puts.push({ hash: "nA", machine: "B" });
  ok(inv.noDoubles(k.ms, k.server).length === 0, "doubles: one note stored by two machines is not a double"); }

{ const g = good(); A(g).outboxWaiting = 2;
  ok(has(inv.noStuck(g.model, g.ms, g.server), "2 records waiting"), "stuck: a record that never leaves the outbox is found");
  A(g).unknownVersion = true;
  ok(has(inv.noStuck(g.model, g.ms, g.server), "2 records waiting"), "stuck: an unknown version does not excuse a full outbox (G2)");
  A(g).outboxWaiting = 0; A(g).cursor = 4;
  ok(inv.noStuck(g.model, g.ms, g.server).length === 0, "stuck: a reported record of an unknown version holds the cursor on purpose"); }
{ const g = good(); A(g).cursor = 4;
  ok(has(inv.noStuck(g.model, g.ms, g.server), "cursor 4"), "stuck: a cursor left behind the log is found");
  A(g).cursor = 80;
  ok(has(inv.noStuck(g.model, g.ms, g.server), "cursor 80"), "stuck: a cursor left ahead of a restored log is found"); }

{ const g = good();
  ok(inv.copiedHome(g.ms[0], g.ms[1]).length === 2, "copied home: two copies that both pushed and still run are found");
  g.ms[0].stopped = g.ms[1].stopped = true;
  ok(inv.copiedHome(g.ms[0], g.ms[1]).length === 0, "copied home: both stopped passes"); }
{ const g = good(); const before = structuredClone(A(g)); A(g).chats = ["c1"];
  ok(has(inv.loginLosesNothing(before, A(g)), "lost chat c2"), "copied home: a login that loses a chat is found");
  ok(inv.loginLosesNothing(before, structuredClone(before)).length === 0, "copied home: a login that loses nothing passes"); }

{ const g = good(); A(g).rows[0].visible = true;
  ok(has(inv.noPrivateLeak(g.ms), "shows private row t1"), "leak: a private turn that passes the gate is found");
  ok(has(inv.all(g.model, g.ms, g.server), "leak: A shows private row t1"), "all: names the leak check too");
  const h = good(); h.ms[0].rules = rules({ "private.sessions": ["s1"] });
  ok(has(inv.noPrivateLeak(h.ms), "row c1"), "leak: a turn in a private session that passes the gate is found");
  const k = good(); k.ms[0].rules = rules({ "private.projects": ["p1"] });
  ok(has(inv.noPrivateLeak(k.ms), "row c1"), "leak: a turn in a private project that passes the gate is found"); }

{ const g = good(); A(g).folderKeys = ["p1"];
  ok(has(inv.noPrivateLeak(g.ms), "row c1"), "leak: a turn in the machine's own private folder that passes its gate is found"); }

{ const g = good(); A(g).chats = ["c1"]; A(g).cursor = 1; g.server.puts = g.server.puts.filter((p) => p.hash !== "c2");
  const v = inv.all(g.model, g.ms, g.server);
  ok(["chats:", "restore:", "stuck:"].every((p) => v.some((x) => x.startsWith(p))), "all: runs the chats, restore and stuck checks and names each"); }

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
