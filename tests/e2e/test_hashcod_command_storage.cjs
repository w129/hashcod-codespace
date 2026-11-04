// Real browser PGlite/IndexedDB/search; only the platform identity endpoint is a fixture.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),os=require('node:os'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..'),esbuild=require(path.join(root,'center-empty-state-build/node_modules/esbuild'));
const first='12345678-1234-4234-8234-123456789abc',second='22345678-1234-4234-8234-123456789abc';
(async()=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'hashcod-command-storage-'));let browser,server,owner=first,flip=false,authReads=0;
  try{
    await esbuild.build({stdin:{contents:`import {openMarkdownStore} from './markdown-store.js';import {executeHashcodCommand} from './hashcod-command.js';window.commandTest={openMarkdownStore,executeHashcodCommand};`,resolveDir:path.join(root,'center-empty-state-build'),loader:'js'},bundle:true,format:'iife',outfile:path.join(temp,'harness.js')});
    server=http.createServer((req,res)=>{
      const u=new URL(req.url,'http://localhost');
      if(u.pathname==='/api/platform-auth'){
        authReads++;if(flip&&authReads>1)owner=second;
        res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({ok:true,signedIn:!!owner,userId:owner}));
      }
      if(u.pathname==='/harness.js'){res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});return fs.createReadStream(path.join(temp,'harness.js')).pipe(res);}
      if(u.pathname.startsWith('/components/')){
        const file=path.join(root,u.pathname);if(!file.startsWith(path.join(root,'components/'))||!fs.existsSync(file))return res.writeHead(404).end();
        res.setHeader('Content-Type',file.endsWith('.js')?'text/javascript; charset=utf-8':file.endsWith('.wasm')?'application/wasm':'application/octet-stream');return fs.createReadStream(file).pipe(res);
      }
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'"});res.end('<!doctype html><script src="/harness.js"></script>');
    });await new Promise(r=>server.listen(0,'127.0.0.1',r));
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:${server.address().port}`);
    const cancelled=await page.evaluate(async()=>{
      const Native=window.Worker;let created=0,terminated=0;
      window.Worker=class extends Native{constructor(...args){super(...args);created++;}terminate(){terminated++;return super.terminate();}};
      const controller=new AbortController();const promise=window.commandTest.openMarkdownStore('32345678-1234-4234-8234-123456789abc',{signal:controller.signal});controller.abort();
      let error;try{await promise;}catch(e){error=e.name;}finally{window.Worker=Native;}return{created,terminated,error};
    });assert.deepEqual(cancelled,{created:1,terminated:1,error:'AbortError'});
    await page.evaluate(async id=>{const store=await window.commandTest.openMarkdownStore(id);try{await store.save({title:'Infraestructura privada A',content:'# Infraestructura\nDocker y redes de infraestructura cloud.'});}finally{await store.close();}},first);
    let result=await page.evaluate(()=>window.commandTest.executeHashcodCommand('hashcod buscar markdown "infraestructura"'));
    assert.equal(result.ownerId,first);assert.ok(result.lines.includes('Infraestructura privada A'));
    owner=second;
    result=await page.evaluate(()=>window.commandTest.executeHashcodCommand('hashcod buscar markdown "infraestructura"'));assert.ok(!result.lines.includes('Infraestructura privada A'));assert.match(result.title,/^0 resultados/);
    await page.evaluate(async id=>{const store=await window.commandTest.openMarkdownStore(id);try{await store.save({title:'Infraestructura privada B',content:'# Infraestructura\nServidor de infraestructura.'});}finally{await store.close();}},second);
    owner=first;
    result=await page.evaluate(()=>window.commandTest.executeHashcodCommand('hashcod buscar markdown "infraestructura"'));assert.ok(result.lines.includes('Infraestructura privada A'));assert.ok(!result.lines.includes('Infraestructura privada B'));
    authReads=0;flip=true;
    const switched=await page.evaluate(async()=>{try{return await window.commandTest.executeHashcodCommand('hashcod buscar markdown "infraestructura"');}catch(e){return{error:e.message};}});assert.match(switched.error,/cuenta cambió/);
    flip=false;owner=null;
    const denied=await page.evaluate(async()=>{try{return await window.commandTest.executeHashcodCommand('hashcod buscar markdown "infraestructura"');}catch(e){return{error:e.message};}});assert.match(denied.error,/Inicia sesión/);
    assert.deepEqual(errors,[]);console.log('Hashcod storage passed: real PGlite search, account partitioning, session recheck/logout and worker startup cancellation.');
  }finally{await browser?.close();if(server)await new Promise(r=>server.close(r));fs.rmSync(temp,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
