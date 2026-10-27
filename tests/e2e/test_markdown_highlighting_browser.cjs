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
    const page = await context.newPage(); await page.goto(url); await open(page);
    const editor = page.getByRole('textbox', { name: 'Contenido Markdown', exact: true });
    const content = '# Encabezado\n\n==Importante== y texto [x].\n\n```javascript\nconst mensaje = "hola";\nconsole.log(mensaje);\n```\n\n```diff\n@@ -1 +1 @@\n-const antes = 1;\n+const despues = 2;\n```\n\n<script>window.highlightXss=1</script>';
    await editor.fill(content);
    await page.waitForFunction(() => document.querySelector('.hmdh-editor').dataset.highlightEngine === 'prism');
    assert.equal(await page.locator('.hmdh-overlay').textContent(), content + '\u200b');
    assert(await page.locator('.hmdh-overlay .token').count() > 0);
    assert(await page.locator('.hmdc-block[data-language="javascript"] .token').count() > 0);
    assert.equal(await page.locator('.hmd-preview mark').first().textContent(), 'Importante');
    assert.equal(await page.getByRole('table', { name: 'Cambios lado a lado' }).count(), 1);
    assert.equal(await page.evaluate(() => window.highlightXss), undefined);
    assert.equal(await editor.evaluate(el => getComputedStyle(el).caretColor), 'rgb(23, 23, 23)');
    await page.getByRole('combobox', { name: 'Lenguaje del texto fuente' }).selectOption('javascript');
    await editor.fill('const valor = "texto";');
    await page.waitForFunction(() => document.querySelector('.hmdh-overlay .keyword'));
    assert.notEqual(await page.locator('.hmdh-overlay .keyword').first().evaluate(el => getComputedStyle(el).color), 'rgb(64, 64, 64)');
    await page.getByRole('combobox', { name: 'Lenguaje del texto fuente' }).selectOption('scheme');
    await editor.fill('(define (square x) (* x x))');
    await page.waitForFunction(() => document.querySelector('.hmdh-editor').dataset.highlightEngine === 'rainbow');
    assert.equal(await editor.inputValue(), '(define (square x) (* x x))');
    await page.getByRole('combobox', { name: 'Lenguaje del texto fuente' }).selectOption('plain');
    await editor.fill('==x== y ==y==');
    await page.waitForFunction(() => document.querySelectorAll('.hmdh-overlay .marked').length === 2);
    await page.getByRole('combobox', { name: 'Lenguaje del texto fuente' }).selectOption('markdown');
    await editor.fill('Resaltar esta palabra');
    await editor.evaluate(el => { el.focus(); el.setSelectionRange(14, 21); });
    await page.getByRole('button', { name: 'Resaltar texto', exact: true }).click();
    assert.equal(await editor.inputValue(), 'Resaltar esta ==palabra==');
    await page.waitForFunction(() => document.querySelector('.hmd-preview mark')?.textContent === 'palabra');
    await page.getByRole('button', { name: 'Deshacer', exact: true }).click();
    assert.equal(await editor.inputValue(), 'Resaltar esta palabra');
    const paragraphs = 'Texto largo y palabras con acentos españolas. '.repeat(160) + ' OBJETIVO FINAL [x]';
    await page.getByRole('combobox', { name: 'Familia tipográfica', exact: true }).selectOption('inter');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.hmdh-editor textarea')).fontFamily.includes('HashcodMarkdown-inter'));
    await page.getByRole('combobox', { name: 'Tamaño de lectura', exact: true }).selectOption('lg');
    await editor.fill(paragraphs);
    assert(await page.evaluate(() => { const a = document.querySelector('.hmdh-overlay'), b = document.querySelector('.hmdh-editor textarea'); return getComputedStyle(a).fontFamily === getComputedStyle(b).fontFamily && getComputedStyle(a).fontSize === getComputedStyle(b).fontSize && getComputedStyle(a).lineHeight === getComputedStyle(b).lineHeight; }), 'font metrics match source and overlay');
    await editor.press('Control+f');
    const search = page.getByRole('searchbox', { name: 'Buscar y resaltar texto' });
    assert.equal(await search.evaluate(el => document.activeElement === el), true);
    await search.fill('OBJETIVO FINAL');
    await page.waitForFunction(() => document.querySelector('.hmdh-overlay mark'));
    await page.getByRole('button', { name: 'Coincidencia siguiente', exact: true }).click();
    await page.waitForFunction(() => { const el = document.querySelector('.hmdh-editor textarea'); return el.value.slice(el.selectionStart, el.selectionEnd) === 'OBJETIVO FINAL'; });
    await page.waitForFunction(() => { const textarea = document.querySelector('.hmdh-editor textarea'), mark = document.querySelector('.hmdh-overlay mark'); if (!mark) return false; const a = textarea.getBoundingClientRect(), b = mark.getBoundingClientRect(); return b.top >= a.top && b.top < a.bottom; });
    assert.equal(await editor.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), 'OBJETIVO FINAL');
    assert.equal(await page.evaluate(() => document.querySelector('.hmdh-overlay').scrollTop === document.querySelector('.hmdh-editor textarea').scrollTop), true);
    assert(await page.evaluate(() => CSS.highlights.get('hashcod-md-find')?.size > 0));
    await search.fill('[x]');
    assert((await page.locator('.hmdh-counter').textContent()).includes('/1'));
    await search.press('Escape');
    assert.equal(await page.getByRole('dialog', { name: 'Biblioteca Markdown' }).count(), 1);
    await page.getByRole('combobox', { name: 'Lenguaje del texto fuente' }).selectOption('plain');
    await editor.fill('# Cambio rápido A'); await editor.fill('# Cambio rápido B');
    await page.waitForFunction(() => document.querySelector('.hmdh-overlay').textContent === '# Cambio rápido B\u200b');
    await page.setViewportSize({ width: 390, height: 844 });
    await editor.scrollIntoViewIfNeeded();
    assert((await editor.boundingBox()).height >= 80, 'mobile editor remains usable below its tools');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile has no horizontal overflow');
    if (process.env.MARKDOWN_SCREENSHOTS) { fs.mkdirSync(process.env.MARKDOWN_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.MARKDOWN_SCREENSHOTS, 'markdown-highlighting-mobile.png') }); }
    assert.deepEqual(errors, []); assert.deepEqual(remote, []); assert.equal(mutations, 0);
    console.log('PASS: always-on source Prism/Rainbow, preview code/diff/marks, editable source/undo, literal search and navigation through wrapped text, scroll, XSS, stale response protection and mobile');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
