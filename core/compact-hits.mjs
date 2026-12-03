import { readFileSync } from "node:fs";

const MAX_SEARCHES = 6;
const MAX_HITS = 5;
const SNIPPET = 140;

function droppedSearches(rows) {
  let start = 0;
  rows.forEach((r, i) => { if (r?.type === "system" && r.subtype === "compact_boundary") start = i + 1; });
  const queries = new Map();
  const out = [];
  for (const r of rows.slice(start)) {
    const content = r?.message?.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      if (part?.type === "tool_use" && /memory_search$/.test(part.name ?? "")) {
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

function render(searches) {
  if (!searches.length) return "";
  const lines = [
    "The compaction removed the results of these memory searches from your context. The summary may " +
    "not mention their hits. Before you answer from the summary or from a note, memory_zoom the hits " +
    "that match the question and read them.",
  ];
  for (const s of searches) {
    lines.push(`- memory_search "${s.query}"`);
    for (const h of s.hits) {
      const text = String(h.text ?? "").replace(/\s+/g, " ").slice(0, SNIPPET);
      lines.push(`  - id ${h.id} (${h.role ?? "?"}, ${String(h.ts ?? "").slice(0, 10)}): ${text}`);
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
  const context = render(droppedSearches(rows));
  if (!context) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }));
}

try { main(); } catch {  }
