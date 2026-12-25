import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {build} from 'esbuild';
import {HOOK_PROGRAMS, INSTALLING_EXIT, PLAIN_PROGRAMS, PLUGIN_PROGRAMS} from '../core/entries.mjs';
import {sweepPaths} from '../core/sweep-queue.mjs';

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
 const {hooks}=JSON.parse(readFileSync(join(hooksDir,'hooks.json'),'utf8'));
 for(const [event,groups] of Object.entries(hooks).filter(([event])=>event!=='SessionStart'))
  for(const {command} of groups.flatMap(group=>group.hooks)){
   const name=command.match(/entry\.mjs" ([\w-]+)/)[1];
   assert(PLAIN_PROGRAMS.includes(name),`${event} runs ${name}, which must be a plain hook`);
  }
 for(const source of Object.values(PLUGIN_PROGRAMS))assert(existsSync(join(repo,source)),`${source} exists`);

 const entry=async dir=>{mkdirSync(join(dir,'scripts'),{recursive:true});
  await build({entryPoints:[join(repo,'scripts/entry.mjs')],outfile:join(dir,'scripts/entry.mjs'),bundle:true,platform:'node',format:'esm',external:['tsx'],logLevel:'silent'})};
 const env={...process.env};
 for(const name of Object.keys(env))if(/^MEMORY_|^MEMHOLE_(HOME|DB|CONFIG|SWEEP_WINDOW)$/i.test(name))delete env[name];
 env.MEMHOLE_HOME=join(temp,'home');
 env.MEMHOLE_CONFIG=join(env.MEMHOLE_HOME,'config.json');
 const run=(dir,args,environment=env)=>spawnSync(process.execPath,[join(dir,'scripts/entry.mjs'),...args],{env:environment,input:'{}',encoding:'utf8',windowsHide:true,timeout:30000});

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
 for(const name of HOOK_PROGRAMS)writeFileSync(join(plugin,'programs',`${name}.mjs`),`process.stdout.write('own ${name} '+process.argv.slice(2).join(' '));`);
 const early=run(plugin,['checkpoint-start','a']);
 assert.equal(early.status,0,early.stderr);assert.equal(early.stdout,'own checkpoint-start a','a hook runs from the plugin before the runtime is installed');
 const command=run(plugin,['memhole','--json','config']);
 assert.equal(command.status,INSTALLING_EXIT);assert.match(JSON.parse(command.stdout).error,/installing its runtime/);
 const all=`${plugin}|`.repeat(2),seen=()=>existsSync(started)?readFileSync(started,'utf8'):'';
 for(let i=0;i<40 && seen().length<all.length;i++)await new Promise(r=>setTimeout(r,250));
 assert.equal(seen(),all,'entry.mjs starts the install, so the runtime arrives with the server off');
 writeFileSync(join(plugin,'runtime.json'),'not json');
 for(const name of PLAIN_PROGRAMS){
  const plain=run(plugin,[name]);
  assert.equal(plain.status,0,plain.stderr);assert.equal(plain.stdout,`own ${name} `,`${name} runs from the plugin's own copy`);
 }
 assert.equal(seen(),all,'a plain hook starts no install');

 const banner={js:`import {ChildProcess} from 'node:child_process';
  ChildProcess.prototype.unref=function(){
   if(process.platform!=='win32')process.exitCode=1;
   this.on('exit',code=>{if(code!==0)process.exitCode=1});
  };`};
 await build({entryPoints:[join(repo,PLUGIN_PROGRAMS['session-end'])],outfile:join(plugin,'programs/session-end.mjs'),bundle:true,platform:'node',format:'esm',banner});
 const win=join(plugin,'scripts','win');
 mkdirSync(win);
 writeFileSync(join(win,'sweep-window.vbs'),`Set fs = CreateObject("Scripting.FileSystemObject")
Set marker = fs.CreateTextFile(CreateObject("WScript.Shell").Environment("Process")("MEMHOLE_DB") & ".marker")
marker.Write WScript.Arguments(0)
marker.Close`);
 for(const [label,file,variable,show] of [
  ['default',{},undefined,false],
  ['environment',{},'1',true],
  ['file',{sweepWindow:true},undefined,true],
  ['override',{sweepWindow:true},'0',false],
  ['unknown',{sweepWindow:true},'maybe',false],
  ['malformed',null,undefined,false],
 ]){
  const home=join(temp,label),db=join(home,'memory.db'),config=join(home,'config.json');
  const isolated={...env,MEMHOLE_HOME:home,MEMHOLE_DB:db,MEMHOLE_CONFIG:config};
  if(variable!==undefined)isolated.MEMHOLE_SWEEP_WINDOW=variable;
  mkdirSync(home);
  writeFileSync(config,file===null ? '{' : JSON.stringify(file));
  const paths=sweepPaths(db);
  writeFileSync(paths.worker,String(process.pid));
  const result=run(plugin,['session-end'],isolated);
  assert.equal(result.status,0,result.stderr || label);
  assert.equal(result.stdout,'',label);
  const request=readFileSync(paths.request,'utf8').trim();
  assert(request,label);
  const marker=db+'.marker';
  assert.equal(existsSync(marker),process.platform==='win32' && show,label);
  if(existsSync(marker))assert.equal(readFileSync(marker,'utf8'),request,label);
 }
 console.log('PASS plugin programs: every caller\'s name, a checkout without packages, a plugin before its runtime, plain hooks');
}finally{
 rmSync(temp,{recursive:true,force:true,maxRetries:40,retryDelay:250});
}
