import { createReadStream } from "node:fs";
import { classify } from "../classify.ts";
import { chatFolders, linesOf, recordedFolders } from "../lines.mjs";
import { IN_CALL, MID_TURN, saidInCall, messageText, typedMidTurn } from "../markers.mjs";
import { redactSecrets } from "../redact.ts";
import { REMOVED, blockText, projectOf, sha, toolRow } from "./shared.ts";
import type { ReadOpts, Reader, Row } from "./types.ts";

const TURN_TYPE = /"type"\s*:\s*"(?:user|assistant|queued_command)"/;

async function rowsForTranscript(fp: string, opts: ReadOpts): Promise<Row[]> {
  const project = projectOf(fp), track = chatFolders();
  const rows: Row[] = [];
  const uses = new Map<string, { name: string; input: unknown; folder: string[] }>();
  let midTurnRows: Row[] = [];
  const results: { id: string; content: unknown; ts: string | null; session: string | null; folder: string[] }[] = [];
  for await (const line of linesOf(createReadStream(fp))) {
    if (!line || (!TURN_TYPE.test(line) && !line.includes('"cwd"'))) continue;
    let ev: any; try { ev = JSON.parse(line); } catch { continue; }
    const folder = track(ev?.cwd), midTurn = typedMidTurn(ev);
    if (ev.type !== "user" && ev.type !== "assistant" && midTurn === null) continue;
    const content = ev.message?.content;
    if (Array.isArray(content)) {
      for (const b of content) {
        if (b?.type === "tool_use" && typeof b.id === "string" && !uses.has(b.id)) uses.set(b.id, { folder, name: String(b.name), input: b.input });
        if (b?.type === "tool_use" && String(b.name).endsWith("memory_private") && b.input?.action === "start") for (const r of midTurnRows.splice(0)) rows.splice(rows.indexOf(r), 1);
        else if (b?.type === "tool_result" && typeof b.tool_use_id === "string") results.push({ folder, id: b.tool_use_id, content: b.content, ts: ev.timestamp ?? null, session: ev.sessionId ?? null });
      }
    }
    const answer = saidInCall(ev);
    if (answer) {
      rows.push({ source: "transcript", project, folder: recordedFolders(folder), session_id: ev.sessionId ?? null, role: answer.role, ts: ev.timestamp ?? null, path: fp, text: opts.redactSecrets ? redactSecrets(answer.text) : answer.text, hash: sha("answer:" + answer.id), kind: "conversation", agent: "claude", tool: IN_CALL, key: answer.id });
      if (answer.role === "user") midTurnRows.push(rows.at(-1)!);
    }
    const text = (midTurn ?? messageText(ev.message)).trim();
    if (!text || text === REMOVED) continue;
    const syntheticRefusal = ev.isApiErrorMessage === true || ev.message?.stop_reason === "refusal" || ev.message?.model === "<synthetic>";
    const kind = syntheticRefusal ? "refusal" : classify(text, ev.isMeta === true);
    rows.push({ source: "transcript", project, folder: recordedFolders(folder), session_id: ev.sessionId ?? null, role: midTurn === null ? ev.type : "user", ts: ev.timestamp ?? null, path: fp, text, hash: sha("t:" + (ev.uuid ?? "") + text), kind, agent: "claude", tool: midTurn === null ? null : MID_TURN, key: ev.uuid ?? null });
    if (midTurn !== null) midTurnRows.push(rows.at(-1)!);
    else if (ev.type === "user" && kind === "conversation") midTurnRows = [];
  }
  for (const r of results) {
    const use = uses.get(r.id);
    if (!use || r.content === REMOVED) continue;
    rows.push(toolRow({ project, folder: recordedFolders(use.folder.concat(r.folder)), session_id: r.session, ts: r.ts, path: fp, agent: "claude" }, opts, "tool:" + r.id, use.name, JSON.stringify(use.input ?? {}), blockText(r.content, "text"), r.id));
  }
  return rows;
}

export const claude: Reader = { id: "claude", kind: "agent", agent: "claude", keep: "append", roots: (cfg) => [cfg.projectsDir], match: (fp) => fp.endsWith(".jsonl"), rows: rowsForTranscript };
