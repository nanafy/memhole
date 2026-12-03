import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function liveSessions(projectsDir: string): Set<string> {
  const dir = join(dirname(projectsDir), "sessions");
  const live = new Set<string>();
  if (!existsSync(dir)) return live;
  for (const f of readdirSync(dir)) {
    if (!/^\d+\.json$/.test(f)) continue;
    let s: { sessionId?: unknown; pid?: unknown } | null;
    try { s = JSON.parse(readFileSync(join(dir, f), "utf8")); } catch { continue; }
    if (typeof s?.sessionId !== "string") continue;
    try { process.kill(Number(s.pid), 0); live.add(s.sessionId); }
    catch (e) { if ((e as NodeJS.ErrnoException | null)?.code === "EPERM") live.add(s.sessionId); }
  }
  return live;
}
