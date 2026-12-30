import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { startDetachedNode, entryArgs, ENTRY_ROOT } from '../core/entries.mjs';
import { envValue, readUserConfigOrNull } from '../core/user-config.mjs';
import { recordCodexClose, canJournal, codexContextHome, isContextInput, writeCodexContext, isMemTool } from '../core/codex-context.mjs';
import { catchUpDue, requestSweep } from '../core/sweep-queue.mjs';
import { bestFirst } from '../core/whole-turns.mjs';
import { askedCount } from '../core/names.mjs';
import { readHookInput } from '../core/hook-input.mjs';
import {verifiedRuntime} from '../core/runtime.mjs';
import {reminderDue, takeReminder} from '../core/repeat-reminder.mjs';
import { codexSessionContext } from '../core/use-first.mjs';
import { sealedSessions } from '../core/forget-list.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packaged=existsSync(join(root,'runtime.json'));
const referenceFallback = 'mem: reference lookup did not finish within the hook budget. Resolve the @mem references in this prompt with memory_zoom for numeric IDs and memory_search for quoted queries before relying on them.';
export const journalPath = (id, home = codexContextHome()) => join(home,'codex-context',createHash('sha256').update(id).digest('hex')+'.events.jsonl');
export function hitIds(result) {
  try {
    if (typeof result === 'string') return hitIds(JSON.parse(result));
    if (result?.content) return hitIds(result.content);
    if (Array.isArray(result) && result.some(r => r?.type === 'text')) return result.flatMap(r => hitIds(r.text));
    return (result?.opened ?? bestFirst(result)).map(r => r.id);
  } catch { return []; }
}
function sweep(runtime, deadline, chat) {
  if (process.env.MEMORY_CODEX_HOOK_TEST === '1') return;
  return requestSweep(undefined,()=>{
    const app=runtime();
    if(packaged && !app)return;
    const timeoutMs=Math.min(2000,deadline-Date.now()-250);
    if(timeoutMs<=0)return;
    startDetachedNode(app?[join(app,'dist/sweep-queue.mjs')]:entryArgs('sweep-queue'),app??ENTRY_ROOT,{timeoutMs});
  },chat);
}
const indexWorker = runtime => runtime ? [join(runtime,'dist/codex-hook-index.mjs')] :
  !packaged && existsSync(join(root,'node_modules/tsx')) ? entryArgs('codex-hook-index') : null;

const SEALED = 'This chat is forgotten and sealed. Start a new chat to keep working.';

export function handleHook(hook, { deadline: suppliedDeadline } = {}) {
  if (!isContextInput(hook)) return;
  const event = hook.hook_event_name;
  if (event === 'UserPromptSubmit') {
    const config = readUserConfigOrNull();
    if (config !== null && sealedSessions(config).includes(hook.session_id)) return {decision:'block',reason:SEALED};
  }
  const deadline = suppliedDeadline ?? Date.now() + (event === 'SessionEnd' ? 2000 : 8000);
  const file = journalPath(hook.session_id);
  const entry = {event,session:hook.session_id,turn:hook.turn_id ?? null,at:new Date().toISOString(),
    cwd:hook.cwd,path:hook.transcript_path ?? null,call:hook.tool_use_id ?? null};
  if(event==='UserPromptSubmit'){
    const prompt=String(hook.prompt??'');
    const checkpoint=prompt.trimStart().match(/^\/(?:mem:|memhole:)?checkpoint\b(?:\s+(skim|balanced|heavy))?/);
    const continuation=prompt.match(/\[mem-checkpoint:([a-zA-Z0-9_-]+):(skim|balanced|heavy)\]/);
    if(checkpoint||continuation){
      entry.checkpoint=continuation?.[2]??checkpoint?.[1]??'balanced';
      entry.checkpointGroup=continuation?.[1]??hook.turn_id??String(Date.now());
    }
    entry.historyRequested=/\b(did we|last time|previous session|earlier chat|what did we)\b/i.test(prompt);
  }
  if (event === 'PostToolUse') {
    entry.tool = String(hook.tool_name ?? '');
    entry.ids = isMemTool(entry.tool) ? hitIds(hook.tool_response).slice(0,160) : [];
    entry.error = hook.tool_response?.isError === true;
    entry.asked = askedCount(hook.tool_input);
    if (!entry.error && isMemTool(entry.tool) && /memory_private$/.test(entry.tool) && ['start','end','chat'].includes(hook.tool_input?.action)) entry.action = hook.tool_input.action;
  }
  const config = readUserConfigOrNull();
  const forgotten = !canJournal(hook.session_id, hook.transcript_path, config);
  if (!forgotten) {
    mkdirSync(dirname(file),{recursive:true});
    appendFileSync(file,JSON.stringify(entry)+'\n');
  }
  const closing = event === 'SessionEnd' && recordCodexClose(hook, config);
  const serverOn = !!config && !['off','false','0','no'].includes(String(envValue('MEMHOLE_SERVER') ?? config.server ?? 'on').toLowerCase());
  let checked;
  const runtime=()=>packaged && (serverOn || closing) ? (checked??={app:verifiedRuntime(root)}).app : null;
  const asks = closing || hook.transcript_path || catchUpDue();
  const sweepRequest = asks && (closing || (serverOn && ['UserPromptSubmit','Stop','SessionEnd'].includes(event))) ? sweep(runtime,deadline,closing || event === 'SessionEnd' ? undefined : hook.transcript_path) : undefined;
  if (!forgotten) {
    try { writeCodexContext(hook, undefined, { renameTimeoutMs: Math.max(0, Math.min(500, deadline - Date.now() - 500)) }); }
    catch {  }
  }
  if (!serverOn) return;
  if(event==='Stop'){
    const records=forgotten?[]:readFileSync(file,'utf8').trim().split('\n').flatMap(line=>{try{return [JSON.parse(line)]}catch{return []}});
    const turn=records.filter(r=>r.turn===hook.turn_id);
    const request=turn.findLast(r=>r.event==='UserPromptSubmit');
    const group=request?.checkpointGroup;
    const checkpointTurns=new Set(records.filter(r=>r.event==='UserPromptSubmit'&&r.checkpointGroup===group).map(r=>r.turn));
    const nudges=records.filter(r=>r.event==='checkpoint-nudge'&&r.group===group).length;
    const count=records.filter(r=>checkpointTurns.has(r.turn)&&r.event==='PostToolUse' && isMemTool(r.tool) && /memory_(search|timeline)$/.test(r.tool??'') && !r.error).reduce((sum,r)=>sum+(r.asked??1),0);
    const floor={skim:2,balanced:5,heavy:8}[request?.checkpoint];
    if(floor && nudges<2 && count<Math.max(1,floor-nudges)){
      appendFileSync(file,JSON.stringify({event:'checkpoint-nudge',turn:hook.turn_id,group})+'\n');
      return {decision:'block',reason:`mem checkpoint: ${count} successful memory searches; ${Math.max(1,floor-nudges)} required for ${request.checkpoint}. Continue the memory reconstruction before finishing. This gate permits at most two reminders. [mem-checkpoint:${group}:${request.checkpoint}]`};
    }
    const counts = new Map();
    for (const record of turn) if (!record.error && isMemTool(record.tool) && /memory_(search|timeline|zoom|about|rerank)$/.test(record.tool ?? '')) {
      const name = record.tool.match(/memory_(search|timeline|zoom|about|rerank)$/)[1];
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const message = counts.size ? 'mem usage: ' + [...counts].map(([name, count]) => `${count} ${name}`).join(', ')
      : request?.historyRequested ? 'mem: history not consulted for this request about past work.' : '';
    const ready = request && takeReminder();
    const repeatWorker = request && sweepRequest && reminderDue() && indexWorker(runtime());
    const remaining = Math.min(1000, deadline - Date.now() - 500);
    if (repeatWorker && remaining > 0) startDetachedNode([...repeatWorker,'--repeats-reminder',sweepRequest], runtime() ?? root, {timeoutMs:remaining});
    const reminder = ready ? 'mem: New repeats are ready. Ask Codex to review your memhole repeats.' : '';
    const lines = [message, reminder].filter(Boolean);
    return lines.length ? {systemMessage:lines.join('\n')} : {};
  }
  const capture=!forgotten && event==='PostToolUse' && entry.tool.startsWith('mcp__') && !isMemTool(entry.tool) &&
    typeof hook.transcript_path==='string' && typeof hook.tool_use_id==='string' &&
    (!Array.isArray(config.index?.agents) || config.index.agents.includes('codex')) &&
    Array.isArray(config.index?.tools) && config.index.tools.length>0;
  if (!['SessionStart','PreCompact','Stop','UserPromptSubmit'].includes(event) && !capture) return;
  let context = '';
  if (event === 'SessionStart') context = codexSessionContext();
  const promptWork = event !== 'UserPromptSubmit' || /@mem:(?:\d+\b|"[^"\r\n]{1,300}")/.test(String(hook.prompt ?? ''));
  const worker=promptWork && event !== 'PreCompact' && indexWorker(runtime());
  const remaining = Math.min(6000, deadline - Date.now() - 500);
  let referenceIncomplete = event === 'UserPromptSubmit' && promptWork;
  if (remaining > 0 && worker) {
    const result = spawnSync(process.execPath,worker,{
      cwd:runtime()??root,input:JSON.stringify(hook),encoding:'utf8',timeout:remaining,maxBuffer:1024*1024,windowsHide:true,
    });
    if (result.status === 0) context += result.stdout;
    referenceIncomplete &&= result.status !== 0;
    if (referenceIncomplete) {
      for (const match of String(result.stdout ?? '').matchAll(/^Memory reference [^\r\n]+:\r?\n([^\r\n]+)\r?\n/gm)) {
        try { JSON.parse(match[1]); context += match[0]; } catch {}
      }
    }
  }
  if (referenceIncomplete) context += '\n' + referenceFallback + '\n';
  if(event==='PreCompact')return {};
  if (context.trim()) return {hookSpecificOutput:{hookEventName:event,additionalContext:context.trim()}};
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const started=Date.now();
  try {
    const hook=await readHookInput();
    if(hook){
      const worker=process.argv[2]==='--memhole-hook-worker';
      const deadline=worker ? Number(process.argv[3]) : started+(hook.hook_event_name==='SessionEnd'?1000:6000);
      if(worker){
        const result=handleHook(hook,{deadline});if(result)process.stdout.write(JSON.stringify(result)+'\n');
      }else{
        const result=spawnSync(process.execPath,[process.argv[1],'--memhole-hook-worker',String(deadline-250)],{
          input:JSON.stringify(hook),encoding:'utf8',timeout:Math.max(1,deadline-Date.now()),maxBuffer:1024*1024,windowsHide:true,
        });
        if(result.status===0)process.stdout.write(result.stdout);
        else if(hook.hook_event_name==='UserPromptSubmit' && /@mem:(?:\d+\b|"[^"\r\n]{1,300}")/.test(String(hook.prompt??'')))
          process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'UserPromptSubmit',additionalContext:referenceFallback}})+'\n');
      }
    }
  }
  catch {  }
}
