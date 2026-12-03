export function canonicalJson(value: unknown): string {
  const sort = (v: any): any => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  return JSON.stringify(sort(value)) ?? '';
}
export function codexInput(value: unknown): string {
  if(typeof value === 'string'){try{return canonicalJson(JSON.parse(value))}catch{return value}}
  return canonicalJson(value ?? {});
}
const isBlockList = (v: unknown): v is any[] => Array.isArray(v) && v.length > 0 && v.every(b => typeof b?.type === 'string');
const blockText = (blocks: any[]) => blocks.filter(b=>['text','input_text','output_text'].includes(b.type)&&typeof b.text==='string').map(b=>b.text).join('\n');
export function codexOutput(value: unknown): string {
  if(typeof value === 'string'){
    try{const parsed=JSON.parse(value);if(parsed && typeof parsed==='object')return codexOutput(parsed)}catch{}
    return value;
  }
  if(isBlockList(value))return blockText(value);
  if(value && typeof value==='object'){
    const result=value as any;
    const text=isBlockList(result.content) ? blockText(result.content) : '';
    if(text)return text;
    if(result.structuredContent)return canonicalJson(result.structuredContent);
    if(!isBlockList(result.content))return canonicalJson(value);
    return '';
  }
  return value == null ? '' : String(value);
}
export const codexToolName = (p: {namespace?: string; name?: string}) =>
  p.namespace && p.namespace !== 'functions' ? p.namespace.replace(/__$/,'')+'__'+String(p.name??'') : String(p.name??'');
