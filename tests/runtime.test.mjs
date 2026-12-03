import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readdirSync,renameSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {delimiter,dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {acquireInstall,cacheName,digest,runtimePaths,runtimeSpec,verifiedRuntime} from '../core/runtime.mjs';
import {leaseCopy} from '../core/runtime-lease.mjs';
import {installEnv,installRuntime,pruneRuntimes} from '../scripts/runtime.mjs';

const root=mkdtempSync(join(tmpdir(),'runtime-'));
const bundle=join(root,'bundle'),home=join(root,'data');mkdirSync(bundle);
const archive=Buffer.from('fixture archive');
const files={'package.json':'{}','dist/memhole.mjs':'export {};','dist/codex-hook-index.mjs':'export {};'};
const spec={format:1,name:'@nanafy/memhole',version:'1.0.0',archive:digest(archive),files:Object.fromEntries(Object.entries(files).map(([path,text])=>
 [path,{size:Buffer.byteLength(text),sha256:digest(text)}]))};
const save=()=>writeFileSync(join(bundle,'runtime.json'),JSON.stringify(spec));save();
writeFileSync(join(bundle,'runtime.tgz'),archive);
const deadPid=spawnSync(process.execPath,['-e','console.log(process.pid)'],{encoding:'utf8'}).stdout.trim();
const uuid=()=>crypto.randomUUID();
function copy(cache,{name=`ready-${uuid()}`,pids=[],leases=true}={}) {
 const dir=join(cache,name);mkdirSync(join(dir,'node_modules'),{recursive:true});
 if(leases){mkdirSync(join(dir,'leases'));for(const pid of pids)writeFileSync(join(dir,'leases',String(pid)),'')}
 return name;
}
function otherCache(label,by) {
 const dir=join(dirname(runtimePaths(bundle,home).cache),cacheName(digest(label)));mkdirSync(dir,{recursive:true});
 if(by){mkdirSync(join(dir,'bundles'));writeFileSync(join(dir,'bundles',digest(by)),by)}
 return dir;
}
try {
 const {cache,app}=runtimePaths(bundle,home);
 assert(cache.includes(`${process.platform}-${process.arch}-${process.versions.modules}`));
 assert.equal(verifiedRuntime(bundle,home),null);
 for(const [path,text] of Object.entries(files)){mkdirSync(dirname(join(app,path)),{recursive:true});writeFileSync(join(app,path),text)}
 assert.equal(verifiedRuntime(bundle,home),app);
 writeFileSync(join(cache,'active'),'../../elsewhere');
 assert.equal(runtimePaths(bundle,home).app,app,'generation selection cannot escape the digest-keyed cache');
 unlinkSync(join(cache,'active'));
 const nested=join(app,'dist/node_modules/shadow');mkdirSync(nested,{recursive:true});writeFileSync(join(nested,'index.js'),'');
 assert.equal(verifiedRuntime(bundle,home),null,'nested dependency directories cannot shadow application imports');
 rmSync(join(app,'dist/node_modules'),{recursive:true,force:true});
 const bucket=dirname(cache),redirect=join(root,'redirected-cache');renameSync(bucket,redirect);
 symlinkSync(redirect,bucket,process.platform==='win32'?'junction':'dir');
 assert.equal(verifiedRuntime(bundle,home),null,'a redirected cache ancestor is refused');
 await assert.rejects(installRuntime(bundle,home),/redirected/);
 rmSync(bucket,{recursive:process.platform==='win32',force:true});renameSync(redirect,bucket);
 writeFileSync(join(app,'dist/memhole.mjs'),'export {x}');
 assert.equal(verifiedRuntime(bundle,home),null,'same-sized code changes invalidate a ready cache');
 writeFileSync(join(app,'dist/memhole.mjs'),files['dist/memhole.mjs']);
 writeFileSync(join(app,'dist/extra.mjs'),'export {};');
 assert.equal(verifiedRuntime(bundle,home),null,'unlisted application code cannot be added to a cache');
 unlinkSync(join(app,'dist/extra.mjs'));
 const elsewhere=join(root,'redirect');renameSync(app,elsewhere);
 symlinkSync(elsewhere,app,process.platform==='win32'?'junction':'dir');
 assert.equal(verifiedRuntime(bundle,home),null,'a redirected application is refused even if its bytes match');
 rmSync(app,{recursive:process.platform==='win32',force:true});renameSync(elsewhere,app);
 assert.equal(verifiedRuntime(bundle,home),app);
 unlinkSync(join(app,'dist/codex-hook-index.mjs'));
 assert.equal(verifiedRuntime(bundle,home),null,'a ready marker cannot substitute for missing files');
 const release=acquireInstall(cache);
 try{assert.equal(await installRuntime(bundle,home),false,'a concurrent installer retains its lock')}finally{release()}

 const leasedCopy=join(cache,copy(cache)),entry=join(leasedCopy,'node_modules/@nanafy/memhole/dist/memhole.mjs');
 leaseCopy(pathToFileURL(entry));
 assert(existsSync(join(leasedCopy,'leases',String(process.pid))),'a process running from a copy leases it');
 const child=spawnSync(process.execPath,['--input-type=module','-e',`import {existsSync} from 'node:fs';
  import {leaseCopy} from ${JSON.stringify(pathToFileURL('core/runtime-lease.mjs').href)};
  leaseCopy(${JSON.stringify(pathToFileURL(entry).href)});
  console.log(process.pid,existsSync(${JSON.stringify(join(leasedCopy,'leases'))}+'/'+process.pid))`],{encoding:'utf8'});
 assert.equal(child.status,0,child.stderr);
 const [childPid,held]=child.stdout.trim().split(' ');
 assert.equal(held,'true','the child held its lease while it ran');
 assert(!existsSync(join(leasedCopy,'leases',childPid)),'a lease is removed when its process exits');
 rmSync(leasedCopy,{recursive:true,force:true});
 const legacy=copy(cache,{leases:false});
 leaseCopy(pathToFileURL(join(cache,legacy,'node_modules/@nanafy/memhole/dist/memhole.mjs')));
 assert(!existsSync(join(cache,legacy,'leases')),'a copy made before leases is never given a leases folder');

 const active=copy(cache,{pids:[deadPid]});writeFileSync(join(cache,'active'),active+'\n');
 const idle=copy(cache,{pids:[deadPid]}),inUse=copy(cache,{pids:[process.pid,deadPid]});
 const abandoned=`staging-${deadPid}-${uuid()}`,building=`staging-${process.pid}-${uuid()}`,trash=`trash-${uuid()}`;
 for(const name of [abandoned,building,trash])mkdirSync(join(cache,name));
 const gone=otherCache('gone',join(root,'removed-bundle')),goneIdle=copy(gone,{pids:[deadPid]}),goneInUse=copy(gone,{pids:[process.pid]});
 const replaced=otherCache('replaced',bundle),replacedIdle=copy(replaced,{pids:[deadPid]});
 const live=join(dirname(cache),cacheName(spec.archive,'1'));mkdirSync(join(live,'bundles'),{recursive:true});
 writeFileSync(join(live,'bundles',digest(bundle)),bundle);const liveIdle=copy(live,{pids:[deadPid]});
 const unclaimed=otherCache('unclaimed'),unclaimedIdle=copy(unclaimed,{pids:[deadPid]});
 const busy=otherCache('busy',join(root,'removed-bundle')),busyIdle=copy(busy,{pids:[deadPid]});
 const busyLock=acquireInstall(busy);
 try{await pruneRuntimes(cache)}finally{busyLock()}
 const left=dir=>readdirSync(dir).filter(name=>!['node_modules','bundles'].some(keep=>name.startsWith(keep)));
 assert.deepEqual(left(cache).sort(),[active,building,inUse,legacy,'active','ready'].sort(),
  'the active copy, a copy in use, a copy made before leases and a live install stay; the rest go');
 assert.deepEqual(readdirSync(join(cache,inUse,'leases')),[String(process.pid)],'a dead lease in a kept copy is cleared');
 assert.deepEqual(left(gone),[goneInUse],'a cache whose bundle is gone keeps only the copy a live process runs');
 assert.deepEqual(left(replaced),[],'a cache whose bundle now carries another archive is cleaned');
 assert.deepEqual(left(live),[liveIdle],'a cache an installed bundle still runs keeps its copy, for every Node version');
 assert.deepEqual(left(unclaimed),[unclaimedIdle],'a cache nobody claimed is kept');
 assert.deepEqual(left(busy),[busyIdle],'a cache whose installer holds its lock is skipped');

 const stale=otherCache('stale',join(root,'removed-bundle')),staleIdle=copy(stale,{pids:[deadPid]});
 rmSync(join(cache,'active'));
 await assert.rejects(installRuntime(bundle,home),/Runtime command exited/);
 assert(!existsSync(join(stale,staleIdle)),'an install runs the cleanup');
 assert(existsSync(join(cache,'bundles',digest(resolve(bundle)))),'an install claims its cache for its bundle');

 writeFileSync(join(bundle,'runtime.tgz'),'changed archive');
 await assert.rejects(installRuntime(bundle,home),/integrity verification/);
 spec.files['../escape']={size:0,sha256:digest('')};save();
 assert.throws(()=>runtimeSpec(bundle),/Invalid runtime file/);
 delete spec.files['../escape'];spec.name='../escape';save();
 assert.throws(()=>runtimeSpec(bundle),/Invalid runtime descriptor/);
 spec.name='@nanafy/memhole';delete spec.files['dist/memhole.mjs'];save();
 assert.throws(()=>runtimeSpec(bundle),/Incomplete/);
 const node=join(root,'bin','node');
 assert.equal(installEnv({Path:'a'},node).Path,dirname(node)+delimiter+'a');
 assert.equal(installEnv({PATH:'a'},node).PATH,dirname(node)+delimiter+'a');
 assert.equal(installEnv({},node).PATH,dirname(node));
 assert.deepEqual(Object.keys(installEnv({Path:'a',PATH:'b'},node)).filter(k=>k.toUpperCase()==='PATH'),['Path'],'two spellings become one');
 assert.equal(installEnv({PATH:'a'},node).ONNXRUNTIME_NODE_INSTALL,'skip');
 console.log('PASS runtime integrity, redirection, cache identity, archive validation, concurrent installation, leases and cleanup');
}finally{rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
