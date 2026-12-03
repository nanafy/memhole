import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {basename, delimiter, dirname, join, resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {CLAIMS, acquireInstall, activeCopy, appPath, cacheDirectory, claimRuntime, digest, pidAlive, runtimePaths, runtimeSpec, verifyRuntimeAt, verifiedRuntime} from '../core/runtime.mjs';
import {COPY_NAME, LEASES} from '../core/runtime-lease.mjs';
import {renameRetryingAsync} from '../core/rename.mjs';

export function npmCli() {
 const onPath=(process.env.PATH??'').split(process.platform==='win32'?';':':');
 const candidates=[process.env.npm_execpath,...onPath.flatMap(dir=>{try{return [realpathSync(join(dir,'npm'))]}catch{return []}}),
  ...[dirname(process.execPath),...(process.env.PATH??'').split(process.platform==='win32'?';':':')]
   .flatMap(dir=>[join(dir,'node_modules/npm/bin/npm-cli.js'),join(dir,'../lib/node_modules/npm/bin/npm-cli.js')])];
 const found=candidates.find(path=>path && path.replaceAll('\\','/').endsWith('/npm-cli.js') && existsSync(path));
 if(!found)throw Error('npm is required to install the memhole runtime');
 return found;
}
export function installEnv(env=process.env, node=process.execPath) {
 const keys=Object.keys(env).filter(name=>name.toUpperCase()==='PATH'),out={...env};
 for(const key of keys)delete out[key];
 out[keys[0] ?? 'PATH']=[dirname(node),env[keys[0]]].filter(Boolean).join(delimiter);
 return {...out,ONNXRUNTIME_NODE_INSTALL:'skip'};
}
function run(args, options={}) {
 return new Promise((resolve,reject)=>{
  const child=spawn(process.execPath,args,{stdio:['ignore',2,2],windowsHide:true,...options});
  child.once('error',reject);child.once('exit',code=>code===0?resolve():reject(Error(`Runtime command exited ${code}`)));
 });
}
export async function probeRuntime(app) {
 try {
  await run(['--input-type=module','-e',`import {createRequire} from 'node:module';
   const require=createRequire(${JSON.stringify(join(app,'package.json'))});
   const db=new (require('better-sqlite3'))(':memory:');require('sqlite-vec').load(db);db.close();
   require('onnxruntime-node');require('usearch');`],{cwd:app,timeout:5000,stdio:'ignore'});
  return true;
 }catch{return false}
}

const STAGING=/^staging-(?:(\d+)-)?[a-f0-9-]{36}$/;
const TRASH=/^trash-[a-f0-9-]{36}$/;
const removeQuietly=path=>rm(path,{recursive:true,force:true,maxRetries:5,retryDelay:100}).catch(()=>{});
async function leased(copy) {
 let names;
 try {names=readdirSync(join(copy,LEASES))}catch{return null}
 let live=false;
 for(const name of names)if(pidAlive(Number(name)))live=true;else await removeQuietly(join(copy,LEASES,name));
 return live;
}
async function discard(cache, name) {
 const trash=join(cache,`trash-${randomUUID()}`);
 try {renameSync(join(cache,name),trash)}catch{return}
 await removeQuietly(trash);
}
function wanted(cache) {
 let claims;
 try {claims=readdirSync(join(cache,CLAIMS))}catch{return true}
 return claims.some(claim=>{
  try {return runtimeSpec(readFileSync(join(cache,CLAIMS,claim),'utf8')).archive===basename(cache).slice(0,64)}catch{return false}
 });
}
export async function pruneRuntimes(cache) {
 const store=dirname(cache),machine=`-${process.platform}-${process.arch}-`;
 let caches;
 try {caches=readdirSync(store).filter(name=>/^[a-f0-9]{64}-/.test(name) && name.includes(machine) && cacheDirectory(join(store,name)))}catch{return}
 for(const name of caches) {
  const dir=join(store,name),own=resolve(dir)===resolve(cache);
  if(!own && wanted(dir))continue;
  const release=own ? ()=>{} : acquireInstall(dir);
  if(!release)continue;
  try {
   const keep=own ? activeCopy(dir) : null;
   for(const entry of readdirSync(dir)) {
    if(TRASH.test(entry)){await removeQuietly(join(dir,entry));continue}
    const staging=entry.match(STAGING);
    if(staging){if(!pidAlive(Number(staging[1])))await removeQuietly(join(dir,entry));continue}
    if(COPY_NAME.test(entry) && entry!==keep && await leased(join(dir,entry))===false)await discard(dir,entry);
   }
  }catch{}finally{release()}
 }
}

export async function installRuntime(bundle, home) {
 const {cache,spec}=runtimePaths(bundle,home);
 let app=verifiedRuntime(bundle,home);if(app && await probeRuntime(app))return true;
 const archive=join(bundle,'runtime.tgz');
 if(digest(readFileSync(archive))!==spec.archive)throw Error('Runtime archive failed integrity verification');
 mkdirSync(dirname(cache),{recursive:true,mode:0o700});
 if(!cacheDirectory(dirname(cache)))throw Error('Runtime cache directory is redirected');
 mkdirSync(cache,{recursive:true,mode:0o700});
 if(!cacheDirectory(cache))throw Error('Runtime cache directory is redirected');
 const release=acquireInstall(cache);if(!release)return false;
 const staging=join(cache,`staging-${process.pid}-${randomUUID()}`);
 try {
  app=verifiedRuntime(bundle,home);if(app && await probeRuntime(app))return true;
  claimRuntime(bundle,home);
  await pruneRuntimes(cache);
  mkdirSync(staging,{mode:0o700});
  await run([npmCli(),'install','--prefix',staging,archive,'--omit=dev','--no-audit','--no-fund'],{env:installEnv()});
  if(!verifyRuntimeAt(staging,spec))throw Error('Installed runtime failed integrity verification');
  app=appPath(staging,spec);
  if(!await probeRuntime(app))throw Error('Runtime native dependencies are unusable');
  mkdirSync(join(staging,LEASES));
  writeFileSync(join(staging,LEASES,String(process.pid)),'');
  if(!cacheDirectory(dirname(cache)) || !cacheDirectory(cache))throw Error('Runtime cache directory is redirected');
  const name=`ready-${randomUUID()}`,ready=join(cache,name);
  renameSync(staging,ready);
  const pointer=join(cache,`active-${randomUUID()}.tmp`);
  writeFileSync(pointer,name+'\n',{mode:0o600});
  try{await renameRetryingAsync(pointer,join(cache,'active'))}finally{rmSync(pointer,{force:true})}
  rmSync(join(ready,LEASES,String(process.pid)),{force:true});
  return true;
 } finally {
  try {
   if(dirname(resolve(staging))!==resolve(cache))throw Error('Unexpected runtime staging path');
   rmSync(staging,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }finally{release()}
 }
}
