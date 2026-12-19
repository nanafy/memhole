import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const home=mkdtempSync(join(tmpdir(),'mem-hook-input-'));
const env={...process.env,MEMHOLE_HOME:home,MEMHOLE_CONFIG:join(home,'config.json'),
 MEMHOLE_DB:join(home,'memory.db'),CODEX_HOME:join(home,'codex'),
 CLAUDE_PROJECTS_DIR:join(home,'claude'),MEMHOLE_ANTIGRAVITY_HOME:join(home, 'agy'), HERMES_HOME: join(home, 'hermes'), PI_CODING_AGENT_SESSION_DIR:join(home, 'pi'),
 OPENCODE_DB:join(home,'opencode.db'),MEMORY_CODEX_HOOK_TEST:'1'};
writeFileSync(env.MEMHOLE_CONFIG,JSON.stringify({index:{tools:[],gpu:'off'}}));

async function run(event,{keepOpen=true,raw}={}){
 const input=raw??JSON.stringify({session_id:'pipe-'+event,turn_id:'turn-1',cwd:home,
  hook_event_name:event,source:'startup',prompt:'ordinary café 🦦',
  tool_name:'mcp__memhole__memory_search',tool_response:{results:[{id:1}]}});
 const child=spawn(process.execPath,[resolve(process.env.MEMORY_CODEX_TEST_ROOT??'.','scripts/codex-hook.mjs')],{
  env,stdio:['pipe','pipe','pipe'],windowsHide:true});
 let output='',stderr='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>stderr+=b);
 const started=Date.now();
 return await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{child.kill();reject(Error(event+' waited for stdin EOF instead of processing its JSON'))},10000);
  child.on('error',e=>{clearTimeout(timer);reject(e)});
  child.on('close',code=>{clearTimeout(timer);resolve({code,output,stderr,ms:Date.now()-started})});
  child.stdin.on('error',()=>{});
  const bytes=Buffer.from(input),at=Math.max(1,bytes.indexOf(Buffer.from('🦦'))+2);
  child.stdin.write(bytes.subarray(0,at));
  setTimeout(()=>{child.stdin.write(bytes.subarray(at));if(!keepOpen)child.stdin.end()},20);
 });
}

try{
 for(const event of ['Stop','UserPromptSubmit','SessionStart','PostToolUse','PreCompact','SessionEnd']){
  const result=await run(event);
  assert.equal(result.code,0,result.stderr);
  const file=join(home,'codex-context',createHash('sha256').update('pipe-'+event).digest('hex')+'.events.jsonl');
  assert(readFileSync(file,'utf8').includes('"event":"'+event+'"'));
  console.log('PASS '+event+' processes split JSON and exits with stdin still open ('+result.ms+' ms)');
 }
 assert.equal((await run('closed',{keepOpen:false,raw:'{"cwd":"relative"}'})).code,0);
 assert.equal((await run('malformed',{keepOpen:false,raw:'{broken'})).code,0);
 const empty=await run('empty',{raw:''});assert.equal(empty.code,0);
 console.log('PASS closed, malformed and silent input never hold the hook open');
}finally{rmSync(home,{recursive:true,force:true})}
