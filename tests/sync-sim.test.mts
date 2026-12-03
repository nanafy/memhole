import * as fc from "fast-check";
import { World } from "./sim/world.ts";
import { commands, freshState, settle, stats } from "./sim/actions.ts";
import * as inv from "./sim/invariants.ts";

const runs = Number(process.env.SIM_RUNS ?? process.argv[2] ?? 25);
const seed = process.env.SIM_SEED ?? process.argv[3] ? Number(process.env.SIM_SEED ?? process.argv[3]) : Date.now() % 2 ** 31;
const path = process.env.SIM_PATH, replay = process.env.SIM_REPLAY;
const MACHINES = Number(process.env.SIM_MACHINES ?? 3), MAX = Number(process.env.SIM_MAX ?? 30);
const SKEWS = [0, 45_000, -30_000, 120_000, -90_000, 15_000, -5_000, 60_000];
console.log(`sim: ${runs} runs, seed ${seed}${path ? `, path ${path}` : ""}`);

const makeProperty = (sink?: string[]) => fc.asyncProperty(commands(MACHINES, MAX, replay), async (cmds) => {
  const w = await World.create({ machines: MACHINES, skew: SKEWS.slice(0, MACHINES) });
  try {
    const s = freshState(MACHINES);
    await fc.asyncModelRun(() => ({ model: s, real: w }), cmds);
    fc.pre(s.n > 0);
    stats.runs++;
    await settle(w, s);
    const views = w.machines.map((_, i) => w.view(i));
    const bad = inv.all(s.model, views, w.serverView());
    if (bad.length) throw new Error(bad.join("\n"));
    sink?.push(w.digestParts().join("\n"));
  } finally { await w.close(); }
});
const property = makeProperty();

const t0 = performance.now();
const minutes = Number(process.env.SIM_MINUTES ?? 0);
let details = await fc.check(property, { numRuns: minutes ? 20 : runs, seed, path, endOnFailure: !!path });
let made = details.numRuns, discarded = details.numSkips;
for (let b = 1; minutes && !details.failed && performance.now() - t0 < minutes * 60_000; b++) {
  details = await fc.check(property, { numRuns: 20, seed: seed + b });
  made += details.numRuns; discarded += details.numSkips;
  if (b % 10 === 0) console.log(`sim: ${made} runs after ${Math.round((performance.now() - t0) / 60_000)} min`);
}
console.log(`sim: ${Math.round(performance.now() - t0)} ms`);
if (details.failed) {
  console.log(`FAIL  sim: ${details.errorInstance}`);
  const steps = fc.stringify(details.counterexample);
  console.log(`replay: SIM_RUNS=${minutes ? 20 : runs} SIM_SEED=${details.seed} SIM_PATH=${details.counterexamplePath} SIM_REPLAY=${steps.match(/replayPath="([^"]*)"/)?.[1]}`);
  console.log(`steps (shrunk): ${steps}`);
  process.exit(1);
}
console.log(`ok    ${made} runs${minutes ? ` in ${minutes} min (seeds ${seed} to ${seed + Math.ceil(made / 20) - 1})` : ""}, ${discarded} discarded; across them ${stats.removes} rm, ${stats.marks} marks, ${stats.folders} hand-made private folders shared, ${World.lost} replies lost, ${World.crashes} crashes`);
if (runs >= 10 && (stats.removes === 0 || stats.marks === 0)) { console.log("FAIL  sim: the runs made no rm or no mark, so they tested neither"); process.exit(1); }
if (!path) {
  const worlds = async () => {
    const out: string[] = [];
    const again = await fc.check(makeProperty(out), { numRuns: 4, seed });
    if (again.failed) { console.log(`FAIL  sim: the determinism pass failed: ${again.errorInstance}`); process.exit(1); }
    return out;
  };
  const [x, y] = [await worlds(), await worlds()];
  const at = x.findIndex((d, i) => d !== y[i]);
  if (x.length !== y.length || at >= 0) {
    console.log(`FAIL  sim: seed ${seed} gave two different worlds (run ${at}); replay with SIM_RUNS=4`);
    const [p, q] = [x[at]?.split("\n") ?? [], y[at]?.split("\n") ?? []];
    const k = p.findIndex((line, i) => line !== q[i]);
    if (k >= 0) console.log(`first difference, part ${k}:\n  one: ${p[k].slice(0, 600)}\n  two: ${q[k]?.slice(0, 600)}`);
    process.exit(1);
  }
  console.log(`ok    the first ${x.length} runs of seed ${seed} end in the same worlds twice`);
}
process.exit(0);
