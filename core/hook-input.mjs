export function readHookInput(input=process.stdin,{timeoutMs=500,maxBytes=8*1024*1024}={}){
 return new Promise(resolve=>{
  let buffer='',done=false;
  const finish=value=>{
   if(done)return;
   done=true;clearTimeout(timer);
   input.off('data',data);input.off('end',end);input.off('error',end);
   input.destroy();resolve(value);
  };
  const data=chunk=>{
   buffer+=chunk;
   if(Buffer.byteLength(buffer)>maxBytes){finish(null);return}
   let value;try{value=JSON.parse(buffer)}catch{return}
   finish(value&&typeof value==='object'&&!Array.isArray(value)?value:null);
  };
  const end=()=>finish(null);
  const timer=setTimeout(end,timeoutMs);
  input.setEncoding('utf8');input.on('data',data);input.once('end',end);input.once('error',end);
 });
}
