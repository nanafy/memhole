import { createHash } from "node:crypto";
import { redactSecrets } from "../redact.ts";
import type { ReadOpts, Row } from "./types.ts";

export const REMOVED = "[removed]";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 16);
export const projectOf = (p: string) => p.replace(/\\/g, "/").split("/projects/")[1]?.split("/")[0] ?? "?";

export const projectKey = (cwd: string) => cwd.replace(/[^A-Za-z0-9]/g, "-");

export const blockText = (c: unknown, textType: string): string =>
  typeof c === "string" ? c
    : Array.isArray(c) ? c.filter((b) => b?.type === textType && typeof b.text === "string").map((b) => b.text).join("\n")
      : "";

export type ToolPlace = { folder?: Row["folder"]; project: string; session_id: string | null; ts: string | null; path: string; agent: string; late?: boolean };

export function toolRow(place: ToolPlace, opts: ReadOpts, idKey: string, name: string, input: string, output: string, key: string | null = null): Row {
  const raw = `${name}\n${input}\n${output}`;
  const text = opts.redactSecrets ? redactSecrets(raw) : raw;
  if (opts.toolHashes) opts.toolHashes(sha(idKey + raw), sha(idKey + redactSecrets(raw)));
  return { source: "tool", ...place, role: "tool", text, hash: sha(idKey + text), kind: "tool", tool: name, key };
}
