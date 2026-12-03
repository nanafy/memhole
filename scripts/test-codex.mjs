import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const tests = [
  'tests/detached-pipes.test.mjs',
  'tests/codex-archive.test.mjs',
  'tests/plugin-distribution.test.mjs',
  'tests/runtime.test.mjs',
  'tests/codex-bundle.test.mjs',
  'tests/two-node.test.mjs',
  'tests/codex.test.mts',
  'tests/codex-mcp.test.mts',
  'tests/codex-hooks.test.mts',
  'tests/codex-hook-budget.test.mts',
  'tests/codex-hook-input.test.mjs',
  'tests/sweep-queue.test.mjs',
];
let count = 0;
for (const file of tests) {
  if (!existsSync(file)) continue;
  count++;
  const args = file.endsWith('.mts') ? ['--import', 'tsx', resolve(file)] : [resolve(file)];
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
if (!count) throw new Error('No Codex regression tests found');
