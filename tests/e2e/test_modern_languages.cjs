const assert=require('node:assert/strict'), path=require('node:path');
const root=path.resolve(__dirname,'../..');
const esbuild=require(path.join(root,'center-empty-state-build/node_modules/esbuild'));
(async()=>{
 const build=await esbuild.build({stdin:{contents:`export * from './hatch-modern-languages.js';export * from './condat-language.js';export * from './stnet-language.js';export * from './hatch-run-command.js';export * from './hatch-language-syntax.js';`,resolveDir:path.join(root,'center-empty-state-build')},bundle:true,write:false,format:'esm',platform:'neutral'});
 const m=await import('data:text/javascript;base64,'+Buffer.from(build.outputFiles[0].contents).toString('base64'));
 const expected=['zig','nim','d','crystal','v','odin','carbon','c3','hare','mojo','hylo','vale','pony','austral','roc','gleam','haxe','rescript','red','janet'];
 assert.deepEqual(m.MODERN_LANGUAGES.map(x=>x.id),expected);
 assert.equal(new Set(m.MODERN_LANGUAGES.map(x=>x.filename)).size,20);
 for(const l of m.MODERN_LANGUAGES){
  const parsed=m.parseConDat(`con.dat {${l.code}}`);assert.equal(parsed.language,l.id);assert.equal(parsed.code,l.code);
  const parts=m.tokenizeToParts(l.code,l.id);assert.equal(parts.map(p=>p.text).join(''),l.code);assert(parts.some(p=>p.cls==='hatch-token-keyword'),l.id);
  assert(l.docs.startsWith('https://'));
  if(l.run){
   const code=l.code+'\n# $(touch /tmp/not-executed) `no-eval`\n';
   const commands=m.buildRunCommand({...l,code});
   for(const manager of ['npm','pnpm','yarn','bun']){
    assert(commands[manager].endsWith(l.run));assert(!commands[manager].includes('$(touch'));
    const encoded=/printf '%s' '([^']+)'/.exec(commands[manager])[1];assert.equal(Buffer.from(encoded,'base64').toString(),code);
   }
   assert.throws(()=>m.buildRunCommand({...l,filename:'unsafe;echo injected'}),/nombre de archivo/);
  } else assert.throws(()=>m.buildRunCommand(l),/experimental/);
 }
 const batch=m.parseStNet(`st-net (${m.MODERN_LANGUAGES.map(l=>l.code).join('\n;\n')})`);
 assert.deepEqual(batch.items.map(x=>x.language),expected);
 assert.equal(m.parseConDat('con.dat {var value = 1;}').language,'javascript','Mojo evidence cannot hijack ordinary JavaScript var declarations');
 assert.equal(m.parseConDat('con.dat {const doc = "module main @import( ";}').language,'javascript','String contents are not language evidence');
 assert.equal(m.parseConDat('con.dat {// actor Main\nconst x=1;}').language,'javascript');
 assert.equal(m.parseConDat('con.dat {echo 42}').language,null,'Nim/Shell ambiguity requires a choice');
 assert.deepEqual(m.parseConDat('con.dat {def main():\n    print(42)}').candidates.map(x=>x.id),['python','mojo']);
 assert.equal(m.parseConDat('con.dat {def square(x: Int32):\n    return x * x\n}').language,'python','Crystal cannot claim Python annotations');
 assert.equal(m.parseConDat('con.dat {const Console = console; Console.log(7);}').language,'javascript','A custom JS Console object is not ReScript');
 assert(m.MODERN_LANGUAGES.find(l=>l.id==='rescript').run.includes('hashcod_rescript/package.json'));
 const nim='proc value(): int =\n  #[\n;\n    #[ nested ]#\n  ]#\n  42\n';
 const red='Red []\ntext: {\n;\n{nested ^} text}\n}\nprint text\n';
 const protectedBatch=m.parseStNet(`st-net (${nim}\n;\n${red})`);
 assert.equal(protectedBatch.items.length,2);assert.equal(protectedBatch.items[0].code,nim+'\n');assert.equal(protectedBatch.items[1].code,'\n'+red);
 assert.throws(()=>m.parseConDat('con.dat {#[derive(Debug)]\nfn main() { println!("hi"); }}'),/todavía no tiene un bloque/);
 const start=performance.now();
 for(const token of ['package Main; ','actor Main ','proc a(','def a(','module ','@[' ]){
  const code=token.repeat(Math.floor(65000/token.length));m.parseConDat(`con.dat {${code}}`);
 }
 assert(performance.now()-start<600,'Detection must stay bounded near the input limit');
 console.log('PASS 20 modern languages: exact samples/routing, highlighting, 20-language batch, safe local command generation, honest Carbon limit, JS regression and bounded detection. Compilers are not emulated.');
})().catch(e=>{console.error(e);process.exitCode=1;});
