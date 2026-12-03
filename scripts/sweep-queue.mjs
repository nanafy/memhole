import { runSweeps } from '../core/sweep-queue.mjs';

try { await runSweeps(); } catch (error) { console.error(error.message); process.exitCode = 1; }
