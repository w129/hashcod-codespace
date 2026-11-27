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
    const page = await context.newPage();
    await page.goto(url);
    const launch = page.getByRole('button', { name: 'Hashcod Command', exact: true });
    await launch.click();
    const input = page.getByRole('combobox', { name: 'Escribe un comando de Hashcod' });
    await input.waitFor();
    // Sin bloques fijos: al abrir solo están la consola y las fichas de archivo; un bloque se abre al recibir código.
    assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(), 0);
    await page.getByRole('heading', { name: 'Comandos de tus archivos' }).waitFor();
    const importCode = async code => { await input.fill(`con.dat {${code}}`); await input.press('Control+Enter'); };
    const js = '\nconst exact = "brace } {";\nwindow.__condatExecuted = true;\n';
    await importCode(js);
    await page.waitForFunction(code => document.querySelector('#d5JavaScriptHatchCodeInput').value === code, js);
    assert.equal(await page.locator('[data-code-pane="tsx"]:not([hidden])').count(), 0, 'solo se abre el bloque que recibió el código');
    assert.equal(await page.evaluate(() => window.__condatExecuted), undefined);
    const replacement = 'const replacement = true;';
    await importCode(replacement);
    const dialog = page.getByRole('alertdialog'); await dialog.waitFor();
    assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(), js);
    await page.getByRole('button', { name: 'Conservar borrador', exact: true }).click();
    await page.getByText('Importación cancelada', { exact: true }).waitFor();
    assert.equal(await page.locator('#d5JavaScriptHatchCodeInput').inputValue(), js);
    await importCode(replacement); await dialog.waitFor();
    await page.getByRole('button', { name: 'Reemplazar código', exact: true }).click();
    await page.waitForFunction(code => document.querySelector('#d5JavaScriptHatchCodeInput').value === code, replacement);
    const html = '<!doctype html><html><body><script>parent.postMessage("condat-executed", "*")</script></body></html>';
    await page.evaluate(() => { window.__importMessages = []; addEventListener('message', e => window.__importMessages.push(e.data)); });
    await importCode(html);
    await page.locator('#d5HtmlHatchCodeInput').waitFor();
    assert.equal(await page.locator('#d5HtmlHatchCodeInput').inputValue(), html);
    assert.equal(await page.locator('#d5HtmlHatchPreviewFrame').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.__importMessages), []);
    await page.locator('#d5HtmlHatchPreview').click();
    await page.locator('#d5HtmlHatchPreviewFrame').waitFor();
    const css = 'body { color: rebeccapurple; }'; await importCode(css);
    await page.waitForFunction(code => document.querySelector('#d5CssHatchCodeInput')?.value === code, css);
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-html-code:v1')), html);
    const cases = [
      ['#d5PythonHatchCodeInput', '\ndef greet(name):\n    return "Hola " + name\n'],
      ['#d5JavaHatchCodeInput', 'public class Main { public static void main(String[] args) { System.out.println("Hola"); } }'],
      ['#d5HatchCodeInput', 'interface Person { name: string; }'],
    ];
    for (const [selector, code] of cases) {
      await importCode(code);
      await page.waitForFunction(({selector,code}) => document.querySelector(selector)?.value === code, {selector,code});
    }
    await input.fill('con.dat {x = 1}');
    const select = page.getByLabel('Elige el bloque de destino'); await select.waitFor();
    assert.equal(await page.getByRole('button', { name: 'Ejecutar', exact: true }).isDisabled(), true);
    await select.selectOption('python'); await input.press('Control+Enter'); await dialog.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await dialog.evaluate(el => el.getBoundingClientRect().width <= innerWidth));
    await page.getByRole('button', { name: 'Conservar borrador', exact: true }).click();
    assert.ok(await page.locator('.hcc-pane').evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#d5HatchClose').click(); await launch.click(); await input.waitFor();
    assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(), 0, 'al reabrir vuelven la consola y las fichas');
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-javascript-code:v1')), replacement);
    await page.reload(); await launch.click(); await input.waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-javascript-code:v1')), replacement);
    assert.equal(mutations, 0); assert.deepEqual(errors, []);
    console.log('con.dat whole-bundle integration passed: six real editors, exact source, overwrite cancel/confirm, preview reset for HTML/CSS, ambiguity, persistence/reload, no execution/API writes, mobile.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });


