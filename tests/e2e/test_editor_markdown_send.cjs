const assert=require('node:assert/strict');
// The sources are TypeScript (docs/TYPESCRIPT.md): strip the types from a slice before running it as JavaScript.
// Node 22.13+ strips types itself (the production image has Node 22); older Node falls back to the front's esbuild.
const stripTypes = code => {
  const strip = require('module').stripTypeScriptTypes;
  if (strip) return strip(code);
  return require(require('path').resolve(__dirname, '../../center-empty-state-build/node_modules/esbuild')).transformSync(code, { loader: 'ts' }).code;
};
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.resolve(__dirname,'../..',p),'utf8');
const bar=read('first-screen-branched-menu-build/code-editor/MarkdownBar.tsx');
const editor=read('first-screen-branched-menu-build/CodeEditor.tsx');
const shell=read('center-empty-state-build/entry.tsx');
const send=read('center-empty-state-build/HashcodSendTool.tsx');
assert.ok(bar.indexOf('data-md="send-markdown"')>bar.indexOf('data-md="tokenize"'));
assert.ok(shell.includes("recordToolUse('5-2')"));
assert.ok(shell.includes('initialFile={sendOpen.file}'));
assert.ok(send.includes('await uploadPackage({'));
const model=new Function(stripTypes(send.slice(send.indexOf('const isMarkdownName ='),send.indexOf('function SendPanel(')))+'return {isMarkdownName,markdownPackage};')();
for(const [name,expected] of [['a.md',true],['README.MARKDOWN',true],['a.md.exe',false],['md',false],['image.png',false],['',false]])assert.equal(model.isMarkdownName(name),expected);
assert.equal(model.markdownPackage({files:[{name:'a.md'},{name:'b.markdown'}]}),true);
assert.equal(model.markdownPackage({files:[{name:'a.md'},{name:'b.js'}]}),false);
assert.equal(model.markdownPackage({files:[]}),false);
const snapshotFn=new Function('filesRef','activeRef','editor','baseName','File','window','CustomEvent','setToast','setExpanded',stripTypes(editor.slice(editor.indexOf('  const sendMarkdown ='),editor.indexOf('  const openLocal =')))+'return sendMarkdown;');
const doc='# Actual\n~~~hashcod-trace\nñ\n~~~';
const sent=[];let collapse=0;
snapshotFn({current:[{id:'a',name:'src/demo.md',doc:'stale'}]},{current:'a'},{current:{getDoc:()=>doc}},s=>s.split('/').pop(),class {constructor(parts,name,opts){this.parts=parts;this.name=name;this.type=opts.type;}},{dispatchEvent:e=>{sent.push(e.detail);e.detail.accepted=true;}},class {constructor(type,{detail}){this.type=type;this.detail=detail;}},()=>{},()=>collapse++)();
assert.equal(sent[0].file.parts[0],doc);assert.equal(sent[0].file.name,'demo.md');assert.equal(collapse,1);
console.log('Markdown Container source and snapshot checks passed.');
