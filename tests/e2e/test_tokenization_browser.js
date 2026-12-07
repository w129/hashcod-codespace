const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const PROMPT = 'Un contrato claro para alquilar un local', PROMPT_HASH = crypto.createHash('sha512').update(PROMPT).digest('hex');
const { chromium } = require('playwright');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  for(const width of [1280,390]) {
   const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'}),page=await context.newPage();
   const now=Math.floor(Date.now()/1000),file={id:'fv_browser123',name:'Contrato de prueba.pdf',size:1200,type:'application/pdf',priceUsdCents:1250};
   let status='pending',submitBody=null,linkBody=null,sealBody=null;
   await page.route('https://app.test/**',async route=>{
    const url=route.request().url();
    if(url==='https://app.test/')return route.fulfill({contentType:'text/html',body:`<body data-hashcod-period-days="10" data-hashcod-period-expires-at="${now+864000}" data-hashcod-period-now="${now}"><main><div id="d5CenterEmptyStateMount"></div></main><footer></footer></body>`});
    if(url.includes('platform-period'))return route.fulfill({json:{ok:true,state:'active',subscription:{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+864000},days:10,expiresAt:now+864000,serverNow:now}});
    if(url.includes('/api/constancia/seal')){sealBody=route.request().postDataJSON();return route.fulfill({json:{ok:true,number:'HC-2026-000042',fingerprint:'f'.repeat(128),genTime:'2026-11-05T02:00:00Z',digest:sealBody.digest,merkleRoot:null,ownerEmail:sealBody.ownerEmail,verifyUrl:'https://app.test/verify/HC-2026-000042',genTimeUtc:'2026-11-05 02:00:00 UTC',genTimeAst:'2026-11-04 10:00:00 PM AST'}});}
    if(url.includes('/api/constancia/file/'))return route.fulfill({status:404,json:{ok:false}});
    if(url.includes('/api/constancia/status'))return route.fulfill({json:{ok:true,configured:true,didHostMatches:true,issuerDid:'did:web:app.test',didUrl:'https://app.test/.well-known/did.json',keyId:'key-1',template:'t1',autoKey:true,mirror:false,
      assetTypes:{model:'Modelo',output:'Output'},aiUse:{none:'Ninguno',assisted:'Asistido',generated:'Generado'},declaration:'Declaro que soy el autor.'}});
    if(url.includes('/api/admin/uploaded-files'))return route.fulfill({json:{ok:true,canOpen:true,files:[{id:'fv_browser123',name:'Contrato de prueba.pdf',type:'application/pdf',size:1200,uploadedAt:new Date().toISOString(),viewer:'pdf',uploader:{name:'Ana Pérez',email:'ana@example.com',phone:'+1 809 555 1234',at:now}},{id:'fv_browser456',name:'datos.json',type:'application/json',size:820,uploadedAt:new Date().toISOString(),viewer:'code'}]}});
    if(url.includes('action=list'))return route.fulfill({json:{ok:true,files:[file]}});
    if(url.includes('hashcod-tokenization')) {
     const body=route.request().postDataJSON();
     if(body.action==='open')return route.fulfill({json:{ok:true,open:true,expiresAt:now+900}});
     if(body.action==='logout')return route.fulfill({json:{ok:true}});
     if(body.action==='auth')return route.fulfill({json:{ok:true,expiresAt:now+900}});
     if(body.action==='update'){assert.equal(body.expectedStatus,status);status=body.status;return route.fulfill({json:{ok:true,request:{id:body.id,status}}});}
     if(body.action==='list')return route.fulfill({json:{ok:true,hasMore:false,requests:[{...file,aiProvenance:{aiUse:'generated',generator:'Modelo de prueba',promptDigest:{alg:'SHA-512',value:PROMPT_HASH}},id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',status,name:'Contrato de prueba.pdf',mime:'application/pdf',phone:'+1 809 555 1234',email:'fixture@example.test',createdAt:new Date().toISOString(),fileAvailable:true}]}});
     if(body.action==='submit')submitBody=body;
     if(body.action==='link'){linkBody=body;return route.fulfill({json:{ok:true,request:{id:body.id,constanciaNumber:body.constancia}}});}
     return route.fulfill({json:{ok:true,request:{id:'fixture-request',status:'pending'}}});
    }
    return route.fulfill({json:{ok:true}});
   });
   await page.goto('https://app.test/');
   await page.addStyleTag({path:path.resolve(__dirname,'../../components/center-empty-state.bundle.css')});
   await page.addScriptTag({path:path.resolve(__dirname,'../../components/center-empty-state.bundle.js')});
   await page.locator('#d5ExpandingAction1').click();
   await page.locator('.htk-send').click();
   await page.locator('#htk-dni').setInputFiles({name:'account.dni',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({alg:'test'}))});
   await page.locator('#htk-code').fill('chosen-code');
   const out=process.env.HASHCOD_TOKENIZATION_SCREENSHOT_DIR;
   if(out){fs.mkdirSync(out,{recursive:true});await page.screenshot({path:path.join(out,`tokenization-form-${width}.png`)});}
   // Optional AI provenance: the prompt is hashed in the browser, only its SHA-512 is sent with the request.
   await page.locator('.htk-ai summary').click();await page.locator('#htk-ai-use').selectOption('generated');
   await page.locator('#htk-ai-generator').fill('Modelo de prueba');await page.locator('#htk-ai-prompt').fill(PROMPT);
   await page.locator('.htk-ai small').filter({hasText:PROMPT_HASH.slice(0,24)}).waitFor();
   if(out)await page.screenshot({path:path.join(out,`tokenization-form-ai-${width}.png`),fullPage:true});
   await page.getByRole('button',{name:'Enviar solicitud',exact:true}).click();await page.locator('.htk-notice').waitFor();
   assert.deepEqual(submitBody.aiProvenance,{aiUse:'generated',generator:'Modelo de prueba',humanContribution:'',promptSha512:PROMPT_HASH},'provenance travels with the request');
   assert.deepEqual(submitBody.privateKey,{alg:'test'});assert.equal(submitBody.code,'chosen-code');assert.equal(submitBody.phone,undefined);assert.equal(submitBody.email,undefined);
   assert(!JSON.stringify(submitBody).includes('alquilar'),'the prompt text never leaves the browser');
   // Accounts only send requests: the private requests area is not reachable from the platform any more.
   assert.equal(await page.getByRole('button',{name:/Área de solicitudes/}).count(),0,'no requests-area button in an account');
   assert.equal(await page.locator('#htk-admin-key').count(),0);
   await page.getByRole('button',{name:'Cerrar tokenización'}).click();await page.locator('#d5TokenizationTool').waitFor({state:'detached'});
   assert.equal(await page.locator('main').evaluate(n=>n.inert),false);
   // The admin dashboard (Negocio > Solicitudes de tokenización) is where the area lives, inline in the page.
   await page.route('https://app.test/admin',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="es"><body><div id="hashcodAdminRoot"></div></body></html>'}));
   await page.goto('https://app.test/admin#solicitudes-tokenizacion');
   await page.addStyleTag({path:path.resolve(__dirname,'../../components/admin-dashboard.bundle.css')});
   await page.addScriptTag({path:path.resolve(__dirname,'../../components/admin-dashboard.bundle.js')});
   // Not locked: the requests open by themselves (server-side area key) and the uploaded files are listed.
   await page.locator('.htk-records-table').waitFor();await page.locator('.hadm-tok-docs').getByText('datos.json').waitFor();
   assert.equal(await page.locator('#htk-admin-key').count(),0,'no key screen');
   // Who uploaded each file (asked in the upload dialog) reaches only this admin list.
   await page.locator('.hadm-tok-docs .hadm-doc-who').getByText('ana@example.com').waitFor();
   assert.equal(await page.locator('.hadm-tok-docs a[href="tel:+18095551234"]').count(),1);
   await page.locator('.hadm-tok-docs .hadm-doc-who--none').first().waitFor();
   assert.equal(await page.locator('.htk-backdrop').count(),0,'inline in the dashboard, not a modal');
   assert.equal(await page.getByRole('button',{name:'Cerrar tokenización'}).count(),0);
   const state=page.locator('.htk-status-select');
   for(const value of ['in_progress','delayed','awaiting_payment','completed']) {
    await state.selectOption(value);await page.getByRole('status').filter({hasText:'Estado guardado:'}).waitFor();
    assert.equal(await state.inputValue(),value);
   }
   await page.getByRole('button',{name:'Actualizar',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.htk-status-select').disabled);
   assert.equal(await state.evaluate(n=>n.value),'completed');
   if(out)await page.screenshot({path:path.join(out,`tokenization-requests-${width}.png`)});
   assert.equal(await page.locator('.htk-records-table td').first().evaluate(n=>getComputedStyle(n).fontSize),'13px');
   assert(await page.locator('.htk-records-table').textContent().then(s=>s.includes('fixture@example.test')));
   await page.locator('.htk-ai-line').filter({hasText:'IA: Generado con IA · Modelo de prueba · prompt '+PROMPT_HASH.slice(0,12)}).waitFor();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Page overflows horizontally');
   assert(await page.locator('.htk-scroll').evaluate(n=>n.scrollWidth<=n.clientWidth),'Records overflow horizontally');
   if(out)await page.screenshot({path:path.join(out,`tokenization-admin-${width}.png`),fullPage:true});
   // «Emitir constancia» opens Negocio > Constancias with the request's data and AI provenance already filled in.
   await page.getByRole('button',{name:'Emitir constancia'}).click();
   await page.locator('.hst-prefill').waitFor();
   assert.equal(new URL(page.url()).hash,'#constancias');
   assert.equal(await page.locator('.hst-field:has-text("Nombre del activo") input').inputValue(),'Contrato de prueba.pdf');
   assert.equal(await page.locator('.hst-field:has-text("Correo de la cuenta") input').inputValue(),'fixture@example.test');
   assert.equal(await page.locator('.hst-field:has-text("Uso de IA") select').inputValue(),'generated');
   assert.equal(await page.locator('.hst-ai .hst-field:has-text("Modelo o herramienta") input').inputValue(),'Modelo de prueba');
   await page.locator('.hst-ai__digest code').filter({hasText:PROMPT_HASH.slice(0,48)}).waitFor();
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Constancia form overflows horizontally');
   if(out)await page.screenshot({path:path.join(out,`tokenization-to-seal-${width}.png`),fullPage:true});
   // Issue it: the constancia is linked to the request automatically (the prompt fingerprint is signed as is)
   await page.locator('.hst-field:has-text("Nombre o razón social") input').fill('Ana Pérez');
   await page.locator('.hst-field:has-text("Versión") input').fill('1');
   await page.setInputFiles('.hst-drop input',{name:'contrato.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4 contrato')});
   await page.locator('.hst-root').waitFor();
   await page.click('.hst-check [data-slot=checkbox]');
   await page.getByRole('button',{name:'Emitir constancia',exact:true}).click();
   await page.locator('[data-link="ok"]').waitFor();
   assert.equal(sealBody.aiProvenance.promptSha512,PROMPT_HASH,'the request fingerprint is signed into the constancia');
   assert.deepEqual([linkBody.id,linkBody.constancia],['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','HC-2026-000042'],'the constancia is linked to its request');
   if(out)await page.screenshot({path:path.join(out,`tokenization-linked-${width}.png`),fullPage:true});
   // the hand-off is used once: coming back to the view starts with an empty form
   await page.evaluate(()=>{location.hash='solicitudes-tokenizacion';});await page.locator('.htk-records-table').waitFor();
   await page.evaluate(()=>{location.hash='constancias';});await page.locator('.hst-field:has-text("Nombre del activo") input').waitFor();
   assert.equal(await page.locator('.hst-field:has-text("Nombre del activo") input').inputValue(),'');
   assert.equal(await page.locator('.hst-prefill').count(),0);
   console.log(`Tokenization Chromium ${width}px: account submission without requests area; admin-only inline requests area, states, no horizontal overflow OK`);await context.close();
  }
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
