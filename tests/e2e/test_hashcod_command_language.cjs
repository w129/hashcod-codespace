const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
(async()=>{
  const esbuild=require(path.resolve(__dirname,'../../center-empty-state-build/node_modules/esbuild'));
  const built=await esbuild.build({entryPoints:[path.resolve(__dirname,'../../center-empty-state-build/hashcod-command-language.js')],bundle:true,write:false,format:'esm',platform:'neutral'});
  const code=built.outputFiles[0].text;
  const {parseHashcodCommand:parse,completeHashcodCommand:complete,commandNavigationTarget:target,COMMAND_EXAMPLES,TOOL_TARGETS}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  for(const example of COMMAND_EXAMPLES){const ast=parse(example);assert.equal(ast.schema,'hashcod.command.v1');assert.ok(Object.isFrozen(ast));assert.ok(Object.isFrozen(ast.args));}
  assert.equal(parse(' HASHCOD AYUDA ').id,'help');
  assert.equal(parse('hashcod abrir "Fábrica de miniredes"').args.target,'fabrica');
  assert.deepEqual(parse('hashcod predecir rol con ["python"," python ","docker"]').args.skills,['python','docker']);
  assert.equal(parse('hashcod buscar markdown "fórmulas y \\"texto\\""').args.query,'fórmulas y "texto"');
  assert.equal(parse('hashcod buscar markdown "<script>alert(1)</script>"').id,'search');
  const bad=[null,{},12,'','ayuda','hashcod ayuda extra','hashcod ayuda; rm -rf /','hashcod ayuda\nhashcod abrir "bash"','hashcod abrir "bash";fetch("https://evil.test")','hashcod abrir "desconocida"','hashcod abrir "bash','hashcod abrir "bash\\q"','hashcod predecir rol con []','hashcod predecir rol con [null]','hashcod predecir rol con [1]','hashcod predecir rol con [["a"]]','hashcod predecir rol con {"a":1}','hashcod predecir rol con ["a"] extra','hashcod predecir rol con ["\\u0000"]','hashcod predecir rol con ["\\u200b"]','hashcod predecir rol con ["\\ud800"]','hashcod buscar markdown ""','hashcod buscar markdown sincomillas','hashcod buscar markdown "'+'x'.repeat(501)+'"','hashcod ayuda'+' '.repeat(2048),'hashcod predecir rol con '+JSON.stringify(Array(65).fill('a'))];
  for(const value of bad)assert.throws(()=>parse(value),String(value).slice(0,80));
  assert.equal(parse('hashcod predecir rol con '+JSON.stringify(Array(64).fill('a'))).args.skills.length,1);
  for(const tool of TOOL_TARGETS){assert.equal(parse(`hashcod abrir "${tool.id}"`).args.target,tool.id);assert.equal(target({event:tool.event,detail:{slot:tool.slot}}),tool);}
  assert.equal(target({event:'hashcod:bash-open',detail:{slot:'4-1'}}),null);assert.equal(target(null),null);
  assert.ok(complete('hashcod pre').some(x=>x.value===COMMAND_EXAMPLES[3]));assert.equal(complete('hashcod abrir "fabric')[0].value,'hashcod abrir "fabrica"');
  assert.deepEqual(complete('eval(document.cookie)'),[]);assert.deepEqual(complete('hashcod\nayuda'),[]);
  const tools=fs.readFileSync(path.resolve(__dirname,'../../center-empty-state-build/ToolbookPanel.jsx'),'utf8');
  for(const tool of TOOL_TARGETS.filter(x=>x.slot))assert.ok(tools.includes(`'${tool.slot}':`)&&tools.includes(`event: '${tool.event}'`),'current Toolbook target '+tool.id);
  console.log('Hashcod grammar passed: bounds, JSON, Unicode controls, immutable AST, Toolbook targets and completion.');
})().catch(e=>{console.error(e);process.exitCode=1;});

