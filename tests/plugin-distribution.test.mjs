import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {digest} from '../core/runtime.mjs';
import {verifyCodexArchive} from '../scripts/verify-codex-archive.mjs';
const root=process.cwd(),temp=mkdtempSync(join(tmpdir(),'plugin-distribution-'));
const json=path=>JSON.parse(readFileSync(path,'utf8'));
function files(dir,prefix=''){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name),prefix+e.name+'/'):[prefix+e.name]).sort()}
try{
 const market=json(join(root,'.agents/plugins/marketplace.json'));
 assert.equal(market.name,'nanafy');assert.equal(market.plugins[0].source,'./codex/plugin');
 assert.equal(json(join(root,'.claude-plugin/marketplace.json')).plugins[0].source,'./claude/plugin');
 const built=spawnSync(process.execPath,['scripts/build-plugins.mjs','--out',temp],{encoding:'utf8',windowsHide:true});
 assert.equal(built.status,0,built.stderr);
 const archives=new Set();
 for(const dir of ['codex/plugin','claude/plugin']){
  const actual=join(root,dir),expected=join(temp,dir);
  assert.deepEqual(files(actual),files(expected),`regenerate ${dir} after source changes: npm run build:plugins`);
  const spec=json(join(actual,'runtime.json'));archives.add(spec.archive);
  assert.equal(digest(readFileSync(join(actual,'runtime.tgz'))),spec.archive);
  await verifyCodexArchive(join(actual,'runtime.tgz'),spec.files);
  for(const path of files(actual)){
   if(path==='runtime.tgz')continue;
   if(path==='runtime.json'){
    const wanted=json(join(expected,path));delete wanted.archive;
    const installed={...spec};delete installed.archive;assert.deepEqual(installed,wanted);
   }else assert(readFileSync(join(actual,path)).equals(readFileSync(join(expected,path))),`stale generated file ${dir}/${path}`);
  }
 }
 assert.equal(archives.size,1,'both plugins install the same runtime archive, so they share one installed copy');
 const cmd=readFileSync(join(root,'claude/plugin/scripts/win/index-on-end.cmd'),'latin1');
 assert(cmd.includes('\r\n') && !/[^\r]\n/.test(cmd),'the shipped .cmd keeps CRLF, or cmd.exe runs its REM lines');
 console.log('PASS marketplace selection, generated source parity of both plugins, one shared runtime archive and its integrity');
}finally{rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:100})}
