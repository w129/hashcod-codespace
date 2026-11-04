const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const{chromium}=require('playwright');const root=path.resolve(__dirname,'../..');
const A='12345678-1234-4234-8234-123456789abc',B='87654321-4321-4321-8321-abcdef123456';
let owner=A,authDelay=0,authFail=false,authCalls=0,writes=0;
(async()=>{
 const until=Math.floor(Date.now()/1000)+86400;
 const server=http.createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/components/')){const file=path.resolve(root,'.'+url.pathname);if(!file.startsWith(root+'/components/')||!fs.existsSync(file))return res.writeHead(404).end();res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'application/javascript');return fs.createReadStream(file).pipe(res);}
  if(url.pathname.startsWith('/api/')){
   if(req.method!=='GET')writes++;
   if(url.pathname==='/api/platform-auth'){authCalls++;const captured=owner;const send=()=>{if(res.destroyed)return;res.writeHead(authFail?503:200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:!authFail,required:true,signedIn:true,userId:captured}));};if(authDelay)setTimeout(send,authDelay);else send();return;}
   res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(url.pathname==='/api/platform-period'?{ok:true,state:'active',expiresAt:until,serverNow:Math.floor(Date.now()/1000),subscription:{tier:'pro',expiresAt:until}}:{ok:true,files:[],requests:[]}));
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-now="${Math.floor(Date.now()/1000)}" data-hashcod-period-expires-at="${until}" data-hashcod-pro-expires-at="${until}"><div id="d5CenterEmptyStateMount"></div><script src="/components/hashcod-webmcp.js"></script><script src="/components/center-empty-state.bundle.js"></script></body>`);
 });await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});const page=await browser.newPage({viewport:{width:1440,height:1000},acceptDownloads:true}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const input=page.getByRole('combobox',{name:'Escribe un comando de Hashcod'}),file=page.getByLabel('Archivo de copia del espacio de trabajo');
 const upload=async data=>file.setInputFiles({name:'workspace.json',mimeType:'application/json',buffer:Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data))});
 const open=async()=>{await page.getByRole('button',{name:'Hashcod Command',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#hatch-modern-zig')?.disabled===false);await page.locator('.hcc-workspace > summary').click();};
 const download=async()=>{const wait=page.waitForEvent('download');await page.getByRole('button',{name:'Descargar copia',exact:true}).click();const result=await wait,stream=await result.createReadStream(),parts=[];for await(const part of stream)parts.push(part);return JSON.parse(Buffer.concat(parts).toString());};
 const confirm=()=>page.getByRole('button',{name:'Restaurar copia',exact:true}).last();
 const close=()=>page.locator('#d5HatchClose').click();
 try{
  await page.goto(`http://127.0.0.1:${server.address().port}`);await open();
  await page.locator('#d5JavaScriptHatchCodeInput').fill('const exact = "ñ🚀";\n');
  await page.locator('[data-code-pane="rust"] textarea').fill('fn main() { println!("backup"); }\n');
  await page.locator('#hatch-modern-zig').fill('pub fn main() void {}');
  const archive=await download();assert.equal(archive.blocks.length,58);assert(!JSON.stringify(archive).includes(A));assert(!Object.hasOwn(archive,'codeAccess'));
  const saved=id=>archive.blocks.find(x=>x.id===id).code;
  await page.locator('[data-code-pane="rust"] textarea').fill('fn main() {}');await page.locator('#d5JavaScriptHatchCodeInput').fill('const newer = 2;');
  await upload(archive);await page.getByRole('alertdialog').waitFor();
  const protectedView=await page.evaluate(()=>window.HashcodWebMCP.execute('hashcod_get_view',{}));assert(!JSON.stringify(protectedView).includes('const exact'));assert(!protectedView.controls.some(x=>x.label==='Restaurar copia'));assert.equal(await page.locator('[data-command-archive-confirmation] pre[data-webmcp-private]').count(),1);
  await page.getByRole('button',{name:'Conservar borrador',exact:true}).click();assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'fn main() {}');
  await upload(archive);await page.getByRole('alertdialog').waitFor();await confirm().click();await page.getByRole('alertdialog').waitFor({state:'detached'});
  assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),saved('rust'),'Legacy state survives restore epoch');assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(),saved('javascript'));assert.equal(await page.locator('#hatch-modern-zig').inputValue(),saved('zig'));
  // Empty source is intentional and is retained exactly after explicit confirmation.
  const empty={...archive,blocks:[{id:'rust',filename:'main.rs',code:''}]};await upload(empty);await page.getByRole('alertdialog').waitFor();await confirm().click();await page.getByRole('alertdialog').waitFor({state:'detached'});assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'');
  // Restoring CSS resets an existing HTML preview instead of executing/restyling it.
  await page.locator('#d5HtmlHatchPreview').click();await page.waitForFunction(()=>!!document.querySelector('#d5HtmlHatchPreviewFrame'));
  const css={...archive,blocks:[{id:'css',filename:'styles.css',code:'body { color: red; }'}]};await upload(css);await page.getByRole('alertdialog').waitFor();await confirm().click();await page.getByRole('alertdialog').waitFor({state:'detached'});assert.equal(await page.locator('#d5HtmlHatchPreviewFrame').count(),0);
  // A changed draft during confirmation invalidates the entire restore.
  await upload(archive);await page.getByRole('alertdialog').waitFor();await page.locator('[data-code-pane="rust"] textarea').evaluate(node=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(node,'changed while confirming');node.dispatchEvent(new Event('input',{bubbles:true}));});await confirm().click();await page.getByRole('alertdialog').waitFor({state:'detached'});await page.getByText('Un bloque cambió mientras confirmabas. Vuelve a importar el código.',{exact:true}).waitFor();assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'changed while confirming');
  // Session change at confirm and cancellation during async verification never apply.
  await upload(archive);await page.getByRole('alertdialog').waitFor();owner=B;await confirm().click();await page.getByRole('alertdialog').waitFor({state:'detached'});assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'changed while confirming');owner=A;
  await upload(archive);await page.getByRole('alertdialog').waitFor();authDelay=400;await confirm().click();await page.keyboard.press('Tab');assert.equal(await page.getByRole('button',{name:'Conservar borrador',exact:true}).evaluate(node=>document.activeElement===node),true);await page.getByRole('button',{name:'Conservar borrador',exact:true}).click();await page.waitForTimeout(600);authDelay=0;assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'changed while confirming');
  await upload(Buffer.from([0xff,0xfe,0xfd]));await page.getByText('La copia debe ser un archivo JSON con texto UTF-8 válido.',{exact:true}).waitFor();
  await upload({...archive,blocks:[{id:'rust',filename:'../secret',code:'abc'}]});await page.getByText('Hay bloques desconocidos, duplicados o con datos no válidos.',{exact:true}).waitFor();
  await file.setInputFiles({name:'large.json',mimeType:'application/json',buffer:Buffer.alloc(8*1024*1024+1)});await page.getByText('El archivo de copia admite hasta 8 MiB.',{exact:true}).waitFor();
  // File and download controls do not bypass the AI source-reading grant.
  const view=await page.evaluate(()=>window.HashcodWebMCP.execute('hashcod_get_view',{}));assert(!view.controls.some(x=>/Descargar copia|Archivo de copia|Restaurar copia/.test(x.label)));
  // A filtered minired exports only its mounted panes; a full restore fails without partial writes.
  await input.fill('st-net (const batch = true;)');await input.press('Control+Enter');await page.getByRole('alertdialog').waitFor();await page.getByRole('button',{name:'Reemplazar código',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('.hatch-code-pane').length===1);
  await upload(archive);await page.getByText('Muestra todos los bloques y espera a que terminen de cargar antes de restaurar.',{exact:true}).waitFor();assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(),'const batch = true;');
  const partial=await download();assert.equal(partial.blocks.length,1);await page.getByRole('button',{name:'Mostrar todos los bloques',exact:true}).click();assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'changed while confirming','Filtering preserves legacy drafts');
  await page.locator('[data-code-pane="rust"] textarea').fill('');await input.fill('st-net (const batch = true;)');await input.press('Control+Enter');await page.waitForFunction(()=>document.querySelectorAll('.hatch-code-pane').length===1);await page.getByRole('button',{name:'Mostrar todos los bloques',exact:true}).click();assert.equal(await page.locator('[data-code-pane="rust"] textarea').inputValue(),'','Filtering also preserves intentionally empty drafts');
  await close();await open();authFail=true;const offline=await download();assert.equal(offline.blocks.length,58,'Human download remains available offline');authFail=false;
  await upload(archive);await page.getByRole('alertdialog').waitFor();await close();await open();assert.equal(await page.getByRole('alertdialog').count(),0,'Closing cancels restore');
  await page.setViewportSize({width:390,height:844});assert(await page.locator('.hcc-pane').evaluate(el=>el.scrollWidth<=el.clientWidth));
  assert.equal(writes,0);assert.deepEqual(errors,[]);console.log('PASS archive full bundle: 58-block download/restore, legacy state, empty source, preview reset, cancel/stale/session races, UTF-8/size/path rejection, AI privacy, filtered view and offline download.');
 }finally{await browser.close();await new Promise(r=>server.close(r));}
})().catch(error=>{console.error(error);process.exitCode=1;});
