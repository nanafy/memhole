import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {build} from 'esbuild';
import {HOOK_PROGRAMS, INSTALLING_EXIT, PLAIN_PROGRAMS, PLUGIN_PROGRAMS} from '../core/entries.mjs';

const repo=process.cwd(),temp=mkdtempSync(join(tmpdir(),'plugin-programs-'));
const hooksDir=join(repo,'hooks');
try{
 const named=new Set();
 for(const m of readFileSync(join(hooksDir,'hooks.json'),'utf8').matchAll(/scripts\/entry\.mjs\\" ([\w-]+)/g))named.add(m[1]);
 const hookNames=new Set(named);
 for(const file of readdirSync(hooksDir).filter(n=>n.endsWith('.ts') && !n.endsWith('.test.ts')))
  for(const m of readFileSync(join(hooksDir,file),'utf8').matchAll(/scripts\/entry\.mjs`, '([\w-]+)'/g))named.add(m[1]);
 for(const m of readFileSync(join(repo,'scripts/win/index-on-end.cmd'),'utf8').matchAll(/entry\.mjs ([\w-]+)/g))named.add(m[1]);
 assert(named.size>=8,`found the callers' program names (${[...named]})`);
 for(const name of named)assert(Object.hasOwn(PLUGIN_PROGRAMS,name),`${name} is a plugin program`);
 assert.deepEqual([...hookNames].sort(),[...HOOK_PROGRAMS].sort(),'hooks.json runs exactly the hook programs');
 for(const name of PLAIN_PROGRAMS)assert(HOOK_PROGRAMS.includes(name),`${name} is a hook`);
 for(const source of Object.values(PLUGIN_PROGRAMS))assert(existsSync(join(repo,source)),`${source} exists`);

 const entry=async dir=>{mkdirSync(join(dir,'scripts'),{recursive:true});
  await build({entryPoints:[join(repo,'scripts/entry.mjs')],outfile:join(dir,'scripts/entry.mjs'),bundle:true,platform:'node',format:'esm',external:['tsx'],logLevel:'silent'})};
 const env={...process.env,MEMHOLE_HOME:join(temp,'home'),MEMHOLE_CONFIG:join(temp,'home','config.json')};
 for(const name of Object.keys(env))if(name.startsWith('MEMORY_'))delete env[name];
 const run=(dir,args)=>spawnSync(process.execPath,[join(dir,'scripts/entry.mjs'),...args],{env,input:'{}',encoding:'utf8',windowsHide:true,timeout:30000});

 const checkout=join(temp,'checkout');await entry(checkout);
 const quiet=run(checkout,['session-end']);
 assert.equal(quiet.status,0,quiet.stderr);assert.equal(quiet.stdout,'');
 const told=run(checkout,['memhole','--json','config']);
 assert.equal(told.status,INSTALLING_EXIT);assert.match(JSON.parse(told.stdout).error,/npm ci/);
 const wrong=run(checkout,['no-such-program']);
 assert.equal(wrong.status,1,'an unknown name fails with 1, which blocks no Stop or prompt hook');

 const plugin=join(temp,'plugin');await entry(plugin);
 copyFileSync(join(repo,'claude/plugin/runtime.json'),join(plugin,'runtime.json'));
 const started=join(temp,'install-started');
 writeFileSync(join(plugin,'install.mjs'),`import {appendFileSync} from 'node:fs';appendFileSync(${JSON.stringify(started)},process.argv[2]+'|');`);
 mkdirSync(join(plugin,'programs'));
 writeFileSync(join(plugin,'programs','checkpoint-gate.mjs'),`process.stdout.write('plain '+process.argv.slice(2).join(' '));`);
 const plain=run(plugin,['checkpoint-gate','a']);
 assert.equal(plain.status,0,plain.stderr);assert.equal(plain.stdout,'plain a','a plain hook runs from the plugin before the runtime is installed');
 const hook=run(plugin,['fresh-index']);
 assert.equal(hook.status,0,hook.stderr);assert.equal(hook.stdout,'','any other hook does nothing');
 const command=run(plugin,['memhole','--json','config']);
 assert.equal(command.status,INSTALLING_EXIT);assert.match(JSON.parse(command.stdout).error,/installing its runtime/);
 const all=`${plugin}|`.repeat(3),seen=()=>existsSync(started)?readFileSync(started,'utf8'):'';
 for(let i=0;i<40 && seen().length<all.length;i++)await new Promise(r=>setTimeout(r,250));
 assert.equal(seen(),all,'entry.mjs starts the install, so the runtime arrives with the server off');
 console.log('PASS plugin programs: every caller\'s name, a checkout without packages, a plugin before its runtime');
}finally{
 rmSync(temp,{recursive:true,force:true,maxRetries:40,retryDelay:250});
}
