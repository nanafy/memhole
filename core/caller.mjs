import { Transform } from "node:stream";
import { StringDecoder } from "node:string_decoder";

const AGY = "antigravity.google/conversation_id";
const AGY_ROOT = "antigravity.google/root_conversation_id";
const ID = /^[A-Za-z0-9._-]{1,128}$/;
const ok = (v) => typeof v === "string" && ID.test(v);

const tag = (agent, chat, root) => `mem-${agent}:${chat}${ok(root) && root !== chat ? "~" + root : ""}`;

export function routeRequest(line) {
  let request;
  try { request = JSON.parse(line); } catch { return line; }
  const meta = request?.params?._meta;
  if (request?.method !== "tools/call" || !meta || typeof meta !== "object") return line;
  let id = null;
  if (ok(meta[AGY])) id = tag("agy", meta[AGY], meta[AGY_ROOT]);
  else if (ok(meta.threadId)) id = tag("codex", meta.threadId, meta.sessionId);
  if (!id) return line;
  if (meta.requestId !== undefined && !String(meta.requestId).startsWith("mem-")) meta.memoryOriginalRequestId = meta.requestId;
  meta.requestId = id;
  return JSON.stringify(request);
}

export function routeStream() {
  let pending = "";
  const decoder = new StringDecoder("utf8");
  return new Transform({
    transform(chunk, _encoding, callback) {
      pending += decoder.write(chunk);
      for (let end; (end = pending.indexOf("\n")) >= 0; pending = pending.slice(end + 1)) this.push(routeRequest(pending.slice(0, end)) + "\n");
      callback();
    },
    flush(callback) {
      pending += decoder.end();
      if (pending) this.push(routeRequest(pending) + "\n");
      callback();
    },
  });
}

export function routeInput(source) {
  const routed = routeStream();
  source.on("error", (e) => routed.destroy(e));
  return source.pipe(routed);
}

/** @returns {{ agent: "codex" | "agy" | "hermes", chat: string, root: string } | null} */
export function callerOf(requestId) {
  const m = typeof requestId === "string" ? /^mem-(codex|agy|hermes):([^~]*)(?:~(.*))?$/.exec(requestId) : null;
  if (!m || !ok(m[2]) || (m[3] !== undefined && !ok(m[3]))) return null;
  return { agent: /** @type {"codex" | "agy" | "hermes"} */ (m[1]), chat: m[2], root: m[3] ?? m[2] };
}
