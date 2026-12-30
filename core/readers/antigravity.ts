import { createReadStream, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { classify, type Kind } from "../classify.ts";
import { linesOf, wasLost } from "../lines.mjs";
import { projectKey, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row } from "./types.ts";

const LOG = "transcript_full.jsonl";

const USER_REQUEST = /<USER_REQUEST>\n?([\s\S]*?)\n?<\/USER_REQUEST>/;

function foldersFor(home: string, chat: string): string[] | undefined {
  const file = join(home, "conversation_summaries.db");
  if (!statSync(file, { throwIfNoEntry: false })) return undefined;
  const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 0 });
  try {
    const r = db.prepare("SELECT workspace_uris AS w FROM conversation_summaries WHERE conversation_id = ?").get(chat) as { w: string } | undefined;
    if (!r) return undefined;
    const uris = JSON.parse(r.w);
    if (!Array.isArray(uris)) throw new Error("Invalid workspace list");
    const paths: string[] = [];
    for (const uri of uris) {
      try {
        const url = new URL(uri);
        const windows = !!url.host || /^\/[a-z]:\//i.test(url.pathname);
        paths.push(fileURLToPath(url, { windows }));
      } catch {  }
    }
    return uris.length && !paths.length ? undefined : paths;
  } finally {
    db.close();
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
  const folder = foldersFor(dirname(dirname(chatDir)), chat);
  const project = folder?.length ? projectKey(folder[0]) : "?";
  const rows: Row[] = [];
  const pending: { name: string; input: string }[] = [];
  let late = false;
  for await (const line of linesOf(createReadStream(fp))) {
    if (!line) continue;
    let e: any; try { e = JSON.parse(line); } catch { continue; }
    const ts = typeof e.created_at === "string" ? e.created_at : null;
    if (typeof e.step_index !== "number" || !ts) continue;
    late = wasLost(line) || (late && e.type === "GENERIC");
    const place = { project, folder, session_id: chat, ts, path: fp, agent: "antigravity", late };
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
