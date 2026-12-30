export const MEMORY_TONES = {
  done: { tone: "green", semantic: "success", hex: "#55d990" },
  failed: { tone: "red", semantic: "error", hex: "#ff5858" },
  "backup failed": { tone: "red", semantic: "error", hex: "#ff5858" },
  indexing: { tone: "yellow", semantic: "warning", hex: "#ffcf59" },
  pending: { tone: "yellow", semantic: "warning", hex: "#ffcf59" },
  installing: { tone: "yellow", semantic: "warning", hex: "#ffcf59" },
};

export function formatClock(at) {
  if (at == null || at === "") return "";
  if (typeof at === "string") return at;
  const d = at instanceof Date ? at : new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toTimeString().slice(0, 5);
}

export function memoryLabel(state, time = "") {
  if (state === "done") return "mem \u2713 " + formatClock(time);
  if (state === "held") return "mem: on hold after a restore";
  return "mem: " + (state === "failed" ? "index failed" : state);
}

export function memoryTone(state) {
  return MEMORY_TONES[state] ?? MEMORY_TONES.indexing;
}

export function tokenTimestamp(token) {
  if (typeof token !== "string") return null;
  const m = token.match(/^(\d+):/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

export function formatMemoryStatus(raw) {
  if (!raw || !raw.state) return null;
  const { tone, semantic, hex } = memoryTone(raw.state);
  const atMs = raw.at instanceof Date && !Number.isNaN(raw.at.getTime()) ? raw.at.getTime() : undefined;
  return {
    state: raw.state,
    text: memoryLabel(raw.state, raw.at),
    tone,
    semantic,
    hex,
    ...(typeof raw.token === "string" && raw.token ? { token: raw.token } : {}),
    ...(atMs !== undefined ? { atMs } : {}),
  };
}
