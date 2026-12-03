import { realpathSync } from 'node:fs';

export const codexPath = path => {
  if(typeof path!=='string')return null;
  let value=path;
  try{value=realpathSync.native(path)}catch{}
  value=value.replace(/\\/g,'/');
  return value.startsWith('//?/UNC/')?'//'+value.slice(8):value.replace(/^\/\/\?\//,'');
};
export const isMemTool = name => /^(?:mcp__memhole__|mcp__mem__|mcp__memory_search__|mcp__memory_search|memory_)(?:memory_)?(?:search|zoom|about|rerank|repeats|repeats_mark|private|forget|stats|refresh|setup|config|export)$/.test(String(name));
