import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(join(tmpdir(), "ms-refresh-"));
process.env.MEMHOLE_HOME = root;
process.env.MEMHOLE_CONFIG = join(root, "config.json");
process.env.MEMHOLE_DB = join(root, "memory.db");
process.env.CLAUDE_PROJECTS_DIR = join(root, "claude");
process.env.CODEX_HOME = join(root, "codex");
process.env.MEMHOLE_ANTIGRAVITY_HOME = join(root, "agy");
process.env.HERMES_HOME = join(root, "hermes");
process.env.PI_CODING_AGENT_SESSION_DIR = join(root, "pi");
process.env.OPENCODE_DB = join(root, "opencode.db");
writeFileSync(process.env.MEMHOLE_CONFIG, JSON.stringify({ index: { agents: [], folders: [], gpu: "off" } }));
const { refresh } = await import("../core/refresh.ts");
const { sweepPaths } = await import("../core/sweep-queue.mjs");
const { tryLock } = await import("../core/file-lock.mjs");
const db = join(root, "memory.db");
const idle = async (path: string) => { for (let i = 0; i < 200 && existsSync(sweepPaths(path).worker); i++) await delay(100); };
const SWEEP_WAIT = 180_000;
try {
  const done = JSON.parse(await refresh(() => 0, { db, timeoutMs: SWEEP_WAIT }));
  assert.equal(done.status, "done", JSON.stringify(done));
  assert.equal(done.exit_code, 0);
  assert.equal(done.new_rows, 0, "a successful no-op is distinct from a refused pass");
  await idle(db);

  const release = tryLock(sweepPaths(db).ingestLock);
  assert.ok(release, "the test holds the index lock");
  const running = JSON.parse(await refresh(() => 0, { db, timeoutMs: 1500 }));
  assert.equal(running.status, "running");
  assert.equal(running.exit_code, null);
  assert.match(running.note, /not confirmed searchable yet/);
  release!();
  const after = JSON.parse(await refresh(() => 0, { db, timeoutMs: SWEEP_WAIT }));
  assert.equal(after.status, "done", "a request made while the index was held is served after it is free");
  await idle(db);

  const brokenDb = join(root, "directory.db");
  mkdirSync(brokenDb);
  process.env.MEMHOLE_DB = brokenDb;
  let count = 0;
  const failed = JSON.parse(await refresh(() => count++, { db: brokenDb, timeoutMs: 3 * SWEEP_WAIT }));
  assert.equal(failed.status, "failed", JSON.stringify(failed));
  assert.equal(failed.exit_code, 1, "the sweep preserves the real ingest's failure");
  assert.equal(failed.new_rows, 1, "concurrent row growth cannot turn a failed refresh into success");
  assert.match(failed.note, /not confirmed searchable/);
  await idle(brokenDb);
  console.log("PASS refresh: a real queued sweep done, running while the index is held then served, failed with its exit code, concurrent rows");
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
