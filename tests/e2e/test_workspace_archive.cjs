const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),esbuild=require(path.join(root,'center-empty-state-build/node_modules/esbuild'));
(async()=>{
 const build=await esbuild.build({entryPoints:[path.join(root,'center-empty-state-build/workspace-archive.js')],bundle:true,write:false,format:'esm'});
 const api=await import('data:text/javascript;base64,'+Buffer.from(build.outputFiles[0].contents).toString('base64'));
 const panes=[{id:'javascript',filename:'script.js',code:'\r\nconst a = "ñ🚀";\r\n'},{id:'rust',filename:'main.rs',code:''}];
 const raw=api.encodeWorkspaceArchive(panes),parsed=api.parseWorkspaceArchive(raw);
 assert.equal(parsed.blocks.length,2);assert.equal(parsed.blocks[0].code,panes[0].code);assert.equal(parsed.blocks[1].code,'');
 assert(!raw.includes('owner'));assert(!raw.includes('codeAccess'));
 const mutate=fn=>{const obj=JSON.parse(raw);fn(obj);return JSON.stringify(obj);};
 for(const value of ['bad','{}',mutate(o=>o.schema='v999'),mutate(o=>o.blocks[0].id='unknown'),mutate(o=>o.blocks[0].filename='../secret'),mutate(o=>o.blocks.push(o.blocks[0])),mutate(o=>o.codeAccess=true),mutate(o=>o.blocks[0].execute=true),mutate(o=>o.blocks[0].code='\0'),mutate(o=>o.blocks[0].code='x'.repeat(262145)),mutate(o=>o.blocks=[{id:'zig',filename:'main.zig',code:'ñ'.repeat(33000)}])])assert.throws(()=>api.parseWorkspaceArchive(value));
 assert.throws(()=>api.encodeWorkspaceArchive([{id:'zig',filename:'main.zig',code:'x',ready:false}]));
 assert.throws(()=>api.encodeWorkspaceArchive([]));
  assert.throws(()=>api.parseWorkspaceArchive(mutate(o=>o.blocks[0]={id:['zig'],filename:'main.zig',code:'x'.repeat(70000)})));
  assert.throws(()=>api.parseWorkspaceArchive(mutate(o=>o.blocks=[{id:['zig'],filename:'main.zig',code:'x'},{id:['zig'],filename:'main.zig',code:'y'}])));
 console.log('PASS workspace archive: exact Unicode/CRLF/empty text, fixed filenames/IDs, schema fields, duplicates, loading and size bounds.');
})().catch(error=>{console.error(error);process.exitCode=1;});
