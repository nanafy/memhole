import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { TOOL_NAMES } from '../core/names.mjs';

if(process.argv.includes('--turn')&&!process.argv.includes('--keep-thread')){console.error('--turn keeps a real Codex thread that mem indexes; pass --keep-thread to accept that');process.exit(1)}
const arg=name=>{const i=process.argv.indexOf(name);return i<0?null:process.argv[i+1]};
const pluginId=arg('--plugin')??'memhole@nanafy';
const manifest=JSON.parse(readFileSync(new URL('../.codex-plugin/plugin.json',import.meta.url),'utf8'));
const expectedSkills=manifest.skills.map(path=>manifest.name+':'+path.split('/').at(-1));
const ownRuns=runs=>runs.filter(h=>{
 const path=String(h.run?.sourcePath??'').replaceAll('\\','/');
 const [name,marketplace]=pluginId.split('@');
 return h.run?.source==='plugin'&&path.includes('/plugins/cache/'+marketplace+'/'+name+'/')&&path.endsWith('/hooks/codex.json');
});
let executable=arg('--codex');let args=['app-server'];
if(!executable){
 const located=spawnSync(process.platform==='win32'?'where.exe':'which',['codex'],{encoding:'utf8',windowsHide:true});
 const entry=located.stdout?.trim().split(/\r?\n/)[0];
 assert(entry,'Codex is not on PATH; pass --codex');
 const js=process.platform==='win32'?join(dirname(entry),'node_modules/@openai/codex/bin/codex.js'):realpathSync(entry);
 if(existsSync(js) && js.endsWith('.js')){executable=process.execPath;args=[js,...args]}
 else executable=entry;
}
const report={cwd:process.cwd(),checks:[],hooks:[],errors:[],lifecycle:[]};
const child=spawn(executable,args,{stdio:['pipe','pipe','pipe'],windowsHide:true});
let seq=0;const pending=new Map();
let turnDone;
const turnComplete=new Promise(resolve=>{turnDone=resolve});
let compactDone;
const compactComplete=new Promise(resolve=>{compactDone=resolve});
let nextTurnDone;
child.stderr.on('data',()=>{});
child.on('error',error=>{for(const p of pending.values())p.reject(error);pending.clear()});
child.on('exit',code=>{for(const p of pending.values())p.reject(Error('Codex exited '+code));pending.clear()});
createInterface({input:child.stdout}).on('line',line=>{
 let message;try{message=JSON.parse(line)}catch{return}
 if(message.method==='hook/completed')report.lifecycle.push(message.params);
 if(message.method==='turn/completed')turnDone(message.params);
 if(message.method==='turn/completed'&&nextTurnDone){nextTurnDone(message.params);nextTurnDone=undefined}
 if(message.method==='thread/compacted')compactDone(message.params);
 if(message.method==='item/completed'&&/compaction/i.test(String(message.params?.item?.type)))compactDone(message.params);
 const task=pending.get(message.id);if(!task)return;
 pending.delete(message.id);message.error?task.reject(Error(JSON.stringify(message.error))):task.resolve(message.result);
});
async function request(method,params){
 const id=++seq;
 return await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{pending.delete(id);reject(Error(method+' timed out'))},120000);
  pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}});
  child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
 });
}
const pass=label=>{report.checks.push(label);console.log('PASS '+label)};
try{
 await request('initialize',{clientInfo:{name:'mem_parity_proof',version:'1'},capabilities:{experimentalApi:true}});
 child.stdin.write(JSON.stringify({method:'initialized'})+'\n');
 const skills=await request('skills/list',{cwds:[process.cwd()],forceReload:true});
 const names=skills.data.flatMap(r=>r.skills).filter(s=>s.pluginId===pluginId).map(s=>s.name);
 for(const name of expectedSkills)assert(names.includes(name),'missing '+name);
 pass(expectedSkills.length+' installed Codex skills');
 const hooks=await request('hooks/list',{cwds:[process.cwd()]});
 for(const group of hooks.data){
  assert.equal(group.errors.length,0,JSON.stringify(group.errors));
  report.hooks.push(...group.hooks.filter(h=>h.pluginId===pluginId).map(h=>({event:h.eventName,enabled:h.enabled,trust:h.trustStatus})));
  report.errors.push(...group.warnings);
 }
 for(const event of ['sessionStart','userPromptSubmit','postToolUse','preCompact','stop','sessionEnd'])
  assert(report.hooks.some(h=>h.event===event&&h.enabled),'missing enabled hook '+event);
 assert.equal(report.errors.length,0,JSON.stringify(report.errors));pass('six installed hook events, no parser warnings');
 const thread=arg('--resume')?await request('thread/resume',{threadId:arg('--resume')}):
  await request('thread/start',{cwd:process.cwd(),approvalPolicy:'never',...(process.argv.includes('--turn')?{}:{ephemeral:true})});
 const threadId=thread.thread.id;
 report.threadId=threadId;
 let mem;
 const deadline=Date.now()+30000;
 do{
  const status=await request('mcpServerStatus/list',{threadId,limit:100});
  mem=status.data.find(s=>s.pluginId===pluginId&&s.name==='memhole');
  if(mem?.runtimeStatus!=='starting')break;
  await new Promise(resolve=>setTimeout(resolve,500));
 }while(Date.now()<deadline);
 assert.equal(mem?.runtimeStatus,'connected');
 assert.deepEqual(Object.keys(mem.tools).sort(),[...TOOL_NAMES].sort());pass('installed MCP server exposes all '+TOOL_NAMES.length+' tools');
 const call=async(tool,args)=>await request('mcpServer/tool/call',{threadId,server:mem.name,tool,arguments:args});
 let setup;
 const installDeadline=Date.now()+180000;
 do{
  setup=await call('memory_setup',{workspacePath:process.cwd()});
  if(!setup.isError)break;
  const note=setup.content?.find(c=>c.type==='text')?.text??'';
  assert.match(note,/is installing its (?:runtime|dependencies)/,note);
  assert(Date.now()<installDeadline,'plugin dependencies did not become ready within three minutes');
  await new Promise(resolve=>setTimeout(resolve,3000));
 }while(true);
 const bound=JSON.parse(setup.content.find(c=>c.type==='text').text);
 assert(!setup.isError&&!bound.error,JSON.stringify(bound));assert.equal(resolve(String(bound.workspacePath)),resolve(process.cwd()));
 pass('workspace fallback binds an ephemeral thread');
 const stats=await call('memory_stats',{});assert(!stats.isError);
 const data=JSON.parse(stats.content.find(c=>c.type==='text').text);assert(Number.isFinite(data.total));pass('Codex dispatches a real memory_stats call');
 if(process.argv.includes('--turn')){
  assert(report.hooks.every(h=>h.trust==='trusted'),'review hook trust in /hooks before running a smoke turn');
  await request('turn/start',{threadId,input:[{type:'text',text:'This is a mem plugin lifecycle smoke test. Call memory_search exactly once with query "mem plugin lifecycle smoke test", agent "codex", k 1, depth "normal", rerank false, then reply exactly MEM_OK. Do not run shell commands, change files, enter private mode, contact other services, or delegate work.',text_elements:[]}]});
  let timer;
  const complete=await Promise.race([turnComplete,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('smoke turn timed out')),120000)})]);
  clearTimeout(timer);
  assert.equal(complete.turn.status,'completed',JSON.stringify(complete.turn.error));
  for(const event of ['sessionStart','userPromptSubmit','postToolUse','stop']){
   const runs=ownRuns(report.lifecycle).filter(h=>h.run?.eventName===event);
   assert(runs.length>0,'missing actual hook '+event);
   assert(runs.every(h=>h.run.status==='completed'),JSON.stringify(runs));
  }
  pass('real Codex smoke turn completed with lifecycle hooks running');
 }
 if(process.argv.includes('--compact')){
  assert(arg('--resume'),'--compact requires an explicitly selected smoke-test thread via --resume');
  const before=report.lifecycle.length;
  const operationFinished=new Promise(resolve=>{nextTurnDone=resolve});
  await request('thread/compact/start',{threadId});
  let timer;await Promise.race([compactComplete,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('compaction timed out')),120000)})]);clearTimeout(timer);
  const operation=await Promise.race([operationFinished,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('compaction turn still active')),120000)})]);clearTimeout(timer);
  assert.equal(operation.turn.status,'completed');
  const resumed=new Promise(resolve=>{nextTurnDone=resolve});
  await request('turn/start',{threadId,input:[{type:'text',text:'Compaction smoke continuation. Reply exactly MEM_COMPACT_OK. Do not call tools, change files or delegate work.',text_elements:[]}]});
  const continued=await Promise.race([resumed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('compact continuation timed out')),120000)})]);clearTimeout(timer);
  assert.equal(continued.turn.status,'completed');
  const runs=ownRuns(report.lifecycle.slice(before));
  assert(runs.some(h=>h.run.eventName==='preCompact'&&h.run.status==='completed'));
  assert(runs.some(h=>h.run.eventName==='sessionStart'&&h.run.status==='completed'&&h.run.entries.some(e=>e.text?.includes('Memory evidence retained'))),JSON.stringify(runs));
  pass('manual compaction restores memory evidence through trusted hooks');
 }
 console.log('Hook trust:',[...new Set(report.hooks.map(h=>h.trust))].join(', '));
}catch(error){report.errors.push(String(error));throw error}
finally{
 if(arg('--output'))writeFileSync(resolve(arg('--output')),JSON.stringify(report,null,2)+'\n');
 child.kill();
}
