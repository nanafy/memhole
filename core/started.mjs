import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { resolvePath } from "./user-config.mjs";

/** @typedef {{ chat: string, name: string, by: string, at: string, cli?: string, under?: string }} Started */

const text = (v) => typeof v === "string" && v !== "";

/** @returns {Started[]} */
function parse(raw) {
  return raw.split("\n").flatMap((line) => {
    try { const c = JSON.parse(line); return text(c?.chat) && text(c.name) && text(c.by) && text(c.at) && c.chat !== c.by ? [c] : []; } catch { return []; }
  });
}

/** @type {{ mark: string, chats: Map<string, Started>, starters: Map<string, Started[]> }} */
let known = { mark: "", chats: new Map(), starters: new Map() };

function read() {
  const file = join(String(resolvePath("switchboardHome", "SWITCHBOARD_HOME", join(homedir(), ".switchboard")).value), "chats.jsonl");
  let mark = file, raw = "";
  try {
    const s = statSync(file);
    mark = `${file}:${s.size}:${s.mtimeMs}`;
    if (mark !== known.mark) raw = readFileSync(file, "utf8");
  } catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== "ENOENT") return known;
    mark = file;
  }
  if (mark === known.mark) return known;
  const chats = new Map(), starters = new Map();
  for (const c of parse(raw)) {
    if (chats.has(c.chat)) continue;
    chats.set(c.chat, c);
    const its = starters.get(c.by);
    if (its) its.push(c); else starters.set(c.by, [c]);
  }
  return (known = { mark, chats, starters });
}

/** @returns {Map<string, Started>} */
export const startedChats = () => read().chats;

/**
 * @param {string} chat
 * @returns {Started[]}
 */
export const startedBy = (chat) => read().starters.get(chat) ?? [];

/**
 * @param {Started} started
 * @param {(chat: string) => boolean} shown
 * @returns {{ under?: string }}
 */
export function askedFor(started, shown) {
  const by = started.under && startedBy(started.by).find((c) => c.name === started.under);
  return by && shown(by.chat) ? { under: started.under } : {};
}
