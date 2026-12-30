import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {HOOK_PROGRAMS, PLUGIN_PROGRAMS} from '../core/entries.mjs';
import {digest} from '../core/runtime.mjs';
import {npmCli} from './runtime.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const at=process.argv.indexOf('--out');
const base=resolve(at<0?root:process.argv[at+1]);
const json=path=>JSON.parse(readFileSync(path,'utf8'));
const write=(path,value)=>{mkdirSync(dirname(path),{recursive:true});writeFileSync(path,JSON.stringify(value)+'\n')};
const lf=path=>writeFileSync(path,readFileSync(path,'utf8').replaceAll('\r\n','\n'));
function files(dir, prefix='') {
 return readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?
  files(join(dir,entry.name),prefix+entry.name+'/'):[prefix+entry.name]);
}
const bundleOptions={outExtension:{'.js':'.mjs'},bundle:true,minify:true,platform:'node',format:'esm',target:'node22'};

function packRuntime(stage, out) {
 const source=json(join(root,'package.json'));
 const pkg={name:source.name,version:source.version,type:'module',license:source.license,
  engines:{node:'>=22'},dependencies:source.dependencies};
 write(join(stage,'package.json'),pkg);
 const lock=json(join(root,'package-lock.json'));
 lock.packages['']={name:pkg.name,version:pkg.version,license:pkg.license,engines:pkg.engines,dependencies:pkg.dependencies};
 write(join(stage,'npm-shrinkwrap.json'),lock);
 for(const path of ['dist','vendor','skills','LICENSE','NOTICE'])cpSync(join(root,path),join(stage,path),{recursive:true});
 for(const path of files(stage)){
  if(/\.(mjs|json|md|txt)$|(?:^|\/)(LICENSE|NOTICE)$/.test(path))lf(join(stage,path));
  chmodSync(join(stage,path),0o644);
 }
 const hashes=Object.fromEntries(files(stage).map(path=>{
  const bytes=readFileSync(join(stage,path));return [path,{size:bytes.length,sha256:digest(bytes)}];
 }));
 const result=JSON.parse(execFileSync(process.execPath,[npmCli(),'pack',stage,'--ignore-scripts','--json','--pack-destination',out],{encoding:'utf8',windowsHide:true}));
 const tgz=join(out,'runtime.tgz');
 renameSync(join(out,result[0].filename),tgz);
 return {version:pkg.version,descriptor:{format:1,name:pkg.name,version:pkg.version,archive:digest(readFileSync(tgz)),files:hashes}};
}

function copySkills(paths, out) {
 return paths.map(path=>{
  const name=path.split('/').at(-1),to=join(out,'skills',name);cpSync(join(root,path),to,{recursive:true});
  for(const file of files(to))if(/\.(md|json|txt)$/.test(file))lf(join(to,file));
  return './skills/'+name;
 });
}

function linkHome(out, page) {
 const home=json(join(root,'package.json')).repository.url.replace(/^git\+|\.git$/g,''),path=join(out,page);
 const address=link=>{
  const file=link.split(/[#?]/)[0];
  if(/^(https?|mailto):/.test(link) || existsSync(join(out,file)))return link;
  if(!existsSync(join(root,file)))throw Error(`${page} links to ${link}, which is not in the repository`);
  return `${home}/${/\.(svg|png|gif|jpe?g|webp)$/.test(file)?'raw':'blob'}/HEAD/${link}`;
 };
 writeFileSync(path,readFileSync(path,'utf8').replace(/\b(src|srcset|href)="([^"]*)"|\]\(([^)\s]*)/g,
  (_,name,tag,md)=>name?`${name}="${address(tag)}"`:`](${address(md)}`));
}

async function codexPlugin(out) {
 const manifest=json(join(root,'.codex-plugin/plugin.json'));
 manifest.skills=copySkills(manifest.skills,out);
 manifest.mcpServers['memhole-footer'].args=['./footer.mjs'];
 manifest.mcpServers.memhole={command:'node',args:['./mcp.mjs'],cwd:'.'};
 cpSync(join(root,'.claude-plugin/icon.png'),join(out,'assets/icon.png'));
 cpSync(join(root,'docs/assets/recall.png'),join(out,'assets/screenshot.png'));
 manifest.interface={...manifest.interface,composerIcon:'./assets/icon.png',logo:'./assets/icon.png',screenshots:['./assets/screenshot.png']};
 write(join(out,'.codex-plugin/plugin.json'),manifest);
 for(const doc of ['LICENSE','README.md','SECURITY.md','.codexignore']){cpSync(join(root,doc),join(out,doc));lf(join(out,doc));}
 linkHome(out,'README.md');
 const hooks=json(join(root,'hooks/codex.json'));
 for(const groups of Object.values(hooks.hooks))for(const group of groups)for(const hook of group.hooks)
  hook.command=hook.command.replace('/scripts/codex-hook.mjs','/hooks/codex-hook.mjs');
 write(join(out,'hooks/codex.json'),hooks);
 await build({...bundleOptions,outdir:out,entryPoints:{'hooks/codex-hook':join(root,'scripts/codex-hook.mjs'),
  footer:join(root,'scripts/codex-footer.mjs'),server:join(root,'scripts/launch-mcp.mjs'),mcp:join(root,'scripts/codex-bootstrap.mjs')}});
}

async function claudePlugin(out) {
 copySkills(readdirSync(join(root,'skills')).map(name=>'skills/'+name),out);
 write(join(out,'.claude-plugin/plugin.json'),json(join(root,'.claude-plugin/plugin.json')));
 cpSync(join(root,'.claude-plugin/icon.png'),join(out,'.claude-plugin/icon.png'));
 for(const doc of ['LICENSE','SECURITY.md']){cpSync(join(root,doc),join(out,doc));lf(join(out,doc));}
 write(join(out,'mcp-servers.json'),{mcpServers:{memhole:{command:'node',args:['${CLAUDE_PLUGIN_ROOT}/server.mjs']}}});
 for(const name of readdirSync(join(root,'hooks')).filter(n=>n==='hooks.json' || (n.endsWith('.ts') && !n.endsWith('.test.ts')))){
  cpSync(join(root,'hooks',name),join(out,'hooks',name));lf(join(out,'hooks',name));
 }
 cpSync(join(root,'core/use-first.mjs'),join(out,'hooks/use-first.ts'));lf(join(out,'hooks/use-first.ts'));
 cpSync(join(root,'core/mem-status.mjs'),join(out,'hooks/footer.ts'));lf(join(out,'hooks/footer.ts'));
 cpSync(join(root,'core/whole-turns.mjs'),join(out,'hooks/reply.ts'));lf(join(out,'hooks/reply.ts'));
 cpSync(join(root,'scripts/win'),join(out,'scripts/win'),{recursive:true});
 const own=Object.fromEntries(HOOK_PROGRAMS.map(name=>['programs/'+name,join(root,PLUGIN_PROGRAMS[name])]));
 await build({...bundleOptions,outdir:out,external:['tsx'],entryPoints:{'scripts/entry':join(root,'scripts/entry.mjs'),
  server:join(root,'scripts/launch-mcp.mjs'),install:join(root,'scripts/install-runtime.mjs'),...own}});
}

const PLUGINS=[{dir:'codex/plugin',generator:'memhole-codex',make:codexPlugin},{dir:'claude/plugin',generator:'memhole-claude',make:claudePlugin}];
const stage=mkdtempSync(join(tmpdir(),'memhole-runtime-build-'));
const outs=[];
try {
 const shared=mkdtempSync(join(tmpdir(),'memhole-runtime-pack-'));outs.push(shared);
 const {version,descriptor}=packRuntime(stage,shared);
 const report=[];
 for(const plugin of PLUGINS){
  const destination=join(base,plugin.dir);
  if(destination===root || root.startsWith(destination+sep))throw Error('Invalid plugin destination '+destination);
  mkdirSync(dirname(destination),{recursive:true});
  const out=mkdtempSync(join(dirname(destination),'.plugin-build-'));outs.push(out);
  write(join(out,'build-info.json'),{generator:plugin.generator,format:1});
  cpSync(join(shared,'runtime.tgz'),join(out,'runtime.tgz'));
  write(join(out,'runtime.json'),descriptor);
  await plugin.make(out);
  const installed=files(out);const bytes=installed.reduce((total,path)=>total+readFileSync(join(out,path)).length,0);
  if(installed.some(path=>path.split('/').includes('node_modules')) || installed.length>50 || bytes>5*1024*1024)
   throw Error(`${plugin.dir} exceeds its footprint budget: ${installed.length} files, ${bytes} bytes`);
  if(existsSync(destination)){
   if(json(join(destination,'build-info.json')).generator!==plugin.generator)throw Error('Refusing to replace a non-generated directory '+destination);
   rmSync(destination,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  }
  renameSync(out,destination);
  report.push({out:destination,files:installed.length,bytes});
 }
 console.log(JSON.stringify({version,plugins:report}));
}finally {
 if(!resolve(stage).startsWith(resolve(tmpdir())+sep))throw Error('Unexpected build staging directory');
 rmSync(stage,{recursive:true,force:true});
 for(const out of outs)rmSync(out,{recursive:true,force:true});
}
