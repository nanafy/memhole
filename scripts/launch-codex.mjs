import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectCodexServer } from './codex-transport.mjs';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
connectCodexServer([join(root,'scripts/launch-mcp.mjs')],{cwd:root});
