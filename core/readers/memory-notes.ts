import { readFileSync, statSync } from "node:fs";
import { basename, dirname, extname } from "node:path";
import { projectKey, projectOf, sha } from "./shared.ts";
import type { Reader, Row } from "./types.ts";

export const isMemoryFile = (fp: string) => fp.includes("/memory/") && fp.endsWith(".md") && !fp.endsWith("/MEMORY.md");

export function rowsForMemory(fp: string, mtime: Date, folder?: string, raw = readFileSync(fp, "utf8"), source: "memory" | "document" = "memory"): Row[] {
  const body = source === "document" ? raw.trim() : raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
  if (!body) return [];
  const ts = mtime.toISOString();
  const text = folder === undefined ? body : `${basename(fp, extname(fp))}\n\n${body}`;
  const place = folder === undefined ? { project: projectOf(fp), agent: "claude" } : { project: projectKey(folder), agent: "notes" };
  const hash = sha(folder === undefined ? "memory:" + fp + text : `notes:${place.project}\n${fp}\n${text}`);
  return [{ source, ...place, folder: dirname(fp), session_id: null, role: null, ts, path: fp, text, hash, kind: "conversation", tool: null }];
}

export const claudeMemory: Reader = {
  id: "claude-memory", kind: "agent", agent: "claude", keep: "mirror",
  roots: (cfg) => [cfg.projectsDir],
  match: isMemoryFile,
  rows: async (fp, o) => rowsForMemory(fp, o.mtime ?? statSync(fp).mtime),
};
