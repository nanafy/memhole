import { fileURLToPath } from "node:url";

export function workspaceFolder(roots: { uri: string }[], env = process.env, cwd = process.cwd()): string {
  if (env.CLAUDE_PROJECT_DIR) return env.CLAUDE_PROJECT_DIR;
  for (const root of roots) {
    try { if (new URL(root.uri).protocol === "file:") return fileURLToPath(root.uri); } catch {  }
  }
  return cwd;
}
