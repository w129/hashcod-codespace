const assert=require('node:assert/strict');
// The sources are TypeScript (docs/TYPESCRIPT.md): strip the types from a slice before running it as JavaScript.
// Node 22.13+ strips types itself (the production image has Node 22); older Node falls back to the front's esbuild.
const stripTypes = code => {
  const strip = require('module').stripTypeScriptTypes;
  if (strip) return strip(code);
  return require(require('path').resolve(__dirname, '../../center-empty-state-build/node_modules/esbuild')).transformSync(code, { loader: 'ts' }).code;
};
const fs=require('node:fs');
const path=require('node:path');
const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
const editor=read('first-screen-branched-menu-build/CodeEditor.tsx');
const bar=read('first-screen-branched-menu-build/code-editor/MarkdownBar.tsx');
const vault=read('center-empty-state-build/entry.tsx');
const form=read('center-empty-state-build/TokenizationTool.tsx');
assert.ok(bar.indexOf('data-md="tokenize"')>bar.indexOf('data-md="copy"'));
assert.ok(editor.includes('new File([source],baseName(current.name)'));
assert.ok(editor.includes("editor.current?.getDoc()??current.doc"));
assert.ok(editor.includes("tokenize:true,accepted:false"));
assert.ok(form.includes("action: 'submit', id: selected.id, privateKey, code"));
assert.ok(form.includes("useState(preselected ? initialCode : '')"));
const source=stripTypes(vault.slice(vault.indexOf('  const saveFiles = async (incoming'),vault.indexOf('  latestUpload.current = { saveFiles')));
const make=new Function('window','uploading','uploadInFlight','setUploading','setNotice','setActiveName','setProgress','fileVaultNewId','refresh','inputRef','setEditorTokenization',source+'\nreturn saveFiles;');
async function run({tokenize=true,setup={code:'HC-TEST-CODE',priceUsdCents:null},result={ok:true,file:{id:'fv_test',cloud:true,name:'a.md'}},fail=false,busy=false}={}){
 const events=[],file={name:'a.md',doc:'live contents'},lock={current:busy};
 const save=make({HashcodFileVaultTotp:{requestSetup:async()=>setup},HashcodFileVaultFastUpload:{upload:async(f,id,code)=>{events.push(['upload',f,id,code]);if(fail)throw Error('network');return result;}}},false,lock,()=>{},()=>{},()=>{},()=>{},()=>'fv_test',async()=>{}, {current:null},v=>events.push(['prefill',v]));
 return {ok:await save([file],tokenize),events,file,lock};
}
(async()=>{
 let a=await run();assert.ok(a.events.some(x=>x[0]==='upload'&&x[1]===a.file&&x[3]==='HC-TEST-CODE'));assert.ok(a.events.some(x=>x[0]==='prefill'&&x[1].code==='HC-TEST-CODE'));assert.equal(a.lock.current,false);
 a=await run({setup:null});assert.equal(a.ok,false);assert.equal(a.events.length,0);
 for(const result of [{ok:true,file:{id:'fv_test',cloud:false}},{ok:true,file:{id:'different',cloud:true}}]){a=await run({result});assert.ok(!a.events.some(x=>x[0]==='prefill'));}
 a=await run({fail:true});assert.equal(a.ok,false);assert.equal(a.lock.current,false);assert.ok(!a.events.some(x=>x[0]==='prefill'));
 a=await run({tokenize:false});assert.equal(a.ok,true);assert.ok(!a.events.some(x=>x[0]==='prefill'));
 a=await run({busy:true});assert.equal(a.ok,false);assert.equal(a.events.length,0);
 console.log('Editor tokenization flow regression passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
