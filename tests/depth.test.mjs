import { depthK, deepResponse, DEEP_K, NORMAL_K, DEEP_DIRECTIVE } from "../core/deep-directive.ts";

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

ok(depthK("deep", undefined) === DEEP_K, `deep default k = ${DEEP_K}`);
ok(depthK(undefined, undefined) === DEEP_K, `unset depth is DEEP, k = ${DEEP_K}`);
ok(depthK("normal", undefined) === NORMAL_K, `explicit 'normal' = ${NORMAL_K}`);
ok(depthK("deep", 5) === 5, "explicit k overrides deep");
ok(depthK(undefined, 12) === 12, "explicit k overrides the default");
ok(DEEP_K > NORMAL_K, "deep pulls wider than normal");

const r = deepResponse([{ id: 1 }, { id: 2 }]);
ok(r.depth === "deep", "deepResponse tags depth");
ok(typeof r.keep_going === "string" && r.keep_going.length > 0, "deepResponse carries keep_going");
ok(Array.isArray(r.results) && r.results.length === 2 && r.results[0].id === 1, "results pass through");

ok(/RETRIEVE FIRST, JUDGE LAST/.test(DEEP_DIRECTIVE), "directive states retrieve-then-judge");
ok(/how many|which|list all/i.test(DEEP_DIRECTIVE), "directive names enumeration questions");
ok(/sort=|timeline/i.test(DEEP_DIRECTIVE), "directive says walk the timeline");
ok(/never answer after a single search/i.test(DEEP_DIRECTIVE), "directive says don't stop after one");
ok(/branch on what you read|branch on.*entit/i.test(DEEP_DIRECTIVE), "directive says branch on entities you read");
ok(/frontier/i.test(DEEP_DIRECTIVE), "directive keeps a frontier (no re-branching)");
ok(/zoom hubs first|zoom.*hub/i.test(DEEP_DIRECTIVE), "directive says zoom hubs first");
ok(/converge|adds no new/i.test(DEEP_DIRECTIVE), "directive says converge when nothing new");
ok(!/report .*working set as evidence|full working set as the evidence ids/i.test(DEEP_DIRECTIVE),
  "directive does NOT bake in the metric-gaming 'report working set' hack");

console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
