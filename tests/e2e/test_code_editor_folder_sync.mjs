import assert from 'node:assert/strict';
import {safeRelativePath,saveInFolder} from '../../first-screen-branched-menu-build/code-editor/folder-sync.mjs';
const files=new Map(),dirs=new Set();
function directory(prefix='',permission='granted'){
 return {kind:'directory',requestPermission:async()=>permission,
 getDirectoryHandle:async(name,opts)=>{assert.equal(opts.create,true);dirs.add(prefix+name);return directory(prefix+name+'/',permission);},
 getFileHandle:async(name,opts)=>{assert.equal(opts.create,true);return {name,createWritable:async(opts)=>{assert.equal(opts.keepExistingData,false);let next;return {write:async blob=>{next=await blob.text();},close:async()=>files.set(prefix+name,next),abort:async()=>{}};}};}};
}
const folder=directory(),doc='# Prueba\n~~~hashcod-trace\nñ';
await saveInFolder({directory:folder,name:'src/a.md',doc});
assert.equal(files.get('src/a.md'),doc);assert.ok(dirs.has('src'));
await saveInFolder({directory:folder,name:'src/a.md',doc:'x'});
assert.equal(files.size,1);assert.equal(files.get('src/a.md'),'x');
await saveInFolder({directory:folder,name:'other/a.md',doc:'other'});
assert.equal(files.size,2);
assert.equal((await saveInFolder({directory:directory('','denied'),name:'z.md',doc:'bad'})).status,'permission-denied');
assert.equal(files.size,2);
for(const path of ['../x','/x','a//b','a\\b','a/./b'])assert.throws(()=>safeRelativePath(path),/Ruta inválida/);
let aborted=false;
await assert.rejects(()=>saveInFolder({directory:{kind:'directory',requestPermission:async()=>'granted',getFileHandle:async()=>({createWritable:async()=>({write:async()=>{throw Error('disk');},abort:async()=>{aborted=true;}})})},name:'x',doc:'x'}),/disk/);
assert.ok(aborted);
console.log('Folder sync: overwrite, relative paths, exact data, permissions, and failure handling passed.');
