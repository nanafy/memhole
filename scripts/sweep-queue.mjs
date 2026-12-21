import { constants, setPriority } from 'node:os';
import { runSweeps } from '../core/sweep-queue.mjs';

try { setPriority(constants.priority.PRIORITY_BELOW_NORMAL); } catch {}
try { await runSweeps(); } catch (error) { console.error(error.message); process.exitCode = 1; }
