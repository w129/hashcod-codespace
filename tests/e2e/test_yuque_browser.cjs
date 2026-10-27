const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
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
  const url = `http://127.0.0.1:${server.address().port}`;
  context.on('page', page => page.on('pageerror', error => errors.push(error.message)));
  context.on('request', request => { if (!request.url().startsWith(url) && !request.url().startsWith('blob:')) remote.push(request.url()); });
  const fixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-yuque-'));
  const exported = path.join(fixtures, 'storage');
  fs.mkdirSync(path.join(exported, 'Cuaderno', 'Tema'), { recursive: true });
  fs.mkdirSync(path.join(exported, '.meta'), { recursive: true });
  fs.mkdirSync(path.join(exported, 'Cuaderno', 'assets'), { recursive: true });
  const first = '---\ntitle: Arquitectura Docker\nurl: https://www.yuque.com/emil/notas/docker\n---\n\n# Docker\n\nContenido importado.\n';
  fs.writeFileSync(path.join(exported, 'Cuaderno', 'Tema', 'Uno.md'), first);
  fs.writeFileSync(path.join(exported, 'Cuaderno', 'Dos.md'), '---\ntitle: Segunda nota\nurl: https://www.yuque.com/emil/notas/dos\n---\n\n<script>window.yuqueXss=1</script>\n\n![imagen](assets/test.png)');
  fs.writeFileSync(path.join(exported, 'Cuaderno', 'Tres.md'), '# No seleccionado');
  fs.writeFileSync(path.join(exported, '.meta', 'hidden.md'), 'No importar');
  fs.writeFileSync(path.join(exported, 'Cuaderno', 'assets', 'test.png'), 'No importar');
  const open = async page => {
    await page.getByRole('button', { name: 'Página 2', exact: true }).click();
    await page.getByRole('button', { name: 'Abrir Biblioteca Markdown', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('input[aria-label="Título del documento"]').disabled, { timeout: 60000 });
  };
  try {
    const page = await context.newPage(); await page.goto(url); await open(page);
    await page.getByRole('textbox', { name: 'Título del documento', exact: true }).fill('Nota existente');
    await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('Contenido existente');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('Borrador sin perder');
    await page.getByRole('button', { name: 'Importar biblioteca de Yuque', exact: true }).click();
    await page.locator('input[webkitdirectory]').setInputFiles(exported);
    await page.getByText('3 de 3 seleccionados', { exact: true }).waitFor();
    assert.equal(await page.locator('.hmd-document').count(), 1, 'selection alone never writes');
    await page.locator('.hmdy-documents li').filter({ hasText: 'Tres.md' }).getByRole('checkbox').uncheck();
    await page.getByRole('button', { name: 'Importar 2 documentos', exact: true }).click();
    await page.getByText('2 documentos importados en este navegador. Tu borrador se conservó.', { exact: true }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), 'Borrador sin perder');
    assert.equal(await page.locator('.hmd-document').count(), 3);
    await page.locator('.hmd-document').filter({ hasText: 'Arquitectura Docker' }).click();
    await page.getByRole('button', { name: 'Confirmar', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="Título del documento"]').value === 'Arquitectura Docker');
    assert.equal(await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), first);
    await page.reload(); await open(page);
    assert.equal(await page.locator('.hmd-document').count(), 3, 'batch persists after reload');
    await page.locator('.hmd-document').filter({ hasText: 'Segunda nota' }).click();
    await page.waitForFunction(() => document.querySelector('input[aria-label="Título del documento"]').value === 'Segunda nota');
    assert.equal(await page.evaluate(() => window.yuqueXss), undefined);
    assert.equal(await page.locator('.hmd-preview img').count(), 0);
    await page.getByRole('button', { name: 'Importar biblioteca de Yuque', exact: true }).click();
    const input = page.locator('input[type="file"][multiple]:not([webkitdirectory])');
    await input.setInputFiles({ name: 'invalid.md', mimeType: 'text/markdown', buffer: Buffer.from('---\ntitle: [bad]\n---\n') });
    await page.getByRole('alert').filter({ hasText: 'debe ser texto' }).waitFor();
    assert.equal(await page.locator('.hmd-document').count(), 3);
    await input.setInputFiles({ name: 'Valido.md', mimeType: 'text/markdown', buffer: Buffer.from('# Nuevo') });
    await page.getByText('1 de 1 seleccionados', { exact: true }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.getByRole('button', { name: 'Importar 1 documentos', exact: true }).isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no mobile overflow');
    if (process.env.MARKDOWN_SCREENSHOTS) { fs.mkdirSync(process.env.MARKDOWN_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.MARKDOWN_SCREENSHOTS, 'yuque-mobile.png') }); }
    owner = null;
    await page.getByRole('button', { name: 'Importar 1 documentos', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'Inicia sesión' }).waitFor();
    assert.equal(await page.locator('.hmdy-documents').count(), 0, 'expired session clears pending documents');
    owner = firstOwner; await page.setViewportSize({ width: 1440, height: 1000 }); await page.reload(); await open(page);
    assert.equal(await page.locator('.hmd-document').count(), 3, 'expired session prevented import');
    assert.equal(mutations, 0); assert.deepEqual(remote, []); assert.deepEqual(errors, []);
    console.log('PASS: Yuque directory/file import, explicit selection, draft protection, persistence, XSS, session expiry, mobile and no network document writes');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); fs.rmSync(fixtures, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
