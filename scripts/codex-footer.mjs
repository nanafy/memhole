import {createInterface} from 'node:readline';
import {footer, gap, palette} from './footer.mjs';

const uri='ui://memhole/footer';
const resource={name:'footer',uri,mimeType:'application/json'};
const tool={
 name:'statusline',title:'memhole footer',description:'Display memory indexing and usage in Codex CLI.',
 inputSchema:{type:'object',properties:{}},
 _meta:{'openai/ui':{entrypoints:[{type:'statusline',resourceUri:uri}]}}
};
function duration(minutes){
 if(minutes%1440===0)return minutes/1440+'d';
 return minutes%60===0?minutes/60+'h':minutes+'m';
}

const CODEX_COMPACTS=90/95;
function render(state){
 const thread=state?.thread??{};
 const context=thread.usage?.context??{};
 const limits=state?.account?.rate_limits??[];
 const limit=limits.find(item=>item.limit_id==='codex')??limits[0];
 const quotas=[];
 for(const [window,label] of [[limit?.primary_limit,'5h'],[limit?.secondary_limit,'7d']]){
  if(window)quotas.push({label:window.window_minutes?duration(window.window_minutes):label,
   percent:window.used_percent,reset:window.resets_at});
 }
 const doing=thread.agent?.state;
 const rows=footer({context,compactAt:context.context_window_size*CODEX_COMPACTS,quotas,doing:doing==='ready'?'':doing,init:thread.name});
 const text=(color,...children)=>({type:'text',props:{color,preserveWhitespace:true},children});
 return {type:'col',props:{gap:0},children:rows.map(row=>({
  type:'row',props:{gap,rowGap:0,wrap:'wrap'},
  children:row.map(field=>field===null?{type:'spacer'}:
   text('primary',...field.map(([tone,value])=>text(palette[tone][0],value))))
 }))};
}

function answer(method,params){
 switch(method){
  case 'initialize':return {protocolVersion:'2025-06-18',capabilities:{tools:{},resources:{}},
   serverInfo:{name:'memhole-footer',version:'1.0'}};
  case 'ping':return {};
  case 'tools/list':return {tools:[tool]};
  case 'tools/call':
   if(params?.name!==tool.name)break;
   return {content:[{type:'text',text:'The statusline resource is '+uri}]};
  case 'resources/list':return {resources:[resource]};
  case 'resources/templates/list':return {resourceTemplates:[]};
  case 'resources/read':
   if(params?.uri!==uri)break;
   return {contents:[{uri,mimeType:resource.mimeType,text:JSON.stringify(render(params._meta?.['com.openai/codex-statusline-state']))}]};
  default:throw {code:-32601,message:'Method not found'};
 }
 throw {code:-32602,message:'Invalid parameters'};
}

for await(const line of createInterface({input:process.stdin})){
 const reply={jsonrpc:'2.0',id:null};
 try{
  const request=JSON.parse(line);
  if(typeof request?.method!=='string')throw {code:-32600,message:'Invalid request'};
  if(!Object.hasOwn(request,'id'))continue;
  reply.id=request.id;
  reply.result=answer(request.method,request.params);
 }catch(error){
  reply.error=error instanceof SyntaxError?{code:-32700,message:'Parse error'}:
   Number.isInteger(error.code)?error:{code:-32602,message:'Invalid parameters'};
 }
 console.log(JSON.stringify(reply));
}
