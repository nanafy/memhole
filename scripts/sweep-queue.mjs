import { runSweeps } from '../core/sweep-queue.mjs';

let swept = false;
try { swept = await runSweeps(); } catch (error) { console.error(error.message); process.exitCode = 1; }
if (swept) try { await (await import('../integrations/backup/due.ts')).backupDue(); } catch (error) { console.error(error.message); }
