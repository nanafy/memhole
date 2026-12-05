import { readIndex } from "./checkpoint-facts.mjs";
import { forgetCuts, forgottenSessions, inCut } from "./forget-list.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";

const MAX_SEARCHES = 6;
const MAX_HITS = 5;
const SNIPPET = 140;

export function droppedSearches(rows, removed) {
  let start = 0;
  rows.forEach((r, i) => { if (r?.type === "system" && r.subtype === "compact_boundary") start = i + 1; });
  const queries = new Map();
  const out = [];
  for (const r of rows.slice(start)) {
    const content = r?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part?.type === "tool_use" && /memory_search$/.test(part.name ?? "") && !removed?.has(part.id)) {
        queries.set(part.id, String(part.input?.query ?? ""));
      } else if (part?.type === "tool_result" && queries.has(part.tool_use_id)) {
        const hits = parseHits(part.content).slice(0, MAX_HITS);
        if (hits.length) out.push({ query: queries.get(part.tool_use_id), hits });
      }
    }
  }
  return out.slice(-MAX_SEARCHES).reverse();
}

export function parseHits(content) {
  const text = Array.isArray(content) ? content.map((p) => p?.text ?? "").join("") : String(content ?? "");
  try {
    const j = JSON.parse(text);
    const results = Array.isArray(j) ? j : j?.results;
    return Array.isArray(results) ? results.filter((h) => h && h.id != null) : [];
  } catch {
    return [];
  }
}

function stillShown(ids) {
  const config = readUserConfigOrNull();
  if (config === null) return null;
  const hidden = new Set(config.hidden ?? []), forgotten = new Set(forgottenSessions(config)), cuts = forgetCuts(config);
  return readIndex((db) => new Set(db.prepare("SELECT id, hash, session_id, ts FROM docs WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(ids))
    .filter((r) => !hidden.has(r.hash) && !forgotten.has(r.session_id) && !inCut(cuts, r.session_id, r.ts)).map((r) => r.id)));
}

export function render(all) {
  const shown = stillShown(all.flatMap((s) => s.hits.map((h) => h.id)));
  const searches = shown ? all.map((s) => ({ ...s, hits: s.hits.filter((h) => shown.has(h.id)) })).filter((s) => s.hits.length) : all;
  if (!searches.length) return "";
  const lines = [
    "The compaction removed the results of these memory searches from your context. The summary may " +
    "not mention their hits. Before you answer from the summary or from a note, memory_zoom the hits " +
    "that match the question and read them.",
  ];
  for (const s of searches) {
    lines.push(shown ? `- memory_search "${s.query}"` : "- memory_search");
    for (const h of s.hits) {
      const text = String(h.text ?? "").replace(/\s+/g, " ").slice(0, SNIPPET);
      lines.push(`  - id ${h.id} (${h.role ?? "?"}, ${String(h.ts ?? "").slice(0, 10)})${shown ? `: ${text}` : ""}`);
    }
  }
  return lines.join("\n");
}

const AGY_CHECKPOINT = "CHECKPOINT";

export function agyDroppedSearches(rows) {
  const marks = rows.flatMap((r, i) => (r?.type === AGY_CHECKPOINT ? [i] : []));
  if (!marks.length) return [];
  const from = marks.length > 1 ? marks.at(-2) + 1 : 0;
  const out = [];
  let pending = [];
  for (const r of rows.slice(from, marks.at(-1))) {
    if (r?.type === "PLANNER_RESPONSE") {
      pending = (Array.isArray(r.tool_calls) ? r.tool_calls : []).map((c) => {
        const a = c?.args ?? {};
        return c?.name === "call_mcp_tool" && a.ToolName === "memory_search" ? String(a.Arguments?.query ?? "") : null;
      });
    } else if (r?.type === "GENERIC" && pending.length) {
      const query = pending.shift();
      if (query === null) continue;
      const text = String(r.content ?? "").replace(/^(?:(?:Created|Completed) At:[^\n]*\n)+/, "");
      const hits = parseHits(text).slice(0, MAX_HITS);
      if (hits.length) out.push({ query, hits });
    }
  }
  return out.slice(-MAX_SEARCHES).reverse();
}
