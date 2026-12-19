import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { spawn } from 'node:child_process';

export function connectCodexServer(args, options) {
 const env={...(options.env??process.env),MEMHOLE_CWD_NOT_WORKSPACE:'1'};
 const child=spawn(process.execPath,args,{...options,env,stdio:['pipe','pipe','inherit'],windowsHide:true});
 process.stdin.pipe(codexTransport()).pipe(child.stdin);child.stdin.on('error',()=>{});
 child.stdout.pipe(process.stdout);
 child.on('error',error=>{console.error(error.message);process.exit(1)});
 child.on('exit',code=>process.exit(code??1));
 for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
}

export function routeCodexRequest(line) {
  try {
    const request = JSON.parse(line);
    const id = request.params?._meta?.threadId;
    if (request.method === 'tools/call' && typeof id === 'string' && id.length <= 256) {
      const meta = request.params._meta;
      if (meta.requestId !== undefined) meta.memoryOriginalRequestId = meta.requestId;
      meta.requestId = 'mem-codex:' + id;
      return JSON.stringify(request);
    }
  } catch {  }
  return line;
}
export function codexTransport() {
  let pending = '';
  const decoder = new StringDecoder('utf8');
  return new Transform({
    transform(chunk, _encoding, callback) {
      pending += decoder.write(chunk);
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        this.push(routeCodexRequest(pending.slice(0, end)) + '\n');
        pending = pending.slice(end + 1);
      }
      callback();
    },
    flush(callback) { pending += decoder.end(); if (pending) this.push(routeCodexRequest(pending) + '\n'); callback(); },
  });
}
