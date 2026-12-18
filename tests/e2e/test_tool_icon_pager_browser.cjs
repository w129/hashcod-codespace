const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');

async function main() {
  let mutations = 0; const charges = [];
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const name = path.basename(url.pathname);
      if (!['center-empty-state.bundle.js', 'center-empty-state.bundle.css', 'first-screen-mobile.css'].includes(name)) return response.writeHead(404).end();
      response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'application/javascript');
      return response.end(fs.readFileSync(name === 'center-empty-state.bundle.js' ? path.join(root, 'center-empty-state-build/dist/center-empty-state.iife.js') : path.join(root, 'components', name)));
    }
    if (url.pathname === '/assets/pdfcraft/icon.png') { response.setHeader('Content-Type', 'image/png'); return response.end(fs.readFileSync(path.join(root, 'assets/pdfcraft/icon.png'))); }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') {
        // Opening a toolbar tool is billed per use (RaaS, platform-raas-api.php): that one POST is expected; anything else is not.
        if (url.pathname === '/api/platform-raas') { let body = ''; request.on('data', c => body += c); request.on('end', () => charges.push(JSON.parse(body).button)); }
        else mutations++;
      }
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-period'
        ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } }
        : url.pathname === '/api/platform-auth'
          ? { ok: true, required: true, signedIn: true }
          : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><link rel="stylesheet" href="/components/first-screen-mobile.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}"><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const pager = page.getByRole('navigation', { name: 'Páginas de herramientas' });
    await pager.waitFor();
    const number = value => pager.getByRole('button', { name: `Página ${value}`, exact: true });
    const preview = value => page.locator(`[data-tool-page="${value}"]`);
    await preview(1).waitFor();
    assert.equal(await number(1).getAttribute('aria-current'), 'page');
    assert.equal(await pager.getByRole('button', { name: 'Anterior', exact: true }).isDisabled(), true);
    const bounds = await pager.boundingBox();
    const current = await page.locator('#d5FileVaultTrigger').boundingBox();
    assert.ok(bounds.x + bounds.width <= current.x, 'Pagination is left of the current tool shortcuts');
    assert.ok(Math.abs(bounds.y + bounds.height / 2 - (current.y + current.height / 2)) < 8, 'the action row stays on one line at 1440 px');
    // Páginas (decisión del dueño, 2026-12-18): 1 CRSM, 2 NinjaTrader 8, 3 Hashcod Craft (antes la 2), 4 PdfCraft (antes la 1).
    assert.deepEqual(await pager.locator('button[aria-label^="Página "]').allTextContents(), ['1', '2', '3', '4'], 'four pages');
    assert.equal(await page.locator('#d5MagpieTrigger, #d5MarkdownTrigger').count(), 0, 'Magpie and the Markdown library left the pager');
    // También se quitaron la Tortuga y el anillo de Stirling PDF; el panel de Files sigue en su sitio.
    assert.equal(await page.locator('.hashcod-tortoise, .hsr-washer, .hsr-trigger, [aria-label="Abrir Stirling PDF"]').count(), 0, 'the Tortoise and the Stirling PDF ring are gone');
    await page.locator('#d5FilesExplorer').waitFor();
    const expected = {
      1: ['d5CrsmPagerLink', 'Abrir CRSM', '/CRSM/ipv6/fddd:e905:1a9c:93c4:a952:a7e:cfa0:5c5b'],
      2: ['d5NinjaTraderPagerLink', 'Abrir NinjaTrader 8', '/ninjatrader8'],
      3: ['d5CraftPagerTrigger', 'Abrir Hashcod Craft'],
      4: ['d5PdfcraftTrigger', 'Abrir PdfCraft'],
    };
    for (const index of [4, 3, 2, 1]) {
      await number(index).click();
      await preview(index).waitFor();
      assert.equal(await number(index).getAttribute('aria-current'), 'page');
      const svg = preview(index).locator('svg');
      if (index === 4) {
        // PdfCraft lleva su icono original (el león sobre rojo de storytold/pdfcraft), cargado de verdad desde el servidor.
        const img = preview(index).locator('img');
        assert.equal(await svg.count(), 0); assert.equal(await img.getAttribute('src'), '/assets/pdfcraft/icon.png');
        await page.waitForFunction(el => el.complete && el.naturalWidth > 0, await img.elementHandle());
        assert.equal(await img.evaluate(el => el.naturalWidth), 128, 'the original 128 px PdfCraft icon');
        assert.deepEqual(await img.evaluate(el => [getComputedStyle(el).width, getComputedStyle(el).height]), ['28px', '28px'], 'its tile size (the box is scaled while it animates in)');
      } else {
        assert.equal(await svg.count(), 1);
        assert.equal(await svg.evaluate(node => node.namespaceURI), 'http://www.w3.org/2000/svg');
        assert.ok(await svg.locator('path').evaluateAll(nodes => nodes.some(n => getComputedStyle(n).fill !== 'none' || getComputedStyle(n).stroke !== 'none')), 'Supplied icons paint their vector paths');
      }
      assert.equal(await preview(index).getAttribute('id'), expected[index][0]);
      assert.equal(await preview(index).getAttribute('aria-label'), expected[index][1]);
      if (expected[index][2]) {
        // CRSM y NinjaTrader 8 son enlaces a sus páginas, con el icono de cada página (favicon de /CRSM y de /ninjatrader8).
        assert.equal(await preview(index).evaluate(node => node.tagName), 'A');
        assert.equal(await preview(index).getAttribute('href'), expected[index][2]);
      } else {
        assert.equal(await preview(index).isDisabled(), false, 'every page opens its tool');
      }
    }
    for (const next of [2, 3, 4]) { await pager.getByRole('button', { name: 'Siguiente', exact: true }).click(); await preview(next).waitFor(); }
    assert.equal(await pager.getByRole('button', { name: 'Siguiente', exact: true }).isDisabled(), true);
    for (const back of [3, 2]) { await pager.getByRole('button', { name: 'Anterior', exact: true }).click(); await preview(back).waitFor(); }
    await pager.getByRole('button', { name: 'Anterior', exact: true }).click();
    await preview(1).waitFor();
    await number(2).focus(); await page.keyboard.press('Space'); await preview(2).waitFor();
    await number(1).click(); await number(2).click(); await number(1).click();
    await preview(1).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-tool-page]').length === 1);
    assert.equal(await number(1).getAttribute('aria-current'), 'page', 'Rapid selections settle on the latest page');
    const screenshots = process.env.TOOL_PAGER_SCREENSHOTS;
    if (screenshots) { fs.mkdirSync(screenshots, { recursive: true }); await page.locator('.hashcod-paged-actions-row').screenshot({ path: path.join(screenshots, 'toolbar-desktop.png'), animations: 'disabled' }); }
    for (const width of [390, 320, 820, 1180]) {
      await page.setViewportSize({ width, height: 900 });
      await number(2).scrollIntoViewIfNeeded(); await number(2).click(); await preview(2).waitFor();
      for (const node of [pager, page.locator('#d5FileVaultTrigger'), page.locator('#d5PdfExtractTrigger'), page.locator('#d5HinFactoryTrigger'), page.locator('#d5AnalysisLibraryTrigger')]) {
        const box = await node.boundingBox();
        assert.ok(box.x >= -1 && box.x + box.width <= width + 1, `Controls remain on screen at ${width}px`);
      }
      if (screenshots && width === 390) await page.locator('.hashcod-paged-actions-row').screenshot({ path: path.join(screenshots, 'toolbar-mobile.png'), animations: 'disabled' });
    }
    assert.equal(await page.locator('#d5AnalysisLibraryTrigger').evaluate(node => node.previousElementSibling.id), 'd5HinFactoryTrigger');
    await page.locator('#d5AnalysisLibraryTrigger').click();
    await page.getByRole('button', { name: 'Crear primera ficha' }).waitFor();
    await page.getByRole('button', { name: 'Cerrar biblioteca', exact: true }).click();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await number(2).click(); await preview(2).waitFor();
    assert.equal(await number(2).getAttribute('aria-current'), 'page');
    assert.equal(mutations, 0, 'Paging never submits a request or activates a tool');
    assert.deepEqual(charges, ['m-analysis'], 'only opening the analysis library is billed; paging is not');
    assert.deepEqual(errors, []);
    console.log('PASS: four pages (CRSM and NinjaTrader 8 links with their page icons, Hashcod Craft, PdfCraft with its original icon) on one line at 1440 px, previous/next bounds, active page, keyboard, rapid selection, filled vectors, existing analysis action, production mobile CSS, responsive widths and reduced motion.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

