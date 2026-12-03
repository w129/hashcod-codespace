'use strict';
// Diagramas tool in the real platform page: Toolbook slot 1-2, gallery, editor, sandboxed preview, exports and the AI flow (provider mocked).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await page.context().addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="1-2"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Diagramas', 'Toolbook slot 1-2 is the diagrams tool');
    assert.ok(await page.locator('.htb-slot--tool').count() >= 18, 'the platform tools are in the Toolbook menu');
    await page.click(slot);
    await page.waitForSelector('#d5DiagramTool');

    // "Construir": no AI, no key. The skill's design from elements.
    await page.waitForSelector('.hdg-inline svg[role=img]', { timeout: 15000 });
    assert.equal(await page.locator('.hdg-tabs [aria-selected=true]').innerText(), 'Construir', 'the builder is the default tab');
    assert(await page.locator('.hdg-inline svg marker#arrow-accent').count() === 1 && (await page.locator('.hdg-inline svg').innerHTML()).includes('Cloudflare'), 'sample architecture drawn live');
    assert.equal(await page.locator('.hdg-build select').first().locator('option').count(), 44, 'all 44 types have a builder');
    const nodesBefore = await page.locator('.hdg-inline svg text:has-text("Servicio")').count();
    const textsBefore = await page.locator('.hdg-inline svg text').count();
    await page.click('.hdg-palette button.hdg-chip--backend');
    await page.waitForFunction(n => document.querySelectorAll('.hdg-inline svg text').length > n, textsBefore);
    assert((await page.locator('.hdg-inline svg text:has-text("Servicio")').count()) > nodesBefore, 'palette adds an element to the drawing');
    await page.click('.hdg-segment button:has-text("Oscuro")');
    await page.waitForFunction(() => /#2d3142/.test(document.querySelector('.hdg-inline svg rect')?.getAttribute('fill') || ''));
    await page.selectOption('.hdg-build select >> nth=0', 'bar');
    await page.waitForSelector('.hdg-inline svg:has-text("Escritorio")');
    let [bdl] = await Promise.all([page.waitForEvent('download'), page.click('.hdg-tools button:has-text("HTML")')]);
    const builtHtml = fs.readFileSync(await bdl.path(), 'utf8');
    assert(/bar-dark\.html$/.test(bdl.suggestedFilename()) && builtHtml.includes('--color-paper') && builtHtml.includes('aria-labelledby') && !/<script/i.test(builtHtml), 'exported HTML is the skill template with the diagram, accessible, no scripts');
    await page.selectOption('.hdg-build select >> nth=0', 'architecture');
    await page.click('button:has-text("Vista fiel")');
    await page.waitForFunction(() => /\/api\/diagram-design\/view\/[a-f0-9]{32}$/.test(document.querySelector('iframe.hdg-frame')?.getAttribute('src') || ''), null, { timeout: 15000 });
    await page.click('button:has-text("Vista rápida")');
    await page.click('[role=tab]:has-text("Crear con IA")');

    // create tab without a key
    assert.equal(await page.locator('button[type=submit]').isDisabled(), true, 'generate needs an AI key');
    assert((await page.locator('.hdg-side').innerText()).includes('Sin conectar'), 'AI state shown');
    assert.equal(await page.locator('#d5DiagramTool select').first().locator('option').count(), 44, 'all 44 diagram types are offered');

    const noHeader = await page.evaluate(async () => (await fetch('/api/diagram-design/preview', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html: '<svg></svg>'.repeat(5) }) })).status);
    assert.equal(noHeader, 403, 'state-changing calls need the same-origin XHR header');
    const noKey = await page.evaluate(async () => (await fetch('/api/diagram-design/generate', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ type: 'flowchart', prompt: 'algo de prueba' }) })).status);
    assert.equal(noKey, 401, 'generating without a connected key is refused');
    assert.equal(await page.evaluate(async () => (await fetch('/api/diagram-design/example/..%2F..%2Fetc/light', { credentials: 'same-origin' })).status), 404, 'example names are whitelisted');
    assert.equal(await page.evaluate(async () => (await fetch('/api/diagram-design/view/' + '0'.repeat(32), { credentials: 'same-origin' })).status), 404, 'unknown preview tokens: 404');

    // gallery: sandboxed preview of a shipped example
    await page.click('[role=tab]:has-text("Galería")');
    await page.selectOption('.hdg-gallery select', 'flowchart');
    await page.waitForSelector('iframe.hdg-frame');
    await page.waitForFunction(() => document.querySelector('iframe.hdg-frame')?.getAttribute('src') === '/api/diagram-design/example/flowchart/light');
    assert.equal(await page.getAttribute('iframe.hdg-frame', 'sandbox'), '', 'the preview frame is fully sandboxed (no scripts, no same-origin)');
    let frame = page.frames().find(f => f.url().includes('/example/flowchart/light'));
    for (let i = 0; i < 40 && !frame; i++) { await sleep(150); frame = page.frames().find(f => f.url().includes('/example/flowchart/light')); }
    assert(frame, 'example frame loaded');
    await frame.waitForSelector('svg', { timeout: 10000 });
    assert((await frame.locator('svg rect, svg path').count()) > 5, 'the example diagram is drawn');
    await page.click('.hdg-segment button:has-text("Oscuro")');
    await page.waitForFunction(() => document.querySelector('iframe.hdg-frame').getAttribute('src').endsWith('/flowchart/dark'));
    const headers = await page.evaluate(async () => { const r = await fetch('/api/diagram-design/example/flowchart/dark', { credentials: 'same-origin' }); return { csp: r.headers.get('content-security-policy'), xfo: r.headers.get('x-frame-options') }; });
    assert(/sandbox/.test(headers.csp) && /script-src|default-src 'none'/.test(headers.csp) && headers.xfo === 'SAMEORIGIN', 'frame documents carry their own CSP (sandbox, nothing executable)');

    // editor
    await page.click('button:has-text("Abrir en el editor")');
    await page.waitForSelector('.hdg-source');
    const source = await page.inputValue('.hdg-source');
    assert(source.includes('<svg') && !/<script/i.test(source), 'the editor holds the (sanitized) example');
    await page.waitForFunction(() => /\/api\/diagram-design\/view\/[a-f0-9]{32}$/.test(document.querySelector('iframe.hdg-frame').getAttribute('src')), null, { timeout: 15000 });
    const before = await page.getAttribute('iframe.hdg-frame', 'src');
    await page.fill('.hdg-source', source.replace('</body>', '<script>alert(1)</script><!-- editado --></body>'));
    await page.waitForFunction(old => document.querySelector('iframe.hdg-frame').getAttribute('src') !== old, before, { timeout: 15000 });
    const viewUrl = await page.getAttribute('iframe.hdg-frame', 'src');
    let served = '';
    for (let i = 0; i < 4 && !served.includes('editado'); i++) { if (i) await sleep(6000); served = await page.evaluate(async url => (await fetch(url, { credentials: 'same-origin' })).text(), viewUrl); } // the platform burst limiter may answer 429 under load
    assert(!/<script/i.test(served) && served.includes('editado'), 'the preview is sanitized server-side (script removed, edit kept)');

    // exports
    const read = async dl => fs.readFileSync(await dl.path());
    let [dl] = await Promise.all([page.waitForEvent('download'), page.click('.hdg-tools button:has-text("HTML")')]);
    assert(/\.html$/.test(dl.suggestedFilename()) && (await read(dl)).toString().includes('<svg'), 'HTML export');
    [dl] = await Promise.all([page.waitForEvent('download'), page.click('.hdg-tools button:has-text("SVG")')]);
    const svg = (await read(dl)).toString();
    assert(/\.svg$/.test(dl.suggestedFilename()) && svg.startsWith('<svg') && svg.includes('<style') && svg.includes('xmlns="http://www.w3.org/2000/svg"'), 'SVG export carries the CSS inside the <svg>');
    [dl] = await Promise.all([page.waitForEvent('download'), page.click('.hdg-tools button:has-text("PNG")')]);
    const png = await read(dl);
    assert(/\.png$/.test(dl.suggestedFilename()) && png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && png.length > 3000, 'PNG export');

    // AI flow with the provider mocked at the API boundary
    await page.screenshot({ path: process.env.DIAGRAM_SHOT || os.tmpdir() + '/diagram-editor.png' });
    await page.click('[role=tab]:has-text("Crear con IA")');
    const html = '<!doctype html><html><head><meta charset="utf-8"><style>body{font:16px sans-serif}</style></head><body><svg role="img" aria-labelledby="t" viewBox="0 0 200 80" width="200" height="80"><title id="t">Demo</title><rect x="10" y="10" width="80" height="40" fill="#bf4520"/></svg></body></html>';
    const token = await page.evaluate(async h => (await (await fetch('/api/diagram-design/preview', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ html: h }) })).json()).token, html);
    await page.route('**/api/notebook-ai/key', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }));
    let polls = 0, generateBody = null;
    await page.route('**/api/diagram-design/generate', route => { generateBody = JSON.parse(route.request().postData()); route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ ok: true, jobId: 'a'.repeat(32) }) }); });
    await page.route('**/api/diagram-design/job/**', route => { polls++; route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(polls < 2 ? { ok: true, status: 'running', stage: 'draw' } : { ok: true, status: 'done', token, html, issues: ['geometría: ejemplo'] }) }); });
    if (!(await page.locator('input[type=password]').count())) await page.click('.hdg-side button:has-text("Modelo de IA")'); // open unless it auto-opened
    await page.fill('input[type=password]', 'sk-ant-' + 'x'.repeat(30));
    await page.click('.hdg-check [data-slot=checkbox]');
    await page.click('button:has-text("Validar y guardar clave")');
    await page.waitForSelector('.htk-notice:has-text("Clave conectada")');
    await page.selectOption('.hdg-side select >> nth=0', 'sequence');
    await page.fill('.hdg-side textarea >> nth=0', 'Login con OAuth entre navegador, API y proveedor');
    await page.click('button[type=submit]');
    await page.waitForSelector('.hdg-progress');
    await page.waitForSelector('.hdg-issues', { timeout: 20000 });
    assert.equal(generateBody.type, 'sequence', 'the chosen type reaches the API');
    assert.equal(generateBody.variant, 'light'); assert(generateBody.prompt.includes('OAuth'));
    await page.waitForFunction(t => document.querySelector('iframe.hdg-frame').getAttribute('src').endsWith(t), token);
    assert((await page.locator('.hdg-issues').innerText()).includes('1 aviso'), 'check warnings are listed');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#d5DiagramTool').count(), 0, 'Escape closes the tool');
    console.log('Diagram tool: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
