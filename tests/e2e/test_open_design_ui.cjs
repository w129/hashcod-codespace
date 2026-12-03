// Focused UI/API contract test. The remote OpenDesign daemon is intentionally not mocked as a real deployment.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'open-design-ui-'));
  const output = path.join(temp, 'ui.js');
  let browser, server;
  let configured = false, hostile = false, serverError = false, delayed = false;
  const requests = [], pageErrors = [];
  const instance = 'https://design.example.com';
  try {
    await esbuild.build({ stdin: { contents: `import React,{useState,useEffect} from 'react';import{createRoot}from'react-dom/client';import OpenDesignTool from './OpenDesignTool';import ToolbookPanel from './ToolbookPanel';function Harness(){const[open,setOpen]=useState(false);useEffect(()=>{const show=()=>setOpen(true);window.addEventListener('hashcod:open-design-open',show);return()=>window.removeEventListener('hashcod:open-design-open',show)},[]);return <><ToolbookPanel toolsActive/>{open&&<OpenDesignTool onClose={()=>setOpen(false)}/>}</>};createRoot(document.getElementById('root')).render(<Harness/>);`, resolveDir: path.join(root, 'center-empty-state-build'), loader: 'jsx' }, bundle: true, outfile: output, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
    server = http.createServer((req, res) => {
      const respond = data => { res.writeHead(serverError ? 503 : 200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(serverError ? { ok: false, error: 'Servicio no disponible. Inténtalo de nuevo.' } : data)); };
      if (req.url === '/api/open-design') {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', () => {
          const data = body ? JSON.parse(body) : null;
          requests.push({ method: req.method, data, headers: req.headers });
          if (data?.action === 'connect') configured = true;
          if (data?.action === 'disconnect') configured = false;
          const answer = { ok: true, configured, url: configured ? instance : '', ...(data && configured ? { src: hostile ? 'https://evil.example.com/' : `/apps/open-design/?origin=${encodeURIComponent(instance)}` } : {}) };
          if (delayed) setTimeout(() => { if (!res.destroyed) respond(answer); }, 1000);
          else respond(answer);
        });
      } else if (req.url.startsWith('/apps/open-design/')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><title>Trusted wrapper fixture</title><p>Wrapper fixture</p>');
      } else if (req.url === '/ui.js' || req.url === '/ui.css') {
        res.writeHead(200, { 'Content-Type': req.url.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' }); res.end(fs.readFileSync(req.url.endsWith('.js') ? output : output.replace(/\.js$/, '.css')));
      } else { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><link rel="stylesheet" href="/ui.css"><script src="/ui.js"></script>'); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await openToolbookTools(page);
    await page.locator('[data-slot="4-1"]').click();
    await page.getByRole('heading', { name: 'Conecta tu OpenDesign' }).waitFor();
    assert.equal(await page.locator('input[type=password]').count(), 0);
    assert.equal(await page.locator('.hod-brand svg path').getAttribute('d'), fs.readFileSync(path.join(root, 'components/open-design/icon.svg'), 'utf8').match(/<path d="([^"]+)"/)[1]);
    await page.getByLabel('Dirección de tu instancia').fill('http://design.example.com');
    await page.getByRole('button', { name: 'Conectar OpenDesign', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Introduce la dirección HTTPS' }).waitFor();
    assert.equal(requests.filter(r => r.method === 'POST').length, 0);
    await page.getByLabel('Dirección de tu instancia').fill(instance);
    await page.getByRole('button', { name: 'Conectar OpenDesign', exact: true }).click();
    await page.locator('iframe[title="OpenDesign original"]').waitFor();
    assert.match(await page.locator('iframe[title="OpenDesign original"]').getAttribute('allow'), /fullscreen/);
    assert.equal(await page.locator('iframe[title="OpenDesign original"]').getAttribute('allowfullscreen'), '');
    assert.equal(await page.getByRole('link', { name: 'Abrir instancia de OpenDesign en otra pestaña' }).getAttribute('href'), instance);
    const connection = requests.find(r => r.data?.action === 'connect');
    assert.deepEqual(connection.data, { action: 'connect', url: instance });
    assert.equal(connection.headers['x-requested-with'], 'XMLHttpRequest');
    await page.getByRole('button', { name: 'Cerrar OpenDesign' }).click();
    await page.waitForFunction(() => document.activeElement?.dataset.slot === '4-1');
    await page.locator('[data-slot="4-1"]').click();
    await page.locator('iframe[title="OpenDesign original"]').waitFor();
    assert.ok(requests.some(r => r.data?.action === 'session'));
    await page.getByRole('button', { name: 'Desconectar OpenDesign' }).click();
    await page.getByRole('heading', { name: 'Conecta tu OpenDesign' }).waitFor();
    assert.equal(await page.locator('iframe').count(), 0);
    await page.setViewportSize({ width: 375, height: 700 });
    assert.ok(await page.locator('.hod-shell').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[role=dialog]'));
    configured = true; hostile = true;
    await page.locator('[data-slot="4-1"]').click();
    await page.getByRole('alert').filter({ hasText: 'sesión segura' }).waitFor();
    assert.equal(await page.locator('iframe').count(), 0);
    await page.getByRole('button', { name: 'Cerrar OpenDesign' }).click();
    hostile = false; serverError = true;
    await page.locator('[data-slot="4-1"]').click();
    await page.getByRole('alert').filter({ hasText: 'Servicio no disponible' }).waitFor();
    serverError = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.locator('iframe[title="OpenDesign original"]').waitFor();
    await page.getByRole('button', { name: 'Cerrar OpenDesign' }).click();
    delayed = true;
    await page.locator('[data-slot="4-1"]').click();
    await page.getByRole('status').filter({ hasText: 'Comprobando conexión' }).waitFor();
    await page.getByRole('button', { name: 'Cerrar OpenDesign' }).click();
    await page.waitForTimeout(1100);
    assert.deepEqual(pageErrors, []);
    console.log('OpenDesign UI checks passed: original glyph, setup, connect, reopen, disconnect, errors, hostile URL, cancellation, focus, Escape and mobile. Remote upstream deployment not tested here.');
  } finally {
    await browser?.close();
    if (server) await new Promise(resolve => server.close(resolve));
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
