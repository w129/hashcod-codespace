const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const now = Math.floor(Date.now()/1000), until = now + 3*86400;
const uid = '12345678-1234-4234-8234-123456789abc';
let guestPosts = [], entries = 0, failGuest = false, captcha = false;
async function main() {
 const server = http.createServer(async (req,res) => {
  const url = new URL(req.url,'http://localhost');
  const signed = /guest_fixture=1/.test(req.headers.cookie||'');
  const active = /period_fixture=1/.test(req.headers.cookie||'');
  if (url.pathname.startsWith('/components/') || url.pathname.startsWith('/icons8-library/')) {
   const file = path.resolve(root,'.'+url.pathname);
   if(!file.startsWith(root+'/') || !fs.existsSync(file))return res.writeHead(404).end();
   res.setHeader('Content-Type',file.endsWith('.js')?'application/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':file.endsWith('.svg')?'image/svg+xml':'application/octet-stream');
   return fs.createReadStream(file).pipe(res);
  }
  if(url.pathname.startsWith('/api/')){
   let body='';for await(const chunk of req)body+=chunk;
   const data=body?JSON.parse(body):{};
   res.setHeader('Content-Type','application/json');
   if(url.pathname==='/api/platform-auth'){
    if(req.method==='GET')return res.end(JSON.stringify({ok:true,required:true,signedIn:signed,email:signed?'Invitado':'',userId:signed?uid:null,guest:{active:signed,expiresAt:signed?until:0},serverNow:now,providers:{},turnstile:{enabled:captcha,siteKey:captcha?'fixture-key':null}}));
    if(data.action==='logout'){res.setHeader('Set-Cookie',['guest_fixture=; Path=/; Max-Age=0','period_fixture=; Path=/; Max-Age=0']);return res.end('{"ok":true}');}
    assert.equal(data.action,'guest'); guestPosts.push(data);
    if(failGuest){res.writeHead(503);return res.end('{"ok":false,"error":"No se pudo iniciar el acceso de invitado. Intenta de nuevo."}');}
    res.setHeader('Set-Cookie','guest_fixture=1; Path=/; HttpOnly; SameSite=Strict');
    await new Promise(resolve=>setTimeout(resolve,150));
    return res.end(JSON.stringify({ok:true,signedIn:true,guest:{active:true,expiresAt:until},serverNow:now}));
   }
   if(url.pathname==='/api/platform-period'){
    if(req.method==='POST'){assert(signed);assert.deepEqual(data,{entry:'free'});entries++;res.setHeader('Set-Cookie','period_fixture=1; Path=/; HttpOnly; SameSite=Strict');}
    const inside=signed&&(active||req.method==='POST');
    return res.end(JSON.stringify({ok:true,state:inside?'active':'choose',days:inside?10:undefined,expiresAt:inside?until:0,serverNow:now,subscription:inside?{tier:'pro',expiresAt:until,trial:{active:false}}:{tier:'free',trial:{active:false}}}));
   }
   return res.end(JSON.stringify({ok:true,files:[],requests:[],user:null}));
  }
  res.setHeader('Content-Type','text/html; charset=utf-8');
  res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1"><main><div id="d5CenterEmptyStateMount"></div></main><script src="/components/center-empty-state.bundle.js"></script></body></html>');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 try {
  for(const width of [1440,390,1024]){
   captcha=width===1024;
   const context=await browser.newContext({viewport:{width,height:1000}}), errors=[];
   // these tests are about the account screen: the visitor has already gone past the first page (tests/e2e/test_landing_browser.js covers it)
   await context.addInitScript(()=>{ try { sessionStorage.setItem('hashcodLandingDone','1'); } catch (_) {} });
   await context.addInitScript(()=>{
    sessionStorage.setItem('hashcodValidityGateSeen','1');
    let token='', counter=0;
    window.turnstile={render(host,options){window.__guestCaptcha=()=>{token='fixture-turnstile';options.callback(token);};host.textContent='Cloudflare (fixture)';return ++counter;},getResponse(){return token;},reset(){token='';},remove(){token='';}};
   });
   const page=await context.newPage();page.on('pageerror',e=>{errors.push(e.message);if(process.env.GUEST_DEBUG)console.log('pageerror:',e.message);}); if(process.env.GUEST_DEBUG)page.on('console',m=>console.log('browser:',m.text()));
   await page.goto(`http://127.0.0.1:${server.address().port}`);
   const button=page.getByRole('button',{name:'Entrar como invitado · Pro por 3 días',exact:true});
   try { await button.waitFor({timeout:10000}); } catch(e) { console.log((await page.locator('body').innerText()).slice(0,4000));throw e; }
   const wa=await page.locator('.hau-wa').boundingBox(), ticket=await button.boundingBox();
   assert(ticket.x>=wa.x+wa.width && Math.abs(ticket.y-wa.y)<1,'Ticket is immediately to the right of WhatsApp');
   assert.equal(await button.locator('svg').getAttribute('data-icons8-source'),'ios-filled/svg/travel/combi-ticket.svg');
   await page.waitForFunction(()=>document.querySelector('.hau-guest svg')?.getBoundingClientRect().width===28);
   assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'No horizontal overflow');
   if(captcha){
    const before=guestPosts.length;await button.click();await page.getByRole('alert').filter({hasText:'Completa la verificación'}).waitFor();
    assert.equal(guestPosts.length,before,'Captcha is required before the request');
    await page.getByRole('button',{name:'Clave privada',exact:true}).click();
    await page.evaluate(()=>window.__guestCaptcha());
   }
   if(width===1440){
    failGuest=true;await button.click();await page.getByRole('alert').filter({hasText:'No se pudo iniciar'}).waitFor();
    assert.equal(await button.isEnabled(),true);failGuest=false;
   }
   await button.scrollIntoViewIfNeeded();
   if(process.env.GUEST_QA_DIR){fs.mkdirSync(process.env.GUEST_QA_DIR,{recursive:true});await page.screenshot({path:path.join(process.env.GUEST_QA_DIR,`guest-login-${width}.png`),fullPage:true});}
   const posts=guestPosts.length;
   await button.click();
   await page.waitForFunction(()=>document.querySelector('.hpa-panel')?.dataset.state==='pro');
   await page.locator('.hac-guest').getByText('Invitado',{exact:true}).waitFor();
   await page.locator('#d5CenterEmptyStateAction').waitFor();
   assert.equal(guestPosts.length,posts+1,'One click creates one guest request');
   assert.deepEqual(guestPosts.at(-1),{action:'guest',turnstileToken:captcha?'fixture-turnstile':''});
   assert.equal(await page.locator('#hashcodEntryCheckout').count(),0,'Guest enters without another checkout click');
   assert.match(await page.locator('.hpa-status').innerText(),/Invitado · Hashcod Pro activo/);
   await page.reload();await page.locator('.hac-guest').waitFor();
   assert.equal(guestPosts.length,posts+1,'Reload does not mint a new guest');
   if(process.env.GUEST_QA_DIR)await page.screenshot({path:path.join(process.env.GUEST_QA_DIR,`guest-inside-${width}.png`),fullPage:true});
   assert.deepEqual(errors,[]);await context.close();
  }
  assert.equal(entries,3,'Each guest identity enters once');
  console.log('PASS guest entry browser: Icons8 ticket right of WhatsApp, desktop/mobile, error/retry, one POST, automatic Pro entry, persistent guest label, reload and Cloudflare gating (including key-file mode). API fixtures only.');
 } finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
