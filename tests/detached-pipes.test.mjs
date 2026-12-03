import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const home=mkdtempSync(join(tmpdir(),'mem hook pipes '));
const worker=join(home,"worker's & task.mjs"),parent=join(home,'parent.mjs'),marker=join(home,'worker.json');
const expected=["space & 'quotes'",'trailing\\'];
writeFileSync(worker,`import {writeFileSync} from 'node:fs';
writeFileSync(${JSON.stringify(marker)},JSON.stringify({pid:process.pid,args:process.argv.slice(2),cwd:process.cwd()}));
setTimeout(()=>{},10000);
`);
const entry=pathToFileURL(join(process.cwd(),'core/entries.mjs')).href;
writeFileSync(parent,`import {startDetachedNode} from ${JSON.stringify(entry)};
if(!startDetachedNode(${JSON.stringify([worker,...expected])},${JSON.stringify(home)}))process.exit(1);
`);
const literal=value=>"'"+value.replaceAll("'","''")+"'";
const win=process.platform==='win32';
const executable=win?join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe'):process.execPath;
const args=win?['-NoProfile','-Command',`& ${literal(process.execPath)} ${literal(parent)}`]:[parent];
const started=Date.now();
const child=spawn(executable,args,{stdio:['pipe','pipe','pipe'],windowsHide:true});
child.stdin.end('{}');child.stdout.resume();let stderr='';child.stderr.on('data',b=>stderr+=b);
try{
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{child.kill();child.stdout.destroy();child.stderr.destroy();reject(Error('hook pipes stayed open while the worker ran'))},4000);
  child.once('error',error=>{clearTimeout(timer);reject(error)});
  child.once('close',code=>{clearTimeout(timer);code===0?resolve():reject(Error('launcher failed: '+stderr))});
 });
 assert(Date.now()-started<3000,'hook output closes before the worker finishes');
 for(let n=0;n<20&&!existsSync(marker);n++)await new Promise(resolve=>setTimeout(resolve,50));
 const state=JSON.parse(readFileSync(marker,'utf8'));
 assert.deepEqual(state.args,expected,'Windows argument quoting preserves spaces, shell characters and trailing backslashes');
 assert.equal(state.cwd,home);
 assert.doesNotThrow(()=>process.kill(state.pid,0),'the worker outlives the hook shell');
 console.log('PASS detached worker outlives hook without retaining its pipes, with quoted paths and arguments');
 if(win){
  const {pid}=JSON.parse(readFileSync(marker,'utf8'));try{process.kill(pid)}catch{}
  rmSync(marker,{force:true});
  const {startDetachedNode}=await import(entry);
  assert(startDetachedNode([worker,...expected],home,{powershell:join(home,'no-powershell.exe')}),'the launch reports success without PowerShell');
  for(let n=0;n<40&&!existsSync(marker);n++)await new Promise(resolve=>setTimeout(resolve,50));
  assert.deepEqual(JSON.parse(readFileSync(marker,'utf8')).args,expected,'the worker starts without PowerShell');
  console.log('PASS a machine without PowerShell still starts the worker');
 }
}finally{
 if(existsSync(marker)){
  const {pid}=JSON.parse(readFileSync(marker,'utf8'));try{process.kill(pid)}catch{}
  for(let n=0;n<30;n++){
   try{process.kill(pid,0)}catch{break}
   await new Promise(resolve=>setTimeout(resolve,100));
  }
 }
 for(let n=0;;n++){
  try{rmSync(home,{recursive:true,force:true});break}
  catch(error){if(n===30)throw error;await new Promise(resolve=>setTimeout(resolve,100))}
 }
}
