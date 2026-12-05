import { createReadStream } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { classify, type Kind } from "../classify.ts";
import { projectKey, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row } from "./types.ts";

const LOG = "transcript_full.jsonl";

const USER_REQUEST = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/;

function projectFor(home: string, chat: string): string {
  let db: Database.Database | null = null;
  try {
    db = new Database(join(home, "conversation_summaries.db"), { readonly: true, fileMustExist: true });
    const r = db.prepare("SELECT workspace_uris AS w FROM conversation_summaries WHERE conversation_id = ?").get(chat) as { w: string } | undefined;
    const first = r ? (JSON.parse(r.w) as unknown[])[0] : undefined;
    return typeof first === "string" && first.startsWith("file:") ? projectKey(fileURLToPath(first)) : "?";
  } catch {
    return "?";
  } finally {
    db?.close();
  }
}

function callOf(c: any): { name: string; input: string } {
  const a = c?.args ?? {};
  if (c?.name === "call_mcp_tool" && typeof a.ServerName === "string" && typeof a.ToolName === "string") {
    return { name: `mcp__${a.ServerName}__${a.ToolName}`, input: JSON.stringify(a.Arguments ?? {}) };
  }
  return { name: String(c?.name ?? "tool"), input: JSON.stringify(a) };
}

async function rowsForAgyChat(fp: string, opts: ReadOpts): Promise<Row[]> {
  const chatDir = dirname(dirname(dirname(fp)));
  const chat = basename(chatDir);
  const project = projectFor(dirname(dirname(chatDir)), chat);
  const rows: Row[] = [];
  const pending: { name: string; input: string }[] = [];
  const rl = createInterface({ input: createReadStream(fp, "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let e: any; try { e = JSON.parse(line); } catch { continue; }
    const ts = typeof e.created_at === "string" ? e.created_at : null;
    if (typeof e.step_index !== "number" || !ts) continue;
    const place = { project, session_id: chat, ts, path: fp, agent: "antigravity" };
    const id = `agy:${chat}:${e.step_index}:${e.type}`;
    const content = typeof e.content === "string" ? e.content : "";
    const turn = (role: string, text: string, kind: Kind = classify(text)): Row => ({ source: "transcript", ...place, role, text, hash: sha(id + "\n" + text), kind, tool: null });
    if (e.type === "USER_INPUT") {
      pending.length = 0;
      const text = (USER_REQUEST.exec(content)?.[1] ?? content).trim();
      if (text) rows.push(turn("user", text));
    } else if (e.type === "PLANNER_RESPONSE") {
      pending.length = 0;
      for (const c of Array.isArray(e.tool_calls) ? e.tool_calls : []) pending.push(callOf(c));
      if (content.trim()) rows.push(turn("assistant", content.trim()));
    } else if (e.type === "GENERIC") {
      const call = pending.shift();
      if (call) rows.push(toolRow(place, opts, id, call.name, call.input, content));
    } else if (e.type === "SYSTEM_MESSAGE" && content.trim()) {
      rows.push(turn("user", content.trim(), "injected"));
    }
  }
  return rows;
}

export const antigravity: Reader = {
  id: "antigravity", kind: "agent", agent: "antigravity", keep: "append",
  roots: (cfg) => [join(cfg.antigravityHome, "brain")],
  skipNames: ["steps", "chunks", "scratch", ".user_uploaded"],
  match: (fp) => basename(fp) === LOG && basename(dirname(fp)) === "logs" && basename(dirname(dirname(fp))) === ".system_generated",
  rows: rowsForAgyChat,
};
