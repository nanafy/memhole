import type { Kind } from "../classify.ts";
import type { IndexSettings, MemoryConfig } from "../config.ts";

export type Row = {
  folder?: string | string[];
  source: string; project: string; session_id: string | null;
  role: string | null; ts: string | null; path: string; text: string; hash: string;
  kind: Kind | "tool" | "refusal"; agent: string; tool: string | null;
  key?: string | null;
  chat?: string | null;
  late?: boolean;
};

export type ReadOpts = { redactSecrets: boolean; root?: string; mtime?: Date; unit?: string; mark?: string; toolHashes?: (raw: string, redacted: string) => void };

export type Unit = { id: string; mark: string };

export type Keep = "append" | "mirror";

export type Reader = {
  id: string;
  kind: "agent" | "notes";
  agent: string;
  keep: Keep;
  roots: (cfg: MemoryConfig, settings: IndexSettings) => string[];
  skipHidden?: boolean;
  skipNames?: readonly string[];
  match: (fp: string) => boolean;
  order?: (fp: string) => string;
  leaveOut?: (fp: string, size: number) => string | null;
  unreadable?: (fp: string) => boolean;
  units?: (fp: string) => Unit[];
  rows: (fp: string, opts: ReadOpts) => Promise<Row[]>;
};
