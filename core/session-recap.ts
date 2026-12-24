import type Database from "better-sqlite3";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SqliteBackend } from "./backend.ts";
import { projectKey } from "./harnesses.ts";
import { resolveProjectKeys } from "./projects.ts";
import { startedChats } from "./started.mjs";
import { readUserConfigOrNull, wantsRecap } from "./user-config.mjs";
import type { currentGate } from "./visibility.ts";

type Gate = NonNullable<ReturnType<typeof currentGate>>;

export function sessionRecap(db: Database.Database, be: SqliteBackend, gate: Gate, cwd: string, session: string, agent: string, wanted = wantsRecap()): string[] {
  const out: string[] = [];
  const keys = wanted ? resolveProjectKeys(be.distinctProjects(), projectKey(cwd)).keys : [];
  if (keys.length) {
    const previous = db.prepare(`SELECT session_id,MAX(ts) recent FROM docs WHERE project IN (${keys.map(() => "?").join(",")}) AND session_id IS NOT NULL AND session_id<>? AND session_id NOT IN (SELECT value FROM json_each(?)) AND kind='conversation' GROUP BY session_id ORDER BY recent DESC LIMIT 1`).get(...keys, session, JSON.stringify([...startedChats().keys()])) as { session_id: string } | undefined;
    if (previous) {
      const rows = db.prepare("SELECT id,role,ts,text FROM docs WHERE session_id=? AND kind='conversation' ORDER BY ts,id").all(previous.session_id) as { id: number; role: string; ts: string; text: string }[];
      const allowed = gate.visible(rows.map((r) => r.id));
      const turns = rows.filter((r) => allowed.has(r.id));
      if (turns.length) {
        let dump = "";
        try {
          const dumpDir = join(tmpdir(), `${agent}-last-session`);
          mkdirSync(dumpDir, { recursive: true });
          dump = join(dumpDir, projectKey(cwd) + ".md");
          writeFileSync(dump, turns.map((r) => `## ${r.ts} ${r.role} @mem:${r.id}\n\n${r.text}\n`).join("\n"));
        } catch { dump = ""; }
        out.push(`Previous session ${previous.session_id}: ${turns.length} visible turns.` + (dump ? ` Full chronological dump: ${dump}` : ""));
        for (const r of turns.slice(-8)) out.push(`@mem:${r.id} ${r.ts} ${r.role}: ${r.text.slice(0, 240).replace(/\s+/g, " ")}`);
      }
    }
  }
  if (wanted) {
    const git = spawnSync("git", ["status", "--short", "--branch"], { cwd, encoding: "utf8", timeout: 1000, windowsHide: true });
    if (git.status === 0) out.push("Current git state:\n" + git.stdout.slice(0, 1200));
  }
  if (!readUserConfigOrNull()?.index) out.push("memhole setup is not complete; use /memhole:setup to choose indexing preferences.");
  return out;
}
