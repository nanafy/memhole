import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,createWriteStream} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createGzip} from 'node:zlib';
import {pipeline} from 'node:stream/promises';
import tar from 'tar-stream';
import {digest} from '../core/runtime.mjs';
import {verifyCodexArchive} from '../scripts/verify-codex-archive.mjs';
const root=mkdtempSync(join(tmpdir(),'codex-archive-')),path=join(root,'runtime.tgz');
const files={'package.json':{size:2,sha256:digest('{}')}};
async function archive(entries){
 const pack=tar.pack();const written=pipeline(pack,createGzip(),createWriteStream(path));
 for(const [header,bytes=''] of entries)pack.entry(header,bytes);
 pack.finalize();await written;
}
try{
 await archive([[{name:'package/package.json'},'{}']]);await verifyCodexArchive(path,files);
 for(const entries of [
  [[{name:'package/package.json'},'{x']],
  [[{name:'package/package.json'},'{}'],[{name:'package/package.json'},'{}']],
  [[{name:'package/../escape'},'{}']],
  [[{name:'/package/package.json'},'{}']],
  [[{name:'package/package.json',type:'symlink',linkname:'elsewhere'}]],
  [[{name:'package/package.json',type:'link',linkname:'package/other'}]],
  [[{name:'package/extra.js'},'{}']],
  []
 ]){await archive(entries);await assert.rejects(verifyCodexArchive(path,files))}
 console.log('PASS archive inspection rejects changed, duplicate, linked, escaping, extra and missing files before installation');
}finally{rmSync(root,{recursive:true,force:true})}
