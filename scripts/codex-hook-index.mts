import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { getConfig, readIndexSettings } from '../core/config.ts';
import { SqliteBackend } from '../core/backend.ts';
import { currentGate } from '../core/visibility.ts';
import { projectKey } from '../core/harnesses.ts';
import { resolveProjectKeys } from '../core/projects.ts';
import { readUserConfigOrNull } from '../core/user-config.mjs';
import { readCodexContext, isMemTool, codexPath } from '../core/codex-context.mjs';
import { codexInput, codexOutput } from '../core/codex-tools.ts';
import { redactSecrets } from '../core/redact.ts';
import { deferReminder, reminderChecked, reminderDue, reminderLock, reminderMarksVersion, recordReminder } from '../core/repeat-reminder.mjs';

const cfg=getConfig();
if (process.argv[2] === '--repeats-reminder') {
 const {tryLock} = await import('../core/file-lock.mjs');
 const release = tryLock(reminderLock());
 if (!release) process.exit(0);
 try {
   const {awaitSweep} = await import('../core/sweep-queue.mjs');
   if (reminderDue() && (await awaitSweep(process.argv[3])).status === 'done' && existsSync(cfg.dbPath)) {
     const {offerState} = await import('../core/repeat-due.ts');
     const {readMarks} = await import('../core/repeat-marks.ts');
     const version = reminderMarksVersion();
     const next = Date.parse(offerState(readMarks()).next ?? '');
     if (next > Date.now()) deferReminder(next, version);
     else {
       const {openReadBackend, repeatsInboxTool} = await import('../core/tools.ts');
       const be = openReadBackend();
       try {
         if (!be.firstIndexPending()) {
           const inbox = await repeatsInboxTool(be);
           if ('candidates' in inbox) {
             const before = reminderChecked();
             recordReminder(inbox.candidates.filter(g => Date.parse(g.last_at) > before).length);
           }
         }
       } finally { be.close(); }
     }
   }
 } finally { release(); }
 process.exit(0);
}
const hook=JSON.parse(readFileSync(0,'utf8'));
if(hook.hook_event_name==='PostToolUse'){
 const {toolEmbedded}=await import('../core/ingest.ts');
 const settings=readIndexSettings();const name=String(hook.tool_name??'');
 if(name.startsWith('mcp__') && !isMemTool(name) && (!settings.agents || settings.agents.includes('codex')) &&
    toolEmbedded(name,settings.tools) && typeof hook.transcript_path==='string' && typeof hook.tool_use_id==='string'){
   const clean=(value:string)=>settings.redactSecrets?redactSecrets(value):value;
   const output=codexOutput(hook.tool_response);
   if(output)appendFileSync(join(dirname(cfg.dbPath),'codex-context',createHash('sha256').update(hook.session_id).digest('hex')+'.events.jsonl'),
     JSON.stringify({event:'ToolOutput',session:hook.session_id,cwd:hook.cwd,path:codexPath(hook.transcript_path),
       at:new Date().toISOString(),call:hook.tool_use_id,tool:name,input:clean(codexInput(hook.tool_input)),output:clean(output)})+'\n');
 }
 process.exit(0);
}
if (!existsSync(cfg.dbPath)) process.exit(0);
const db=new Database(cfg.dbPath,{readonly:true});sqliteVec.load(db);
const be=new SqliteBackend(db);
try {
 const privateOn=readCodexContext(hook.session_id)?.private===true;
 const gate=currentGate(be,privateOn,hook.cwd);if(!gate)process.exit(0);
 const path=join(dirname(cfg.dbPath),'codex-context',createHash('sha256').update(hook.session_id).digest('hex')+'.events.jsonl');
 const events=existsSync(path)?readFileSync(path,'utf8').trim().split('\n').flatMap(l=>{try{return [JSON.parse(l)]}catch{return []}}):[];
 const prior=events.filter(e=>e.turn===hook.turn_id && e.event==='PostToolUse');
 if(hook.hook_event_name==='UserPromptSubmit'){
   const prompt=typeof hook.prompt==='string'?hook.prompt:'';
   const ids=[...new Set([...prompt.matchAll(/@mem:(\d+)\b/g)].map(m=>Number(m[1])))].slice(0,10);
   if(ids.length){
     const {zoomTool}=await import('../core/tools.ts');
     for(const id of ids){const result=zoomTool(be,{id,before:2,after:2},{folder:hook.cwd,private:privateOn});
       if('turns' in result)console.log(`Memory reference @mem:${id}:\n`+JSON.stringify(result));}
   }
   const queries=[...prompt.matchAll(/@mem:"([^"\r\n]{1,300})"/g)].slice(0,2);
   if(queries.length){
     const {searchTool}=await import('../core/tools.ts');
     for(const match of queries)console.log(`Memory reference ${match[0]}:\n`+JSON.stringify(await searchTool(be,{query:match[1],k:5,depth:'normal'},{folder:hook.cwd,private:privateOn})));
   }
 } else if(hook.hook_event_name==='Stop'){
   const counts=new Map<string,number>();
   for(const e of prior)if(!e.error && isMemTool(e.tool) && /memory_(search|zoom|about|rerank)$/.test(e.tool)){
     const name=e.tool.match(/memory_(search|zoom|about|rerank)$/)[1];counts.set(name,(counts.get(name)??0)+1);
   }
   if(counts.size)console.log('mem usage: '+[...counts].map(([k,v])=>`${v} ${k}`).join(', '));
   else if(events.findLast(e=>e.turn===hook.turn_id && e.event==='UserPromptSubmit')?.historyRequested)console.log('mem: history not consulted for this request about past work.');
 } else if(hook.hook_event_name==='SessionStart' && hook.source==='compact'){
   const ids=[...new Set(events.flatMap(e=>e.ids??[]).reverse())].slice(0,30).reverse() as number[];
   const visible=gate.visible(ids);
   if(visible.size){console.log('Memory evidence retained across compaction (zoom before relying on it):');
     for(const id of ids)if(visible.has(id)){const r=be.getDoc(id);if(r)console.log(`@mem:${id} ${r.ts??''} ${r.text.slice(0,240).replace(/\s+/g,' ')}`);}}
 } else if(hook.hook_event_name==='SessionStart'){
   const keys=resolveProjectKeys(be.distinctProjects(),projectKey(hook.cwd)).keys;
   if(keys.length){
     const previous=db.prepare(`SELECT session_id,MAX(ts) recent FROM docs WHERE project IN (${keys.map(()=>'?').join(',')}) AND session_id IS NOT NULL AND session_id<>? AND kind='conversation' GROUP BY session_id ORDER BY recent DESC LIMIT 1`).get(...keys,hook.session_id) as {session_id:string}|undefined;
     if(previous){
       const rows=db.prepare("SELECT id,role,ts,text FROM docs WHERE session_id=? AND kind='conversation' ORDER BY ts,id").all(previous.session_id) as {id:number;role:string;ts:string;text:string}[];
       const allowed=gate.visible(rows.map(r=>r.id));const turns=rows.filter(r=>allowed.has(r.id));
       if(turns.length){
         let dump='';
         try{
           const dumpDir=join(tmpdir(),'codex-last-session');mkdirSync(dumpDir,{recursive:true});
           dump=join(dumpDir,projectKey(hook.cwd)+'.md');
           writeFileSync(dump,turns.map(r=>`## ${r.ts} ${r.role} @mem:${r.id}\n\n${r.text}\n`).join('\n'));
         }catch{dump=''}
         console.log(`Previous session ${previous.session_id}: ${turns.length} visible turns.`+(dump?` Full chronological dump: ${dump}`:''));
         for(const r of turns.slice(-8))console.log(`@mem:${r.id} ${r.ts} ${r.role}: ${r.text.slice(0,240).replace(/\s+/g,' ')}`);
       }
     }
   }
   const git=spawnSync('git',['status','--short','--branch'],{cwd:hook.cwd,encoding:'utf8',timeout:1000,windowsHide:true});
   if(git.status===0)console.log('Current git state:\n'+git.stdout.slice(0,1200));
   if(!readUserConfigOrNull()?.index)console.log('memhole setup is not complete; use /memhole:setup to choose indexing preferences.');
 }
} finally {be.close()}
process.exit(0);
