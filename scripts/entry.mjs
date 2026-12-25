import {existsSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {HOOK_PROGRAMS, INSTALLING_EXIT, PLAIN_PROGRAMS, PLUGIN_PROGRAMS, startDetachedNode} from '../core/entries.mjs';
import {installActive, runtimePaths, verifiedRuntime} from '../core/runtime.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const [name,...args]=process.argv.slice(2);
const hook=HOOK_PROGRAMS.includes(name);
if(!Object.hasOwn(PLUGIN_PROGRAMS,name)){process.stderr.write(`[memhole] no plugin program named ${name}\n`);process.exit(1)}
process.env.MEMHOLE_PLUGIN_ROOT=root;
let file;
if(existsSync(join(root,'runtime.json'))) {
 const app=PLAIN_PROGRAMS.includes(name) ? null : verifiedRuntime(root);
 if(app)file=join(app,'dist',`${name}.mjs`);
 else if(PLAIN_PROGRAMS.includes(name))file=join(root,'programs',`${name}.mjs`);
 else {
  if(!installActive(runtimePaths(root).cache))startDetachedNode([join(root,'install.mjs'),root],tmpdir());
  if(hook)file=join(root,'programs',`${name}.mjs`);
  else {
   process.stdout.write(JSON.stringify({error:'memhole is still installing its runtime (about a minute). Try again shortly.'})+'\n');
   process.exit(INSTALLING_EXIT);
  }
 }
} else {
 try {await import('tsx')}catch{
  if(hook)process.exit(0);
  process.stdout.write(JSON.stringify({error:`memhole's packages are not installed in ${root}. Run \`npm ci\` there.`})+'\n');
  process.exit(INSTALLING_EXIT);
 }
 file=join(root,PLUGIN_PROGRAMS[name]);
}
process.argv=[process.argv[0],file,...args];
await import(pathToFileURL(file).href);
