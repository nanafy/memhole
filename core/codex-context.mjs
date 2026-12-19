import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { homedir } from 'node:os';
import { indexPath, resolvePath, readUserConfigOrNull } from './user-config.mjs';
import { codexPath, isMemTool } from './codex-common.mjs';
import { forgottenChats, nativeCodex } from './forget-list.mjs';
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

function rolloutHeader(path) {
  const fd = openSync(path, 'r');
  try {
    const chunks = [];
    const buf = Buffer.alloc(64 * 1024);
    while (chunks.length < 64) {
      const n = readSync(fd, buf, 0, buf.length, null);
      const end = buf.subarray(0, n).indexOf(10);
      chunks.push(Buffer.from(buf.subarray(0, end < 0 ? n : end)));
      if (!n || end >= 0) break;
    }
    const header = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return header.type === 'session_meta' ? header.payload : null;
  } finally { closeSync(fd); }
}

export function recordCodexClose(input, config) {
  const id = input.session_id;
  const choice = nativeCodex(config).find((c) => c.session === id);
  if (!choice || input.agent_id) return false;
  try {
    const header = rolloutHeader(input.transcript_path);
    if (header?.id !== id || header.session_id !== id) return false;
    const marker = codexContextFiles(id)[0] + ".closed";
    mkdirSync(dirname(marker), { recursive: true });
    writeFileSync(marker, choice.native);
    return true;
  } catch { return false; }
}

export function canJournal(id, path, config = readUserConfigOrNull(), root = '') {
  if (config === null) return false;
  const gone = forgottenChats(config).filter(c => c.agent === 'codex').map(c => c.session);
  if (!gone.length) return true;
  if (gone.includes(id) || gone.includes(root)) return false;
  if (!path) return !!root;
  try {
    const meta = rolloutHeader(path);
    return meta?.id === id && !gone.includes(meta.session_id);
  } catch { return false; }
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
        try {
          const meta = rolloutHeader(path);
          if (meta?.id === id && isAbsolute(meta.cwd)) return {session:id,cwd:meta.cwd,transcript:path};
        } catch {}
      }
    }
    return null;
  };
  return walk(join(codexHome,'sessions')) ?? walk(join(codexHome,'archived_sessions'));
}

const pathFor = (id, home) => join(home, 'codex-context', createHash('sha256').update(id).digest('hex') + '.json');
export const codexContextFiles = (id, home = codexContextHome()) => [pathFor(id, home), pathFor(id, home).replace(/\.json$/, '.events.jsonl')];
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
export function recordCodexPrivate(id, action, folder, home=codexContextHome(), root = id) {
  if(!id || !['start','end','chat'].includes(action))return;
  const context=readCodexContext(id,home);
  if (!canJournal(id, context?.transcript, readUserConfigOrNull(), root)) return false;
  const cwd=context?.cwd ?? folder;
  if(typeof cwd!=='string' || !isAbsolute(cwd))throw new Error('Bind the current Codex workspace before marking this conversation private.');
  writeCodexContext({session_id:id,cwd,transcript_path:context?.transcript,privateMode:action!=='end'},home);
  const path=join(home,'codex-context',createHash('sha256').update(id).digest('hex')+'.events.jsonl');
  appendFileSync(path,JSON.stringify({event:'PostToolUse',session:id,cwd,path:context?.transcript??null,
    tool:'mcp__mem__memory_private',action,call:'mcp-'+randomUUID(),at:new Date().toISOString()})+'\n');
}
export const codexThreadId = requestId => typeof requestId === 'string' && requestId.startsWith('mem-codex:')
  ? requestId.slice('mem-codex:'.length).split('~')[0] : null;
