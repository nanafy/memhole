import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { indexPath, resolvePath } from './user-config.mjs';
import { codexPath, isMemTool } from './codex-common.mjs';
import { renameRetrying } from './rename.mjs';
export { codexPath, isMemTool } from './codex-common.mjs';

export const codexContextHome = () => dirname(indexPath());

const found = new Map();
function transcriptContext(id) {
  const hit = found.get(id);
  if (hit && existsSync(hit.transcript)) return hit;
  const current = walkForTranscript(id);
  if (current) found.set(id, current); else found.delete(id);
  return current;
}

function walkForTranscript(id) {
  if (!/^[a-zA-Z0-9-]{1,128}$/.test(id)) return null;
  const codexHome=String(resolvePath('codexHome','CODEX_HOME',join(homedir(),'.codex')).value);
  const walk=dir=>{
    let entries;try{entries=readdirSync(dir,{withFileTypes:true})}catch{return null}
    for(const entry of entries){
      const path=join(dir,entry.name);
      if(entry.isDirectory()){const found=walk(path);if(found)return found;}
      else if(entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('-'+id+'.jsonl')){
        let fd;
        try{
          fd=openSync(path,'r');const buf=Buffer.alloc(64*1024);const n=readSync(fd,buf,0,buf.length,0);
          const header=JSON.parse(buf.subarray(0,n).toString('utf8').split('\n')[0]);
          if(header.type==='session_meta' && header.payload?.id===id && isAbsolute(header.payload.cwd))
            return {session:id,cwd:header.payload.cwd,transcript:path};
        }catch{}finally{if(fd!==undefined)closeSync(fd)}
      }
    }
    return null;
  };
  return walk(join(codexHome,'sessions')) ?? walk(join(codexHome,'archived_sessions'));
}

const pathFor = (id, home) => join(home, 'codex-context', createHash('sha256').update(id).digest('hex') + '.json');
export const isContextInput = (input) => typeof input?.session_id === 'string' && !!input.session_id &&
  input.session_id.length <= 256 && typeof input.cwd === 'string' && isAbsolute(input.cwd);
export function writeCodexContext(input, home = codexContextHome(), { renameTimeoutMs = Infinity } = {}) {
  if (!isContextInput(input)) return false;
  const path = pathFor(input.session_id, home);
  let previous;try{previous=JSON.parse(readFileSync(path,'utf8'))}catch{}
  let privateMode=typeof input.privateMode==='boolean'?input.privateMode:previous?.private;
  if(input.hook_event_name==='PostToolUse' && input.tool_response?.isError!==true && isMemTool(input.tool_name) && /memory_private$/.test(String(input.tool_name??'')) &&
      ['start','end','chat'].includes(input.tool_input?.action))privateMode=input.tool_input.action!=='end';
  mkdirSync(join(home, 'codex-context'), { recursive: true });
  const tmp = path + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify({session: input.session_id, cwd: input.cwd,
    transcript: codexPath(input.transcript_path) ?? previous?.transcript ?? null,
    ...(typeof privateMode==='boolean'?{private:privateMode}:{})}));
  try { renameRetrying(tmp, path, renameTimeoutMs); }
  finally { try { unlinkSync(tmp); } catch {} }
  return true;
}
export function readCodexContext(id, home = codexContextHome()) {
  if (typeof id !== 'string' || !id || id.length > 256) return null;
  try {
    const value = JSON.parse(readFileSync(pathFor(id, home), 'utf8'));
    if(value.session !== id || typeof value.cwd !== 'string' || !isAbsolute(value.cwd))return null;
    if(value.transcript && !existsSync(value.transcript)){
      const current=transcriptContext(id);
      if(current)return {...value,...current,transcript:codexPath(current.transcript)};
    }
    return value;
  } catch { return transcriptContext(id); }
}
export function recordCodexPrivate(id, action, folder, home=codexContextHome()) {
  if(!id || !['start','end','chat'].includes(action))return;
  const context=readCodexContext(id,home);
  const cwd=context?.cwd ?? folder;
  if(typeof cwd!=='string' || !isAbsolute(cwd))throw new Error('Bind the current Codex workspace before marking this conversation private.');
  writeCodexContext({session_id:id,cwd,transcript_path:context?.transcript,privateMode:action!=='end'},home);
  const path=join(home,'codex-context',createHash('sha256').update(id).digest('hex')+'.events.jsonl');
  appendFileSync(path,JSON.stringify({event:'PostToolUse',session:id,cwd,path:context?.transcript??null,
    tool:'mcp__mem__memory_private',action,call:'mcp-'+randomUUID(),at:new Date().toISOString()})+'\n');
}
export const codexThreadId = requestId => typeof requestId === 'string' && requestId.startsWith('mem-codex:')
  ? requestId.slice('mem-codex:'.length) : null;
