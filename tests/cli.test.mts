import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync, statSync, existsSync, readdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { parseArgs, renderSearch, renderZoom, USAGE } from "../core/cli.ts";
import { onnxWeightPath } from "../core/models.ts";
import { earlyCommand, VERSION } from "../core/usage.ts";

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const throws = (fn: () => unknown, re: RegExp) => { try { fn(); return false; } catch (e) { return re.test((e as Error).message); } };
const repoRoot = join(fileURLToPath(import.meta.url), "..", "..");

const s = parseArgs(["how", "did", "we", "fix", "the", "window", "--k", "5", "--project", "G--x", "--agent", "codex", "--sort", "recent", "--no-rerank", "--deep", "--json"]);
ok(s.cmd === "search" && s.args.query === "how did we fix the window", "positional words join into the query");
ok(s.cmd === "search" && s.args.k === 5 && s.args.project === "G--x" && s.args.agent === "codex" && s.args.sort === "recent" && s.args.rerank === false && s.args.depth === "deep" && s.json, "every search flag lands");
const eq = parseArgs(["q", "--source=memory", "--k=3", "--sort=relevance"]);
ok(eq.cmd === "search" && eq.args.source === "memory" && eq.args.k === 3 && eq.args.sort === "relevance", "--flag=value form; relevance is an accepted sort");
ok(parseArgs(["--whole", "hide", "42"]).cmd === "search" && parseArgs(["private", "key", "--whole"]).cmd === "search",
  "whole search treats command names as query text");
const wholeSearch = parseArgs(["--whole", "what did you recommend"]);
ok(wholeSearch.cmd === "search" && wholeSearch.args.depth === "whole", "whole messages");
ok(throws(() => parseArgs(["q", "--deep", "--whole"]), /choose/), "incompatible depths");
const bare = parseArgs(["plain", "query"]);
ok(bare.cmd === "search" && bare.args.k === undefined && bare.args.rerank === undefined && !bare.json, "no flags means defaults stay unset");
const dash = parseArgs(["--", "--not-a-flag"]);
ok(dash.cmd === "search" && dash.args.query === "--not-a-flag", "-- ends flag parsing");
const z = parseArgs(["zoom", "42", "--before", "2", "--after", "0"]);
ok(z.cmd === "zoom" && z.args.id === 42 && z.args.before === 2 && z.args.after === 0, "zoom parses id, before, after");
ok(parseArgs(["--help"]).cmd === "help" && parseArgs(["zoom", "1", "--help"]).cmd === "help", "--help wins everywhere");
const zw = parseArgs(["zoom", "feature", "discussion"]);
ok(zw.cmd === "search" && zw.args.query === "zoom feature discussion", "a query that starts with the word zoom is a search");
const zl = parseArgs(["--", "zoom", "7"]);
ok(zl.cmd === "search" && zl.args.query === "zoom 7", "-- makes even 'zoom 7' a search");
const zn = parseArgs(["zoom", "1", "2"]);
ok(zn.cmd === "search" && zn.args.query === "zoom 1 2", "zoom with two ids is a search, not an error");
ok(throws(() => parseArgs(["zoom"]), /zoom needs an id/), "bare zoom throws");
ok(throws(() => parseArgs([]), /query is empty/) && throws(() => parseArgs([""]), /query is empty/) && throws(() => parseArgs(["  ", ""]), /query is empty/), "no words, an empty word, and blank words throw");
ok(throws(() => parseArgs(["q", "--k", "x"]), /--k needs a whole number from 1 to 30/), "non-integer --k throws");
ok(throws(() => parseArgs(["q", "--k", "0"]), /--k needs/) && throws(() => parseArgs(["q", "--k", "31"]), /--k needs/), "--k 0 and --k 31 throw");
ok((parseArgs(["q", "--k", "30"]) as any).args.k === 30, "--k 30 is the top of the range");
ok(throws(() => parseArgs(["zoom", "1", "--before", "21"]), /--before needs a whole number from 0 to 20/), "--before 21 throws");
ok(throws(() => parseArgs(["q", "--sort", "up"]), /--sort must be one of/), "bad --sort throws");
ok(throws(() => parseArgs(["q", "--source", "web"]), /--source must be one of/), "bad --source throws");
ok(throws(() => parseArgs(["q", "--bogus", "1"]), /unknown flag --bogus/) && throws(() => parseArgs(["--bogus"]), /unknown flag --bogus/), "unknown flag throws, even as the last word");
ok(throws(() => parseArgs(["q", "--k"]), /--k needs a value/), "trailing value flag throws");

ok(parseArgs(["config"]).cmd === "config", "bare config is the subcommand");
const c1 = parseArgs(["config", "dbPath"]);
ok(c1.cmd === "config" && c1.words.join() === "dbPath", "config plus a setting name shows that setting");
const c2 = parseArgs(["config", "searchFast", "on"]);
ok(c2.cmd === "config" && c2.words.join() === "searchFast,on", "config plus a setting and a value sets it");
const ci = parseArgs(["config", "index.folders"]);
ok(ci.cmd === "config" && ci.words.join() === "index.folders", "config plus a setup answer's row shows that row");
const cq = parseArgs(["config", "file", "location"]);
ok(cq.cmd === "search" && cq.args.query === "config file location", "a question that starts with the word config is a search");
const cl = parseArgs(["--", "config"]);
ok(cl.cmd === "search" && cl.args.query === "config", "-- makes even 'config' a search");
ok(USAGE.includes("memhole config"), "usage names the config command");

ok(parseArgs(["mcp"]).cmd === "mcp", "bare mcp is the tool server");
const mq = parseArgs(["mcp", "server", "setup"]);
ok(mq.cmd === "search" && mq.args.query === "mcp server setup", "a question that starts with the word mcp is a search");
const mj = parseArgs(["mcp", "--json"]);
ok(mj.cmd === "search" && mj.args.query === "mcp" && mj.json, "mcp with a flag is a search, since the server takes none");
const ml = parseArgs(["--", "mcp"]);
ok(ml.cmd === "search" && ml.args.query === "mcp", "-- makes even 'mcp' a search");
ok(USAGE.includes("memhole mcp"), "usage names the mcp command");

const rp = parseArgs(["repeats", "12", "7", "12", "--after", "2026-10-03T10:00:00.000Z_3", "--json"]);
ok(parseArgs(["repeats"]).cmd === "repeats" && rp.cmd === "repeats" && rp.args.ids!.join() === "12,7" && rp.args.after === "2026-10-03T10:00:00.000Z_3" && rp.json,
  "bare repeats is the list, and repeats with ids reads those groups once each");
const rq = parseArgs(["repeats", "of", "the", "same", "bug"]), rk = parseArgs(["repeats", "--k", "3"]);
ok(rq.cmd === "search" && rq.args.query === "repeats of the same bug" && rk.cmd === "search" && rk.args.k === 3, "repeats with any other word or flag is a search");
const rm1 = parseArgs(["repeats", "mark", "12", "saved", "my", "skill.md"]), rm2 = parseArgs(["repeats", "mark", "seen"]), ra = parseArgs(["repeats", "--all"]);
ok(rm1.cmd === "repeats-mark" && rm1.args.id === 12 && rm1.args.verdict === "saved" && rm1.args.target === resolve("my skill.md") && rm2.cmd === "repeats-mark" && rm2.args.id === undefined && ra.cmd === "repeats" && ra.args.all === true,
  "repeats mark takes an id, a verdict and the saved file, or seen alone; --all lists the settled groups too");
ok(throws(() => parseArgs(["repeats", "mark"]), /needs an id and a verdict/) && parseArgs(["repeats", "mark", "12", "later"]).cmd === "search" && parseArgs(["repeats", "mark", "12", "dismissed", "x"]).cmd === "search",
  "bare repeats mark throws, and a verdict it does not know or a word too many is a search");
const ro = parseArgs(["repeats", "offer", "12", "rule", "ask-first", "--json"]), rs = parseArgs(["repeats", "save", "12"]), rv = parseArgs(["repeats", "open", "12"]);
ok(ro.cmd === "repeats-draft" && ro.verb === "offer" && ro.id === 12 && ro.kind === "rule" && ro.name === "ask-first" && ro.json && rs.cmd === "repeats-draft" && rs.verb === "save" && rs.id === 12 && rv.cmd === "repeats-draft" && rv.verb === "open",
  "repeats offer takes an id, a kind and a name, and repeats save and repeats open an id");
const sv = parseArgs(["saved", "--json"]), so = parseArgs(["saved", "open", "my", "rule.md"]), sr = parseArgs(["saved", "remove", "x.md", "--yes", "--project", "p"]);
ok(sv.cmd === "saved" && sv.verb === "list" && sv.json && sv.project === resolve(".") && so.cmd === "saved" && so.verb === "open" && so.file === resolve("my rule.md") && !so.yes
  && sr.cmd === "saved" && sr.verb === "remove" && sr.file === resolve("x.md") && sr.yes && sr.project === resolve("p"),
  "bare saved is the list, saved open and saved remove take a file, and --project names the project whose files are listed");
const sd = parseArgs(["saved", "disable", "my", "rule.md"]), se = parseArgs(["saved", "enable", "x.md"]);
ok(sd.cmd === "saved" && sd.verb === "disable" && sd.file === resolve("my rule.md") && se.cmd === "saved" && se.verb === "enable" && parseArgs(["saved", "disable"]).cmd === "search", "saved disable and saved enable take a file, and with none they are a search");
const sq = parseArgs(["saved", "files", "of", "mine"]);
ok(sq.cmd === "search" && sq.args.query === "saved files of mine" && parseArgs(["saved", "open"]).cmd === "search" && parseArgs(["saved", "--k", "3"]).cmd === "search", "saved with any other word or flag, or open with no file, is a search");
ok(parseArgs(["repeats", "offer", "12", "rule"]).cmd === "search" && parseArgs(["repeats", "save", "12", "now"]).cmd === "search" && parseArgs(["repeats", "save", "it"]).cmd === "search" && parseArgs(["repeats", "mark", "12", "offered", "x.md"]).cmd === "search",
  "a word too few or too many after offer or save is a search, and offered is no verdict a person gives");

const hit = { id: 7, source: "transcript", agent: "codex", project: "G--p", role: "assistant", ts: "2026-09-09T18:00:00Z", path: "/t/x.jsonl", score: 0.03, identifiers: ["TODO.md", "#12"], text: "line one\nline two" };
const md = renderSearch("the query", [hit]);
ok(md.startsWith("# memhole: the query"), "search render leads with the query");
ok(md.includes("## 1. id 7 · transcript · codex · G--p · assistant · 2026-09-09T18:00:00Z"), "hit heading carries id, source, agent, project, role, ts");
ok(md.includes("identifiers: TODO.md, #12") && md.includes("path: /t/x.jsonl"), "hit shows path and identifiers");
ok(md.includes("> line one\n> line two"), "every text line is quoted");
ok(md.includes("memhole zoom <id>"), "render names the next hop");
ok(!renderSearch("q", [{ ...hit, identifiers: [] }]).includes("identifiers:"), "no identifiers line when there are none");
const deep = renderSearch("q", { depth: "deep", keep_going: "KEEP GOING", results: [hit] });
ok(deep.includes("deep pass") && deep.indexOf("KEEP GOING") > deep.indexOf("## 1."), "deep render puts the hits before the directive");
const err = renderSearch("q", { error: 'no project matches "x"', requested: "x", known_keys: ["G--a", "G--b"], hint: "pick one" });
ok(err.startsWith('error: no project matches "x"') && err.includes("G--a, G--b") && err.includes("pick one"), "project miss renders error, keys, hint");
ok(renderSearch("q", []).includes("0 hit(s)") && !renderSearch("q", []).includes("zoom <id>"), "empty result says 0 hits and skips the next hop");

const zm = renderZoom(7, { more_before: 1, more_after: 0, hint: "clipped window", turns: [
  { id: 6, role: "user", ts: "t1", text: "before" },
  { id: 7, role: "assistant", ts: "t2", target: true, text: "the target" },
  { id: 8, role: "user", ts: "t3", truncated: true, text: "after…" },
] });
ok(zm.startsWith("# memhole zoom 7") && zm.includes("clipped window"), "zoom render leads with the id and the hint");
ok(zm.includes("## >> id 7 · assistant · t2") && zm.includes("## id 6 · user · t1") && zm.includes("· truncated"), "target is marked, truncation is marked");
ok(zm.includes("\nthe target\n") && !zm.includes("> the target"), "zoom prints the full text unquoted");
ok(renderZoom(1, { error: "no doc with id 1" }) === "error: no doc with id 1", "zoom miss renders the error");

ok(onnxWeightPath("C", "a/b", "q8") === join("C", "a/b", "onnx", "model_quantized.onnx") && onnxWeightPath("C", "a/b", "fp16") === join("C", "a/b", "onnx", "model_fp16.onnx") && onnxWeightPath("C", "a/b", "fp32") === join("C", "a/b", "onnx", "model.onnx"),
  "onnxWeightPath maps q8 / fp16 / fp32 to transformers.js file names");

{
  const TOKENS = ["--help", "--help=x", "--version", "--", "--project", "--k", "--json", "--bogus", "q", "repeats", "backup", "to", "--backup", "--verify", "--replace", "--take-over", "restore", "from", "finish", "--previous", "--without-files", "--at"];
  const shapes: string[][] = [[]];
  for (let len = 1; len <= 3; len++) {
    const prev = shapes.filter((s) => s.length === len - 1);
    for (const s of prev) for (const t of TOKENS) shapes.push([...s, t]);
  }
  const disagree = shapes.filter((argv) => {
    let wanted: "help" | "version" | null = null;
    try {
      const cmd = parseArgs(argv).cmd;
      wanted = cmd === "help" || cmd === "version" ? cmd : null;
    } catch { wanted = null; }
    return earlyCommand(argv) !== wanted;
  });
  ok(disagree.length === 0,
    `earlyCommand matches parseArgs on all ${shapes.length} shapes${disagree.length ? `; first miss [${disagree[0].join(" ")}]` : ""}`);
  ok(earlyCommand(["--version", "--help"]) === "help" && earlyCommand(["--help", "--version"]) === "help",
    "--help wins over --version in either order");
  ok(VERSION === "dev", "from source VERSION falls back to dev; the build injects the real one");
}

const bundle = join(repoRoot, "dist", "memhole.mjs");
if (!existsSync(bundle)) {
  console.log("skip  dist/ tests: no dist/memhole.mjs — run `npm run build` first");
} else {
  const sandbox = mkdtempSync(join(tmpdir(), "ms-home-"));
  process.on("exit", () => { try { rmSync(sandbox, { recursive: true, force: true }); } catch {  } });
  const isolated = { ...process.env, MEMHOLE_HOME: sandbox, ONNX_CACHE_DIR: join(sandbox, "onnx") };
  const run = (args: string[], env: NodeJS.ProcessEnv = isolated) =>
    spawnSync(process.execPath, [bundle, ...args], { encoding: "utf8", env });

  const text = readFileSync(bundle, "utf8");
  ok(text.startsWith("#!/usr/bin/env node\n"), "the bundle opens with a node shebang and no carriage return");
  ok((text.match(/^#!/gm) || []).length === 1, "exactly one shebang, so a rebuild cannot stack them");
  ok(!/^import .*(better-sqlite3|sqlite-vec|@huggingface)/m.test(text), "the entry chunk statically imports no native module");

  const pkgVersion = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")).version;
  const bver = run(["--version"]);
  ok(bver.status === 0 && bver.stdout.trim() === pkgVersion,
    `bundle --version prints ${pkgVersion}: got ${JSON.stringify(bver.stdout.trim())}`);
  ok(bver.stderr === "", "memhole says nothing about its old name");
  const oldName = join(repoRoot, "dist", "memsearch.mjs");
  const viaOld = spawnSync(process.execPath, [oldName, "--version"], { encoding: "utf8", env: isolated });
  ok(readFileSync(oldName, "utf8").startsWith("#!/usr/bin/env node\n") && viaOld.status === 0 && viaOld.stdout.trim() === pkgVersion
    && /`memsearch` is now `memhole`/.test(viaOld.stderr), `memsearch prints the version and names memhole: exit ${viaOld.status}, ${viaOld.stderr.trim()}`);

  const bhelp = run(["--help"]);
  ok(bhelp.status === 0 && bhelp.stdout.includes("usage:") && bhelp.stderr === "", `bundle --help: exit ${bhelp.status}`);
  const bempty = run(["", "--json"]);
  ok(bempty.status === 2 && bempty.stdout === "" && /query is empty/.test(bempty.stderr), `bundle empty query: exit ${bempty.status}`);
  const bbogus = run(["--bogus"]);
  ok(bbogus.status === 2 && /unknown flag/.test(bbogus.stderr), `bundle unknown flag: exit ${bbogus.status}`);

  const broken = { ...isolated, EMBED_URL: "not a url" };
  const sanity = run(["q"], broken);
  ok(sanity.status === 1 && /EMBED_URL/.test(sanity.stderr), `a broken config really does fail the normal path: exit ${sanity.status}`);
  for (const argv of [["--help"], ["zoom", "1", "--help"], ["--help=x"], ["--project", "--", "--help"], ["--k", "5", "--help"], ["restore", "finish", "--without-files", "--help"], ["restore", "from", "x", "--previous", "--help"], ["--version"]]) {
    const r = run(argv, broken);
    const wanted = argv.includes("--version") ? pkgVersion : "usage:";
    ok(r.status === 0 && r.stdout.startsWith(wanted), `answered without loading the config: [${argv.join(" ")}] exit ${r.status}`);
  }
  for (const argv of [["--", "--help"], ["--bogus", "--help"]]) {
    const r = run(argv, broken);
    ok(r.status !== 0 && !r.stdout.startsWith("usage:"), `not help, so it reaches the parser: [${argv.join(" ")}] exit ${r.status}`);
  }

  const counter = join(sandbox, "count-workers.mjs");
  writeFileSync(counter, [
    'import module from "node:module";',
    'import wt from "node:worker_threads";',
    "let n = 0;",
    "const Base = wt.Worker;",
    "wt.Worker = class extends Base { constructor(...a) { n++; super(...a); } };",
    "module.syncBuiltinESMExports();",
    'process.on("exit", () => process.stderr.write(`workers=${n}\\n`));',
  ].join("\n"));
  const short = spawnSync(process.execPath, ["--import", pathToFileURL(counter).href, bundle, "config", "--json"], { encoding: "utf8", env: isolated });
  ok(short.status === 0 && short.stderr.trim().endsWith("workers=0"),
    `a short command starts no model thread: exit ${short.status}, ${short.stderr.trim().split("\n").at(-1)}`);

  const savedEnv = { ...isolated, CLAUDE_HOME: join(sandbox, "claude"), HOME: sandbox, USERPROFILE: sandbox };
  const aSkill = join(sandbox, "claude", "skills", "show-board", "SKILL.md"), aNote = join(sandbox, "mem", "where-logs.md");
  for (const f of [aSkill, aNote]) { mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "words\n"); }
  const savedList = run(["saved", "--json", "--project", sandbox], savedEnv);
  const savedRows = savedList.status === 0 ? (JSON.parse(savedList.stdout).rows as { kind: string; path: string }[]) : [];
  ok(savedRows.map((r) => `${r.kind} ${r.path}`).join() === `workflow ${aSkill},note ${aNote}`, `the shipped saved lists the skill and the note: exit ${savedList.status} ${savedList.stderr.slice(0, 200)}`);
  const unasked = spawnSync(process.execPath, [bundle, "saved", "remove", aNote, "--project", sandbox], { encoding: "utf8", env: savedEnv, input: "" });
  ok(unasked.status === 1 && /--yes/.test(unasked.stderr) && existsSync(aNote), "saved remove with no terminal and no --yes deletes nothing and says how to confirm");
  const removedNote = run(["saved", "remove", aNote, "--yes", "--json", "--project", sandbox], savedEnv);
  ok(removedNote.status === 0 && JSON.parse(removedNote.stdout).removed === aNote && !existsSync(aNote) && existsSync(aSkill), "saved remove --yes deletes that file alone");
  const stray = join(sandbox, "stray.md");
  writeFileSync(stray, "words\n");
  ok(run(["saved", "remove", stray, "--yes", "--project", sandbox], savedEnv).status === 1 && existsSync(stray), "saved remove refuses a file the list does not hold");
  const offSkill = join(sandbox, "claude", "memhole-disabled", "skills", "show-board", "SKILL.md");
  const disabled = run(["saved", "disable", aSkill, "--json", "--project", sandbox], savedEnv);
  const listedOff = JSON.parse(run(["saved", "--json", "--project", sandbox], savedEnv).stdout).rows as { path: string; disabled?: boolean }[];
  ok(disabled.status === 0 && JSON.parse(disabled.stdout).to === offSkill && !existsSync(aSkill) && existsSync(offSkill) && listedOff.some((r) => r.path === offSkill && r.disabled === true),
    `the shipped saved disable moves the skill out of the folder Claude Code reads and lists it as disabled: exit ${disabled.status} ${disabled.stderr.slice(0, 200)}`);
  const enabled = run(["saved", "enable", offSkill, "--json", "--project", sandbox], savedEnv);
  ok(enabled.status === 0 && existsSync(aSkill) && !existsSync(offSkill), "the shipped saved enable puts it back");

  const answerHome = mkdtempSync(join(tmpdir(), "ms-answer-"));
  process.on("exit", () => { try { rmSync(answerHome, { recursive: true, force: true }); } catch {  } });
  const answerEnv = { ...isolated, MEMHOLE_HOME: answerHome, CLAUDE_HOME: join(answerHome, "claude"), HOME: answerHome, USERPROFILE: answerHome };
  const keyed = join(answerHome, "repeats-drafts", "workflow", "answer-me.md"), skillText = "---\nname: answer-me\ndescription: Answer me.\n---\n";
  mkdirSync(join(keyed, ".."), { recursive: true });
  writeFileSync(keyed, skillText);
  writeFileSync(join(answerHome, "repeats.json"), JSON.stringify({ v: 1, marks: { "00000000000000aa": { verdict: "offered", at: "2026-11-15T00:00:00.000Z", target: keyed } } }));
  const answered = run(["repeats", "answer", "00000000000000aa", "save", "--json"], answerEnv);
  const answeredTo = join(answerHome, "claude", "skills", "answer-me", "SKILL.md");
  ok(answered.status === 0 && JSON.parse(answered.stdout).file === answeredTo && readFileSync(answeredTo, "utf8") === skillText && !existsSync(join(answerHome, "memory.db")),
    `the shipped repeats answer saves the draft with no index: exit ${answered.status} ${answered.stderr.slice(0, 200)}`);
  ok(run(["repeats", "answer", "00000000000000aa", "save"], answerEnv).status === 1 && run(["repeats", "answer", "../x", "save"], answerEnv).status === 2, "a second answer is refused, and a malformed one is a usage error");
  const due = run(["repeats", "due", "--json"], answerEnv), dueRes = due.status === 0 ? JSON.parse(due.stdout) : {};
  ok(dueRes.saved === 1 && dueRes.streak === 0 && Date.parse(dueRes.next) - Date.now() > 6 * 86_400_000 && !("candidates" in dueRes) && !existsSync(join(answerHome, "memory.db")),
    `the shipped repeats due counts the answer, waits a week and opens no index: exit ${due.status} ${due.stderr.slice(0, 200)}`);
  const drafted = spawnSync(process.execPath, [bundle, "repeats", "draft", "00000000000000bb", "rule", "keyed-rule", "--json"], { encoding: "utf8", env: answerEnv, input: "Say it plainly.\n" });
  ok(drafted.status === 0 && JSON.parse(drafted.stdout).verdict === "offered" && readFileSync(join(answerHome, "repeats-drafts", "rule", "keyed-rule.md"), "utf8") === "Say it plainly.\n" && !existsSync(join(answerHome, "memory.db")),
    `the shipped repeats draft keeps a draft by key with no index: exit ${drafted.status} ${drafted.stderr.slice(0, 200)}`);
  const stale = spawnSync(process.execPath, [bundle, "repeats", "draft", "00000000000000bb", "rule", "keyed-rule", "--new-only", "--json"],
    { encoding: "utf8", env: answerEnv, input: "A stale Claude draft.\n" });
  ok(stale.status === 1 && readFileSync(join(answerHome, "repeats-drafts", "rule", "keyed-rule.md"), "utf8") === "Say it plainly.\n",
    "a second client cannot overwrite an inbox draft using --new-only");

  const hooksBox = mkdtempSync(join(tmpdir(), "ms-hooks-cli-"));
  process.on("exit", () => { try { rmSync(hooksBox, { recursive: true, force: true }); } catch {  } });
  const hooksEnv = { ...isolated, MEMHOLE_HOME: join(hooksBox, "home"), PI_CODING_AGENT_DIR: join(hooksBox, "pi"), XDG_CONFIG_HOME: join(hooksBox, "xdg"), MEMHOLE_ANTIGRAVITY_HOME: join(hooksBox, "gemini", "antigravity-cli") };
  for (const agent of ["pi", "antigravity"]) {
    const added = run(["hooks", "add", agent], hooksEnv)
    ok(added.status === 0 && added.stdout.trimEnd().split("\n").at(-1)?.startsWith("Look for mem ✓") === true,
      `hooks add explains the footer after installing ${agent}`)
  }
  const piExt = join(hooksBox, "pi", "extensions", "memhole.js");
  writeFileSync(piExt, "// Written by memhole hooks add pi\n// old\n");
  const syncOk = run(["hooks", "sync", "--json"], hooksEnv);
  const syncJson = syncOk.status === 0 ? JSON.parse(syncOk.stdout) : null;
  ok(syncOk.status === 0 && syncJson?.updated?.some((r: { agent: string }) => r.agent === "pi") && syncJson?.current?.some((r: { agent: string }) => r.agent === "antigravity") && syncJson?.skipped?.some((r: { agent: string; reason: string }) => r.agent === "opencode" && r.reason === "off"),
    `shipped hooks sync --json updates stale pi and reports current/skipped (exit ${syncOk.status})`);
  const agyAgents = join(hooksBox, "gemini", "config", "plugins", "memhole", "rules", "AGENTS.md");
  rmSync(agyAgents); mkdirSync(agyAgents);
  const syncFail = run(["hooks", "sync", "--json"], hooksEnv);
  const failJson = syncFail.stdout ? JSON.parse(syncFail.stdout) : null;
  ok(syncFail.status === 1 && failJson?.failed?.some((r: { agent: string }) => r.agent === "antigravity"), `shipped hooks sync exits 1 on partial failure (exit ${syncFail.status})`);
  ok(run(["hooks", "sync", "extra"], hooksEnv).status === 2 && run(["hooks", "sync", "--k", "5"], hooksEnv).status === 2, "shipped hooks sync returns usage exit 2 on invalid args/flags");
  const oc = run(["hooks", "add", "opencode"], hooksEnv)
  ok(oc.status === 0 && oc.stdout.includes("OpenCode shows the footer in V2.") && oc.stdout.includes("\nLook for mem ✓"),
    "hooks add scopes the OpenCode hint to V2")
  const addedJson = run(["hooks", "add", "pi", "--json"], hooksEnv)
  ok(addedJson.status === 0 && JSON.parse(addedJson.stdout).state === "on", "hooks add keeps JSON output parseable")

  const linkDir = mkdtempSync(join(tmpdir(), "ms-link-"));
  try {
    const link = join(linkDir, "memhole.mjs");
    let linked = true;
    try { symlinkSync(bundle, link, "file"); } catch { linked = false; }
    if (linked) {
      const viaLink = spawnSync(process.execPath, [link, "--help"], { encoding: "utf8", env: isolated });
      ok(viaLink.status === 0 && viaLink.stdout.includes("usage:"), `runs through a symlink: exit ${viaLink.status}`);
    } else {
      console.log("skip  symlink test (this machine will not create one)");
    }
  } finally {
    try { rmSync(linkDir, { recursive: true, force: true }); } catch {  }
  }
}

const codexDelete=parseArgs(['rm','17','--codex-index-only','--yes']);
ok(codexDelete.cmd==='rm' && codexDelete.codexIndexOnly===true && codexDelete.yes,'Codex local index-only deletion has an explicit flag');

const hs = parseArgs(["hooks", "sync"]), hsj = parseArgs(["hooks", "sync", "--json"]);
ok(hs.cmd === "hooks" && hs.verb === "sync" && !hs.json && hsj.cmd === "hooks" && hsj.verb === "sync" && hsj.json, "hooks sync parses with and without --json");
ok(throws(() => parseArgs(["hooks", "sync", "pi"]), /takes no arguments/), "hooks sync rejects extra positional args");
ok(throws(() => parseArgs(["hooks", "sync", "--k", "5"]), /does not accept --k/), "hooks sync rejects unsupported flags");
const hsl = parseArgs(["--", "hooks", "sync"]), hsw = parseArgs(["--whole", "hooks", "sync"]);
ok(hsl.cmd === "search" && hsl.args.query === "hooks sync" && hsw.cmd === "search" && hsw.args.depth === "whole" && hsw.args.query === "hooks sync",
  "-- hooks sync and --whole hooks sync stay searches");
ok(USAGE.includes("hooks") && USAGE.includes("sync"), "usage documents hooks sync");
{
  const at = (...more: string[]) => { try { const c = parseArgs(["restore", "from", "x", ...more]); return c.cmd === "restore" && c.verb === "from" ? String(c.at) : c.cmd; } catch (e) { return `error: ${(e as Error).message}`; } };
  ok(at() === "null" && at("--at", "2026-12-29") === "2026-12-29" && at("--at", "list") === "list" && /^error: --at takes a day/.test(at("--at", "yesterday")) && /^error: --at takes a day/.test(at("--at", "2026-13-40")) && /^error: --at names the backup itself/.test(at("--at", "2026-12-29", "--previous")),
    `restore from takes --at with a day or the word list, and refuses another word, a day that is none and --previous beside it (${at("--at", "2026-13-40")})`);
  let finish = ""; try { parseArgs(["restore", "finish", "--at", "list"]); } catch (e) { finish = (e as Error).message; }
  ok(finish === "--at goes with memhole restore from <folder>", `restore finish refuses --at (${finish})`);
}
ok(USAGE.includes("\n  memhole restore from <folder> [--previous] [--at <day>|list]\n  memhole restore finish --without-files\n") && !/cannot restore/.test(USAGE) && /"backup", "restore", "mcp"/.test(USAGE),
  "usage has both forms of restore beside the backup's, lists the word among those that can start a search, and no longer says that this version cannot restore");
console.log(failed ? `\n${failed} FAILED` : "\nall cli tests passed");
process.exit(failed ? 1 : 0);
