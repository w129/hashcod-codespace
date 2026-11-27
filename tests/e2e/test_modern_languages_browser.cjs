const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const esbuild=require(path.join(root,'center-empty-state-build/node_modules/esbuild'));
let owner='12345678-1234-4234-8234-123456789abc',writes=0,authFail=false;
(async()=>{
 const build=await esbuild.build({entryPoints:[path.join(root,'center-empty-state-build/hatch-modern-languages.js')],bundle:true,write:false,format:'esm'});
 const {MODERN_LANGUAGES:languages}=await import('data:text/javascript;base64,'+Buffer.from(build.outputFiles[0].contents).toString('base64'));
 const until=Math.floor(Date.now()/1000)+86400;
 const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/components/')){
   const file=path.resolve(root,'.'+url.pathname);if(!file.startsWith(root+'/')||!fs.existsSync(file))return res.writeHead(404).end();
   res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'application/octet-stream');return fs.createReadStream(file).pipe(res);
  }
  if(url.pathname.startsWith('/api/')){
   if(req.method!=='GET')writes++;
   if(authFail && url.pathname==='/api/platform-auth'){res.writeHead(503,{'Content-Type':'application/json'});return res.end('{"ok":false}');}
   res.setHeader('Content-Type','application/json');
   return res.end(JSON.stringify(url.pathname==='/api/platform-auth'?{ok:true,required:true,signedIn:true,userId:owner,email:'fixture@example.invalid'}:url.pathname==='/api/platform-period'?{ok:true,state:'active',days:10,expiresAt:until,serverNow:Math.floor(Date.now()/1000),subscription:{tier:'pro',expiresAt:until}}:{ok:true,files:[],requests:[]}));
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-now="${Math.floor(Date.now()/1000)}" data-hashcod-period-expires-at="${until}" data-hashcod-pro-expires-at="${until}"><main><div id="d5CenterEmptyStateMount"></div></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write'],acceptDownloads:true});
 const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const url=`http://127.0.0.1:${server.address().port}`;
 const open=async()=>{await page.getByRole('button',{name:'Hashcod Command',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);};
 const downloadText=async(download)=>{const stream=await download.createReadStream(),parts=[];for await(const part of stream)parts.push(part);return Buffer.concat(parts).toString();};
 try{
  await page.goto(url);await open();
  assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(),0,'Bloques ocultos al abrir');
  await page.getByRole('button',{name:'Mostrar bloques',exact:true}).click();
  assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(),58);
  for(const language of languages){
   const pane=page.locator(`[data-code-pane="${language.id}"]`),input=pane.locator('textarea'),edited=language.code+'\n';
   assert.equal(await input.inputValue(),language.code);assert(await input.evaluate(el=>el.getBoundingClientRect().height>100),'Visible usable editor height: '+language.id);await input.fill(edited);await page.waitForFunction(({id,code})=>localStorage.getItem(`hashcod.command.modern.v1.12345678-1234-4234-8234-123456789abc.${id}`)===code,{id:language.id,code:edited});
   await pane.getByRole('button',{name:`Copy ${language.filename}`,exact:true}).click();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),edited);
   const download=page.waitForEvent('download');await pane.getByRole('button',{name:`Download ${language.filename}`,exact:true}).click();const file=await download;assert.equal(file.suggestedFilename(),language.filename);assert.equal(await downloadText(file),edited);
   const run=pane.getByRole('button',{name:`Run ${language.filename}`,exact:true});
   if(language.run){await run.click();await page.waitForFunction(run=>document.querySelector('.cbc-code')?.textContent.includes(run),language.run);}else assert(await run.isDisabled());
   const command=page.getByRole('combobox',{name:'Escribe un comando de Hashcod'});await command.fill(`con.dat {${edited}}`);await command.press('Control+Enter');await page.getByText(`Código para ${language.label}`,{exact:true}).waitFor();await page.waitForFunction(({id,code})=>document.querySelector(`#hatch-modern-${id}`)?.value===code,{id:language.id,code:edited});
   assert(await pane.locator('.hatch-token-keyword').count()>0);
  }
  const zig=page.locator('[data-code-pane="zig"]');
  await zig.getByRole('button',{name:'Share main.zig',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Compartir tablilla de código'});await dialog.waitFor();assert((await dialog.locator('.hsd-sidebar').innerText()).includes('main.janet'));await dialog.getByRole('button',{name:'Cerrar',exact:true}).click();
  const command=page.getByRole('combobox',{name:'Escribe un comando de Hashcod'}),batch=`st-net (${languages.map(l=>l.code).join('\n;\n')})`;
  await command.fill(batch);await command.press('Control+Enter');await page.getByRole('alertdialog').waitFor();await page.getByRole('button',{name:'Conservar borrador',exact:true}).click();assert.equal(await zig.locator('textarea').inputValue(),languages[0].code+'\n');
  await command.press('Control+Enter');await page.getByRole('alertdialog').waitFor();await page.getByRole('button',{name:'Reemplazar código',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.hatch-code-pane:not([hidden])').length===20);
  await page.getByRole('button',{name:'Cerrar bloques',exact:true}).click();await page.getByRole('button',{name:'Mostrar bloques',exact:true}).click();assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(),58);
  const stored=await page.locator('#hatch-modern-zig').inputValue();await page.reload();await open();assert.equal(await page.locator('#hatch-modern-zig').inputValue(),stored,'Saved draft survives reload');
  owner='99999999-1234-4234-8234-123456789abc';await page.reload();await open();assert.equal(await page.locator('#hatch-modern-zig').inputValue(),languages[0].code,'Other account cannot see the prior draft');
  await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'Mostrar bloques',exact:true}).click();await page.locator('#hatch-modern-zig').scrollIntoViewIfNeeded();assert(await page.locator('#d5HatchCodeEditor').evaluate(el=>el.getBoundingClientRect().width<=innerWidth));
  if(process.env.MODERN_QA_DIR){fs.mkdirSync(process.env.MODERN_QA_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.MODERN_QA_DIR,'modern-languages-mobile.png')});}
  assert.equal(writes,0,'Editing, routing, local commands and opening share never publish/execute/upload source');assert.deepEqual(errors,[]);
  const blocked=await browser.newContext();await blocked.addInitScript(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('hashcod.command.modern.'))throw new DOMException('Quota','QuotaExceededError');return original.call(this,k,v);};});const second=await blocked.newPage();await second.goto(url);await second.getByRole('button',{name:'Hashcod Command',exact:true}).click();await second.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);await second.getByRole('button',{name:'Mostrar bloques',exact:true}).click();await second.locator('#hatch-modern-zig').fill('pub fn main() void {}');await second.getByRole('status').filter({hasText:'El navegador no pudo guardar'}).waitFor();assert.equal(await second.locator('#hatch-modern-zig').inputValue(),'pub fn main() void {}');await second.locator('#d5HatchClose').click();await second.getByRole('button',{name:'Hashcod Command',exact:true}).click();await second.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);assert.equal(await second.locator('#hatch-modern-zig').inputValue(),'pub fn main() void {}','Unsaved memory draft survives close/reopen');await second.locator('#d5HatchClose').click();authFail=true;await second.getByRole('button',{name:'Hashcod Command',exact:true}).click();await second.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);assert.notEqual(await second.locator('#hatch-modern-zig').inputValue(),'pub fn main() void {}','Unverified owner drafts stay hidden');await second.locator('#d5HatchClose').click();authFail=false;await second.getByRole('button',{name:'Hashcod Command',exact:true}).click();await second.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);assert.equal(await second.locator('#hatch-modern-zig').inputValue(),'pub fn main() void {}','Verified owner memory survives a temporary identity outage');await blocked.close();
  console.log('PASS 20 real editor panes: edit/highlight/copy/download, local run commands, con.dat, 20-block st-net cancel/apply, share registry, reload persistence, account isolation, mobile and storage failure. No real compilers or API mutations.');
 }finally{await context.close();await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(e=>{console.error(e);process.exitCode=1;});
