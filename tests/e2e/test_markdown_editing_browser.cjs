const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const firstOwner = '12345678-1234-4234-8234-123456789abc';
let owner = firstOwner, mutations = 0;
async function main() {
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const file = path.join(root, url.pathname);
      if (!file.startsWith(path.join(root, 'components/')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
      response.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      return fs.createReadStream(file).pipe(response);
    }
    if (url.pathname === '/api/markdown-tools') {
      try {
        const chunks = []; for await (const chunk of request) chunks.push(chunk);
        const raw = Buffer.concat(chunks); let input;
        if (request.headers['content-type']?.startsWith('multipart/form-data')) {
          const data = await new Request('http://fixture/', { method: 'POST', headers: request.headers, body: raw }).formData();
          const file = data.get('file'); input = { action: data.get('action'), filename: file.name, data: Buffer.from(await file.arrayBuffer()).toString('base64') };
        } else input = JSON.parse(raw);
        const binary = path.join(root, 'tools/markdown-edit/bin/hashcod-markdown' + (process.platform === 'win32' ? '.exe' : ''));
        const env = { ...process.env, MARKDOWN_TOOLS_ROOT: path.join(root, 'tools/markdown-edit'), MARKDOWN_MDL_BIN: process.env.MARKDOWN_MDL_BIN || path.join(root, '../markdown-native-bin/mdl'), MARKDOWN_PYTHON_BIN: process.env.MARKDOWN_PYTHON_BIN || path.join(root, '../markdown-tools-venv/bin/python'), MARKDOWN_PRESENTERM_BIN: process.env.MARKDOWN_PRESENTERM_BIN || path.join(root, '../markdown-native-bin/presenterm') };
        const result = await new Promise((resolve, reject) => {
          const child = spawn(binary, [], { env }); let output = '', errors = '';
          child.stdout.on('data', chunk => output += chunk); child.stderr.on('data', chunk => errors += chunk);
          child.on('error', reject); child.on('close', () => { try { resolve(JSON.parse(output)); } catch { reject(new Error(errors || output)); } });
          child.stdin.end(JSON.stringify(input));
        });
        response.setHeader('Content-Type', 'application/json'); response.statusCode = result.ok ? 200 : 400; return response.end(JSON.stringify(result));
      } catch (error) { response.statusCode = 500; return response.end(JSON.stringify({ ok: false, error: error.message })); }
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-auth' ? { ok: true, required: true, signedIn: Boolean(owner), userId: owner } : url.pathname === '/api/platform-period' ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } } : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'nonce-MarkdownToolsFixtureNonce123456' 'wasm-unsafe-eval'; style-src 'self' 'nonce-MarkdownToolsFixtureNonce123456'; style-src-attr 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'");
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}"><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script nonce="MarkdownToolsFixtureNonce123456" src="/components/center-empty-state.bundle.js"></script></body></html>`);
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
    await page.getByRole('textbox', { name: 'Título del documento', exact: true }).fill('Herramientas Markdown');
    await editor.fill('Hola mundo'); await editor.evaluate(el => { el.focus(); el.setSelectionRange(5, 10); });
    await page.getByRole('button', { name: 'Negrita', exact: true }).click();
    assert.equal(await editor.inputValue(), 'Hola **mundo**');
    await page.getByRole('button', { name: 'Deshacer', exact: true }).click();
    assert.equal(await editor.inputValue(), 'Hola mundo');
    await page.getByRole('button', { name: 'Rehacer', exact: true }).click();
    assert.equal(await editor.inputValue(), 'Hola **mundo**');
    await editor.fill('#Bad\n');
    await page.getByRole('button', { name: 'Herramientas', exact: true }).click();
    await page.getByRole('button', { name: 'Revisar Markdown', exact: true }).click();
    await page.locator('.hmdt-issues strong').filter({ hasText: 'MD018' }).waitFor();
    await page.locator('.hmdt-issues button').filter({ hasText: 'MD018' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').selectionStart === 0);
    assert.equal(await editor.evaluate(el => el.selectionStart), 0);
    await page.getByRole('button', { name: 'Preparar correcciones', exact: true }).click();
    await page.getByRole('textbox', { name: 'Resultado Markdown', exact: true }).waitFor();
    assert.equal(await editor.inputValue(), '#Bad\n');
    assert.match(await page.getByRole('textbox', { name: 'Resultado Markdown', exact: true }).inputValue(), /# Bad/);
    await page.getByRole('button', { name: 'Aplicar al editor', exact: true }).click();
    assert.match(await editor.inputValue(), /# Bad/);
    await editor.fill('#Otro\n');
    assert.equal(await page.getByRole('button', { name: 'Aplicar al editor', exact: true }).isDisabled(), true);
    await editor.fill('# Primera\n\nUna idea.\n\n---\n\n# Segunda\n\nOtro punto.\n');
    await page.getByRole('button', { name: 'Crear presentación', exact: true }).click();
    await page.locator('iframe[title="Presentación Markdown"]').waitFor();
    const deck = page.frameLocator('iframe[title="Presentación Markdown"]');
    await deck.locator('.container').first().waitFor();
    assert.equal(await deck.locator('.container').count(), 2);
    assert.equal(await page.locator('iframe[title="Presentación Markdown"]').getAttribute('sandbox'), 'allow-scripts');
    await deck.locator('body').click(); await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(100);
    assert.equal(await deck.locator('.container').nth(1).evaluate(el => getComputedStyle(el).display !== 'none'), true, 'Real Rust deck navigation under parent nonce CSP');
    const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Descargar HTML', exact: true }).click(); assert.match((await download).suggestedFilename(), /\.html$/);
    await page.locator('.hmdt-panel input[type=file]').setInputFiles({ name: 'tabla.csv', mimeType: 'text/csv', buffer: Buffer.from('Nombre,Valor\nEmil,42\n') });
    await page.getByRole('button', { name: 'Convertir a Markdown', exact: true }).click();
    await page.getByRole('textbox', { name: 'Resultado Markdown', exact: true }).waitFor();
    assert.match(await page.getByRole('textbox', { name: 'Resultado Markdown', exact: true }).inputValue(), /Emil/);
    await page.getByRole('button', { name: 'Aplicar al editor', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmar', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('Emil'));
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await page.reload(); await open(page); await page.locator('.hmd-document').filter({ hasText: 'tabla' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('Emil'));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.equal(await page.locator('.hmdt-root').evaluate(el => el.getBoundingClientRect().right <= innerWidth), true);
    assert.deepEqual(errors, []);
    console.log('PASS full-bundle editing, undo/redo, actual Ruby lint/fix, stale protection, actual Rust slides/nonce CSP, Python conversion, explicit import, save/reload and mobile.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

