import { leanReply } from "../core/lean-reply.ts";

let failed = 0;
const check = (name: string, ok: boolean) => { console.log(`${ok ? "ok  " : "FAIL"} ${name}`); if (!ok) failed++; };

const hit = (id: number, file: string, extra: Record<string, unknown> = {}) => ({
  id, source: "transcript", agent: "claude", project: "-work-x", role: "user", ts: "2026-10-01T00:00:00Z",
  path: `C:/Users/u/.claude/projects/-work-x/${file}`, score: 0.03, identifiers: [] as string[], text: `turn ${id}`, ...extra,
});

const deep = { depth: "deep", keep_going: "advice", results: [hit(1, "a.jsonl"), hit(2, "b.jsonl", { identifiers: ["core/x.ts"] })] };
const out = JSON.parse(leanReply(deep));
check("shared fields are written once", out.same_for_every_hit.source === "transcript" && out.same_for_every_hit.project === "-work-x"
  && out.results.every((h: Record<string, unknown>) => !("source" in h) && !("agent" in h) && !("project" in h)));
check("folder plus path gives back each full path",
  out.results.map((h: { path: string }) => out.same_for_every_hit.folder + h.path).join() === deep.results.map((h) => h.path).join());
check("every hit's text is unchanged", out.results.map((h: { text: string }) => h.text).join() === "turn 1,turn 2");
check("an empty identifier list goes, a full one stays", !("identifiers" in out.results[0]) && out.results[1].identifiers[0] === "core/x.ts");
check("the advice and other fields stay", out.keep_going === "advice" && out.depth === "deep" && out.results[0].score === 0.03);
check("no indenting", !leanReply(deep).includes("\n"));

const mixed = JSON.parse(leanReply({ results: [hit(1, "a.jsonl"), hit(2, "b.jsonl", { source: "tool" })], not_found: 0 }));
check("a field that differs stays on each hit", mixed.results[0].source === "transcript" && mixed.results[1].source === "tool"
  && !("source" in mixed.same_for_every_hit));

const one = JSON.parse(leanReply({ results: [hit(1, "a.jsonl")] }));
check("a single hit keeps its own fields", one.results[0].path.startsWith("C:/") && !("same_for_every_hit" in one));

const bare = JSON.parse(leanReply([hit(1, "a.jsonl"), hit(2, "b.jsonl")]));
check("a bare list keeps its shape", Array.isArray(bare) && bare[0].source === "transcript" && bare[0].path.startsWith("C:/"));

const err = JSON.parse(leanReply({ error: "no project matches" }));
check("an error passes through", err.error === "no project matches");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
