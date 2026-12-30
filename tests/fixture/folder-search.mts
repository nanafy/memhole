import { makeBackend } from "../../core/backend.ts";
import { makeGate } from "../../core/visibility.ts";

export function found(word: string, session: string, folders = ["/private"]) {
  const be = makeBackend();
  try {
    const gate = makeGate(be, { hidden: [], forget: [], private: { folders, projects: [], sessions: [], turns: [] } }, false);
    const ids = [...be.chunkDocs(be.bm25(word, 10, { gate })).values()];
    return be.docMeta([...gate.visible(ids)]).some((r) => r.session_id === session);
  } finally { be.close(); }
}
