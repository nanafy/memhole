import type { IndexSettings } from "./config.ts";
import type { Reader } from "./readers/types.ts";
import { claude } from "./readers/claude.ts";
import { claudeMemory } from "./readers/memory-notes.ts";
import { codex, codexHooks } from "./readers/codex.ts";
import { pi } from "./readers/pi.ts";
import { opencode } from "./readers/opencode.ts";
import { antigravity } from "./readers/antigravity.ts";
import { hermes } from "./readers/hermes.ts";
import { notes } from "./readers/notes.ts";

export type { Keep, ReadOpts, Reader, Row, Unit } from "./readers/types.ts";
export { REMOVED, projectKey, projectOf, sha } from "./readers/shared.ts";
export { isMemoryFile, rowsForMemory } from "./readers/memory-notes.ts";
export { NOTE_MAX_BYTES, NOTE_TYPES, noteText } from "./readers/notes.ts";

export const readerChosen = (r: Reader, s: IndexSettings) => (r.kind === "notes" ? s.folders !== null : !s.agents || s.agents.includes(r.agent));

export const READERS: Reader[] = [claude, claudeMemory, codex, codexHooks, pi, opencode, antigravity, hermes, notes];
