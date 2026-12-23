import {readMemoryStatus} from '../core/mem-status-live.mjs';

export const palette={
 green:['#55d990',114],lime:['#a3dd66',149],yellow:['#ffcf59',221],orange:['#ff9147',215],red:['#ff5858',203],
 label:['cyan',245],track:['#686868',240],soft:['#999999',245],value:['primary',252],accent:['cyan',110],
};

function formatSeconds(sec) {
  const s = Math.round(Number(sec));
  if (!Number.isFinite(s) || s <= 0) return '';
  if (s < 60) return s + 's';
  const m = Math.floor(s / 60);
  if (m < 60) return m + 'm';
  const h = Math.floor(m / 60);
  if (h < 24) return h + 'h' + String(m % 60).padStart(2, '0') + 'm';
  return Math.floor(h / 24) + 'd' + (h % 24) + 'h';
}

const MS_BOUND = 1e11;
function until(at, resetInSeconds) {
  if (resetInSeconds != null && Number.isFinite(Number(resetInSeconds)) && Number(resetInSeconds) > 0) {
    return formatSeconds(resetInSeconds);
  }
  if (at == null || at === '') return '';
  const n = typeof at === 'string' && /^\d+$/.test(at) ? Number(at) : at;
  const target = typeof n === 'number' ? (n > MS_BOUND ? n : n * 1000) : Date.parse(n);
  const ms = target - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  return formatSeconds(ms / 1000);
}

function short(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k';
  return String(n);
}

function bar(label,percent,cells,extra='',clock='',mark=null){
 const x=Math.round(percent??0);
 const at=n=>Math.max(0,Math.min(cells,Math.round(cells*n/100)));
 const filled=at(x),cut=mark==null?cells:at(mark);
 const tone=['green','lime','yellow','orange','red'][[35,55,75,90].filter(v=>x>=v).length];
 const run=(from,to)=>{
  const full=Math.max(from,Math.min(to,filled));
  return [[tone,'\u25b0'.repeat(full-from)],['track','\u25b1'.repeat(to-full)]];
 };
 const parts=[['label',label+' '],...run(0,cut),...(mark==null?[]:[['value','\u2502'],...run(cut,cells)]),
  ['value',percent==null?' \u2014':' '+extra+x+'%']];
 if(clock)parts.push(['soft',' '+clock]);
 return parts;
}

export function memoryField(){
 const status=readMemoryStatus();
 return status?[[status.tone,status.text]]:null;
}

const length=field=>field.reduce((n,[,value])=>n+value.length,0);
export const gap=3;
const clean=s=>String(s??'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ').replace(/\s+/g,' ').trim();

export function footer({context={},compactAt=null,quotas=[],memory=memoryField(),width=Infinity,said,doing,init}){
 const used=context.used_tokens??context.total_input_tokens,size=context.context_window_size;
 const known=size>0&&used!=null;
 const pct=known?100*used/size:context.used_percentage;
 const mark=known&&compactAt!=null?100*compactAt/size:null;
 const ctx=(cells,details=true)=>bar('ctx',pct,cells,details&&known?short(used)+'/'+short(size)+' ':'','',mark);
 const limits=quotas.map(q=>bar(q.label,q.percent,10,'',until(q.reset,q.seconds)));
 const compact=limits.map(field=>field.filter(([tone])=>tone!=='soft'));
 let top;
 const full=ctx(14);
 for(const fields of [[full,...limits],[full,...compact],[full,...compact.slice(0,1)],[full],[ctx(6)],[ctx(6,false)]]){
  top=fields;
  const n=fields.reduce((sum,f)=>sum+length(f)+gap,-gap);
  if(n+(memory?gap+length(memory):0)<=width){
   if(memory)top=[...fields,null,memory];
   break;
  }
 }
 const rows=[top];
 for(const [label,value,tone] of [['Said',said,'value'],['Doing',doing,'soft'],['Init',init,'accent']]){
  const content=clean(value);
  if(!content)continue;
  const max=Number.isFinite(width)?width-label.length-2:label==='Init'?90:110;
  const clipped=content.length>max?content.slice(0,max-1)+'\u2026':content;
  rows.push([[[tone==='accent'?tone:'soft',label+': '],[tone,clipped]]]);
 }
 return rows;
}

export function ansi(row,width){
 const paint=field=>field.map(([tone,value])=>'\x1b[38;5;'+palette[tone][1]+'m'+value+'\x1b[0m').join('');
 const fields=row.filter(Boolean);
 const line=fields.map(paint);
 if(!row.includes(null))return line.join(' '.repeat(gap));
 const right=line.pop();
 const space=width-fields.reduce((n,f)=>n+length(f),0)-gap*Math.max(0,line.length-1);
 return line.join(' '.repeat(gap))+' '.repeat(Math.max(0,space))+right;
}
