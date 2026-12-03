import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {connectCodexServer} from './codex-transport.mjs';
const bundle=dirname(fileURLToPath(import.meta.url));
connectCodexServer([join(bundle,'server.mjs')],{cwd:bundle,env:{...process.env,MEMHOLE_CODEX_BUNDLE:bundle}});
