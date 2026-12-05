import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { places } from "./agent-places.ts";
import { expandHome } from "./config.ts";
import { WORKSPACE } from "./setup.ts";
import { configHome } from "./user-config.mjs";

export const KINDS = ["workflow", "rule", "note"] as const;
export type Kind = (typeof KINDS)[number];
export type Draft = { kind: Kind; name: string; text: string };
const NAME = /^[a-z0-9]+(-[a-z0-9]+){0,7}$/;
const MAX_CHARS = 20_000;

export const draftsDir = (home = configHome()) => join(home, "repeats-drafts");

export function savePath(kind: Kind, name: string): string {
  const p = places();
  if (kind === "workflow") return join(p.skills, name, "SKILL.md");
  return kind === "rule" ? join(p.rules, `${name}.md`) : join(expandHome(WORKSPACE), `${name}.md`);
}

export function keepDraft(kind: string, name: string, text: string, home = configHome(), over?: string): string {
  if (!(KINDS as readonly string[]).includes(kind)) throw new Error(`a draft is one of ${KINDS.join(", ")}, and ${JSON.stringify(kind)} is none of them`);
  if (!NAME.test(name) || name.length > 48) throw new Error(`a draft's name is lowercase words joined by hyphens, and ${JSON.stringify(name)} is not`);
  if (!text.trim() || text.length > MAX_CHARS) throw new Error(`a draft holds 1 to ${MAX_CHARS} characters, and this one holds ${text.length}`);
  if (kind === "workflow" && !new RegExp(`^---\\r?\\nname: ${name}\\r?\\ndescription: \\S`).test(text)) {
    throw new Error(`a workflow draft opens with frontmatter: "---", "name: ${name}", then "description: ..."`);
  }
  const to = savePath(kind as Kind, name);
  if (existsSync(to) && to !== over) throw new Error(`${to} already exists, and a save never writes over a file; draft it under another name`);
  const path = join(draftsDir(home), kind, `${name}.md`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

export function readDraft(path: string, home = configHome()): Draft | null {
  const kind = basename(dirname(path)), name = basename(path, ".md");
  if (path !== join(draftsDir(home), kind, `${name}.md`) || !(KINDS as readonly string[]).includes(kind)) return null;
  try { return { kind: kind as Kind, name, text: readFileSync(path, "utf8") }; }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function dropDraft(path: string, home = configHome()): void {
  if (readDraft(path, home)) rmSync(path, { force: true });
}

export const opener = (path: string, platform = process.platform): string[] =>
  platform === "win32" ? ["notepad.exe", path] : platform === "darwin" ? ["open", "-t", path] : ["xdg-open", path];

export const browser = (url: string, platform = process.platform): string[] =>
  platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", url] : platform === "darwin" ? ["open", url] : ["xdg-open", url];

export function openUrl(url: string): void {
  const [cmd, ...args] = browser(url);
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
}

export function openFile(path: string): void {
  const [cmd, ...args] = opener(path);
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
}
