import { createReadStream, existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import * as zlib from "node:zlib";
import { classify } from "../classify.ts";
import { codexPath, isMemTool } from "../codex-common.mjs";
import { codexToolName } from "../codex-tools.ts";
import { blockText, projectKey, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row } from "./types.ts";

const harnessKinds = (payload: any) => {
  if (payload?.role !== "user") return false;
  const kinds = payload?.internal_chat_message_metadata_passthrough?.content_item_kinds;
  return Array.isArray(kinds) && kinds.length > 0 && kinds.every((k) => typeof k !== "string" || !k.startsWith("user."));
};

async function rowsForRollout(fp: string, opts: ReadOpts): Promise<Row[]> {
  const rows: Row[] = [];
  let session: string | null = null, chat: string | null = null, project = "?", chain = "";
  const calls = new Map<string, { name: string; input: string }>();
  const outputs: { id: string; output: unknown; ts: string | null }[] = [];
  const source = createReadStream(fp);
  const input = fp.endsWith(".zst") ? source.pipe(zlib.createZstdDecompress()) : source;
  if (input !== source) source.on("error", error => input.destroy(error));
  const rl = createInterface({ input, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let ev: any; try { ev = JSON.parse(line); } catch { continue; }
    const p = ev.payload;
    if (ev.type === "session_meta") {
      if (session === null) {
        session = typeof p?.id === "string" ? p.id : "?";
        if (typeof p?.session_id === "string" && p.session_id !== session) chat = p.session_id;
        if (typeof p?.cwd === "string") project = projectKey(p.cwd);
      }
      continue;
    }
    if (ev.type !== "response_item") continue;
    if (p?.type === "function_call" || p?.type === "custom_tool_call") {
      if (typeof p.call_id === "string") calls.set(p.call_id, { name: codexToolName(p), input: String(p.arguments ?? p.input ?? "") });
      continue;
    }
    if (p?.type === "function_call_output" || p?.type === "custom_tool_call_output") {
      if (typeof p.call_id === "string") outputs.push({ id: p.call_id, output: p.output, ts: ev.timestamp ?? null });
      continue;
    }
    if (p?.type !== "message") continue;
    const text = (Array.isArray(p.content) ? p.content : [])
      .filter((b: any) => (b?.type === "input_text" || b?.type === "output_text") && typeof b.text === "string")
      .map((b: any) => b.text)
      .join("\n")
      .trim();
    chain = sha("codex:" + chain + "\n" + p.role + "\n" + text);
    if (!text || (p.role !== "user" && p.role !== "assistant")) continue;
    rows.push({ source: "transcript", project, session_id: session, role: p.role, ts: ev.timestamp ?? null, path: fp, text, hash: chain, kind: harnessKinds(p) ? "injected" : classify(text), agent: "codex", tool: null });
  }
  for (const o of outputs) {
    const call = calls.get(o.id);
    if (call) rows.push(toolRow({ project, session_id: session, ts: o.ts, path: fp, agent: "codex" }, opts, "codex-tool:" + o.id, call.name, call.input, blockText(o.output, "input_text")));
  }
  if (chat) for (const row of rows) row.chat = chat;
  return rows;
}

const isRollout = (fp: string) => basename(fp).startsWith("rollout-");

async function rolloutCallIds(fp: string): Promise<Set<string>> {
  const calls = new Set<string>(), outputs = new Set<string>();
  try {
    const source = createReadStream(fp);
    const input = fp.endsWith(".zst") ? source.pipe(zlib.createZstdDecompress()) : source;
    if (input !== source) source.on("error", (error) => input.destroy(error));
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      if (!line.includes('"call_id"')) continue;
      try {
        const p = JSON.parse(line).payload;
        if (typeof p?.call_id !== "string") continue;
        if (p.type === "function_call" || p.type === "custom_tool_call") calls.add(p.call_id);
        else if (p.type === "function_call_output" || p.type === "custom_tool_call_output") outputs.add(p.call_id);
      } catch {  }
    }
  } catch {  }
  return new Set([...calls].filter((id) => outputs.has(id)));
}

function findRollout(seen: string, session: string): string | null {
  if (existsSync(seen)) return seen;
  const home = seen.match(/^(.*)\/(?:archived_)?sessions\//)?.[1];
  if (!home || !/^[\w-]{1,128}$/.test(session)) return null;
  const names = [`-${session}.jsonl`, `-${session}.jsonl.zst`];
  const walk = (dir: string): string | null => {
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
    for (const e of entries) {
      const fp = dir + "/" + e.name;
      if (e.isDirectory()) { const hit = walk(fp); if (hit) return hit; }
      else if (isRollout(e.name) && names.some((n) => e.name.endsWith(n))) return fp;
    }
    return null;
  };
  return walk(home + "/archived_sessions") ?? walk(home + "/sessions");
}

async function rowsForCodexHooks(fp: string, opts: ReadOpts): Promise<Row[]> {
  const rows: Row[] = [];
  const known = new Map<string, Set<string>>();
  const located = new Map<string, string | null>();
  const rl = createInterface({ input: createReadStream(fp, "utf8"), crlfDelay: Infinity });
  for await (const line of rl) {
    let event: any; try { event = JSON.parse(line); } catch { continue; }
    if(event.event==='ToolOutput' && typeof event.session==='string' && typeof event.cwd==='string' &&
        typeof event.at==='string' && typeof event.call==='string' && String(event.tool).startsWith('mcp__') &&
        !isMemTool(event.tool) && typeof event.input==='string' && typeof event.output==='string'){
      const seen = codexPath(event.path);
      if (seen && !located.has(seen)) located.set(seen, findRollout(seen, event.session));
      const rollout = seen ? located.get(seen)! : null;
      if (rollout) {
        if (!known.has(rollout)) known.set(rollout, await rolloutCallIds(rollout));
        if (known.get(rollout)!.has(event.call)) continue;
      }
      rows.push(toolRow({project:projectKey(event.cwd),session_id:event.session,ts:event.at,
        path:codexPath(event.path)??fp,agent:'codex'},opts,'codex-tool:'+event.call,event.tool,event.input,event.output));
      continue;
    }
    if (event.event !== "PostToolUse" || !["start", "end", "chat"].includes(event.action) ||
        !isMemTool(event.tool) || !String(event.tool ?? "").endsWith("memory_private") || typeof event.session !== "string" ||
        typeof event.cwd !== "string" || typeof event.at !== "string") continue;
    rows.push(toolRow({ project: projectKey(event.cwd), session_id: event.session, ts: event.at,
      path: codexPath(event.path) ?? fp, agent: "codex" }, opts,
      `codex-hook:${event.session}:${event.call ?? event.at}`, "mcp__mem__memory_private",
      JSON.stringify({action:event.action}), "marked by Codex lifecycle hook"));
  }
  return rows;
}

export const codex: Reader = {
  id: "codex", kind: "agent", agent: "codex", keep: "append",
  roots: (cfg) => [join(cfg.codexHome, "sessions"), join(cfg.codexHome, "archived_sessions")],
  match: (fp) => isRollout(fp) && (fp.endsWith(".jsonl") || (fp.endsWith(".jsonl.zst") && typeof zlib.createZstdDecompress === "function")),
  unreadable: (fp) => isRollout(fp) && fp.endsWith(".jsonl.zst") && typeof zlib.createZstdDecompress !== "function",
  rows: rowsForRollout,
};

export const codexHooks: Reader = {
  id: "codex-hooks", kind: "agent", agent: "codex", keep: "append",
  roots: (cfg) => [join(dirname(cfg.dbPath), "codex-context")],
  match: (fp) => fp.endsWith(".events.jsonl"), rows: rowsForCodexHooks,
};
