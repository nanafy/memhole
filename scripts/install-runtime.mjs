import {installRuntime} from './runtime.mjs';

try {await installRuntime(process.argv[2])}catch(e){process.stderr.write(`[memhole] runtime install failed: ${e?.message ?? e}\n`)}
process.exit(0);
