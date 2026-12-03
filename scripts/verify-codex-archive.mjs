import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {createGunzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import tar from 'tar-stream';

export async function verifyCodexArchive(path, files) {
 const extract=tar.extract(),seen=new Set();
 extract.on('entry',(header,stream,next)=>{
  const relative=header.name.startsWith('package/')?header.name.slice(8):'';
  const expected=files[relative];
  if(header.type!=='file' || !Object.hasOwn(files,relative) || !expected || seen.has(relative) || header.size!==expected.size){
   extract.destroy(Error('Unexpected Codex archive entry: '+header.name));stream.resume();return;
  }
  seen.add(relative);let size=0;const hash=createHash('sha256');
  stream.on('data',chunk=>{size+=chunk.length;hash.update(chunk)});
  stream.once('end',()=>{
   if(size!==expected.size || hash.digest('hex')!==expected.sha256){extract.destroy(Error('Changed Codex archive entry: '+relative));return}
   next();
  });
  stream.once('error',error=>extract.destroy(error));
 });
 await pipeline(createReadStream(path),createGunzip(),extract);
 if(seen.size!==Object.keys(files).length)throw Error('Incomplete Codex runtime archive');
}
