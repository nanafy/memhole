import assert from 'node:assert/strict';
import {spawn,spawnSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import {cpSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {digest,runtimePaths,verifiedRuntime} from '../core/runtime.mjs';

const second=process.env.MEMHOLE_SECOND_NODE;
if(!second){console.log('SKIP two-node: set MEMHOLE_SECOND_NODE to a node with another ABI');process.exit(0)}
const abi=spawnSync(second,['-p','process.versions.modules'],{encoding:'utf8'}).stdout.trim();
assert(abi && abi!==process.versions.modules,`MEMHOLE_SECOND_NODE must have another native ABI than ${process.versions.modules}, got ${abi}`);

const root=mkdtempSync(join(tmpdir(),'two node ')),plugin=join(root,'plugin'),home=join(root,'data');
const env={...process.env,MEMHOLE_HOME:home,MEMHOLE_DB:join(home,'memory.db'),MEMHOLE_CONFIG:join(home,'config.json'),
 CLAUDE_HOME:join(root,'claude'),CLAUDE_PROJECTS_DIR:join(root,'claude/projects'),CODEX_HOME:join(root,'codex'),
 MEMHOLE_ANTIGRAVITY_HOME:join(root, 'agy'), HERMES_HOME: join(root, 'hermes'), PI_CODING_AGENT_SESSION_DIR:join(root, 'pi'),OPENCODE_DB:join(root,'opencode.db'),MEMHOLE_EMBED_MODEL:'embeddinggemma-300m',MEMSEARCH_IDLE_MS:'500'};
for(const name of Object.keys(env))if(name.startsWith('MEMORY_'))delete env[name];
mkdirSync(home);writeFileSync(env.MEMHOLE_CONFIG,JSON.stringify({index:{agents:['claude'],tools:[],gpu:'off',folders:[]}}));
process.env.MEMHOLE_HOME=home;
const {EMBED_MODELS,RERANK,onnxWeightPath,onnxTokenizerPath}=await import('../core/models.ts');
const embed=EMBED_MODELS['embeddinggemma-300m'],cache=join(home,'models/onnx');
for(const [id,dtype,revision] of [[embed.onnxId,embed.onnxDtype,embed.revision],[RERANK.onnxId,'q8',RERANK.revision]])
 for(const path of [onnxWeightPath(cache,id,dtype,revision),onnxTokenizerPath(cache,id,revision)]){mkdirSync(dirname(path),{recursive:true});writeFileSync(path,'')}
cpSync('claude/plugin',plugin,{recursive:true});

const clients=[];
function server(node){
 const child=spawn(node,[join(plugin,'server.mjs')],{env,stdio:['pipe','pipe','pipe'],windowsHide:true});clients.push(child);
 const pending=new Map();let seq=0,changed=false,stderr='';child.stderr.on('data',b=>stderr+=b);
 createInterface({input:child.stdout}).on('line',line=>{let msg;try{msg=JSON.parse(line)}catch{return}
  if(msg.method==='notifications/tools/list_changed')changed=true;
  const answer=pending.get(msg.id);if(answer){pending.delete(msg.id);answer(msg)}});
 const request=(method,params)=>new Promise((resolve,reject)=>{
  const id=++seq,timer=setTimeout(()=>reject(Error(method+' timed out: '+stderr.slice(-1000))),90000);
  pending.set(id,msg=>{clearTimeout(timer);resolve(msg)});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');
 });
 return {request,get changed(){return changed},get stderr(){return stderr.slice(-8000)}};
}
async function attached(s,name){
 await s.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name,version:'1'}});
 const until=Date.now()+240000;
 while(!s.changed){assert(Date.now()<until,name+' must install and attach its runtime: '+s.stderr);await new Promise(r=>setTimeout(r,250))}
}
const answers=async s=>{const r=await s.request('tools/call',{name:'memory_config',arguments:{}});assert(!r.result.isError,JSON.stringify(r));};
function tree(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?tree(join(dir,e.name)):[join(dir,e.name)])}
const fingerprint=dir=>digest(tree(dir).sort().map(path=>path+':'+digest(readFileSync(path))).join('\n'));
try{
 const first=server(process.execPath);
 await attached(first,'node '+process.versions.modules);
 await answers(first);
 const firstCopy=verifiedRuntime(plugin,home);assert(firstCopy,'the first node runs from a verified copy');
 const before=fingerprint(firstCopy);
 const other=server(second);
 await attached(other,'node '+abi);
 await answers(other);
 await answers(first);
 assert.equal(verifiedRuntime(plugin,home),firstCopy,'the first node still runs from the same verified copy');
 assert.equal(fingerprint(firstCopy),before,'the second node changed no file of the first node\'s copy');
 const command=spawnSync(second,[join(plugin,'scripts/entry.mjs'),'memhole','config','--json'],{env,encoding:'utf8',windowsHide:true,timeout:60000});
 assert.equal(command.status,0,command.stderr);
 const caches=readdirSync(dirname(runtimePaths(plugin,home).cache)).filter(name=>/-\d+$/.test(name));
 assert.deepEqual(caches.map(name=>name.split('-').at(-1)).sort(),[process.versions.modules,abi].sort(),'one runtime copy for each ABI');
 assert(existsSync(join(firstCopy,'dist/memhole.mjs')));
 console.log(`PASS two nodes (ABI ${process.versions.modules} and ${abi}) run one plugin side by side, each from its own copy`);
}finally{
 await Promise.all(clients.map(child=>new Promise(resolve=>{const timer=setTimeout(()=>{child.kill();resolve()},5000);child.once('close',()=>{clearTimeout(timer);resolve()});child.stdin.end()})));
 for(let i=0;i<40 && (existsSync(env.MEMHOLE_DB+'.sweep-worker') || existsSync(env.MEMHOLE_DB+'.lock'));i++)await new Promise(r=>setTimeout(r,250));
 rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:200});
}
