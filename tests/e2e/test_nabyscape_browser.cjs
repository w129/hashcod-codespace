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
    if (url.pathname.startsWith('/components/') || url.pathname === '/favicon.svg') {
      const file = path.join(root, url.pathname);
      if (!(file.startsWith(path.join(root, 'components/')) || file === path.join(root, 'favicon.svg')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
      response.setHeader('Content-Type', file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.png') ? 'image/png' : file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      return fs.createReadStream(file).pipe(response);
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-auth' ? { ok: true, required: true, signedIn: Boolean(owner), userId: owner } : url.pathname === '/api/platform-period' ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } } : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; object-src 'none'");
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}"><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const errors = [], remote = [];
  context.on('page', page => { page.on('pageerror', error => errors.push(error.message)); if (process.env.MARKDOWN_DEBUG) { page.on('console', msg => console.log('browser:', msg.text())); page.on('requestfailed', req => console.log('failed:', req.url(), req.failure())); } });
  context.on('request', request => { if (!request.url().startsWith(`http://127.0.0.1:${server.address().port}`) && !request.url().startsWith('blob:')) remote.push(request.url()); });
  const url = `http://127.0.0.1:${server.address().port}`;

  try {
    // La isla NabyScape (música, enfoque, notas, utilidades) se quitó de la plataforma a petición del dueño: la página de inicio
    // carga como siempre y la isla no aparece (ni su botón «Abrir Hashcod Codespace»). Su módulo sigue en nabyscape/ por si vuelve.
    const page = await context.newPage(); await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#d5CenterEmptyStateMount')?.children.length > 0, { timeout: 30000 });
    await page.waitForTimeout(2500);   // la isla se montaba tras leer la sesión: se le da tiempo de sobra
    assert.equal(await page.locator('.hni-root').count(), 0, 'la isla no se monta');
    assert.equal(await page.getByRole('button', { name: 'Abrir Hashcod Codespace', exact: true }).count(), 0, 'ni su botón');
    assert.equal(await page.getByRole('complementary', { name: 'Isla Hashcod Codespace' }).count(), 0);
    assert.deepEqual(errors, []);
    console.log('NabyScape: la isla ya no aparece en la plataforma y la página de inicio carga sin errores.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
