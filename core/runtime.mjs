import {createHash} from 'node:crypto';
import {existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {configHome} from './user-config.mjs';
import {COPY_NAME} from './runtime-lease.mjs';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function runtimeSpec(bundle) {
 const spec=JSON.parse(readFileSync(join(bundle,'runtime.json'),'utf8'));
 if(spec.format!==1 || !/^[a-f0-9]{64}$/.test(spec.archive) || !spec.files || Object.keys(spec.files).length>512 ||
    typeof spec.name!=='string' || !/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(spec.name))
  throw Error('Invalid runtime descriptor');
 for(const [path,file] of Object.entries(spec.files)) {
  if(!/^[\w./-]+$/.test(path) || path.split('/').some(p=>!p || p==='.' || p==='..') ||
     !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.size) || file.size<0 || file.size>100*1024*1024)
   throw Error('Invalid runtime file');
 }
 for(const entry of ['package.json','dist/memhole.mjs','dist/codex-hook-index.mjs'])
  if(!Object.hasOwn(spec.files,entry))throw Error('Incomplete runtime descriptor');
 return spec;
}
export const appPath=(base,spec)=>join(base,'node_modules',...spec.name.split('/'));
export const cacheName=(archive,abi=process.versions.modules)=>`${archive}-${process.platform}-${process.arch}-${abi}`;
export function runtimePaths(bundle, home=configHome()) {
 const spec=runtimeSpec(bundle);
 const cache=join(home,'runtimes',cacheName(spec.archive));
 const generation=activeCopy(cache) ?? 'ready';
 return {spec,cache,ready:join(cache,generation),app:appPath(join(cache,generation),spec)};
}
export function activeCopy(cache) {
 try {
  const active=join(cache,'active'),stat=lstatSync(active);
  if(!stat.isFile() || stat.isSymbolicLink() || stat.size>=64)return null;
  const name=readFileSync(active,'utf8').trim();
  return COPY_NAME.test(name) ? name : null;
 }catch{return null}
}
export const CLAIMS='bundles';
export function claimRuntime(bundle, home) {
 try {
  const {cache}=runtimePaths(bundle,home),path=resolve(bundle),claim=join(cache,CLAIMS,digest(path));
  if(!cacheDirectory(cache) || existsSync(claim))return;
  mkdirSync(join(cache,CLAIMS),{recursive:true});writeFileSync(claim,path);
 }catch{}
}
export function cacheDirectory(path) {
 try {const stat=lstatSync(path);return stat.isDirectory() && !stat.isSymbolicLink()}catch{return false}
}
function regularPath(base, relative) {
 let path=base;
 if(!lstatSync(path).isDirectory() || lstatSync(path).isSymbolicLink())return null;
 const parts=relative.split('/');
 for(let i=0;i<parts.length;i++) {
  path=join(path,parts[i]);const stat=lstatSync(path);
  if(stat.isSymbolicLink() || (i<parts.length-1 ? !stat.isDirectory() : !stat.isFile()))return null;
 }
 return path;
}
export function verifyRuntimeAt(base, spec) {
 try {
  for(const [relative,file] of Object.entries(spec.files)) {
   const path=regularPath(base,`node_modules/${spec.name}/${relative}`);
   if(!path || lstatSync(path).size!==file.size || digest(readFileSync(path))!==file.sha256)return false;
  }
  const app=appPath(base,spec);
  const walk=(dir,prefix='')=>readdirSync(dir,{withFileTypes:true}).flatMap(entry=>{
   if(!prefix && entry.name==='node_modules' && entry.isDirectory())return [];
   if(entry.isSymbolicLink())throw Error('Runtime application link');
   return entry.isDirectory()?walk(join(dir,entry.name),prefix+entry.name+'/'):[prefix+entry.name];
  });
  if(JSON.stringify(walk(app).sort())!==JSON.stringify(Object.keys(spec.files).sort()))return false;
  return true;
 }catch{return false}
}
export function verifiedRuntime(bundle, home) {
 try {
  const paths=runtimePaths(bundle,home);
  if(!cacheDirectory(join(paths.cache,'..')) || !cacheDirectory(paths.cache))return null;
  return verifyRuntimeAt(paths.ready,paths.spec)?paths.app:null;
 }
 catch{return null}
}

const lockDir = cache => join(cache, 'node_modules.installing');
const LOCK_GRACE_MS = 10 * 60_000;
export const pidAlive = pid => {
 if(!Number.isInteger(pid) || pid<=0)return false;
 try {process.kill(pid,0);return true}catch(e){return e.code==='EPERM'}
};
export function installActive(cache) {
 const dir=lockDir(cache);
 if(!existsSync(dir))return false;
 let alive;
 try {alive=pidAlive(Number(readFileSync(join(dir,'pid'),'utf8').trim()))}
 catch {alive=Date.now()-statSync(dir).mtimeMs<LOCK_GRACE_MS}
 if(alive)return true;
 try {rmSync(dir,{recursive:true,force:true})}catch{}
 return false;
}
export function acquireInstall(cache) {
 if(installActive(cache))return null;
 const dir=lockDir(cache);
 const release=()=>{try{rmSync(dir,{recursive:true,force:true})}catch{}};
 try {mkdirSync(dir)}catch{return null}
 try {writeFileSync(join(dir,'pid'),String(process.pid))}catch{release();return null}
 return release;
}

