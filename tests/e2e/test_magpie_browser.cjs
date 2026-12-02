// The endpoint and upstream iframe below are explicit local fixtures. The PHP
// integration suite verifies the real proxy; this suite verifies the UI boundary.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));

async function main() {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-magpie-ui-'));
  const bundle = path.join(temporary, 'fixture.js');
  await esbuild.build({
    stdin: { contents: `import React,{useState} from 'react';import{createRoot}from'react-dom/client';import MagpieTool from './MagpieTool';import ToolIconPager from './ToolIconPager';function App(){const[open,setOpen]=useState(false);return <><ToolIconPager onOpenMagpie={()=>setOpen(true)} magpieOpen={open}/>{open&&<MagpieTool onClose={()=>setOpen(false)}/>}</>}createRoot(document.getElementById('root')).render(<App/>);`, resolveDir: path.join(root, 'center-empty-state-build'), loader: 'jsx' },
    bundle: true, outfile: bundle, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
  });
  let configured = false;
  let failConnect = false;
  let session = 0;
  let holdSession = false;
  let releaseSession = null;
  let sessionObserved = null;
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/fixture.js' || url.pathname === '/fixture.css') {
      response.setHeader('Content-Type', url.pathname.endsWith('.css') ? 'text/css' : 'application/javascript');
      return response.end(fs.readFileSync(path.join(temporary, url.pathname.slice(1))));
    }
    if (url.pathname === '/api/magpie') {
      let body = ''; for await (const part of request) body += part;
      const data = body ? JSON.parse(body) : null;
      requests.push({ method: request.method, headers: request.headers, body: data });
      response.setHeader('Content-Type', 'application/json');
      if (!data) return response.end(JSON.stringify({ ok: true, configured, ...(configured ? { url: 'https://personal.example' } : {}) }));
      if (data.action === 'disconnect') { configured = false; return response.end('{"ok":true,"configured":false}'); }
      if (failConnect && data.action === 'connect') return response.writeHead(502).end('{"ok":false,"error":"No se pudo verificar tu instancia de Magpie."}');
      if (data.action === 'connect') configured = true;
      session++;
      const result = JSON.stringify({ ok: true, configured: true, url: 'https://personal.example', src: `/apps/magpie/fixture-${session}/`, expiresAt: Math.floor(Date.now() / 1000) + 600 });
      if (data.action === 'session' && holdSession) { releaseSession = () => response.end(result); sessionObserved?.(); return; }
      return response.end(result);
    }
    if (url.pathname.startsWith('/apps/magpie/')) {
      response.setHeader('Content-Type', 'text/html');
      return response.end(`<!doctype html><html><body><h1>Original UI fixture</h1><button id="inside">Control original</button><script>
        window.fixtureLoads=1;window.parentIsolated=false;try{parent.document.body}catch(e){window.parentIsolated=e.name==='SecurityError'}
        addEventListener('message',function(e){if(e.source===parent&&e.data.type==='hashcod-magpie-session')window.lastPrefix=e.data.prefix;if(e.source===parent&&e.data.type==='hashcod-magpie-library-open'){window.libraryRequests??=[];window.libraryRequests.push(e.data)}});
        addEventListener('keydown',function(e){if(e.key==='Escape')parent.postMessage({type:'hashcod-magpie-close'},'*')});
        parent.postMessage({type:'hashcod-magpie-ready'},'*');
        </script></body></html>`);
    }
    response.setHeader('Content-Type', 'text/html');
    response.end('<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body data-hashcod-policy-consent="1"><div id="root"></div><script src="/fixture.js"></script></body></html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const timeout = window.setTimeout;
      const clear = window.clearTimeout;
      const libraryTimers = new Map();
      let libraryClock = 0;
      let libraryTimerId = 0;
      window.setTimeout = (callback, ms, ...args) => {
        if (ms !== 15000) return timeout(callback, ms, ...args);
        window.fixtureLibraryTimeout = callback;
        const id = --libraryTimerId;
        libraryTimers.set(id, { due: libraryClock + ms, callback });
        return id;
      };
      window.clearTimeout = id => libraryTimers.has(id) ? libraryTimers.delete(id) : clear(id);
      window.fixtureAdvanceLibraryClock = ms => {
        libraryClock += ms;
        for (const [id, timer] of libraryTimers) {
          if (timer.due <= libraryClock) { libraryTimers.delete(id); timer.callback(); }
        }
      };
      const interval = window.setInterval;
      window.setInterval = (callback, ms, ...args) => { if (ms === 300000) window.fixtureRenewMagpie = callback; return interval(callback, ms, ...args); };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    // Magpie is page 4 of the tool pager since 2026-12-02 (1 PdfCraft, 2 Hashcod Craft).
    await page.getByRole('navigation', { name: 'Páginas de herramientas' }).getByRole('button', { name: 'Página 4', exact: true }).click();
    const trigger = page.locator('#d5MagpieTrigger');
    assert.equal(await trigger.isDisabled(), false);
    assert.equal(await trigger.locator('svg').getAttribute('viewBox'), '0 0 44 44');
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Magpie', exact: true });
    await dialog.getByRole('heading', { name: 'Conecta tu Magpie' }).waitFor();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    const address = dialog.getByRole('textbox', { name: 'Dirección de tu instancia' });
    const secret = dialog.getByLabel('Clave web de Magpie', { exact: true });
    const connect = dialog.getByRole('button', { name: 'Conectar Magpie', exact: true });
    await address.fill('https://personal.example/path');
    await secret.fill('fixture-test-key-1234');
    await connect.click();
    await dialog.getByRole('alert').getByText(/sin rutas/).waitFor();
    assert.equal(requests.filter(item => item.method === 'POST').length, 0, 'Invalid URLs never reach the endpoint');
    await address.fill('https://personal.example');
    await secret.fill('invalid key with spaces');
    await connect.click();
    await dialog.getByRole('alert').getByText(/entre 16 y 256/).waitFor();
    failConnect = true;
    await secret.fill('fixture-test-key-1234'); await connect.click();
    await dialog.getByRole('alert').getByText('No se pudo verificar tu instancia de Magpie.').waitFor();
    assert.equal(await secret.inputValue(), '', 'Clear the submitted secret even on failure');
    assert.equal(await page.locator('iframe').count(), 0);
    failConnect = false;
    for (const width of [320, 390, 820]) {
      await page.setViewportSize({ width, height: 850 });
      const box = await dialog.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `Setup fits at ${width}px`);
      await secret.fill('fixture-test-key-1234');
    }
    await connect.click();
    const iframe = dialog.locator('iframe');
    await iframe.waitFor();
    const sandbox = await iframe.getAttribute('sandbox');
    assert.equal(sandbox.includes('allow-same-origin'), false, 'Original UI has no Hashcod origin authority');
    assert.ok(sandbox.includes('allow-modals'), 'Original confirmation dialogs remain usable');
    assert.equal(await iframe.getAttribute('referrerpolicy'), 'no-referrer');
    await page.waitForFunction(() => !document.querySelector('.hmg-loading'));
    const child = page.frames().find(value => value.url().includes('/apps/magpie/'));
    assert.equal(await child.evaluate(() => window.parentIsolated), true, 'Child cannot read the Hashcod page');
    const roles = dialog.getByRole('button', { name: 'Roles', exact: true });
    const skills = dialog.getByRole('button', { name: 'Skills', exact: true });
    const nativeState = data => child.evaluate(data => parent.postMessage(data, '*'), data);
    const libraryRequest = () => child.evaluate(() => window.libraryRequests.at(-1));
    const acknowledge = async (extras = {}) => nativeState({ type: 'hashcod-magpie-library-result', ...(await libraryRequest()), type: 'hashcod-magpie-library-result', ok: true, ...extras });
    const accountRequestsBeforeLibrary = requests.length;
    await roles.click();
    await child.waitForFunction(() => window.libraryRequests?.length === 1);
    assert.equal(await roles.isDisabled(), true);
    assert.equal(await skills.isDisabled(), true);
    const firstLibraryRequest = await libraryRequest();
    assert.equal(firstLibraryRequest.section, 'roles');
    assert.match(firstLibraryRequest.requestId, /^[a-z0-9-]{1,100}$/);
    await page.evaluate(data => window.postMessage(data, '*'), { ...firstLibraryRequest, type: 'hashcod-magpie-library-result', ok: true });
    assert.equal(await roles.isDisabled(), true, 'Ignore a result from another window');
    await acknowledge({ requestId: 'wrong-id' });
    await acknowledge({ section: 'skills' });
    assert.equal(await roles.isDisabled(), true, 'Ignore wrong request ID or section');
    await acknowledge();
    await page.waitForFunction(() => document.querySelector('.hmg-library-button[aria-pressed="true"]')?.textContent === 'Roles');
    await skills.focus(); await page.keyboard.press('Enter');
    await child.waitForFunction(() => window.libraryRequests?.length === 2);
    await acknowledge({ ok: false, cancelled: true });
    await page.waitForFunction(() => !document.querySelector('.hmg-library-button:disabled'));
    assert.equal(await roles.getAttribute('aria-pressed'), 'true', 'Cancel preserves the previous native section');
    assert.equal(await dialog.getByRole('alert').count(), 0, 'Unsaved-change cancellation is silent');
    await skills.click();
    await child.waitForFunction(() => window.libraryRequests?.length === 3);
    await acknowledge({ ok: false, error: 'No se pudo abrir la biblioteca.' });
    await dialog.getByRole('alert').getByText('No se pudo abrir la biblioteca.', { exact: true }).waitFor();
    await dialog.getByRole('alert').getByRole('button', { name: 'Reintentar' }).click();
    await child.waitForFunction(() => window.libraryRequests?.length === 4);
    await acknowledge();
    await page.waitForFunction(() => document.querySelector('.hmg-library-button[aria-pressed="true"]')?.textContent === 'Skills');
    await roles.click();
    await child.waitForFunction(() => window.libraryRequests?.length === 5);
    const timedOutRequest = await libraryRequest();
    const pendingPhase = phase => ({ ...timedOutRequest, type: 'hashcod-magpie-library-pending', phase });
    await nativeState(pendingPhase('confirmation'));
    await page.evaluate(() => window.fixtureAdvanceLibraryClock(30000));
    assert.equal(await roles.isDisabled(), true, 'Native confirmation keeps navigation pending');
    assert.equal(await dialog.getByRole('alert').count(), 0, 'User may consider a native confirmation for longer than the loading timeout');
    await nativeState({ ...pendingPhase('loading'), requestId: 'stale-request' });
    await nativeState({ ...pendingPhase('loading'), section: 'skills' });
    await nativeState(pendingPhase('invalid-phase'));
    await page.evaluate(data => window.postMessage(data, '*'), pendingPhase('loading'));
    await page.evaluate(() => window.fixtureAdvanceLibraryClock(30000));
    assert.equal(await roles.isDisabled(), true, 'Wrong source, ID, section or phase cannot resume the timeout');
    assert.equal(await dialog.getByRole('alert').count(), 0);
    await nativeState(pendingPhase('loading'));
    await page.evaluate(() => window.fixtureAdvanceLibraryClock(14999));
    assert.equal(await roles.isDisabled(), true, 'Resumed loading receives a fresh bounded deadline');
    await page.evaluate(() => window.fixtureAdvanceLibraryClock(1));
    await dialog.getByRole('alert').getByText(/tardó demasiado en abrir/).waitFor();
    await dialog.getByRole('alert').getByRole('button', { name: 'Reintentar' }).click();
    await child.waitForFunction(() => window.libraryRequests?.length === 6);
    await nativeState({ ...timedOutRequest, type: 'hashcod-magpie-library-result', ok: true });
    assert.equal(await roles.isDisabled(), true, 'Late result cannot satisfy a newer request');
    await acknowledge();
    await page.waitForFunction(() => !document.querySelector('.hmg-library-button:disabled'));
    await nativeState({ type: 'hashcod-magpie-library-state', section: 'skills' });
    await page.waitForFunction(() => document.querySelector('.hmg-library-button[aria-pressed="true"]')?.textContent === 'Skills');
    await nativeState({ type: 'hashcod-magpie-library-state', section: 'invalid' });
    assert.equal(await skills.getAttribute('aria-pressed'), 'true');
    await nativeState({ type: 'hashcod-magpie-library-state', section: null });
    await page.waitForFunction(() => !document.querySelector('.hmg-library-button[aria-pressed="true"]'));
    await nativeState({ type: 'hashcod-magpie-theme', theme: 'dark' });
    await page.waitForFunction(() => document.querySelector('.hmg-shell').dataset.magpieTheme === 'dark');
    await nativeState({ type: 'hashcod-magpie-theme', theme: 'bad-theme' });
    assert.equal(await dialog.getAttribute('data-magpie-theme'), 'dark');
    assert.equal(requests.length, accountRequestsBeforeLibrary, 'Library navigation makes no account/session requests');

    await page.evaluate(() => window.postMessage({ type: 'hashcod-magpie-close' }, '*'));
    assert.equal(await dialog.count(), 1, 'Ignore close messages from any other window');
    const initialSrc = await iframe.getAttribute('src');
    await page.evaluate(() => window.fixtureRenewMagpie());
    await child.waitForFunction(() => window.lastPrefix?.includes('fixture-2'));
    assert.equal(await iframe.getAttribute('src'), initialSrc, 'Renewing a session never reloads the original UI');
    assert.equal(await child.evaluate(() => window.fixtureLoads), 1);
    assert.equal(await page.evaluate(() => Object.values(localStorage).some(value => String(value).includes('fixture-test-key'))), false);
    for (const item of requests) assert.equal(item.headers['x-requested-with'], 'XMLHttpRequest');
    const connectRequest = requests.find(item => item.body?.action === 'connect');
    assert.equal(connectRequest.body.url, 'https://personal.example');
    assert.equal(connectRequest.body.key, 'fixture-test-key-1234');
    const screenshots = process.env.MAGPIE_SCREENSHOTS;
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      const box = await dialog.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= width + 1, `Connected window fits at ${width}px`);
      assert.ok((await iframe.boundingBox()).height > 200);
      const header = dialog.locator('.hmg-header');
      assert.equal(await header.evaluate(element => element.scrollWidth <= element.clientWidth + 1), true, `Library controls fit at ${width}px`);
      if (screenshots && width === 390) { fs.mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: path.join(screenshots, 'magpie-connected-mobile.png') }); }
    }
    await child.getByRole('button', { name: 'Control original' }).focus();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.id === 'd5MagpieTrigger');
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true, 'Restore opener focus after iframe Escape');
    await trigger.click(); await iframe.waitFor();
    assert.equal(requests.at(-1).body.action, 'session', 'Stored connections open without a browser copy of the key');
    await page.waitForFunction(() => !document.querySelector('.hmg-loading'));
    assert.equal(await roles.getAttribute('aria-pressed'), 'false', 'Reopening clears the previous section');
    assert.equal(await dialog.getAttribute('data-magpie-theme'), 'light');
    await roles.click();
    assert.equal(await skills.isDisabled(), true);
    holdSession = true;
    const sessionArrived = new Promise(resolve => { sessionObserved = resolve; });
    await page.evaluate(() => window.fixtureRenewMagpie());
    let waitTimer;
    try { await Promise.race([sessionArrived, new Promise((_, reject) => { waitTimer = setTimeout(() => reject(new Error('Expected a renewal request')), 5000); })]); }
    finally { clearTimeout(waitTimer); }
    await dialog.getByRole('button', { name: 'Desconectar Magpie', exact: true }).click();
    await dialog.getByRole('heading', { name: 'Conecta tu Magpie' }).waitFor();
    assert.equal(await iframe.count(), 0);
    assert.equal(configured, false);
    const lateResponse = page.waitForResponse(response => response.url().endsWith('/api/magpie') && response.request().postDataJSON()?.action === 'session');
    const finishRenewal = releaseSession; releaseSession = null; finishRenewal(); await lateResponse;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await iframe.count(), 0, 'A late renewal response cannot undo disconnect');
    await page.setViewportSize({ width: 390, height: 850 });
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'magpie-connect-mobile.png') });
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    await trigger.click(); await dialog.getByRole('heading', { name: 'Conecta tu Magpie' }).waitFor();
    await page.evaluate(() => { document.body.dataset.hashcodPolicyConsent = '0'; window.dispatchEvent(new CustomEvent('hashcod:policy-consent')); });
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log('PASS: first Magpie action/icon, setup validation, endpoint errors, secret clearing, mobile layout, original opaque iframe, source-checked close/readiness and Roles/Skills navigation with cancel/error/retry/timeout/state/theme, renewal without reload, restore focus, reconnect and disconnect.');
  } finally {
    releaseSession?.();
    await browser.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(temporary, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
