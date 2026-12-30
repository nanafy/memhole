import { spawn, spawnSync } from "node:child_process";
import { watchMemoryStatus } from "../core/mem-status-live.mjs";
import { useFirstText } from "../core/use-first.mjs";
import { FORGET_DESCRIPTION, FORGET_TOOL, PREVIEW_DESCRIPTION, SEALED, forgetChat, forgotten } from "../core/addon-forget.mjs";
import { readUserConfigOrNull } from "../core/user-config.mjs";
import { sealedSessions } from "../core/forget-list.mjs";

const sealed = (id) => {
  try {
    const config = readUserConfigOrNull();
    return config !== null && typeof id === "string" && sealedSessions(config).includes(id);
  } catch { return false; }
};

const USE_FIRST = useFirstText({ whenAvailable: true });

function index(chat) {
  let ok = true;
  const env = { ...process.env, MEMHOLE_INDEX_CHAT: chat || "" };
  try {
    if (process.platform === "win32") {
      const r = spawnSync('start "" /b memhole index', { shell: true, stdio: "ignore", windowsHide: true, timeout: 5000, env });
      ok = !r.error && r.status === 0;
    } else {
      const c = spawn("memhole", ["index"], { detached: true, stdio: "ignore", env });
      c.on("error", () => { ok = false; });
      c.unref();
    }
  } catch { ok = false; }
  return () => ok;
}

function paint(theme, snap) {
  if (!snap) return undefined;
  return typeof theme?.fg === "function" ? theme.fg(snap.semantic, snap.text) : snap.text;
}

export default function (pi) {
  let watcher = null;

  if (typeof pi.registerTool === "function") {
    pi.registerTool({
      name: FORGET_TOOL,
      label: "Forget this chat",
      description: FORGET_DESCRIPTION,
      parameters: { type: "object", properties: {
        preview: { type: "boolean", description: PREVIEW_DESCRIPTION },
        about: { type: "array", items: { type: "string" } }, minutes: { type: "integer", minimum: 1 },
        parts: { type: "array", minItems: 1, items: { type: "string" } },
      } },
      async execute(_toolCallId, params, signal, _onUpdate, ctx) {
        const preview = params?.preview === true;
        const text = await forgetChat(spawn, "pi", ctx?.sessionManager?.getSessionId?.(), preview, signal, params);
        return { content: [{ type: "text", text }], details: {}, ...(!preview && forgotten(text) ? { terminate: true } : {}) };
      },
    });
  }

  pi.on("input", (_event, ctx) => {
    if (!sealed(ctx?.sessionManager?.getSessionId?.())) return undefined;
    try { ctx.ui?.notify?.(SEALED, "warning"); } catch {}
    return { action: "handled" };
  });

  const stopWatcher = () => {
    if (watcher) {
      watcher.stop();
      watcher = null;
    }
  };

  pi.on("before_agent_start", (event) => {
    const opts = event?.systemPromptOptions;
    if (opts && typeof opts === "object") {
      if (typeof opts.forceSystemPrompt === "string") {
        if (!opts.forceSystemPrompt.includes(USE_FIRST)) {
          opts.forceSystemPrompt = opts.forceSystemPrompt
            ? opts.forceSystemPrompt + "\n\n" + USE_FIRST
            : USE_FIRST;
        }
        return;
      }
      if (opts.sections && typeof opts.sections === "object") {
        opts.sections.memhole = USE_FIRST;
        return;
      }
    }
    const base = typeof event?.systemPrompt === "string" ? event.systemPrompt : "";
    if (base.includes(USE_FIRST)) return;
    return { systemPrompt: base ? base + "\n\n" + USE_FIRST : USE_FIRST };
  });

  pi.on("session_start", (_event, ctx) => {
    stopWatcher();
    if (!ctx?.hasUI || typeof ctx?.ui?.setStatus !== "function") return;
    watcher = watchMemoryStatus((snap) => {
      try { ctx.ui.setStatus("memhole", paint(ctx.ui.theme, snap)); } catch {}
    });
  });

  pi.on("agent_settled", (_event, ctx) => {
    index(ctx?.sessionManager?.getSessionFile?.());
    watcher?.burst();
  });

  pi.on("session_shutdown", (_event, ctx) => {
    stopWatcher();
    if (ctx?.hasUI && typeof ctx?.ui?.setStatus === "function") {
      try { ctx.ui.setStatus("memhole", undefined); } catch {}
    }
  });
}
