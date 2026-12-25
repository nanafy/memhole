import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import {spawn,spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {digest,verifiedRuntime} from '../core/runtime.mjs';
import {LEASES,copyOf} from '../core/runtime-lease.mjs';
import {TOOL_NAMES} from '../core/names.mjs';

const root=mkdtempSync(join(tmpdir(),'codex bundle ')),bundle=join(root,'codex/plugin'),claude=join(root,'claude/plugin'),home=join(root,'data');
const env={...process.env,MEMHOLE_HOME:home,MEMHOLE_DB:join(home,'memory.db'),MEMHOLE_CONFIG:join(home,'config.json'),
 CLAUDE_HOME:join(root,'claude'),CLAUDE_PROJECTS_DIR:join(root,'claude/projects'),CODEX_HOME:join(root,'codex'),
 MEMHOLE_ANTIGRAVITY_HOME:join(root, 'agy'), HERMES_HOME: join(root, 'hermes'), PI_CODING_AGENT_SESSION_DIR:join(root, 'pi'),OPENCODE_DB:join(root,'opencode.db'),MEMHOLE_EMBED_MODEL:'embeddinggemma-300m',MEMSEARCH_IDLE_MS:'500',FRESH_INDEX_MARKS:join(root,'marks')};
mkdirSync(home);writeFileSync(env.MEMHOLE_CONFIG,JSON.stringify({index:{agents:['codex'],tools:[],gpu:'off',folders:[]}}));
process.env.MEMHOLE_HOME=home;
const {EMBED_MODELS,RERANK,onnxWeightPath,onnxTokenizerPath}=await import('../core/models.ts');
const embed=EMBED_MODELS['embeddinggemma-300m'],cache=join(home,'models/onnx');
for(const [id,dtype,revision] of [[embed.onnxId,embed.onnxDtype,embed.revision],[RERANK.onnxId,'q8',RERANK.revision]])
 for(const path of [onnxWeightPath(cache,id,dtype,revision),onnxTokenizerPath(cache,id,revision)]){mkdirSync(dirname(path),{recursive:true});writeFileSync(path,'')}
const built=spawnSync(process.execPath,['scripts/build-plugins.mjs','--out',root],{cwd:resolve('.'),encoding:'utf8',windowsHide:true});
assert.equal(built.status,0,built.stderr);
writeFileSync(join(bundle,'stale'),'old output');
const rebuilt=spawnSync(process.execPath,['scripts/build-plugins.mjs','--out',root],{encoding:'utf8',windowsHide:true});
assert.equal(rebuilt.status,0,rebuilt.stderr);assert(!existsSync(join(bundle,'stale')));
if(existsSync('codex/plugin/runtime.json'))cpSync('codex/plugin',bundle,{recursive:true});
if(existsSync('claude/plugin/runtime.json'))cpSync('claude/plugin',claude,{recursive:true});
function tree(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?tree(join(dir,e.name)):[join(dir,e.name)])}
const fingerprint=(dir=bundle)=>digest(tree(dir).sort().map(path=>path+':'+digest(readFileSync(path))).join('\n'));
const before=fingerprint(),claudeBefore=fingerprint(claude);const clients=[];
const entry=(args,input='')=>spawnSync(process.execPath,[join(claude,'scripts/entry.mjs'),...args],{env,input,encoding:'utf8',windowsHide:true,timeout:60000});
async function hook(event){
 const child=spawn(process.execPath,[join(bundle,'hooks/codex-hook.mjs')],{env,stdio:['pipe','pipe','pipe'],windowsHide:true});
 let error='';child.stderr.on('data',b=>error+=b);child.stdout.resume();child.stdin.on('error',()=>{});
 const done=new Promise((resolve,reject)=>{const timer=setTimeout(()=>{child.kill();reject(Error(event+' exceeded its budget'))},event==='SessionEnd'?2500:8500);
  child.on('error',reject);child.on('close',code=>{clearTimeout(timer);assert.equal(code,0,error);resolve()})});
 child.stdin.write(JSON.stringify({session_id:'bundle-hooks',turn_id:'t',cwd:root,hook_event_name:event,prompt:'ordinary prompt'}));
 await done;
}
function client(server=join(bundle,'mcp.mjs')){
 const child=spawn(process.execPath,[server],{env,stdio:['pipe','pipe','pipe'],windowsHide:true});clients.push(child);
 const pending=new Map();let seq=0,changed=false,stderr='';child.stderr.on('data',b=>stderr+=b);
 createInterface({input:child.stdout}).on('line',line=>{let msg;try{msg=JSON.parse(line)}catch{return}
  if(msg.method==='notifications/tools/list_changed')changed=true;
  const answer=pending.get(msg.id);if(answer){pending.delete(msg.id);answer(msg)}});
 return {get changed(){return changed},get diagnostics(){return stderr.slice(-4000)},request(method,params){return new Promise((resolve,reject)=>{
  const id=++seq,timer=setTimeout(()=>reject(Error(method+' timed out: '+stderr.slice(-1000))),90000);
  pending.set(id,msg=>{clearTimeout(timer);resolve(msg)});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
 })}};
}
async function closeClients(){
 await Promise.all(clients.splice(0).map(child=>new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve()},5000);child.once('close',()=>{clearTimeout(timer);resolve()});child.stdin.end()})));
 for(let i=0;i<40 && (existsSync(env.MEMHOLE_DB+'.sweep-worker') || existsSync(env.MEMHOLE_DB+'.lock'));i++)await new Promise(r=>setTimeout(r,250));
}
try{
 const events=['SessionStart','UserPromptSubmit','PostToolUse','PreCompact','Stop','SessionEnd'];
 for(const event of events)await hook(event);
 console.log('PASS six cold hooks retain pending work');
 assert(existsSync(env.MEMHOLE_DB+'.sweep-request'),'cold hooks retain pending indexing without installing');
 assert.equal(verifiedRuntime(bundle,home),null);
 const coldHook=entry(['checkpoint-start','balanced']);
 assert.equal(coldHook.status,0,coldHook.stderr);assert.equal(coldHook.stdout,'','a Claude hook says nothing before the runtime is installed');
 const coldCommand=entry(['memhole','--json','stats']);
 assert.equal(coldCommand.status,3,coldCommand.stderr);assert.match(JSON.parse(coldCommand.stdout).error,/installing/);
 console.log('PASS Claude hooks and commands wait for the runtime');
 const connections=[client(),client()];
 for(const c of connections){const init=await c.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'codex-bundle-test',version:'1'}});
  assert.equal(init.result.serverInfo.version,'installing');
  const list=await c.request('tools/list',{});assert.deepEqual(list.result.tools.map(t=>t.name).sort(),[...TOOL_NAMES].sort())}
 const until=Date.now()+180000;
 while(connections.some(c=>!c.changed)){assert(Date.now()<until,'both clients must attach the installed runtime: '+connections.map(c=>c.diagnostics).join('\n'));await new Promise(r=>setTimeout(r,250))}
 console.log('PASS concurrent runtime installation');
 const unbound=await connections[0].request('tools/call',{name:'memory_search',arguments:{query:'anything'},_meta:{threadId:'bundle-unbound'}});
 assert.match(unbound.result.content[0].text,/Codex workspace context is unavailable/);
 for(let i=0;i<connections.length;i++){
  const response=await connections[i].request('tools/call',{name:'memory_setup',arguments:{workspacePath:root},_meta:{threadId:'bundle-client-'+i}});
  assert(!response.result.isError,JSON.stringify(response));
  assert.equal(JSON.parse(response.result.content[0].text).workspacePath,root);
 }
 assert(verifiedRuntime(bundle,home));
 assert.equal(verifiedRuntime(claude,home),verifiedRuntime(bundle,home));
 const version=JSON.parse(readFileSync(join(claude,'runtime.json'))).version;
 const claudeServer=client(join(claude,'server.mjs'));
 const claudeInit=await claudeServer.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'claude-bundle-test',version:'1'}});
 assert.equal(claudeInit.result.serverInfo.version,version,'the Claude server starts `memhole mcp` from the shared copy at once');
 const claudeTools=await claudeServer.request('tools/list',{});assert.deepEqual(claudeTools.result.tools.map(t=>t.name).sort(),[...TOOL_NAMES].sort());
 await claudeServer.request('tools/call',{name:'memory_stats',arguments:{}});
 const db=new Database(env.MEMHOLE_DB,{fileMustExist:true});
 const insert=db.prepare("INSERT INTO docs(source,project,role,ts,path,hash,text) VALUES('transcript','sandbox','user',?,'chat.jsonl',?,?)");
 const ids=['2024-04-30','2024-05-05'].map(ts=>insert.run(ts+'T14:00:00.000Z',digest(ts),'I went hiking on May 3.').lastInsertRowid);
 db.close();
 for(const c of [connections[0],claudeServer]){
  const args={query:'How many days did I hike in May?',ids,check:{draft:'Two days',until:'2024-06-01',days:ids.map(id=>({day:3,id}))}};
  const response=await c.request('tools/call',{name:'memory_rerank',arguments:args,_meta:{threadId:'bundle-client-0'}});
  const {calendar}=JSON.parse(response.result.content[0].text);
  assert.deepEqual(calendar.candidate_days,[3]);
  assert.deepEqual(calendar.rejected,[{day:3,id:ids[0],why:'reported before month'}]);
 }
 console.log('PASS both plugins check evidence through MCP');
 const shown=entry(['memhole','--version']);assert.equal(shown.stdout.trim(),version,shown.stderr);
 const config=entry(['memhole','config','--json']);assert.equal(config.status,0,config.stderr);assert(Array.isArray(JSON.parse(config.stdout).data));
 const prompt=entry(['fresh-index'],JSON.stringify({session_id:'claude-bundle',cwd:root,hook_event_name:'UserPromptSubmit',prompt:'ordinary prompt'}));
 assert.equal(prompt.status,0,prompt.stderr);assert.equal(prompt.stdout,'');
 const said=join(root,'said.jsonl'),swept=env.MEMHOLE_DB+'.sweep-done',last=existsSync(swept)?readFileSync(swept,'utf8'):'';
 writeFileSync(said,'{}\n');
 const asks=entry(['fresh-index'],JSON.stringify({session_id:'claude-bundle',transcript_path:said}));
 assert.equal(asks.status,0,asks.stderr);
 const token=readFileSync(env.MEMHOLE_DB+'.sweep-request','utf8').trim().split('\n').at(-1);
 for(const until=Date.now()+90000;readFileSync(swept,{encoding:'utf8',flag:'a+'}).trim()!==token;){
  assert(Date.now()<until,'the sweep a prompt asked for must finish, last done '+last);await new Promise(r=>setTimeout(r,250));
 }
 console.log('PASS Claude plugin shares the runtime: server, command, hook and the sweep it asks for');
 for(const event of events)await hook(event);
 await closeClients();
 env.npm_config_offline='true';
 const warm=client();
 const initialized=await warm.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'warm',version:'1'}});
 assert.equal(initialized.result.serverInfo.version,JSON.parse(readFileSync(join(bundle,'runtime.json'))).version);
 const leases=join(copyOf(verifiedRuntime(bundle,home)),LEASES);
 assert(readdirSync(leases).some(pid=>{try{process.kill(Number(pid),0);return true}catch{return false}}),'the running server leases its runtime copy');
 console.log('PASS offline warm runtime reuse');
 await closeClients();
 let app=verifiedRuntime(bundle,home);const require=createRequire(join(app,'package.json'));
 const binding=join(dirname(require.resolve('better-sqlite3/package.json')),'build/Release/better_sqlite3.node');
 for(const until=Date.now()+120000;;)try{unlinkSync(binding);break}catch(e){if(e.code!=='EPERM'||Date.now()>until)throw e;await new Promise(r=>setTimeout(r,500))}
 const repair=client();
 const repairing=await repair.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'repair',version:'1'}});
 assert.equal(repairing.result.serverInfo.version,'installing','a damaged native dependency triggers repair');
 const repairDeadline=Date.now()+180000;
 while(!repair.changed){assert(Date.now()<repairDeadline,'offline repair must finish: '+repair.diagnostics);await new Promise(r=>setTimeout(r,250))}
 app=verifiedRuntime(bundle,home);
 assert(existsSync(join(dirname(createRequire(join(app,'package.json')).resolve('better-sqlite3/package.json')),'build/Release/better_sqlite3.node')));
 console.log('PASS native binding repaired');
 const worker=join(app,'dist/codex-hook-index.mjs');writeFileSync(worker,readFileSync(worker,'utf8')+'\n');
 const liveRepair=client();
 await liveRepair.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'live-repair',version:'1'}});
 const liveDeadline=Date.now()+180000;
 while(!liveRepair.changed){assert(Date.now()<liveDeadline,'live-cache repair must complete without moving the active generation: '+liveRepair.diagnostics);await new Promise(r=>setTimeout(r,250))}
 assert(verifiedRuntime(bundle,home));
 assert.equal(fingerprint(),before,'installation and hooks never mutate the approved plugin');
 assert.equal(fingerprint(claude),claudeBefore,'nothing writes into the Claude plugin folder');
 assert(!tree(bundle).some(path=>path.includes('node_modules')));
 console.log('PASS immutable bundle: cold/warm hooks, concurrent install, compiled transport, offline reuse, native-binding and live-cache repair');
}catch(error){console.error(error.stack);throw error}finally{
 await closeClients();
 try{rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100})}catch(error){
  if(process.platform!=='win32'||!['ENOTEMPTY','EBUSY','EPERM'].includes(error?.code))throw error;
 }
}
