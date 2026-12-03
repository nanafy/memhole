import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { classify } from "../classify.ts";
import { messageText } from "../markers.mjs";
import { REMOVED, blockText, projectOf, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row } from "./types.ts";

const TURN_TYPE = /"type"\s*:\s*"(?:user|assistant)"/;

async function rowsForTranscript(fp: string, opts: ReadOpts): Promise<Row[]> {
  const project = projectOf(fp);
  const rows: Row[] = [];
  const uses = new Map<string, { name: string; input: unknown }>();
  const results: { id: string; content: unknown; ts: string | null; session: string | null }[] = [];
  const rl = createInterface({ input: createReadStream(fp, "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line || !TURN_TYPE.test(line)) continue;
    let ev: any; try { ev = JSON.parse(line); } catch { continue; }
    if (ev.type !== "user" && ev.type !== "assistant") continue;
    const content = ev.message?.content;
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b?.type === "tool_use" && typeof b.id === "string" && !uses.has(b.id)) uses.set(b.id, { name: String(b.name), input: b.input });
        else if (b?.type === "tool_result" && typeof b.tool_use_id === "string") results.push({ id: b.tool_use_id, content: b.content, ts: ev.timestamp ?? null, session: ev.sessionId ?? null });
      }
    }
    const text = messageText(ev.message).trim();
    if (!text || text === REMOVED) continue;
    rows.push({ source: "transcript", project, session_id: ev.sessionId ?? null, role: ev.type, ts: ev.timestamp ?? null, path: fp, text, hash: sha("t:" + (ev.uuid ?? "") + text), kind: classify(text, ev.isMeta === true), agent: "claude", tool: null, key: ev.uuid ?? null });
  }
  for (const r of results) {
    const use = uses.get(r.id);
    if (!use || r.content === REMOVED) continue;
    rows.push(toolRow({ project, session_id: r.session, ts: r.ts, path: fp, agent: "claude" }, opts, "tool:" + r.id, use.name, JSON.stringify(use.input ?? {}), blockText(r.content, "text"), r.id));
  }
  return rows;
}

export const claude: Reader = { id: "claude", kind: "agent", agent: "claude", keep: "append", roots: (cfg) => [cfg.projectsDir], match: (fp) => fp.endsWith(".jsonl"), rows: rowsForTranscript };
