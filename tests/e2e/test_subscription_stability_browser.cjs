const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const firstOwner = '12345678-1234-4234-8234-123456789abc';
let owner = firstOwner, mutations = 0, phase = 'pro', gets = 0, renewals = 0;
const serverNow = Math.floor(Date.now()/1000);
async function main() {
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const file = path.join(root, url.pathname);
      if (!file.startsWith(path.join(root, 'components/')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
      response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      return fs.createReadStream(file).pipe(response);
    }
    if (url.pathname === '/api/platform-period') {
      const operation = request.method === 'POST' ? 'renew' : phase;
      if (request.method === 'GET') gets++; else { mutations++; renewals++; let body='';request.on('data',chunk=>body+=chunk);request.on('end',()=>assert.deepEqual(JSON.parse(body),{entry:'free'})); }
      response.setHeader('Content-Type','application/json');
      setTimeout(()=>{
        if (operation==='outage') { response.writeHead(503); return response.end('{"ok":false,"code":"subscription_unavailable"}'); }
        const data={ok:true,state:operation==='choose'?'choose':'active',days:10,expiresAt,serverNow,subscription:operation==='choose'||operation==='free'?{tier:'free',trial:{active:false}}:{tier:'pro',expiresAt}};
        if(operation==='malformed')delete data.subscription;
        response.end(JSON.stringify(data));
      },350);return;
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-auth' ? { ok: true, required: true, signedIn: Boolean(owner), userId: owner } : url.pathname === '/api/platform-period' ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } } : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'");
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${serverNow}" ${url.searchParams.has('pending') ? '' : `data-hashcod-pro-expires-at="${url.searchParams.has('short') ? serverNow+2 : expiresAt}" data-hashcod-trial-active="0"`}><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const errors = [], remote = [];
  context.on('page', page => { page.on('pageerror', error => errors.push(error.message)); if (process.env.MARKDOWN_DEBUG) { page.on('console', msg => console.log('browser:', msg.text())); page.on('requestfailed', req => console.log('failed:', req.url(), req.failure())); } });
  context.on('request', request => { if (!request.url().startsWith(`http://127.0.0.1:${server.address().port}`) && !request.url().startsWith('blob:')) remote.push(request.url()); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const open = async page => {
    await page.getByRole('button', { name: 'Página 2', exact: true }).click();
    await page.getByRole('button', { name: 'Abrir Biblioteca Markdown', exact: true }).click();
    
    await page.waitForFunction(() => !document.querySelector('input[aria-label="Título del documento"]').disabled, { timeout: 60000 });
  };
  try {
    await context.addInitScript(()=>{
      window.__subscriptionViews=[];
      new MutationObserver(()=>{const state=document.querySelector('.hpa-panel')?.dataset.state;if(state && window.__subscriptionViews.at(-1)!==state)window.__subscriptionViews.push(state);}).observe(document,{childList:true,subtree:true,attributes:true,attributeFilter:['data-state']});
    });
    const page=await context.newPage();
    const firstResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/platform-period');
    await page.goto(url);
    await page.locator('#d5CenterEmptyStateAction').waitFor();
    assert.equal(await page.locator('.hpa-panel').getAttribute('data-state'),'pro');
    await page.evaluate(()=>{window.__paidButton=document.querySelector('#d5CenterEmptyStateAction');for(let i=0;i<4;i++)document.dispatchEvent(new Event('visibilitychange'));});
    await (await firstResponse).finished();
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))); await settle();
    assert.equal(gets,1,'Four concurrent visibility events must coalesce with startup verification');
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('hashcod:open-command',{cancelable:true})));
    await page.locator('.hcc-input-wrap textarea').fill('const keepMyDraft = true;');
    await page.evaluate(()=>window.__editor=document.querySelector('.hcc-input-wrap textarea'));
    async function refresh(next) {
      phase=next; const before=gets;
      const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/platform-period'&&r.request().method()==='GET');
      await page.evaluate(()=>{for(let i=0;i<4;i++)document.dispatchEvent(new Event('visibilitychange'));});
      await (await response).finished();await settle();assert.equal(gets,before+1);
    }
    await refresh('outage');
    assert.equal(await page.locator('.hpa-panel').getAttribute('data-state'),'pro');
    await refresh('malformed');
    assert.equal(await page.locator('.hpa-panel').getAttribute('data-state'),'pro');
    const renewed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/platform-period'&&r.request().method()==='POST');
    await refresh('choose');
    assert.equal(await page.locator('.hpa-panel').getAttribute('data-state'),'pro','Intermediate renewal must not advertise free mode');
    await (await renewed).finished();await settle();assert.equal(renewals,1);
    assert.equal(await page.evaluate(()=>window.__paidButton===document.querySelector('#d5CenterEmptyStateAction')),true);
    assert.equal(await page.evaluate(()=>window.__editor===document.querySelector('.hcc-input-wrap textarea')),true);
    assert.equal(await page.locator('.hcc-input-wrap textarea').inputValue(),'const keepMyDraft = true;');
    assert.deepEqual(await page.evaluate(()=>window.__subscriptionViews),['pro'],'Stable Pro must never flash free/loading');
    await refresh('free'); await page.waitForFunction(()=>!document.querySelector('#d5CenterEmptyStateAction'));
    assert.equal(await page.locator('#d5HatchCodeEditor').count(),0,'Actual revocation still closes paid tools');
    assert.equal(await page.locator('.hpa-panel').getAttribute('data-state'),'free');
    await page.close();
    phase='pro';const pending=await context.newPage();await pending.goto(url+'?pending=1');
    await pending.waitForFunction(()=>document.querySelector('.hpa-panel')?.dataset.state==='pro');
    const states=await pending.evaluate(()=>window.__subscriptionViews);assert.ok(!states.includes('free'));assert.ok(states.includes('pro'));await pending.close();
    phase='outage';const expired=await context.newPage();await expired.goto(url+'?short=1');
    await expired.waitForFunction(()=>document.querySelector('.hpa-panel')?.dataset.state==='free');
    assert.equal(await expired.locator('#d5CenterEmptyStateAction').count(),0,'A known server expiry cannot be extended by an unavailable refresh');await expired.close();
    assert.equal(mutations,1,'Only the one technical renewal is posted');assert.deepEqual(errors,[]);
    console.log('Subscription stability passed: SSR Pro, unknown/loading neutrality, four-event coalescing, outage/malformed response preservation, atomic technical renewal, preserved editor DOM/draft, confirmed revocation and real expiry. APIs are explicit fixtures.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });



