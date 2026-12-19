import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { configHome } from "./user-config.mjs";
import { renameRetrying } from "./rename.mjs";

const valid = session => typeof session === "string" && session.length > 0 && session.length <= 256;
const pathFor = session => join(configHome(), "claude-private", createHash("sha256").update(session).digest("hex") + ".json");

export function readClaudePrivate(session) {
  if (!valid(session)) return false;
  try {
    const saved = JSON.parse(readFileSync(pathFor(session), "utf8"));
    return saved.session === session && saved.private === true;
  } catch { return false; }
}

export function hasClaudePrivate(session) {
  return valid(session) && existsSync(pathFor(session));
}

export function writeClaudePrivate(session, privateOn) {
  if (!valid(session)) return;
  mkdirSync(join(configHome(), "claude-private"), { recursive: true });
  const path = pathFor(session), tmp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify({ session, private: privateOn }), { mode: 0o600 });
    renameRetrying(tmp, path);
  } finally { try { unlinkSync(tmp); } catch {} }
}
