import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fakeEmbed, fakeEncoder } from "./fixture/fake-encoder.mjs";

const root = mkdtempSync(join(tmpdir(), "ms-hits-"));
writeFileSync(join(root, "config.json"), "{}");
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "index.db");
const { makeBackend } = await import("../core/backend.ts");
const { hybridSearch } = await import("../core/search.ts");
const { searchTool } = await import("../core/tools.ts");
const { renderSearch } = await import("../core/cli.ts");
const { shownMessages } = await import("../core/whole-turns.mjs");

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const be = makeBackend();
const row = (hash: string, text: string, source = "memory") =>
  ({ source, project: "p", session_id: null, role: null, ts: "2026-10-27T10:00:00.000Z", path: `/notes/${hash}.md`, text, hash, kind: "conversation" as const, agent: "claude", tool: null });
const write = (r: ReturnType<typeof row>, machine: string | null) => {
  be.writeRows([r], [[r.text]], [Array.from(fakeEmbed(r.text))], { machine });
  return (be as any).db.prepare("SELECT MAX(id) FROM docs").pluck().get() as number;
};
const note = "the chip on Friday runs at 48 MHz and needs the second crystal";
const copy = write(row("same", note), "m-laptop");
const own = write(row("same", note), null);
const turn = write(row("turn", "the second crystal on the chip board runs at 32 kHz", "transcript"), "m-laptop");
const mine = write(row("mine", "the chip's crystal was left for Friday", "transcript"), null);
be.setSyncMeta("sync_machines", JSON.stringify({ "m-laptop": "laptop" }));

const query = "chip crystal Friday";
const hits = await hybridSearch(be, query, 3, {}, "relevance", false, fakeEncoder);
const ids = hits.map((h) => h.id);
ok(ids.length === 3 && ids.includes(own) && !ids.includes(copy) && ids.includes(turn) && ids.includes(mine),
  `copies of one note from two machines take one place, this machine's own (${ids.join()}; own ${own}, copy ${copy})`);

const res = await searchTool(be, { query, k: 3, depth: "normal", rerank: false }, {}, fakeEncoder);
const shown = shownMessages(res);
const from = (id: number) => shown.find((h) => h.id === id)?.machine;
const text = renderSearch(query, res);
ok(from(turn) === "laptop" && from(own) === undefined && from(mine) === undefined && text.includes(`id ${turn} · transcript`) && /id \d+ .* · from laptop/.test(text),
  `a hit from another machine names it, in the result and in the command's output (${shown.map((h) => `${h.id}:${h.machine ?? "-"}`).join()})`);

const whole = await searchTool(be, { query, depth: "whole", rerank: false }, {}, fakeEncoder);
ok("whole" in whole && renderSearch(query, whole).includes("from laptop"), "whole search names a remote machine");
be.close();
rmSync(root, { recursive: true, force: true });
console.log(failed === 0 ? "\nALL GREEN" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
