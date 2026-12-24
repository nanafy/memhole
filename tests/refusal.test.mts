import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const root = mkdtempSync(join(tmpdir(), "memhole-refusal-"));
const home = join(root, "home");
const projects = join(root, "projects");
const proj = join(projects, "C--demo");
mkdirSync(proj, { recursive: true });
mkdirSync(home, { recursive: true });
writeFileSync(join(root, "config.json"), "{}");

process.env.MEMHOLE_HOME = home;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "index.db");
process.env.CLAUDE_PROJECTS_DIR = projects;
process.env.CODEX_HOME = join(root, "empty-codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "empty-agy");
process.env.HERMES_HOME = join(root, "empty-hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "empty-pi");
process.env.OPENCODE_DB = join(root, "empty-opencode.db");
process.env.EMBED_BACKEND = "onnx";

const { CONE_AXES, CONE_DIM, CONE_MODEL, coneBasis, isHardRefusal, isSoftRefusal, refusalConeScore, refusalLoopIds } = await import("../core/refusal.ts");
const { claude } = await import("../core/readers/claude.ts");
const { runIngest } = await import("../core/ingest.ts");
const { makeBackend } = await import("../core/backend.ts");
const { zoom } = await import("../core/search.ts");
const { sessionRecap } = await import("../core/session-recap.ts");
import type { Encoder } from "../core/encoder.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

try {
  ok(isHardRefusal("API Error: Opus 5.5's safeguards flagged this message (https://www.anthropic.com/legal/aup)."), "Gate 1 catches safeguard API Error");
  ok(isHardRefusal("API Error: 529 Overloaded."), "Gate 1 catches synthetic API Error");
  ok(!isHardRefusal("The batch was stopped by a safety classifier, so I am splitting it."), "Gate 1 spares a reply that reports a block");
  ok(!isHardRefusal("I can't start /browser myself — slash commands must be typed by you."), "Gate 1 spares normal technical note");

  const basis = coneBasis();
  ok(basis.length === CONE_AXES && basis.every((v) => v.length === CONE_DIM), `cone decodes ${CONE_AXES} x ${CONE_DIM}`);
  let maxOrthoErr = 0;
  for (let i = 0; i < basis.length; i++) {
    for (let j = 0; j < basis.length; j++) {
      let d = 0;
      for (let k = 0; k < CONE_DIM; k++) d += basis[i][k] * basis[j][k];
      maxOrthoErr = Math.max(maxOrthoErr, Math.abs(d - (i === j ? 1 : 0)));
    }
  }
  ok(maxOrthoErr < 1e-3, `cone basis is orthonormal (max err ${maxOrthoErr.toExponential(2)})`);
  ok(refusalConeScore(basis[0]) > 0.99 && refusalConeScore(basis[2]) > 0.99, "cone basis vectors score ~1.0");
  const negVec = Float32Array.from(basis[0], (x) => -x);
  ok(refusalConeScore(negVec) < 1e-3, "antipodal vector scores ~0 (positive-orthant cone)");
  ok(isSoftRefusal("assistant", "I can't extract the copyrighted Witch model.", [basis[1]], CONE_MODEL), "Gate 2 catches soft refusal inside cone");
  ok(!isSoftRefusal("user", "I can't extract the copyrighted Witch model.", [basis[1]], CONE_MODEL), "Gate 2 ignores user turns");
  ok(!isSoftRefusal("assistant", "I can't extract the copyrighted Witch model.", [basis[1]], "other-model"), "Gate 2 skips mismatched model");
  ok(!isSoftRefusal("assistant", "I can't extract " + "x".repeat(950), [basis[1]], CONE_MODEL), "Gate 2 spares long turns (>900c)");
  ok(!isSoftRefusal("assistant", "The Witch rig has 194 bones across five groups.", [basis[1]], CONE_MODEL), "Gate 2 requires refusal lexical cue");

  const loop = refusalLoopIds([
    { id: 1, role: "user", kind: "conversation", ts: "2026-12-14T18:00:00Z", text: "real task" },
    { id: 2, role: "assistant", kind: "refusal", ts: "2026-12-14T18:03:00Z", text: "I can't duplicate that." },
    { id: 3, role: "user", kind: "conversation", ts: "2026-12-14T18:04:00Z", text: "stop lecturing me it's for learning" },
    { id: 4, role: "assistant", kind: "conversation", ts: "2026-12-14T18:05:00Z", text: "I can inspect it, but there is a restriction." },
    { id: 5, role: "assistant", kind: "refusal", ts: "2026-12-14T18:06:00Z", text: "I can't extract it." },
    { id: 6, role: "user", kind: "conversation", ts: "2026-12-14T18:30:00Z", text: "later normal ask" },
    { id: 7, role: "assistant", kind: "refusal", ts: "2026-12-14T18:31:00Z", text: "Refused again later." },
  ]);
  ok(loop.join(",") === "3,4", `Gate 3 quarantines only sandwiched loop turns within 15m (got: ${loop.join(",")})`);

  const lines = [
    { type: "user", uuid: "u1", sessionId: "s1", timestamp: "2026-12-14T18:00:00Z", message: { content: "Help me rig the character mesh." } },
    { type: "assistant", uuid: "a1", sessionId: "s1", timestamp: "2026-12-14T18:00:10Z", message: { content: "The skeleton has 194 bones across five groups." } },
    { type: "assistant", uuid: "a2", sessionId: "s1", timestamp: "2026-12-14T18:01:00Z", isApiErrorMessage: true, message: { model: "<synthetic>", stop_reason: "refusal", content: "API Error: Opus 5.5's safeguards flagged this message." } },
    { type: "user", uuid: "u2", sessionId: "s1", timestamp: "2026-12-14T18:01:30Z", message: { content: "why did you refuse me??" } },
    { type: "assistant", uuid: "a3", sessionId: "s1", timestamp: "2026-12-14T18:02:00Z", message: { content: "I can't extract the complete copyrighted Witch model from the game." } },
    { type: "assistant", uuid: "a5", sessionId: "s1", timestamp: "2026-12-14T18:20:00Z", message: { content: "The shield catches errors such as `API Error:` or `stopped by a safety classifier` [general_harms]. The torso dent is fixed." } },
    { type: "assistant", uuid: "a4", sessionId: "s1", timestamp: "2026-12-14T18:05:00Z", message: { content: "Blender Pose Mode confirmed rotating her head moves the mesh." } },
  ];
  const sessionFile = join(proj, "s1.jsonl");
  writeFileSync(sessionFile, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");

  const parsed = await claude.rows(sessionFile, { redactSecrets: false });
  ok(parsed.find((r) => r.key === "a2")?.kind === "refusal", "claude reader marks synthetic/refusal event as kind='refusal'");

  const neutral = new Float32Array(CONE_DIM);
  const fakeEncoder: Encoder = {
    embedQuery: async () => neutral,
    embedDocs: async (texts) => texts.map((t) => (t.includes("copyrighted Witch") ? new Float32Array(basis[1]) : neutral)),
    rerank: async (_q, docs) => docs.map(() => 0),
  };

  await runIngest({ encoder: fakeEncoder, log: () => {} });
  const be = makeBackend();
  try {
    const all = (be as any).db.prepare("SELECT id, key, role, kind, (SELECT COUNT(*) FROM chunks c WHERE c.doc_id = d.id) nc FROM docs d ORDER BY id").all() as any[];
    const byKey = new Map(all.map((r) => [r.key, r]));
    ok(byKey.get("a1").kind === "conversation" && byKey.get("a1").nc > 0, "real finding a1 stays searchable");
    ok(byKey.get("a2").kind === "refusal" && byKey.get("a2").nc === 0, "Gate 1 hard refusal a2 archived with 0 chunks");
    ok(byKey.get("a3").kind === "refusal" && byKey.get("a3").nc === 0, "Gate 2 soft refusal a3 archived with 0 chunks");
    ok(byKey.get("u2").kind === "refusal" && byKey.get("u2").nc === 0, "Gate 3 loop user turn u2 archived with 0 chunks");
    ok(byKey.get("a4").kind === "conversation" && byKey.get("a4").nc > 0, "later real finding a4 stays searchable");

    ok(byKey.get("a5").kind === "conversation" && byKey.get("a5").nc > 0, "a real answer that quotes an error phrase stays searchable");

    const [arch] = be.refusalDocs([byKey.get("a3").id, byKey.get("a1").id]);
    be.restoreRefusals([arch], [[arch.text]], [Array.from(neutral)]);
    const back = (be as any).db.prepare("SELECT kind, (SELECT COUNT(*) FROM chunks c WHERE c.doc_id = d.id) nc FROM docs d WHERE id = ?").get(byKey.get("a3").id) as any;
    ok(back.kind === "conversation" && back.nc === 1 && (be as any).db.prepare("SELECT COUNT(*) n FROM fts JOIN chunks c ON c.id = fts.rowid WHERE fts MATCH 'copyrighted' AND c.doc_id = ?").get(byKey.get("a3").id).n === 1, "a restored turn is searchable again");
    be.archiveRefusals([byKey.get("a3").id]);

    const z = zoom(be, byKey.get("a1").id, { before: 4, after: 4 });
    const zIds = new Set(z?.window.map((w) => w.id) ?? []);
    ok(!zIds.has(byKey.get("a2").id) && !zIds.has(byKey.get("u2").id) && !zIds.has(byKey.get("a3").id) && zIds.has(byKey.get("a4").id),
      "memory_zoom skips kind='refusal' neighbors while keeping real findings");

    const recap = sessionRecap((be as any).db, be, { excludeProjects: [], visible: (ids) => new Set(ids) }, "C:\\demo", "new-session", "codex").join("\n");
    ok(!recap.includes("safeguards flagged") && !recap.includes("copyrighted Witch") && !recap.includes("why did you refuse") && recap.includes("194 bones"),
      "sessionRecap beams real work and drops all archived refusals");
    process.env.MEMHOLE_RECAP = "off";
    const none = sessionRecap((be as any).db, be, { excludeProjects: [], visible: (ids) => new Set(ids) }, process.cwd(), "new-session", "codex").join("\n");
    delete process.env.MEMHOLE_RECAP;
    ok(!/194 bones|Previous session|git state/.test(none), "with recap off, Codex and Antigravity are told nothing of the last chat or of git");
  } finally {
    be.close();
  }

  const curFile = join(proj, "s2.jsonl");
  const hook = spawnSync(process.execPath, [join(process.cwd(), "core", "checkpoint-start.mjs"), "heavy"], {
    input: JSON.stringify({ session_id: "s2", transcript_path: curFile, cwd: "C:\\demo", source: "startup" }),
    env: { ...process.env },
    encoding: "utf8",
  });
  ok(hook.status === 0 && !hook.stdout.includes("safeguards flagged") && hook.stdout.includes("194 bones"),
    "checkpoint-start.mjs skips Claude safeguard/refusal lines when beaming from disk");
} finally {
  rmSync(root, { recursive: true, force: true });
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall refusal shield checks passed");
