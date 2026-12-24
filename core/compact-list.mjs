import { wholeTurns } from "./whole-turns.mjs";
import { readIndex } from "./checkpoint-facts.mjs";
import { forgetCuts, forgottenSessions, inCut, partCuts } from "./forget-list.mjs";
import { readUserConfigOrNull } from "./user-config.mjs";
import { resolve } from "node:path";

const MAX_SEARCHES = 6;
const MAX_HITS = 5;
const SNIPPET = 140;

export function droppedSearches(rows, removed) {
  let start = 0;
  rows.forEach((r, i) => { if (r?.type === "system" && r.subtype === "compact_boundary") start = i + 1; });
  const searches = new Set();
  const out = [];
  const parts = rows.slice(start).flatMap((r) => (Array.isArray(r?.message?.content) ? r.message.content : []));
  const opened = new Set(parts.filter((p) => p?.type === "tool_use" && /memory_zoom$/.test(p.name ?? "")).flatMap((p) => zoomedIds(p.input)));
  for (const part of parts) {
    if (part?.type === "tool_use" && /memory_(search|timeline)$/.test(part.name ?? "") && !removed?.has(part.id)) {
      searches.add(part.id);
    } else if (part?.type === "tool_result" && searches.has(part.tool_use_id)) {
      const hits = topHits(part.content, opened);
      if (hits.length) out.push({ hits });
    }
  }
  return out.slice(-MAX_SEARCHES).reverse();
}

const zoomedIds = (input) => [input?.id, ...(Array.isArray(input?.ids) ? input.ids : [])].filter(Number.isInteger);

const TIMELINE_LINE = /^(\d+) (?:(\d{4}-\d\d-\d\d) [\d:]{5}|no date) (subagent [^:\n]+|[\w-]+): /gm;

const topHits = (content, opened) => parseHits(content).filter((h) => !h.line || opened.has(h.id)).slice(0, MAX_HITS);

export function parseHits(content) {
  const text = Array.isArray(content) ? content.map((p) => p?.text ?? "").join("") : String(content ?? "");
  if (/^\d+ (?:turns that match|messages the user typed)/.test(text)) {
    return [...text.matchAll(TIMELINE_LINE)].map((m) => ({ id: Number(m[1]), ts: m[2], role: m[3], line: true }));
  }
  try {
    const j = JSON.parse(text);
    if (j?.whole && Array.isArray(j.conversations)) {
      return wholeTurns(j.conversations);
    }
    const results = Array.isArray(j) ? j : j?.results;
    return Array.isArray(results) ? results.filter((h) => h && h.id != null) : [];
  } catch {
    return [];
  }
}

const list = (v) => (Array.isArray(v) ? v : []);

function maybePrivate(config, db) {
  const priv = config.private ?? {}, turns = new Set(list(priv.turns)), sessions = new Set(list(priv.sessions));
  const keys = new Set([...list(priv.folders).map((f) => resolve(String(f)).replace(/[^a-zA-Z0-9]/g, "-")), ...list(priv.projects)].map((k) => String(k).toLowerCase()));
  for (const pair of list(config.aliasPairs)) if (list(pair).some((k) => keys.has(String(k).toLowerCase()))) for (const k of pair) keys.add(String(k).toLowerCase());
  const marked = new Set(db.prepare("SELECT DISTINCT session_id FROM docs WHERE tool LIKE '%memory_private'").pluck().all());
  return (r) => turns.has(r.hash) || sessions.has(r.session_id) || keys.has(String(r.project).toLowerCase()) || marked.has(r.session_id);
}

const day = (ts) => String(ts ?? "").slice(0, 10);

function stillShown(hits) {
  const config = readUserConfigOrNull();
  if (config === null) return null;
  const hidden = new Set(config.hidden ?? []), forgotten = new Set(forgottenSessions(config)), cuts = forgetCuts(config), parts = partCuts(config);
  return readIndex((db) => {
    const shy = maybePrivate(config, db);
    const rows = new Map(db.prepare("SELECT id, hash, session_id, ts, project, text FROM docs WHERE id IN (SELECT value FROM json_each(?))").all(JSON.stringify(hits.map((h) => h.id)))
      .filter((r) => !hidden.has(r.hash) && !forgotten.has(r.session_id) && !parts.get(r.session_id)?.has(r.hash) && !inCut(cuts, r.session_id, r.ts))
      .map((r) => [r.id, { day: day(r.ts), text: shy(r) ? "" : r.text }]));
    return (h) => { const row = rows.get(h.id); return row && (!h.ts || row.day === day(h.ts)) ? row.text : undefined; };
  });
}

export function render(all) {
  const shown = stillShown(all.flatMap((s) => s.hits));
  const searches = shown ? all.map((s) => ({ hits: s.hits.filter((h) => shown(h) !== undefined) })).filter((s) => s.hits.length) : all;
  if (!searches.length) return "";
  const lines = [
    "The compaction removed the results of these memory searches from your context. The summary may " +
    "not mention their hits. Before you answer from the summary or from a note, memory_zoom the hits " +
    "that match the question and read them.",
  ];
  for (const s of searches) {
    lines.push("- a search");
    for (const h of s.hits) {
      const text = (shown?.(h) ?? "").replace(/\s+/g, " ").slice(0, SNIPPET);
      lines.push(`  - id ${h.id} (${h.role ?? "?"}, ${day(h.ts)})${text ? `: ${text}` : ""}`);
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
  const steps = rows.slice(from, marks.at(-1));
  const mcp = (c, tools) => c?.name === "call_mcp_tool" && tools.includes(c.args?.ToolName);
  const opened = new Set(steps.flatMap((r) => (Array.isArray(r?.tool_calls) ? r.tool_calls : []))
    .flatMap((c) => (mcp(c, ["memory_zoom"]) ? zoomedIds(c.args.Arguments) : [])));
  for (const r of steps) {
    if (r?.type === "PLANNER_RESPONSE") {
      pending = (Array.isArray(r.tool_calls) ? r.tool_calls : []).map((c) =>
        mcp(c, ["memory_search", "memory_timeline"]));
    } else if (r?.type === "GENERIC" && pending.length) {
      if (!pending.shift()) continue;
      const text = String(r.content ?? "").replace(/^(?:(?:Created|Completed) At:[^\n]*\n)+/, "");
      const hits = topHits(text, opened);
      if (hits.length) out.push({ hits });
    }
  }
  return out.slice(-MAX_SEARCHES).reverse();
}
