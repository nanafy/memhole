import {existsSync, unlinkSync, writeFileSync} from 'node:fs';
import {basename, dirname, join, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isMainThread} from 'node:worker_threads';

export const COPY_NAME=/^ready-[a-f0-9-]{36}$/;
export const LEASES='leases';

export function copyOf(path) {
 const parts=path.split(sep),at=parts.lastIndexOf('node_modules');
 if(at<1)return null;
 const copy=parts.slice(0,at).join(sep);
 return COPY_NAME.test(basename(copy)) ? copy : null;
}

export function leaseCopy(url) {
 if(!isMainThread)return;
 try {
  const copy=copyOf(fileURLToPath(url));
  const lease=copy && join(copy,LEASES,String(process.pid));
  if(!lease || !existsSync(dirname(lease)))return;
  writeFileSync(lease,'');
  process.once('exit',()=>{try{unlinkSync(lease)}catch{}});
 }catch{}
}
