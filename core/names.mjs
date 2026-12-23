export const TOOL_NAMES = /** @type {const} */ (["memory_search", "memory_timeline", "memory_about", "memory_zoom", "memory_rerank", "memory_repeats", "memory_repeats_mark", "memory_private", "memory_forget", "memory_stats", "memory_setup", "memory_refresh", "memory_config"]);

export const READ_TOOLS = /** @type {const} */ (["memory_search", "memory_timeline", "memory_zoom", "memory_about", "memory_rerank", "memory_repeats"]);

export const INDEX_TOOLS = /** @type {const} */ ([...READ_TOOLS, "memory_repeats_mark", "memory_stats", "memory_refresh", "memhole_search", "memhole_zoom"]);

export const SOURCES = /** @type {const} */ (["memory", "transcript", "history", "tool", "document"]);

export const MIRROR_SOURCES = /** @type {const} */ (["memory", "document"]);

export const K_MAX = 30;

export const MAX_POOLED = 120;

export const LINES_MAX = 120;

export const askedCount = (input) => new Set(Array.isArray(input?.queries) ? input.queries : []).size || 1;

export const ANGLES_MAX = 8;
export const ZOOM_MAX = 10;

export const isInside = (key, parent) => {
  const at = parent.length + 2;
  return parent.length > 1 && key.slice(0, at).toLowerCase() === parent.toLowerCase() + "--" && /[a-z0-9]/i.test(key[at] ?? "");
};
