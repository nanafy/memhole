import fs from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {ansi,footer} from './footer.mjs';

const HEAD_BYTES=262144,TAIL_BYTES=262144,MIN_WORDS=12;
function quotaLabel(key) {
  const k = String(key || '').toLowerCase();
  if (k.includes('weekly') || k.includes('7d')) return '7d';
  if (k.includes('daily') || k.includes('24h') || k.includes('1d')) return '1d';
  if (k.includes('5h') || k.includes('five_hour')) return '5h';
  if (k.includes('hourly') || k.includes('1h')) return '1h';
  const stripped = k.replace(/^(gemini|antigravity|agy)[-_]/, '');
  return stripped.replace(/[^a-z0-9_-]/g,'').slice(0, 8) || 'quota';
}

function cleanUserText(text) {
  let s = String(text || '');
  const m = s.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  if (m) s = m[1];
  return s
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ')
    .replace(/<command-[a-z-]+>[\s\S]*?<\/command-[a-z-]+>/g, ' ')
    .replace(/<local-command-stdout>[\s\S]*?<\/local-command-stdout>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function firstPrompt(path) {
  if (!path) return '';
  let fd;
  try {
    fd = fs.openSync(path, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, HEAD_BYTES));
    fs.readSync(fd, buf, 0, buf.length, 0);
    for (const line of buf.toString('utf8').split('\n')) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if(row.type==='USER_INPUT' && !['SYSTEM','SYSTEM_SDK'].includes(row.source)){
        const prompt=cleanUserText(row.content);
        if(prompt)return prompt;
      }
      if (row.type !== 'user' || row.isMeta || row.isSidechain) continue;
      const body = row.message && row.message.content;
      let text = '';
      if (typeof body === 'string') text = body;
      else if (Array.isArray(body)) {
        text = body.filter((b) => b.type === 'text').map((b) => b.text).join(' ');
      }
      text = cleanUserText(text);
      if (text) return text;
    }
  } catch {
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
  return '';
}

function words(s) {
  return String(s ?? '').trim().split(/\s+/).filter(Boolean).length;
}

function headline(text) {
  const lines = String(text || '')
    .split('\n')
    .map((l) =>
      l
        .replace(/[─-╿`]|[*_]{2}/g, '')
        .replace(/^\s*(#{1,6}\s+|>\s*|[-*]\s+)/, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((l) => /[\p{L}\p{N}]/u.test(l));
  if (!lines.length) return '';
  return lines[0].length < 30 && lines[1] ? `${lines[0]} ${lines[1]}` : lines[0];
}

function lastSaid(path) {
  if (!path) return '';
  let fd;
  try {
    fd = fs.openSync(path, 'r');
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, TAIL_BYTES);
    const offset = size - len;
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, offset);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (offset > 0) lines.shift();
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line || !line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { continue; }
      if (row.type !== 'PLANNER_RESPONSE') continue;
      if (Array.isArray(row.tool_calls) && row.tool_calls.length > 0) continue;
      const body = row.content || row.response || '';
      if (words(body) >= MIN_WORDS) {
        const h = headline(body);
        if (h) return h;
      }
    }
  } catch {
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
  return '';
}


function quotas(data,agy){
 if(!agy)return [['5h','five_hour'],['7d','seven_day']].flatMap(([label,key])=>{
  const q=data.rate_limits?.[key];
  return q?.used_percentage==null?[]:[{label,percent:q.used_percentage,reset:q.resets_at}];
 });
 const QUOTA_ORDER = { '5h': 0, '1d': 1, '7d': 2 };
 const quotaEntries = Object.entries(data.quota || {})
  .filter(
    ([key, v]) =>
      key.toLowerCase().startsWith('gemini') && v && !v.disabled && v.remaining_fraction != null,
  )
  .sort(([a], [b]) => (QUOTA_ORDER[quotaLabel(a)] ?? 9) - (QUOTA_ORDER[quotaLabel(b)] ?? 9));

 return quotaEntries.map(([key,q])=>({label:quotaLabel(key),
  percent:Math.min(100,Math.max(0,(1-Number(q.remaining_fraction))*100)),reset:q.reset_time,seconds:q.reset_in_seconds}));
}

const CLAUDE_MARGIN=33000;
function compactPoint(agy,{total_input_tokens:used,context_window_size:size,used_percentage:percent}){
 if(!(used>0&&size>0&&percent>0))return null;
 const measured=100*used/percent;
 const sizes=agy?[]:[size,...[1e5,5e4,1e4].map(step=>Math.round(measured/step)*step)];
 const window=sizes.find(n=>Math.round(100*used/n)===percent)??measured;
 if(window>=size-1)return null;
 if(agy)return window;
 const early=Number(process.env.CLAUDE_AUTOCOMPACT_PCT_OVERRIDE);
 return Math.min(window-CLAUDE_MARGIN,early>=1&&early<=100?window*early/100:Infinity);
}

function saveLimits(dir,agy,limits){
 const prefix=agy?'agy-':'';
 const log=join(dir,prefix+'limits-log.csv'),lastFile=join(dir,'.'+prefix+'limits-last.json');
 try{
  const now=new Date().toISOString();
  fs.writeFileSync(join(dir,'.'+prefix+'limits-now.json'),JSON.stringify({at:now,...limits}));
  let last={};
  try{last=JSON.parse(fs.readFileSync(lastFile,'utf8'))}catch{}
  if(!last||typeof last!=='object'||Array.isArray(last))last={};
  const rows=[];
  for(const [key,v] of Object.entries(limits??{})){
   if(!v || (agy?(v.disabled||v.remaining_fraction==null):v.used_percentage==null))continue;
   const raw=agy?(1-Number(v.remaining_fraction))*100:v.used_percentage;
   const pct=Math.round(raw*10)/10;
   if(!Number.isFinite(pct))continue;
   const at=String((agy?v.reset_time:v.resets_at)??''),prev=last[key];
   if(Array.isArray(prev)&&((prev[1]===at&&pct<=prev[0])||Number(at)<Number(prev[1])))continue;
   last[key]=[pct,at];
   rows.push([now,key,agy?raw.toFixed(2):raw,at,prefix+'statusline'].join(','));
  }
  if(!rows.length)return;
  try{fs.writeFileSync(log,'time_utc,window,pct,resets_at,source\n',{flag:'wx'})}catch{}
  fs.appendFileSync(log,rows.join('\n')+'\n');
  fs.writeFileSync(lastFile,JSON.stringify(last));
 }catch{}
}

export async function terminalFooter(agent){
 if(!['claude','agy'].includes(agent))throw Error('Expected claude or agy');
 const agy=agent==='agy';
 const dir=(agy?process.env.AGY_STATUSLINE_DIR:process.env.CLAUDE_CONFIG_DIR)||join(homedir(),'.claude');
 process.stdin.setEncoding('utf8');
 let raw='';
 for await(const chunk of process.stdin)raw+=chunk;
 let data;
 try{data=JSON.parse(raw)}catch{return}
 if(!data)return;
 saveLimits(dir,agy,agy?data.quota:data.rate_limits);
 const width=Math.max(20,Math.min(1000,Math.floor(Number(data.terminal_width)||parseInt(process.env.COLUMNS,10)||80)));
 const sid=String(data.session_id||data.conversation_id||'').replace(/[^\w-]/g,'');
 let live,title;
 if(sid){
  const path=join(dir,agy?'.agy-now':'.now',sid);
  try{live=JSON.parse(fs.readFileSync(path+'.txt','utf8'))}catch{}
  try{title=fs.readFileSync(path+'.title','utf8').trim()}catch{}
 }
 const init=title||firstPrompt(data.transcript_path).split(/(?<=[.!?])\s/)[0]||data.conversation_title;
 const said=live?.said||(agy?lastSaid(data.transcript_path):'');
 const doing=data.agent_state!=='idle'&&Date.now()-live?.at<300000?live.what:'';
 const context=data.context_window??{};
 const rows=footer({context,compactAt:compactPoint(agy,context),quotas:quotas(data,agy),width,said,doing,init,memory:agy?undefined:null});
 for(const row of rows)console.log(ansi(row,width));
}
