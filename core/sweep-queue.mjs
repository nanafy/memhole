import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ENTRY_ROOT, entryArgs, startDetached } from './entries.mjs';
import { indexPath } from './user-config.mjs';
import { tryLock } from './file-lock.mjs';

export const BUSY = 75;
export const HELD = 79;

export const sweepPaths=(db=indexPath())=>({
 request:db+'.sweep-request',done:db+'.sweep-done',failed:db+'.sweep-failed',worker:db+'.sweep-worker',ingestLock:db+'.ingest-lock',log:db+'.sweep.log',full:db+'.sweep-full',held:db+'.sweep-held',db,
});
const read=path=>{try{return readFileSync(path,'utf8').trim()}catch{return ''}};
const lastRequest=path=>{
 let fd;try{fd=openSync(path,'r');const size=fstatSync(fd).size;const n=Math.min(size,512);const buf=Buffer.alloc(n);
  readSync(fd,buf,0,n,size-n);return buf.toString('utf8').trim().split('\n').at(-1)??'';
 }catch{return ''}finally{if(fd!==undefined)closeSync(fd)}
};
const alive=pid=>{if(!Number.isSafeInteger(pid)||pid<=0)return false;try{process.kill(pid,0);return true}catch(error){return error.code==='EPERM'}};
const pidAt=path=>Number(read(path).match(/^(?:pid\s+)?(\d+)/)?.[1]??0);
const WORKER_LIFE=5*60*1000;
const workerAlive=path=>{if(!alive(pidAt(path)))return false;try{return Date.now()-statSync(path).mtimeMs<WORKER_LIFE}catch{return false}};
export const backupFailed=(paths=sweepPaths())=>{try{return JSON.parse(readFileSync(paths.db+'.backup-last','utf8')).ok===false}catch{return false}};
export function sweepStatus(paths=sweepPaths()){
 if(read(paths.held))return {state:'held'};
 const request=lastRequest(paths.request);
 const done=read(paths.done);
 if(request && request!==done){
  if(read(paths.failed).split(' ')[0]===request)return {state:'failed',token:request};
  return {state:workerAlive(paths.worker)?'indexing':'pending',token:request};
 }
 if(!done)return null;
 if(backupFailed(paths))return {state:'backup failed',token:done};
 try{return {state:'done',at:statSync(paths.done).mtime,token:done}}catch{return null}
}
const FULL_EVERY=10*60*1000;
const fileOf=db=>{const {ino,birthtimeMs}=statSync(db);return ino+':'+birthtimeMs};
export const sweptInFull=(paths=sweepPaths(),now=Date.now())=>{try{return now-statSync(paths.full).mtimeMs<FULL_EVERY&&read(paths.full)===fileOf(paths.db)}catch{return false}};
export const markFull=(paths=sweepPaths())=>writeFileSync(paths.full,fileOf(paths.db));
export const catchUpDue=(paths=sweepPaths())=>!sweptInFull(paths)||['pending','failed'].includes(sweepStatus(paths)?.state);
const named=chat=>{const name=chat?Buffer.from(chat).toString('base64url'):'';return name&&name.length<=400?':'+name:''};
const chatOf=token=>{const name=token.split(':')[2];return name?Buffer.from(name,'base64url').toString():null};
const MOST_CHATS=40;
export function chatsAsked(paths,token,now=Date.now()){
 if(!sweptInFull(paths,now))return null;
 const lines=read(paths.request).split('\n'),chats=new Set(lines.slice(lines.lastIndexOf(read(paths.done))+1,lines.lastIndexOf(token)+1).map(chatOf));
 return !chats.size||chats.has(null)||chats.size>MOST_CHATS?null:[...chats];
}
export const sweepPending=(paths=sweepPaths())=>!!lastRequest(paths.request)&&lastRequest(paths.request)!==read(paths.done);

/**
 * @param {ReturnType<typeof sweepPaths>} [paths]
 * @param {() => unknown} [launch]
 * @param {string} [chat]
 */
export function requestSweep(paths=sweepPaths(),launch=()=>startDetached('sweep-queue'),chat=undefined){
 mkdirSync(dirname(paths.request),{recursive:true});
 const token=Date.now()+':'+randomUUID()+named(chat);
 const fd=openSync(paths.request,'a');try{writeFileSync(fd,token+'\n')}finally{closeSync(fd)}
 if(!workerAlive(paths.worker))launch();
 return token;
}

const positionOf=(paths,token)=>token?read(paths.request).split('\n').lastIndexOf(token):-1;

export async function awaitSweep(request,paths=sweepPaths(),{timeoutMs=30*60*1000,pollMs=500}={}){
 const deadline=Date.now()+timeoutMs;
 for(;;){
  if(read(paths.held))return {status:'held'};
  const at=positionOf(paths,request);
  if(at>=0&&positionOf(paths,read(paths.done))>=at)return {status:'done'};
  const [failedOn,code]=read(paths.failed).split(' ');
  if(at>=0&&positionOf(paths,failedOn)>=at)return {status:'failed',code:Number(code)};
  if(Date.now()>=deadline)return {status:'running'};
  await delay(pollMs);
 }
}

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function lockFree(paths,deadline,poll){
 while(Date.now()<deadline){
  let release;
  try{release=tryLock(paths.ingestLock)}catch{return true}
  if(release){release();return true}
  await delay(poll);
 }
 return false;
}

export async function runSweeps(paths=sweepPaths(),run=runSweep,options={}){
 const deadline=Date.now()+(options.timeoutMs??30*60*1000),poll=options.pollMs??500;
 const acquire=()=>{
  try{const fd=openSync(paths.worker,'wx');writeFileSync(fd,String(process.pid));closeSync(fd);return true}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   if(workerAlive(paths.worker))return false;
   return null;
  }
 };
 let held=acquire();
 if(held===null){
  await delay(100);const pid=pidAt(paths.worker);if(workerAlive(paths.worker))return;
  try{if(!pid&&Date.now()-statSync(paths.worker).mtimeMs<10000)return;unlinkSync(paths.worker)}catch{}
  held=acquire();
 }
 if(!held)return;
 const beat=setInterval(()=>{try{utimesSync(paths.worker,new Date(),new Date())}catch{}},60*1000);beat.unref();
 let failures=0,busy=0,stopped=false;
 try{
  while(Date.now()<deadline){
   const token=lastRequest(paths.request);
   if(!token||token===read(paths.done))break;
   if(!await lockFree(paths,deadline,poll))return;
   const code=await run(paths,chatsAsked(paths,token));
   if(code===BUSY){
    await delay(Math.min(poll*2**busy++,30000));continue;
   }
   if(code===HELD){stopped=true;break}
   busy=0;
   if(code!==0){
    if(++failures>=3){writeFileSync(paths.failed,token+' '+code);return}
    await delay(Math.min(poll*2**(failures-1),30000));continue;
   }
   failures=0;
   writeFileSync(paths.done,token);
  }
 }finally{
  clearInterval(beat);
  try{if(pidAt(paths.worker)===process.pid)unlinkSync(paths.worker)}catch{}
 }
 if(stopped&&read(paths.held))return;
 if(sweepPending(paths)&&Date.now()<deadline)return runSweeps(paths,run,{...options,timeoutMs:deadline-Date.now()});
 return !sweepPending(paths);
}

async function runSweep(paths,chats){
 const fd=openSync(paths.log,'w');
 try{
  return await new Promise(resolve=>{
   const child=spawn(process.execPath,[...entryArgs('sweep'),...(chats??[]).flatMap(chat=>['--chat',chat])],{cwd:ENTRY_ROOT,stdio:['ignore',fd,fd],windowsHide:true});
   child.on('error',()=>resolve(1));child.on('exit',code=>resolve(code??1));
  });
 }finally{closeSync(fd)}
}
