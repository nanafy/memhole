import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,readFileSync,writeFileSync,utimesSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sweepPending,requestSweep,runSweeps,sweepPaths} from '../core/sweep-queue.mjs';
import {awaitSweep} from '../core/sweep-queue.mjs';
import {tryLock} from '../core/file-lock.mjs';
const home=mkdtempSync(join(tmpdir(),'mem-sweep-queue-'));
const paths=name=>sweepPaths(join(home,name+'.db'));
const opts={pollMs:10,timeoutMs:1000};
{
 const p=paths('late');let runs=0,late;
 const first=requestSweep(p,()=>{});
 await runSweeps(p,async()=>{runs++;if(runs===1)late=requestSweep(p,()=>{});return 0},opts);
 assert.equal(runs,2,'a request arriving during ingest gets a second sweep');
 assert.equal(sweepPending(p),false);
 assert(!existsSync(p.worker));
 assert.equal((await awaitSweep(first,p,{timeoutMs:0})).status,'done');
 assert.equal((await awaitSweep(late,p,{timeoutMs:0})).status,'done','the request made during a sweep is covered by the next one');
}
{
 const p=paths('busy');let runs=0;
 const release=tryLock(p.ingestLock);requestSweep(p,()=>{});
 const start=Date.now();setTimeout(release,40);
 await runSweeps(p,async()=>{runs++;return 0},opts);
 assert(Date.now()-start>=30,'wait for an existing writer before sweeping');assert.equal(runs,1);
}
{
 const p=paths('busy-exit');let runs=0;const request=requestSweep(p,()=>{});
 await runSweeps(p,async()=>++runs<=4?75:0,{pollMs:1,timeoutMs:2000});
 assert.equal(runs,5);assert.equal(sweepPending(p),false,'four busy passes, then one that ran, consume the request');
 assert.equal((await awaitSweep(request,p,{timeoutMs:0})).status,'done');
}
{
 const p=paths('concurrent');let runs=0;requestSweep(p,()=>{});
 const run=async()=>{runs++;await new Promise(r=>setTimeout(r,30));return 0};
 await Promise.all([runSweeps(p,run,opts),runSweeps(p,run,opts)]);
 assert.equal(runs,1,'two workers cannot run one request twice');
}
{
 const p=paths('retry');let runs=0;requestSweep(p,()=>{});
 await runSweeps(p,async()=>++runs>1?0:1,opts);
 assert.equal(runs,2);assert.equal(sweepPending(p),false,'a failed pass does not consume its request');
}
{
 const p=paths('stale');writeFileSync(p.worker,'999999999');requestSweep(p,()=>{});
 await runSweeps(p,async()=>0,opts);assert.equal(sweepPending(p),false);
}
{
 const p=paths('reused');writeFileSync(p.worker,String(process.pid));const old=new Date(Date.now()-40*60*1000);utimesSync(p.worker,old,old);
 let launched=0;requestSweep(p,()=>{launched++});assert.equal(launched,1,'an expired worker file does not block a new worker');
 await runSweeps(p,async()=>0,opts);assert.equal(sweepPending(p),false);
}
{
 const p=paths('broken');let runs=0;const request=requestSweep(p,()=>{});
 await runSweeps(p,async()=>{runs++;return 1},opts);
 assert.equal(runs,3);assert(sweepPending(p));assert(!existsSync(p.worker),'permanent failure parks without losing the request');
 assert.deepEqual(await awaitSweep(request,p,{timeoutMs:0}),{status:'failed',code:1},'a request the worker gave up on reads as failed');
 const next=requestSweep(p,()=>{});
 assert.equal((await awaitSweep(next,p,{timeoutMs:0})).status,'running','a newer request is not read as failed by an older give-up');
 await runSweeps(p,async()=>0,opts);
 assert.equal((await awaitSweep(request,p,{timeoutMs:0})).status,'done','a later sweep covers the request that once failed');
 assert.equal(readFileSync(p.done,'utf8'),next);
}
console.log('PASS sweep queue: busy writer, busy exit, late requests, single worker, failed-pass retry, stale worker recovery, waiting on a request');
