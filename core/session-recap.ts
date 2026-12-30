import type Database from "better-sqlite3";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SqliteBackend } from "./backend.ts";
import { projectKey } from "./harnesses.ts";
import { projectGroup, resolveProjectKeys } from "./projects.ts";
import { startedChats } from "./started.mjs";
import { readUserConfigOrNull, wantsRecap } from "./user-config.mjs";
import type { Gate } from "./visibility.ts";

export function sessionRecap(db: Database.Database, be: SqliteBackend, gate: Gate, cwd: string, session: string, agent: string, wanted = wantsRecap()): string[] {
  const out: string[] = [];
  const key = projectKey(cwd), names = new Set(projectGroup(key, gate.aliasPairs).map((k) => k.toLowerCase()));
  const keys = wanted ? resolveProjectKeys(be.projects(gate, names), key, gate.aliasPairs).keys : [];
  if (keys.length) {
    const f = gate.folders;
    const recent = db.prepare(`SELECT session_id,MAX(ts) recent FROM docs d WHERE project IN (${keys.map(() => "?").join(",")}) AND session_id IS NOT NULL AND session_id<>? AND session_id NOT IN (SELECT value FROM json_each(?)) AND +kind='conversation'
      ${f ? "AND " + f.sql : ""} GROUP BY session_id ORDER BY recent DESC`).iterate(...keys, session, JSON.stringify([...startedChats().keys()]), ...(f?.args ?? [])) as Iterable<{ session_id: string }>;
    for (const previous of recent) {
      const rows = db.prepare("SELECT id,role,ts,text FROM docs WHERE session_id=? AND +kind='conversation' ORDER BY ts,id").all(previous.session_id) as { id: number; role: string; ts: string; text: string }[];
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
        break;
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
