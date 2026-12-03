import { readFileSync } from "node:fs";
import { readIndex, removedKeys } from "./checkpoint-facts.mjs";
import { forgetCuts, forgottenSessions, inCut } from "./forget-list.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";

const MAX_SEARCHES = 6;
const MAX_HITS = 5;
const SNIPPET = 140;

function droppedSearches(rows, removed) {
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

function parseHits(content) {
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

function render(all) {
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

function main() {
  const j = JSON.parse(readFileSync(0, "utf8"));
  if (j.source !== "compact" || !j.transcript_path) return;
  const rows = [];
  for (const line of readFileSync(j.transcript_path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch {  }
  }
  const context = render(droppedSearches(rows, removedKeys()));
  if (!context) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
}

try { main(); } catch {  }
