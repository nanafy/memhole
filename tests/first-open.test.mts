import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";

const [, , role, path, at] = process.argv;
if (role) {
  const { openDb } = await import("../core/db.ts");
  const { openReadBackend } = await import("../core/tools.ts");
  const { migrateAgent } = await import("../core/migrations/agent.ts");
  await new Promise((r) => setTimeout(r, Math.max(0, +at - Date.now() - 50)));
  while (Date.now() < +at) {  }
  const hold = () => new Promise((r) => setTimeout(r, 1500));
  try {
    if (role === "write") { const db = openDb(path); await hold(); db.close(); }
    else if (role === "read") { openReadBackend(); await hold(); }
    else if (existsSync(path)) await migrateAgent(path, () => {});
    process.exit(0);
  } catch (e) {
    const [message, ...stack] = String((e as Error).stack ?? e).split("\n");
    process.stderr.write(`${message} ${stack.filter((l) => /core[\\/]/.test(l)).slice(0, 2).map((l) => l.trim().replace(/.*[\\/]core[\\/]/, "core/").replace(/\)$/, "")).join(" < ")}`);
    process.exit(1);
  }
}

let failed = 0;
const ok = (cond: boolean, msg: string) => { console.log(`${cond ? "ok  " : "FAIL"}  ${msg}`); if (!cond) failed++; };
const self = fileURLToPath(import.meta.url);
const ROLES = Array.from({ length: 12 }, (_, i) => ["write", "read", "migrate"][i % 3]);

async function round(roles: string[], prepare: (db: string) => void = () => {}): Promise<string[]> {
  const dir = mkdtempSync(join(tmpdir(), "first-open-"));
  const db = join(dir, "memory.db");
  prepare(db);
  const env = { ...process.env, MEMHOLE_HOME: dir, MEMHOLE_DB: db };
  const start = String(Date.now() + 4000);
  const errors: string[] = [];
  await Promise.all(roles.map((r) => new Promise<void>((resolve) => {
    const child = spawn(process.execPath, ["--import", "tsx", self, r, db, start], { env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => { err += d; });
    child.on("exit", (code) => { if (code) errors.push(`${r}: ${err.trim()}`); resolve(); });
  })));
  try {
    const file = new Database(db, { readonly: true });
    const version = file.pragma("user_version", { simple: true });
    const firsts = (file.prepare("SELECT COUNT(*) n FROM meta WHERE key = 'first_index'").get() as { n: number }).n;
    file.close();
    if (version !== 5 || firsts !== 1) errors.push(`the index has version ${version} and ${firsts} first_index rows`);
  } catch (e) {
    errors.push(`the index does not open: ${(e as Error).message}`);
  }
  const left = readdirSync(dir, { recursive: true }).map(String).filter((n) => n.includes(".new-"));
  if (left.length) errors.push(`left behind: ${left.join(", ")}`);
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return errors;
}

async function rounds(count: number, roles: string[], what: string, prepare?: (db: string) => void) {
  const errors: string[] = [];
  let clean = 0;
  for (let i = 0; i < count; i++) { const e = await round(roles, prepare); if (!e.length) clean++; errors.push(...e); }
  ok(clean === count, `${what}, ${clean} of ${count} rounds clean${errors.length ? `: ${[...new Set(errors)].join("; ")}` : ""}`);
}

await rounds(5, ROLES, `${ROLES.length} processes opening a new index at once`);
await rounds(2, ROLES, `${ROLES.length} processes opening one empty file at once`, (db) => writeFileSync(db, ""));

let linked = true;
const dangling = (db: string) => {
  mkdirSync(join(db, "..", "real"));
  try { symlinkSync(join(db, "..", "real", "memory.db"), db, "file"); } catch { linked = false; writeFileSync(db, ""); }
};
const errors = await round(["read"], dangling);
if (linked) ok(!errors.length, `a reader opening a link whose target is missing makes the index${errors.length ? `: ${errors.join("; ")}` : ""}`);
else console.log("skip  a reader opening a link whose target is missing: this account cannot make a symbolic link");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
