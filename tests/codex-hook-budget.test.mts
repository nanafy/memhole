import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

import { useFirstText } from '../core/use-first.mjs';

const source=process.env.MEMORY_CODEX_TEST_ROOT??resolve('.');
const home=mkdtempSync(join(tmpdir(),'mem-hook-budget-'));
const plugin=join(home,'plugin');
for(const file of ['scripts/codex-hook.mjs','scripts/sweep-queue.mjs','core/sweep-queue.mjs','core/entries.mjs','core/codex-context.mjs','core/codex-common.mjs','core/user-config.mjs','core/file-lock.mjs','core/hook-input.mjs','core/forget-list.mjs','core/whole-turns.mjs','core/names.mjs','core/repeat-reminder.mjs','core/runtime.mjs','core/runtime-lease.mjs','core/use-first.mjs']){
 mkdirSync(dirname(join(plugin,file)),{recursive:true});cpSync(join(source,file),join(plugin,file));
}
symlinkSync(join(source,'node_modules'),join(plugin,'node_modules'),process.platform==='win32'?'junction':'dir');
writeFileSync(join(plugin,'core/rename.mjs'),`import {renameSync} from 'node:fs';
export function renameRetrying(from,to,limit=Infinity){
 Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,Math.min(limit,5500));renameSync(from,to);
}
export const renameRetryingAsync=async(from,to)=>renameSync(from,to);
`);
const marker=join(home,'worker.pid');
writeFileSync(join(plugin,'scripts/codex-hook-index.mts'),`import {writeFileSync} from 'node:fs';
writeFileSync(${JSON.stringify(marker)},String(process.pid));
process.stdout.write('Memory reference @mem:1:\\n{"turns":[{"id":1,"text":"public evidence"}]}\\nMemory reference @mem:2:\\n{"turns":');
setInterval(()=>{},1000);
`);
const config=join(home,'config.json');writeFileSync(config,JSON.stringify({index:{tools:[],gpu:'off'}}));
const input={session_id:'budget-session',turn_id:'turn-1',cwd:home,transcript_path:join(home,'rollout.jsonl')};
const env={...process.env,MEMHOLE_HOME:home,MEMHOLE_CONFIG:config,MEMHOLE_DB:join(home,'memory.db'),
 CODEX_HOME:join(home,'codex'),MEMHOLE_ANTIGRAVITY_HOME:join(home, 'agy'), HERMES_HOME: join(home, 'hermes'), PI_CODING_AGENT_SESSION_DIR:join(home, 'pi'),OPENCODE_DB:join(home,'opencode.db'),MEMORY_CODEX_HOOK_TEST:'1'};
let failedChild=false;
const hook=(event:string,extra={})=>{
 const result=spawnSync(process.execPath,[join(plugin,'scripts/codex-hook.mjs')],{env,input:JSON.stringify({...input,hook_event_name:event,...extra}),encoding:'utf8',timeout:9000,windowsHide:true});
 if(result.status!==0)failedChild=true;
 assert.equal(result.status,0,`hook must finish inside the host limit: ${result.error??result.stderr}`);
 return result.stdout.trim()?JSON.parse(result.stdout):null;
};
try{
 const started=Date.now();
 const sessionStart=hook('SessionStart').hookSpecificOutput.additionalContext;
 assert.match(sessionStart,/workspace is registered/);
 assert(sessionStart.includes(useFirstText()),'Codex SessionStart carries the shared memory-first reminder');
 assert(Date.now()-started<9000,'slow context writes plus a hung worker must share one deadline');
 assert(existsSync(marker),'the worker really started and hung before its timeout');
 const reference=hook('UserPromptSubmit',{prompt:'@mem:1 and @mem:"slow quoted search"'}).hookSpecificOutput.additionalContext;
 assert.match(reference,/public evidence/,'a timed-out worker retains completed private-safe references');
 assert(!reference.includes('@mem:2'),'an incomplete reference record must not be forwarded');
 assert.match(reference,/memory_zoom.*memory_search/,'the model can resolve unfinished references through tools');
 unlinkSync(marker);
 hook('UserPromptSubmit',{prompt:'continue ordinary work'});
 assert(!existsSync(marker),'ordinary prompts do not start an index worker');
 hook('PostToolUse',{tool_name:'mcp__memory_search__memory_search',tool_response:{results:[{id:1}]}});
 assert.match(hook('Stop').systemMessage,/1 search/);
 assert(!existsSync(marker),'usage reporting does not start an index worker');
 const ended=Date.now();hook('SessionEnd');
 assert(Date.now()-ended<3000,'session end fits the host three-second limit');
 assert(!existsSync(marker));
 const configModule=join(plugin,'core/user-config.mjs');
 const configSource=readFileSync(configModule,'utf8');
 assert(configSource.includes('export function readUserConfigOrNull(home = configHome()) {'));
 writeFileSync(configModule,configSource.replace('export function readUserConfigOrNull(home = configHome()) {',
   'export function readUserConfigOrNull(home = configHome()) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20000);'));
 const blockedRead=Date.now();hook('SessionEnd');
 assert(Date.now()-blockedRead<3000,'the whole handler is bounded even when a synchronous config read stalls');
 if(process.platform==='win32'){
  writeFileSync(configModule,configSource);
  const entries=join(plugin,'core/entries.mjs'),launcherMarker=join(home,'launcher.pid');
  const entriesSource=readFileSync(entries,'utf8');
  assert(entriesSource.includes('const command = `Start-Process'));
  writeFileSync(entries,entriesSource.replace('const command = `Start-Process',
   `const command = \`$PID | Set-Content -LiteralPath '${launcherMarker.replaceAll('\\','/').replaceAll("'","''")}'; Start-Sleep -Seconds 20; Start-Process`));
  env.MEMORY_CODEX_HOOK_TEST='0';
  const slowLaunch=Date.now();hook('SessionEnd');
  assert(Date.now()-slowLaunch<3000,'a stalled intermediate launcher fits the session-end deadline');
  assert(existsSync(launcherMarker),'the intermediate PowerShell launcher actually started');
  const launcherPid=Number(readFileSync(launcherMarker,'utf8').replace(/^\uFEFF/,''));
  assert.throws(()=>process.kill(launcherPid,0),'the handler kills its stalled launcher before its own watchdog fires');
 }
 const {renameRetrying}=await import('../core/rename.mjs');
 const from=join(home,'rename-source'),blocked=join(home,'rename-directory');
 writeFileSync(from,'test');mkdirSync(blocked);
 const retryStarted=Date.now();assert.throws(()=>renameRetrying(from,blocked,75));
 assert(Date.now()-retryStarted<2000,'bounded rename must not spend the default five seconds retrying');
 console.log('PASS Codex hook budget: slow context write plus hung worker, ordinary-prompt fast path, lightweight Stop, SessionEnd');
}finally{
 if(failedChild&&existsSync(marker)){try{process.kill(Number(readFileSync(marker,'utf8')))}catch{}}
 rmSync(join(plugin,'node_modules'),{recursive:process.platform==='win32',force:true});
 rmSync(home,{recursive:true,force:true});
}
