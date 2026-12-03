import { existsSync } from "node:fs";
import { refresh } from "./refresh.ts";
import { about } from "./about.ts";
import { UNREADABLE, currentGate } from "./visibility.ts";
import { getConfig } from "./config.ts";
import { openReadBackend, repeatsInboxDraft, repeatsInboxTool, repeatsMarkTool, repeatsTool, rerankTool, searchTool, zoomTool, type ReadMode } from "./tools.ts";
import { renderMarked, renderRepeats } from "./repeats.ts";
import { EMBED, RERANK, onnxWeightPath } from "./models.ts";
import { setupStatus } from "./setup.ts";
import { leanReply } from "./lean-reply.ts";
import { settingText } from "./settings.ts";
import { configHome, readUserConfig } from "./user-config.mjs";
import type { Backend } from "./backend.ts";
import { recordTrail } from "./trail.ts";

let backend: ReturnType<typeof openReadBackend> | undefined;
export function openBackend() {
  return (backend ??= openReadBackend());
}

export async function runTool(tool: string, args: any, mode: ReadMode, chat?: string): Promise<string> {
  const be = openBackend();
  const trail = <T>(res: T): T => { recordTrail(chat, tool, res, (ids) => be.docHashes(ids)); return res; };
  switch (tool) {
    case "memory_search":
      return leanReply(trail(await searchTool(be, args, mode)));
    case "memory_rerank":
      return leanReply(trail(await rerankTool(be, args, mode)));
    case "memory_zoom":
      return leanReply(trail(zoomTool(be, args, mode)));
    case "memory_about": {
      const gate = currentGate(be, mode.private, mode.folder);
      return leanReply(trail(gate ? about(be, args.identifier, args.project, gate) : { error: UNREADABLE }));
    }
    case "memory_repeats":
      return args.inbox ? JSON.stringify(trail(await repeatsInboxTool(be, args))) : renderRepeats(trail(await repeatsTool(be, args, mode)));
    case "memory_repeats_mark":
      if (args.verdict === "draft") return JSON.stringify(await repeatsInboxDraft(be, args.id, args.draft));
      if (args.inbox) return JSON.stringify(await repeatsMarkTool(be, args, mode));
      return renderMarked(await repeatsMarkTool(be, args, mode));
    case "memory_stats": {
      const { total, searchable, chunks, byKind, bySource } = be.counts();
      const setup = setupStatus();
      return JSON.stringify({
        total,
        searchable,
        archived: total - searchable,
        byKind,
        bySource,
        chunks,
        setup: { done: setup.done, agents: setup.agents.chosen, tools: setup.tools, redact_secrets: setup.redact_secrets, keep_tool_days: setup.keep_tool_days, gpu: setup.gpu, gpu_above: setup.gpu_above },
        embed_model: EMBED.id,
        embed_dim: EMBED.dim,
        reranker: RERANK.onnxId,
        models: ([[EMBED.onnxId, EMBED.onnxDtype, EMBED.revision], [RERANK.onnxId, "q8", RERANK.revision]] as const).every(([id, dtype, revision]) =>
          existsSync(onnxWeightPath(getConfig().onnxCacheDir, id, dtype, revision)))
          ? "cached"
          : "not downloaded yet; the first memory_search fetches them (progress on the server's stderr)",
        sync: syncSection(be),
      }, null, 2);
    }
    case "memory_refresh":
      return refresh(() => be.total());
    default:
      throw new Error(`unknown tool ${tool}`);
  }
}

export function syncSection(be: Backend): Record<string, unknown> | string {
  const server = settingText("syncServer");
  const saved = readUserConfig(configHome()).sync;
  if (!server || typeof saved?.machine !== "string") return "off; set syncServer and run memhole sync login to keep one index for all your machines";
  try {
    const names = be.machineNames();
    return {
      server,
      machine: names.get(saved.machine) ?? saved.machine,
      machines: [...names.values()].sort(),
      index: saved.index,
      last: JSON.parse(be.syncMeta("sync_status") ?? "null"),
      waiting: be.outboxWaiting(),
      backlog: be.backlogCount(),
      scrubs_waiting: be.scrubsWaiting().length,
    };
  } catch (e) {
    return `on, but this index cannot say more: ${(e as Error).message}`;
  }
}
