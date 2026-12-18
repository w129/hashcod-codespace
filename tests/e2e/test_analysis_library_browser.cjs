// Real compiled entry + IndexedDB; APIs below only supply the surrounding workspace fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');

async function main() {
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/center-empty-state.bundle.')) {
      const name = path.basename(url.pathname);
      response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'application/javascript');
      response.end(fs.readFileSync(name === 'center-empty-state.bundle.js' ? path.join(root, 'center-empty-state-build/dist/center-empty-state.iife.js') : path.join(root, 'components', name))); return;
    }
    if (url.pathname.startsWith('/api/')) {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(url.pathname === '/api/platform-period'
        ? { ok: true, state: 'active', days: 1, expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } }
        : { ok: true, files: [], requests: [], user: null })); return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head>
      <body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-days="1" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}">
      <div id="d5CenterEmptyStateMount"></div><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.goto(origin);
    const trigger = page.locator('#d5AnalysisLibraryTrigger');
    await trigger.waitFor();
    assert.equal(await trigger.evaluate(node => node.previousElementSibling.id), 'd5HinFactoryTrigger');
    await trigger.click();
    await page.getByRole('button', { name: 'Crear primera ficha' }).waitFor();
    assert.equal(await page.getByRole('dialog').count(), 1);
    await page.waitForFunction(() => { const r = document.querySelector('.hal-shell').getBoundingClientRect(); return Math.abs(r.y + r.height / 2 - innerHeight / 2) < 2; });
    const box = await page.locator('.hal-shell').boundingBox();
    assert.ok(Math.abs(box.x + box.width / 2 - 720) < 3, 'window centered horizontally');
    assert.ok(Math.abs(box.y + box.height / 2 - 500) < 3, 'window centered vertically');
    const screenshots = process.env.ANALYSIS_SCREENSHOTS;
    if (screenshots) { fs.mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: path.join(screenshots, 'library-empty.png') }); }
    await page.getByRole('tab', { name: 'Crear', exact: true }).click();
    await page.getByLabel('Nombre del análisis').fill('   ');
    await page.getByLabel('De qué trata', { exact: false }).fill('Una descripción');
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Completa nombre' }).waitFor();
    await page.getByLabel('Nombre del análisis').fill('Análisis de redes neuronales');
    await page.getByLabel('De qué trata', { exact: false }).fill('Objetivos, arquitectura y resultados de una mini red neuronal.');
    await page.getByLabel('Descripción ampliada').fill('Contexto del análisis.\nUna segunda línea con objetivos y notas.');
    const imageInput = page.getByLabel('Cargar imagen de la ficha', { exact: true });
    await imageInput.setInputFiles({ name: 'unsafe.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') });
    await page.getByRole('alert').filter({ hasText: 'PNG, JPG o WebP' }).waitFor();
    await imageInput.setInputFiles({ name: 'broken.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
    await page.getByRole('alert').filter({ hasText: 'no contiene una imagen válida' }).waitFor();
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 400;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = '#282b26'; ctx.fillRect(0, 0, 320, 400);
      ctx.strokeStyle = '#6d7767'; for (let i = 30; i < 400; i += 30) { ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(320, i - 80); ctx.stroke(); }
      ctx.fillStyle = '#eeece6'; ctx.font = '22px sans-serif'; ctx.fillText('ANÁLISIS / 01', 28, 340);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await imageInput.setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await page.getByAltText('Vista previa de la imagen').waitFor();
    if (screenshots) { await page.locator('.hal-panel[data-state=active]').evaluate(n => n.scrollTop = 0); await page.waitForTimeout(450); await page.screenshot({ path: path.join(screenshots, 'library-create.png') }); }
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await page.getByRole('button', { name: 'Publicado', exact: true }).waitFor();
    assert.equal(await page.getByRole('button', { name: 'Publicado', exact: true }).isDisabled(), true);
    await page.getByRole('button', { name: 'Ver ficha', exact: false }).click();
    await page.locator('.hal-detail').waitFor();
    assert.equal(await page.locator('.hal-detail h2').innerText(), 'Análisis de redes neuronales');
    assert.match(await page.locator('.hal-detail-description').innerText(), /segunda línea/);
    assert.equal(await page.locator('.hal-detail img').evaluate(node => node.complete && node.naturalWidth > 0), true);
    if (screenshots) { await page.waitForTimeout(550); await page.screenshot({ path: path.join(screenshots, 'library-detail.png') }); }
    await page.keyboard.press('Escape');
    await page.locator('.hal-detail').waitFor({ state: 'detached' });
    assert.equal(await page.getByRole('tab', { name: 'Biblioteca', exact: true }).getAttribute('data-state'), 'active');
    const card = page.getByRole('button', { name: 'Abrir análisis: Análisis de redes neuronales', exact: true });
    await card.click();
    await page.locator('.hal-detail').waitFor();
    await page.getByRole('button', { name: 'Cerrar ficha', exact: true }).click();
    await page.locator('.hal-detail').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.classList.contains('hal-card'));
    await page.getByRole('button', { name: 'Cerrar biblioteca', exact: true }).click();
    await page.locator('.hal-shell').waitFor({ state: 'detached' });
    await page.waitForFunction(() => document.activeElement?.id === 'd5AnalysisLibraryTrigger');
    await page.reload();
    await trigger.click();
    await card.waitFor();
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'library-collection.png') });
    assert.equal(await page.locator('.hal-grid .hal-card').count(), 1, 'persisted after reload');
    await page.getByRole('searchbox', { name: 'Buscar análisis' }).fill('REDES');
    assert.equal(await page.locator('.hal-grid .hal-card').count(), 1);
    await page.getByRole('searchbox', { name: 'Buscar análisis' }).fill('inexistente');
    await page.getByRole('status').filter({ hasText: 'No hay fichas' }).waitFor();
    await page.getByRole('searchbox', { name: 'Buscar análisis' }).fill('');
    await page.getByRole('tab', { name: 'Crear', exact: true }).click();
    const hostile = '<img src=x onerror="window.analysisXss=1">';
    await page.getByLabel('Nombre del análisis').fill(hostile);
    await page.getByLabel('De qué trata', { exact: false }).fill('Ficha sin imagen');
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await page.getByRole('button', { name: 'Publicado', exact: true }).waitFor();
    await page.getByRole('tab', { name: 'Biblioteca', exact: true }).click();
    await page.getByRole('button', { name: `Abrir análisis: ${hostile}`, exact: true }).click();
    await page.locator('.hal-detail').waitFor();
    assert.equal(await page.locator('.hal-detail h2').innerText(), hostile);
    assert.equal(await page.evaluate(() => window.analysisXss), undefined);
    await page.keyboard.press('Escape');
    await page.locator('.hal-detail').waitFor({ state: 'detached' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('tab', { name: 'Crear', exact: true }).click();
    assert.ok(await page.locator('.hal-shell').evaluate(node => node.scrollWidth <= node.clientWidth), 'mobile no horizontal overflow');
    await page.getByRole('button', { name: 'Crear otra ficha', exact: true }).click();
    await page.getByLabel('Nombre del análisis').fill('Ficha móvil');
    await page.getByLabel('De qué trata', { exact: false }).fill('Creada en vista móvil');
    await page.getByRole('button', { name: 'Post', exact: true }).click();
    await page.getByRole('button', { name: 'Publicado', exact: true }).waitFor();
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'library-mobile.png') });
    await page.getByRole('button', { name: 'Ver ficha', exact: false }).click();
    const mobileDetail = await page.locator('.hal-detail').boundingBox();
    assert.ok(mobileDetail.x >= 0 && mobileDetail.x + mobileDetail.width <= 391);
    await page.keyboard.press('Escape');
    await page.locator('.hal-detail').waitFor({ state: 'detached' });
    await page.keyboard.press('Escape');
    await page.locator('.hal-shell').waitFor({ state: 'detached' });
    const unavailable = await browser.newContext();
    await unavailable.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { return undefined; } }));
    const bad = await unavailable.newPage();
    await bad.goto(origin);
    await bad.locator('#d5AnalysisLibraryTrigger').click();
    await bad.getByRole('alert').filter({ hasText: 'no permite guardar' }).waitFor();
    await bad.getByRole('tab', { name: 'Crear', exact: true }).click();
    assert.equal(await bad.getByRole('button', { name: 'Post', exact: true }).isDisabled(), true);
    assert.deepEqual(failures, [], 'no JavaScript runtime errors');
    console.log('PASS: toolbar placement, centered dialog, validation, image upload, Post confirmation, detail, focus, reload persistence, search, XSS text, mobile, reduced motion, storage failure.');
  } finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
