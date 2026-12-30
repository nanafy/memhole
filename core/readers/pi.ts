import { createReadStream } from "node:fs";
import { basename } from "node:path";
import { classify, type Kind } from "../classify.ts";
import { chatFolders, linesOf, wasLost } from "../lines.mjs";
import { messageText } from "../markers.mjs";
import { blockText, projectKey, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row } from "./types.ts";

const PI_SKILL = /^<skill name="([^"]+)" location="([^"]+)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/;

async function rowsForPiSession(fp: string, opts: ReadOpts): Promise<Row[]> {
  const rows: Row[] = [];
  const track = chatFolders();
  let session: string | null = null, project = "?";
  const calls = new Map<string, { name: string; input: string; folder: string[]; late: boolean }>();
  for await (const line of linesOf(createReadStream(fp))) {
    if (!line) continue;
    let e: any; try { e = JSON.parse(line); } catch { continue; }
    const folder = track(e?.cwd);
    if (session === null) {
      if (e.type !== "session") return [];
      session = typeof e.id === "string" ? e.id : "?";
      if (folder.length) project = projectKey(folder[0]);
      continue;
    }
    const m = e.type === "message" ? e.message : null;
    const ts = typeof e.timestamp === "string" ? e.timestamp : null;
    if (!m || !ts) continue;
    const late = wasLost(line), place = { project, folder, session_id: session, ts, path: fp, agent: "pi", late };
    const id = `pi:${ts}:${m.role}:${m.toolCallId ?? ""}`;
    const turn = (role: string, text: string, kind: Kind = classify(text)): Row => ({ source: "transcript", ...place, role, text, hash: sha(id + "\n" + text), kind, tool: null });
    if (m.role === "toolResult") {
      const call = typeof m.toolCallId === "string" ? calls.get(m.toolCallId) : undefined;
      if (call) rows.push(toolRow({ ...place, folder: call.folder.concat(folder), late: late || call.late }, opts, id, call.name, call.input, blockText(m.content, "text")));
      for (const c of Array.isArray(m.nestedCalls?.calls) ? m.nestedCalls.calls : []) {
        if (c?.status === "ok" && typeof c.name === "string") rows.push(toolRow(place, opts, `${id}:${c.id}`, c.name, JSON.stringify(c.arguments ?? {}), ""));
      }
      continue;
    }
    if (m.role === "bashExecution") {
      if (typeof m.command === "string") rows.push(turn("user", "!" + m.command), toolRow(place, opts, id, "bashExecution", m.command, String(m.output ?? "")));
      continue;
    }
    if (m.role !== "user" && m.role !== "assistant") continue;
    if (m.role === "assistant" && Array.isArray(m.content)) {
      for (const b of m.content) if (b?.type === "toolCall" && typeof b.id === "string") calls.set(b.id, { folder, name: String(b.name), input: JSON.stringify(b.arguments ?? {}), late });
    }
    const text = messageText(m).trim();
    if (!text) continue;
    const skill = m.role === "user" ? PI_SKILL.exec(text) : null;
    if (skill) {
      rows.push(turn("user", text, "injected"));
      if (skill[4]?.trim()) rows.push(turn("user", skill[4].trim()));
      continue;
    }
    rows.push(turn(m.role, text));
  }
  return rows;
}

export const pi: Reader = {
  id: "pi", kind: "agent", agent: "pi", keep: "append", roots: (cfg) => [cfg.piSessionsDir], match: (fp) => fp.endsWith(".jsonl"),
  order: (fp) => basename(fp), rows: rowsForPiSession,
};
