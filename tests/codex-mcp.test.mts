import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {ListRootsRequestSchema} from '@modelcontextprotocol/sdk/types.js';
const home=mkdtempSync(join(tmpdir(),'mem-codex-mcp-'));
process.env.MEMHOLE_HOME=home;
const inside=join(home,'private-workspace');mkdirSync(inside);
const config=join(home,'config.json');
const saved=JSON.stringify({private:{folders:[inside],turns:['private-canary']}});
writeFileSync(config,saved);
process.env.MEMHOLE_CONFIG=config;process.env.MEMHOLE_DB=join(home,'memory.db');
const {openDb}=await import('../core/db.ts');
const db=openDb(process.env.MEMHOLE_DB);
const id=Number(db.prepare("INSERT INTO docs(source,project,role,path,hash,text,kind,agent) VALUES ('transcript','test','assistant','test','private-canary','private canary','conversation','codex')").run().lastInsertRowid);
db.close();
async function check(folder:string,useRoots=false){
 const env:Record<string,string|undefined>={...process.env,SHARED_SERVER:'off'};delete env.CLAUDE_PROJECT_DIR;
 const transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx',resolve('core/memory-mcp.ts')],cwd:resolve('.'),env:env as Record<string,string>,stderr:'pipe'});
 transport.stderr?.on('data',b=>process.stderr.write(b));
 const client=new Client({name:'codex-workspace-regression',version:'1'},{capabilities:useRoots?{roots:{}}:{}});
 if(useRoots)client.setRequestHandler(ListRootsRequestSchema,async()=>({roots:[{uri:pathToFileURL(folder).href}]}));
 try{
  await client.connect(transport);
  const call=async(name:string,args:Record<string,unknown>)=>{
   const r=await client.callTool({name,arguments:args},undefined,{timeout:10000});
   return JSON.parse((r.content as {type:string;text:string}[]).find(c=>c.type==='text')!.text);
  };
  if(!useRoots){
   assert.match((await call('memory_setup',{workspacePath:'relative'})).error,/absolute/);
   assert.equal((await call('memory_setup',{workspacePath:folder})).workspacePath,folder);
  }
  const zoom=await call('memory_zoom',{id,before:0,after:0});
  assert.equal(Boolean(zoom.turns),folder===inside,'workspace must determine private access');
  assert.equal(readFileSync(config,'utf8'),saved,'binding must not change saved preferences');
 }finally{await client.close()}
}
await check(inside);
await check(home);
await check(inside,true);

async function claudeSession(session:string|undefined,action:string|undefined,expected:boolean){
 const env={...process.env,SHARED_SERVER:'off'} as Record<string,string>;
 if(session)env.CLAUDE_CODE_SESSION_ID=session;else delete env.CLAUDE_CODE_SESSION_ID;
 delete env.CLAUDE_PROJECT_DIR;
 const transport=new StdioClientTransport({command:process.execPath,args:['--import','tsx',resolve('core/memory-mcp.ts')],cwd:resolve('.'),env,stderr:'pipe'});
 const client=new Client({name:'claude-private-restart',version:'1'},{capabilities:{}});
 try{
  await client.connect(transport);
  if(action){
   const marked=await client.callTool({name:'memory_private',arguments:{action}});
   assert(!marked.isError);
  }
  const result=await client.callTool({name:'memory_zoom',arguments:{id,before:0,after:0}});
  const zoom=JSON.parse((result.content as {text:string}[])[0].text);
  assert.equal(Boolean(zoom.turns),expected,`${session??'unbound'} ${action??'restart'} must have its own private mode`);
 }finally{await client.close()}
}
await claudeSession('private-a','start',true);
await claudeSession('public-b',undefined,false);
await claudeSession('private-a',undefined,true);
await claudeSession('private-a','end',false);
await claudeSession('private-a',undefined,false);
await claudeSession('whole-chat','chat',true);
await claudeSession('whole-chat',undefined,true);
const badMode=join(home,'claude-private',createHash('sha256').update('bad-record').digest('hex')+'.json');
writeFileSync(badMode,'{');
await claudeSession('bad-record',undefined,false);
writeFileSync(badMode,JSON.stringify({session:'private-a',private:true}));
await claudeSession('bad-record',undefined,false);
await claudeSession(undefined,'start',true);
await claudeSession(undefined,undefined,false);
{
 const claude=join(home,'window'),first='aaaaaaaa-1111-4111-8111-111111111111',second='bbbbbbbb-2222-4222-8222-222222222222';
 mkdirSync(join(claude,'sessions'),{recursive:true});
 const show=(sessionId:string)=>writeFileSync(join(claude,'sessions',`${process.pid}.json`),JSON.stringify({pid:process.pid,sessionId}));
 const env={...process.env,SHARED_SERVER:'off',CLAUDE_CODE_SESSION_ID:first,MEMHOLE_CLAUDE_PID:String(process.pid),CLAUDE_PROJECTS_DIR:join(claude,'projects')} as Record<string,string>;
 delete env.CLAUDE_PROJECT_DIR;
 show(first);
 const client=new Client({name:'claude-clear',version:'1'},{capabilities:{}});
 const reads=async()=>Boolean(JSON.parse(((await client.callTool({name:'memory_zoom',arguments:{id,before:0,after:0}})).content as {text:string}[])[0].text).turns);
 try{
  await client.connect(new StdioClientTransport({command:process.execPath,args:['--import','tsx',resolve('core/memory-mcp.ts')],cwd:resolve('.'),env,stderr:'pipe'}));
  await client.callTool({name:'memory_private',arguments:{action:'start'}});
  assert(await reads(),'the private chat reads private turns');
  show(second);
  assert(!await reads(),'the new chat after /clear starts public');
  show(first);
  assert(await reads(),'the private chat is private again when it is resumed');
 }finally{await client.close()}
}
const {writeCodexContext}=await import('../core/codex-context.mjs');
writeCodexContext({session_id:'inside',cwd:inside},home);
writeCodexContext({session_id:'outside',cwd:home},home);
const {EMBED,RERANK,onnxWeightPath,onnxTokenizerPath}=await import('../core/models.ts');
const onnx=join(home,'onnx');
for(const f of [onnxWeightPath(onnx,EMBED.onnxId,EMBED.onnxDtype,EMBED.revision),onnxTokenizerPath(onnx,EMBED.onnxId,EMBED.revision),
 onnxWeightPath(onnx,RERANK.onnxId,'q8',RERANK.revision),onnxTokenizerPath(onnx,RERANK.onnxId,RERANK.revision)]){mkdirSync(resolve(f,'..'),{recursive:true});writeFileSync(f,'')}
const routedEnv:Record<string,string>={...process.env as Record<string,string>,MEMHOLE_HOME:home,ONNX_CACHE_DIR:onnx,
 CODEX_HOME:join(home,'empty-codex'),MEMHOLE_ANTIGRAVITY_HOME:join(home, 'empty-agy'), HERMES_HOME: join(home, 'empty-hermes'), PI_CODING_AGENT_SESSION_DIR:join(home, 'empty-pi'),OPENCODE_DB:join(home,'empty-opencode.db'),CLAUDE_PROJECTS_DIR:join(home,'empty-claude'),SHARED_SERVER:'off'};
delete routedEnv.CLAUDE_PROJECT_DIR;
const routedTransport=new StdioClientTransport({command:process.execPath,args:[resolve('scripts/launch-codex.mjs')],cwd:resolve('.'),env:routedEnv,stderr:'pipe'});
routedTransport.stderr?.on('data',()=>{});
const routedClient=new Client({name:'codex-routing-regression',version:'1'},{capabilities:{}});
try{
 await routedClient.connect(routedTransport);
 const tool=async(threadId:string,name:string,args:Record<string,unknown>)=>{
  const r=await routedClient.callTool({name,arguments:args,_meta:{threadId}},undefined,{timeout:15000});
  return JSON.parse((r.content as {type:string;text:string}[]).find(c=>c.type==='text')!.text);
 };
 assert((await tool('inside','memory_zoom',{id,before:0,after:0})).turns);
 assert((await tool('outside','memory_zoom',{id,before:0,after:0})).error);
 await routedClient.callTool({name:'memory_private',arguments:{action:'start'},_meta:{threadId:'inside'}});
 assert((await tool('outside','memory_zoom',{id,before:0,after:0})).error,'another thread must not inherit private mode');
 writeCodexContext({session_id:'outside',cwd:home,privateMode:true},home);
 assert((await tool('outside','memory_zoom',{id,before:0,after:0})).turns,'persisted private mode is restored from thread context');
 const ended=await routedClient.callTool({name:'memory_private',arguments:{action:'end'},_meta:{threadId:'outside'}});
 assert.match(JSON.stringify(ended.content),/whole-chat mark.*still keeps every turn/);
 assert((await tool('outside','memory_zoom',{id,before:0,after:0})).error,'end closes persisted private mode');
}finally{await routedClient.close()}
console.log('PASS MCP workspace binding, public-session isolation, static roots, absolute-path validation, unchanged preferences');
process.exit(0);
