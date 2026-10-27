const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const firstOwner = '12345678-1234-4234-8234-123456789abc';
let owner = firstOwner, mutations = 0;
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
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-auth' ? { ok: true, required: true, signedIn: Boolean(owner), userId: owner } : url.pathname === '/api/platform-period' ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } } : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'");
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}"><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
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
    const catalog = JSON.parse(fs.readFileSync(path.join(root, 'center-empty-state-build/markdown-fonts.json'), 'utf8'));
    assert.equal(catalog.length, 1000);
    const fontRequests = [];
    context.on('request', request => { if (/\/markdown\/fonts\/.*\.woff2/.test(request.url())) fontRequests.push(request.url()); });
    const page = await context.newPage(); await page.goto(url); await open(page);
    const selector = page.getByRole('combobox', { name: 'Familia tipográfica', exact: true });
    assert.equal(await selector.locator('option').count(), 1001);
    assert.equal(fontRequests.length, 0, 'opening picker does not download 1000 fonts');
    await page.getByRole('textbox', { name: 'Título del documento', exact: true }).fill('Tipografías reales');
    const content = '# Tipografía\n\nEl pingüino diseñó una canción: España, 123.\n\n```js\nconst ejemplo = 1;\n```';
    await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill(content);
    await page.getByRole('searchbox', { name: 'Buscar tipografía', exact: true }).fill('Inter');
    assert(await selector.locator('option').count() < 1001);
    await selector.selectOption('inter');
    await page.waitForFunction(() => document.fonts.check('16px "HashcodMarkdown-inter"') && getComputedStyle(document.querySelector('.hmd-preview-content')).fontFamily.includes('HashcodMarkdown-inter'));
    assert.equal(fontRequests.length, 1, 'only selected family is downloaded');
    const widthInter = await page.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.font = '20px "HashcodMarkdown-inter"'; return c.measureText('El pingüino diseñó una canción').width; });
    await page.getByRole('searchbox', { name: 'Buscar tipografía', exact: true }).fill('Pacifico');
    await selector.selectOption('pacifico');
    await page.waitForFunction(() => document.fonts.check('16px "HashcodMarkdown-pacifico"') && getComputedStyle(document.querySelector('.hmd-preview-content')).fontFamily.includes('HashcodMarkdown-pacifico'));
    const widthPacifico = await page.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.font = '20px "HashcodMarkdown-pacifico"'; return c.measureText('El pingüino diseñó una canción').width; });
    assert.notEqual(widthInter, widthPacifico, 'real fonts have different glyph metrics');
    assert((await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).evaluate(el => getComputedStyle(el).fontFamily)).includes('HashcodMarkdown-pacifico'));
    assert.equal(await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), content);
    await page.getByRole('combobox', { name: 'Tamaño de lectura', exact: true }).selectOption('2xl');
    assert.equal(await page.locator('.hmd-preview-content p').first().evaluate(el => getComputedStyle(el).fontSize), '24px');
    assert.equal(await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).evaluate(el => getComputedStyle(el).fontSize), '24px');
    const codeFont = await page.locator('.hmd-preview code').first().evaluate(el => getComputedStyle(el).fontFamily);
    assert(!codeFont.includes('HashcodMarkdown'), 'code remains monospace');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await page.reload(); await open(page);
    assert.equal(await selector.inputValue(), 'pacifico');
    assert.equal(await page.getByRole('combobox', { name: 'Tamaño de lectura', exact: true }).inputValue(), '2xl');
    await page.locator('.hmd-document').filter({ hasText: 'Tipografías reales' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('pingüino'));
    await page.route('**/markdown/fonts/roboto.woff2*', route => route.abort());
    await selector.selectOption('roboto');
    await page.getByRole('alert').filter({ hasText: 'No se pudo cargar la tipografía' }).waitFor();
    await page.unroute('**/markdown/fonts/roboto.woff2*');
    await page.getByRole('button', { name: 'Reintentar fuente', exact: true }).click();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.hmd-preview-content')).fontFamily.includes('HashcodMarkdown-roboto'));
    await selector.selectOption('fira-code'); await selector.selectOption('inter');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.hmd-preview-content')).fontFamily.includes('HashcodMarkdown-inter'));
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile no horizontal overflow');
    if (process.env.MARKDOWN_SCREENSHOTS) { fs.mkdirSync(process.env.MARKDOWN_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.MARKDOWN_SCREENSHOTS, 'markdown-fonts-mobile.png') }); }
    await page.setViewportSize({ width: 1440, height: 1000 });
    const verified = await page.evaluate(async fonts => {
      let count = 0;
      for (let i = 0; i < fonts.length; i += 8) {
        await Promise.all(fonts.slice(i, i + 8).map(async font => {
          const face = new FontFace(`Validation-${font.id}`, `url("${font.url}")`, { weight: String(font.weight) });
          await face.load(); if (face.status !== 'loaded') throw new Error(font.id); count++;
        }));
      }
      return count;
    }, catalog);
    assert.equal(verified, 1000, 'Chromium parses and loads every font');
    owner = 'abcdefab-1234-4234-8234-123456789abc';
    await page.reload(); await open(page);
    assert.equal(await selector.inputValue(), 'default', 'font preferences isolated per account');
    assert.equal(await page.getByRole('combobox', { name: 'Tamaño de lectura', exact: true }).inputValue(), 'base');
    assert.deepEqual(remote, []);
    assert.deepEqual(errors, []);
    assert.equal(mutations, 0);
    console.log('PASS: all 1000 real fonts load, selective download, different glyph metrics, editor/preview, scales, code monospace, account preferences, retry and mobile');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
