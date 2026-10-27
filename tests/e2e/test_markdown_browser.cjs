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
    await page.getByRole('textbox', { name: 'Título del documento', exact: true }).fill('Infraestructura Docker');
    await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('# Despliegue\n\n**Docker** y python\n\n| Entorno | Estado |\n| --- | --- |\n| prod | listo |\n\n```diff\n-old\n+new\n```\n\n<script>window.markdownXss=1</script>\n\n[malicioso](javascript:alert(1))\n\n![secreto](https://example.com/tracker.png)');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    assert.equal(await page.locator('.hmd-preview table:not(.hmdc-diff)').count(), 1);
    assert.equal(await page.locator('.hmd-preview a[href^="javascript:"]').count(), 0);
    assert.equal(await page.evaluate(() => window.markdownXss), undefined);
    assert.equal(await page.locator('.hmd-preview img').count(), 0);
    await page.reload(); await open(page);
    await page.locator('.hmd-document').filter({ hasText: 'Infraestructura Docker' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('Docker'));
    assert.match(await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), /Docker/);
    await page.getByRole('searchbox', { name: 'Buscar documentos' }).fill('docker');
    await page.waitForFunction(() => document.querySelectorAll('.hmd-document').length === 1 && document.querySelector('.hmd-document-list').getAttribute('aria-busy') === 'false');
    const second = await context.newPage(); await second.goto(url); await open(second);
    await second.locator('.hmd-document').filter({ hasText: 'Infraestructura Docker' }).click();
    await second.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('Docker'));
    await second.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('Docker actualizado en otra pestaña');
    await second.getByRole('button', { name: 'Guardar', exact: true }).click();
    await second.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('Versión antigua sin perder');
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: 'cambió en otra pestaña' }).waitFor();
    assert.equal(await page.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), 'Versión antigua sin perder');
    await page.getByRole('button', { name: 'Cerrar biblioteca', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
    assert.equal(await page.getByRole('dialog', { name: 'Biblioteca Markdown' }).count(), 1);
    const download = second.waitForEvent('download');
    await second.getByRole('button', { name: 'Exportar documento Markdown', exact: true }).click();
    assert.match((await download).suggestedFilename(), /\.md$/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator('.hmd-shell').evaluate(el => el.getBoundingClientRect().right <= innerWidth), true);
    if (process.env.MARKDOWN_SCREENSHOTS) { fs.mkdirSync(process.env.MARKDOWN_SCREENSHOTS, {recursive:true}); await second.screenshot({ path: path.join(process.env.MARKDOWN_SCREENSHOTS,'markdown-desktop.png') }); await page.screenshot({ path:path.join(process.env.MARKDOWN_SCREENSHOTS,'markdown-mobile.png') }); }
    await page.close();
    await second.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('Docker tras cerrar pestaña líder');
    await second.getByRole('button', { name: 'Guardar', exact: true }).click();
    await second.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await second.getByRole('button', { name: 'Eliminar documento', exact: true }).click();
    await second.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
    await second.getByText('Documento eliminado.', { exact: true }).waitFor();
    await second.waitForFunction(() => document.querySelectorAll('.hmd-document').length === 0);
    assert.equal(await second.locator('.hmd-document').count(), 0);
    await second.locator('input[type=file]').setInputFiles({ name: 'Otra nota.md', mimeType: 'text/markdown', buffer: Buffer.from('# Importada\n\nArchivo Markdown local.') });
    await second.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('Importada'));
    await second.getByRole('button', { name: 'Guardar', exact: true }).click();
    await second.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await second.waitForFunction(() => document.querySelectorAll('.hmd-document').length === 1);
    await second.close();
    owner = 'abcdefab-1234-4234-8234-123456789abc';
    const other = await context.newPage(); await other.goto(url); await open(other);
    assert.equal(await other.locator('.hmd-document').count(), 0, 'Account partitions never share documents');
    await other.getByRole('textbox', { name: 'Título del documento', exact: true }).fill('Borrador protegido');
    await other.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).fill('No perder al caducar sesión');
    owner = null;
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await other.getByRole('alert').filter({ hasText: 'Inicia sesión' }).waitFor();
    assert.equal(await other.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), 'No perder al caducar sesión');
    assert.equal(await other.getByRole('button', { name: 'Exportar documento Markdown', exact: true }).isEnabled(), true);
    owner = firstOwner;
    await other.evaluate(() => window.dispatchEvent(new Event('focus')));
    await other.getByRole('alert').filter({ hasText: 'La cuenta cambió' }).waitFor();
    assert.equal(await other.getByRole('textbox', { name: 'Contenido Markdown', exact: true }).inputValue(), '');
    assert.equal(mutations, 0, 'Documents remain local; no server mutation');
    assert.equal(remote.some(item => item.includes('tracker.png')), false);
    assert.deepEqual(errors, []);
    const blocked = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await blocked.addInitScript(() => { Object.defineProperty(StorageManager.prototype, 'persisted', { configurable: true, value: () => Promise.reject(new Error('Persistence status denied')) }); });
    await blocked.route('**/components/markdown/pglite.data*', route => route.fulfill({ status: 404, body: 'Not found' }));
    const blockedPage = await blocked.newPage(); await blockedPage.goto(url);
    await blockedPage.getByRole('button', { name: 'Página 2', exact: true }).click();
    await blockedPage.getByRole('button', { name: 'Abrir Biblioteca Markdown', exact: true }).click();
    await blockedPage.waitForFunction(() => /[0-9]/.test(document.querySelector('.hmd-storage-values strong')?.textContent || ''));
    assert.equal(await blockedPage.getByRole('button', { name: 'Proteger almacenamiento', exact: true }).isEnabled(), true, 'Browser storage permission is independent of database readiness');
    await blockedPage.getByRole('button', { name: 'Actualizar espacio', exact: true }).click();
    await blockedPage.waitForFunction(() => /[0-9]/.test(document.querySelector('.hmd-storage-values strong')?.textContent || ''));
    await blocked.close();
    console.log('PASS local browser persistence, real worker/pgvector search, multi-tab conflict protection, account isolation, CSP, Markdown safety, export, dirty guard, responsive layout, no server document writes.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

