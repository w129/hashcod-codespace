const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');

async function main() {
  let mutations = 0;
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const name = path.basename(url.pathname);
      if (!['center-empty-state.bundle.js', 'center-empty-state.bundle.css'].includes(name)) return response.writeHead(404).end();
      response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'application/javascript');
      return response.end(fs.readFileSync(name === 'center-empty-state.bundle.js' ? path.join(root, 'center-empty-state-build/dist/center-empty-state.iife.js') : path.join(root, 'components', name)));
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-auth'
        ? { ok: true, required: true, signedIn: false, available: true, providers: {}, recovery: true }
        : url.pathname === '/api/platform-period'
          ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'free' } }
          : { ok: true, keyEntry: false, requests: [], files: [] }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-policy-consent="1" data-hashcod-entry-intro="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}"><div id="d5CenterEmptyStateMount"></div><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // these tests are about the account screen: the visitor has already gone past the first page (tests/e2e/test_landing_browser.js covers it)
    await context.addInitScript(() => { try { sessionStorage.setItem('hashcodLandingDone', '1'); } catch (_) {} });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const faq = page.locator('.hau-faq');
    await faq.waitFor();
    const triggers = faq.getByRole('button');
    assert.equal(await triggers.count(), 4);
    assert.equal(await faq.locator('.hau-faq-icon').count(), 4);
    assert.equal(await faq.locator('.hau-faq-icon').first().evaluate(node => node.namespaceURI), 'http://www.w3.org/2000/svg');
    assert.equal(await triggers.first().getAttribute('aria-expanded'), 'true');
    assert.match(await faq.innerText(), /Documents[\s\S]*Documents[\s\S]*ONAPI[\s\S]*Registro Mercantil[\s\S]*RNC/);
    const pitch = await page.locator('.hau-pitch').boundingBox();
    const faqBox = await faq.boundingBox();
    assert.ok(pitch.y < 260, 'Pitch is raised below the logo instead of vertically centered');
    assert.ok(faqBox.y > pitch.y + pitch.height, 'FAQ sits below the pitch');
    const screenshots = process.env.LOGIN_FAQ_SCREENSHOTS;
    if (screenshots) { fs.mkdirSync(screenshots, { recursive: true }); await page.screenshot({ path: path.join(screenshots, 'login-faq-desktop.png'), animations: 'disabled' }); }
    await triggers.nth(1).click();
    assert.equal(await triggers.first().getAttribute('aria-expanded'), 'true', 'Accordion supports multiple open items');
    assert.equal(await triggers.nth(1).getAttribute('aria-expanded'), 'true');
    await triggers.first().focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await triggers.nth(1).evaluate(node => node === document.activeElement), true);
    await page.keyboard.press('Space');
    assert.equal(await triggers.nth(1).getAttribute('aria-expanded'), 'false');
    await triggers.nth(2).click();
    const privacy = faq.getByRole('link', { name: /política de privacidad/ });
    assert.equal(await privacy.getAttribute('href'), '/privacy');
    assert.equal(await privacy.getAttribute('target'), '_blank');
    assert.match(await privacy.getAttribute('rel'), /noopener/);
    await triggers.nth(3).click();
    assert.match(await faq.innerText(), /WhatsApp[\s\S]*DIKTATCART/);
    await page.getByLabel('Correo', { exact: true }).fill('visitante@example.test');
    await page.getByLabel('Contraseña', { exact: true }).fill('local-test-password');
    await triggers.first().click();
    assert.equal(await page.getByLabel('Correo', { exact: true }).inputValue(), 'visitante@example.test', 'FAQ interaction preserves the login draft');
    for (const width of [390, 760, 820]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.locator('.hau-backdrop').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true, `No horizontal overflow at ${width}px`);
      await triggers.first().scrollIntoViewIfNeeded();
      await triggers.first().click();
      await page.getByLabel('Correo', { exact: true }).scrollIntoViewIfNeeded();
      assert.ok((await page.getByLabel('Correo', { exact: true }).boundingBox()).width > 200, 'Login input remains usable');
      if (screenshots && width === 390) {
        for (let index = 0; index < 4; index++) if ((await triggers.nth(index).getAttribute('aria-expanded') === 'true') !== (index === 0)) await triggers.nth(index).click();
        await page.locator('.hau-backdrop').evaluate(node => { node.scrollTop = 0; });
        await page.screenshot({ path: path.join(screenshots, 'login-faq-mobile.png'), animations: 'disabled' });
      }
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await triggers.first().scrollIntoViewIfNeeded();
    await triggers.first().click();
    assert.equal(await faq.locator('.hau-faq-chevron').first().evaluate(node => getComputedStyle(node).transitionDuration), '0s');
    assert.equal(mutations, 0, 'FAQ never submits auth or consent requests');
    assert.deepEqual(errors, []);
    console.log('PASS: real login bundle, four SVG FAQ items, legal navigation copy, multiple accordion, keyboard, raised pitch, responsive layout, preserved form, reduced motion and no mutations.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
