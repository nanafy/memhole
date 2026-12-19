import { closeSync, existsSync, mkdtempSync, mkdirSync, openSync, readFileSync, writeFileSync, rmSync, utimesSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
import * as sqliteVec from "sqlite-vec";
import { fakeEmbed } from "./fixture/fake-encoder.mjs";

(globalThis as any).fetch = async (_url: string, init: { body: string }) => {
  const inputs: string[] = JSON.parse(init.body).input;
  return { ok: true, status: 200, json: async () => ({ data: inputs.map((s) => ({ embedding: Array.from(fakeEmbed(s)) })) }) } as unknown as Response;
};

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };

const ids = ["11111111-1111-4111-8111-111111111111", "99999999-9999-4999-8999-999999999999"];
const K = "55555555-5555-4555-8555-555555555555";

async function scenario(forgottenFirst: boolean, tag: string) {
  const [A, F] = forgottenFirst ? ids : [...ids].reverse();
  const root = mkdtempSync(join(tmpdir(), "ms-forget-sweep-"));
  const claudeHome = join(root, "claude");
  const projects = join(claudeHome, "projects");
  const config = join(root, "config.json");
  for (const [k, v] of Object.entries({
    MEMHOLE_HOME: root, MEMHOLE_CONFIG: config, CLAUDE_PROJECTS_DIR: projects, CLAUDE_CONFIG_DIR: claudeHome,
    CODEX_HOME: join(root, "codex"), MEMHOLE_ANTIGRAVITY_HOME: join(root, "agy"), HERMES_HOME: join(root, "hermes"), PI_CODING_AGENT_SESSION_DIR: join(root, "pi"), OPENCODE_DB: join(root, "opencode.db"),
    MEMHOLE_DB: join(root, "index.db"), CLAUDE_PROJECT_DIR: join(root, "elsewhere"),
  })) process.env[k] = v;
  writeFileSync(config, "{}");
  const { runIngest } = await import("../core/ingest.ts");
  const { getConfig } = await import("../core/config.ts");
  const { makeBackend } = await import("../core/backend.ts");
  const { READERS } = await import("../core/harnesses.ts");
  const { forgetWaiting, STAGING } = await import("../core/forget-sweep.ts");
  const claude = READERS.find((r) => r.id === "claude")!;

  const proj = join(projects, "C--work");
  const forkProject = forgottenFirst ? "C--xhome" : "C--home";
  const home = join(projects, forkProject);
  mkdirSync(join(proj, A, "subagents"), { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(join(proj, A, "tool-results"), { recursive: true });
  let n = 0;
  const line = (sid: string, uuid: string, text: string, slug?: string) => JSON.stringify({ type: "user", uuid, sessionId: sid, ...(slug ? { slug } : {}), timestamp: `2026-08-01T10:${String(++n).padStart(2, "0")}:00.000Z`, message: { role: "user", content: text } }) + "\n";
  const file = (sid: string) => join(proj, `${sid}.jsonl`);
  writeFileSync(file(A), line(A, "ua1", "walrus shared opening line", "forked-plan-words") + line(A, "ua2", "walrus zqxcanary secret only in the forgotten chat", "lonely-plan-words") + line(A, "ua4", "walrus turn of a parent chat whose file is gone"));
  const P = "00000000-0000-4000-8000-000000000000";
  writeFileSync(file(P), line(P, "ua4", "walrus turn of a parent chat whose file is gone"));
  writeFileSync(join(proj, A, "subagents", "agent-x.jsonl"), line(A, "ua3", "walrus subagent prompt of the forgotten chat"));
  writeFileSync(join(proj, A, "tool-results", "out.txt"), "saved tool output");
  const forkFile = join(home, `${F}.jsonl`);
  writeFileSync(forkFile, line(F, "ua1", "walrus shared opening line", "forked-plan-words") + line(F, "uf1", "walrus line only in the fork"));
  writeFileSync(file(K), line(K, "uk1", "walrus line in an unrelated chat"));
  await runIngest({ log: () => {} });
  rmSync(file(P));

  const db = () => new Database(getConfig().dbPath, { readonly: true });
  const rowOf = (text: string) => { const d = db(); try { return d.prepare("SELECT session_id, path FROM docs WHERE text LIKE ?").get(`%${text}%`) as { session_id: string; path: string } | undefined; } finally { d.close(); } };
  const firstOwner = rowOf("shared opening line")?.session_id;
  ok(firstOwner === (forgottenFirst ? A : F), `${tag}: the shared turn is first stored under the file read first`);

  writeFileSync(config, JSON.stringify({ forget: [{ session: A }] }));
  const old = new Date(Date.now() - 600_000);
  for (const f of [file(A), join(proj, A, "subagents", "agent-x.jsonl"), forkFile, file(K)]) utimesSync(f, old, old);
  const secret = (() => {
    const d = new Database(getConfig().dbPath, { readonly: true });
    sqliteVec.load(d);
    try { return d.prepare("SELECT v.embedding e FROM vec v JOIN chunks c ON c.id = v.rowid JOIN docs t ON t.id = c.doc_id WHERE t.text LIKE '%zqxcanary%'").get() as { e: Buffer }; } finally { d.close(); }
  })().e;
  const at = [...Array(secret.length / 4).keys()].filter((i) => secret.readFloatLE(i * 4) !== 0);
  const pair = at.slice(1).map((b, i) => [at[i], b]).sort((x, y) => (x[1] - x[0]) - (y[1] - y[0]))[0];
  const piece = secret.subarray(pair[0] * 4, pair[1] * 4 + 4);
  const vectorThere = () => [getConfig().dbPath, getConfig().dbPath + "-wal"].filter(existsSync).some((p) => readFileSync(p).includes(piece));

  const w = new Database(getConfig().dbPath);
  w.prepare("UPDATE docs SET key = NULL WHERE text LIKE '%shared opening line%'").run();
  w.close();
  const be = makeBackend(getConfig().dbPath);
  ok((await forgetWaiting(be, projects, false)).sessions.length === 0 && existsSync(file(A)),
    `${tag}: with no sessions folder to tell a running chat from a closed one, nothing is removed`);
  mkdirSync(join(claudeHome, "sessions"), { recursive: true });
  be.checkpointTruncate();
  const vectorBefore = vectorThere();
  const tombBefore = (() => { const d = db(); try { return d.prepare("SELECT COUNT(*) n FROM sync_tomb").get() as { n: number }; } finally { d.close(); } })().n;
  const held = openSync(join(proj, A, "subagents", "agent-x.jsonl"), "r");
  const logs: string[] = [];
  const blocked = await forgetWaiting(be, projects, false, Date.now(), (s) => logs.push(s));
  closeSync(held);
  if (process.platform === "win32" && blocked.sessions.length === 0) {
    ok(existsSync(file(A)) && existsSync(join(proj, A)) && !!rowOf("zqxcanary") && /cannot move yet/.test(logs.join("")),
      `${tag}: a run that cannot move every file removes nothing, neither files nor rows`);
  } else console.log(`skip  ${tag}: this system moves a folder with a file open in it`);

  const run = blocked.sessions.length ? blocked : await forgetWaiting(be, projects, false, Date.now(), (s) => logs.push(s));
  ok(run.sessions.join() === A, `${tag}: the closed, quiet forgotten chat is forgotten`);
  ok(!existsSync(file(A)) && !existsSync(join(proj, A)) && !existsSync(join(claudeHome, STAGING, A)), `${tag}: its log, its folder and the staging copy are gone`);
  ok(!rowOf("zqxcanary") && !rowOf("subagent prompt of the forgotten"), `${tag}: its own turns leave the index`);
  ok(JSON.stringify(JSON.parse(readFileSync(config, "utf8")).forget[0].plans) === '["lonely-plan-words"]',
    `${tag}: the slug of the chat's own plan is recorded before its log goes, and the slug the fork also names is not`);
  const shared = rowOf("shared opening line");
  const sharedProject = (() => { const d = db(); try { return (d.prepare("SELECT project FROM docs WHERE text LIKE '%shared opening line%'").get() as { project: string } | undefined)?.project; } finally { d.close(); } })();
  ok(shared?.session_id === F && dirname(shared.path).endsWith(forkProject) && sharedProject === forkProject, `${tag}: the turn the fork also holds stays, filed under the fork and its project`);

  const d = db();
  const tombed = d.prepare("SELECT 1 FROM sync_tomb WHERE hash = ?");
  const stored = d.prepare("SELECT 1 FROM docs WHERE hash = ?");
  let intact = true;
  for (const f of [forkFile, file(K)]) for (const r of await claude.rows(f, { redactSecrets: false })) if (tombed.get(r.hash) || !stored.get(r.hash)) intact = false;
  const tombAfter = (d.prepare("SELECT COUNT(*) n FROM sync_tomb").get() as { n: number }).n;
  d.close();
  ok(intact, `${tag}: every turn of the fork and of the other chat is still stored and not tombed`);
  ok(rowOf("parent chat whose file is gone")?.session_id === P, `${tag}: a turn stored under a parent chat whose file is gone stays in the index, untombed`);
  ok(tombAfter - tombBefore === 2, `${tag}: exactly the forgotten chat's two own turns are tombed (${tombAfter - tombBefore})`);

  const bytes = [getConfig().dbPath, getConfig().dbPath + "-wal"].filter(existsSync).map((p) => readFileSync(p).toString("latin1")).join("");
  ok(!bytes.includes("zqxcanar"), `${tag}: no byte of the removed text is left in memory.db or its log`);
  ok(vectorBefore && !vectorThere(), `${tag}: the removed turn's vector was in the file before and is not after`);
  const v = new Database(getConfig().dbPath);
  const fts = (v.prepare("SELECT name FROM sqlite_master WHERE sql LIKE '%USING fts5%'").all() as { name: string }[]).map((r) => r.name);
  let terms = 0;
  for (const t of fts) {
    v.exec(`CREATE VIRTUAL TABLE temp.vocab_${t} USING fts5vocab(main, ${t}, 'row')`);
    terms += (v.prepare(`SELECT COUNT(*) n FROM temp.vocab_${t} WHERE term LIKE 'zqx%'`).get() as { n: number }).n;
  }
  v.close();
  ok(fts.length > 0 && terms === 0, `${tag}: the keyword index no longer knows the removed word`);

  const Z = "77777777-7777-4777-8777-777777777777";
  writeFileSync(file(Z), line(Z, "ua2", "walrus zqxcanary secret only in the forgotten chat") + line(Z, "uz1", "walrus a new chat"));
  be.close();
  await runIngest({ log: () => {} });
  ok(!rowOf("zqxcanary") && !!rowOf("a new chat"), `${tag}: a copy of a removed turn that turns up later is not stored again`);
  const be2 = makeBackend(getConfig().dbPath);
  ok((await forgetWaiting(be2, projects, false)).sessions.length === 0, `${tag}: a second run finds nothing to do`);

  const L = "33333333-3333-4333-8333-333333333333";
  writeFileSync(file(L), line(L, "ul1", "walrus line in a running chat"));
  writeFileSync(join(claudeHome, "sessions", `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: L }));
  writeFileSync(config, JSON.stringify({ forget: [{ session: A }, { session: L }, { session: Z }] }));
  utimesSync(file(Z), new Date(), new Date());
  ok((await forgetWaiting(be2, projects, false)).sessions.length === 0 && existsSync(file(L)) && existsSync(file(Z)),
    `${tag}: a chat that still runs, and one written a moment ago, are left for a later sweep`);
  be2.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 5 });
}

if (process.env.FORGET_SWEEP_SECOND) await scenario(false, "fork read first");
else {
  await scenario(true, "forgotten chat read first");
  const { spawnSync } = await import("node:child_process");
  const r = spawnSync(process.execPath, ["--import", "tsx", import.meta.filename], { env: { ...process.env, FORGET_SWEEP_SECOND: "1" }, stdio: "inherit" });
  if (r.status !== 0) failed++;
}
if (failed) { console.error(`\n${failed} forget-sweep check(s) failed`); process.exit(1); }
console.log("\nall forget-sweep checks passed");
