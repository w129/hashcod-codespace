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
    const launch = page.getByRole('button', { name: 'Hashcod Command', exact: true }); await launch.click();
    const input = page.getByRole('combobox', { name: 'Escribe un comando de Hashcod' }); await input.waitFor();
    const jsEditor = page.locator('#d5JavaScriptHatchCodeInput'), pyEditor = page.locator('#d5PythonHatchCodeInput');
    const submit = async code => { await input.fill(code); await input.press('Control+Enter'); };
    const batch = (py, js) => `st-net (${py};${js})`;
    const py = '\nimport numpy as np\n\ndef red(x):\n    return np.maximum(x, 0)\n';
    const js = '\nconst skills = ["python", "docker"];\nwindow.__stnetExecuted = true;\n';
    assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(), 0, 'sin bloques fijos al abrir');
    await submit(batch(py, js));
    await page.getByText('Bloques de minired preparados', { exact: true }).waitFor();
    assert.equal(await jsEditor.inputValue(), js); assert.equal(await pyEditor.inputValue(), py);
    assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(), 2);
    assert.ok(await page.locator('.hcc-minired-workspace').evaluate(el => el.getBoundingClientRect().height < 150));
    await page.locator('#d5HatchCodeGrid').evaluate(el => el.scrollTop = 0);
    if (process.env.STNET_SCREENSHOT) await page.screenshot({ path: process.env.STNET_SCREENSHOT });
    assert.equal(await page.locator('[data-code-pane="css"]:not([hidden])').count(), 0);
    assert.equal(await page.evaluate(() => window.__stnetExecuted), undefined);
    const py2 = '\ndef red(x):\n    return x * 2\n', js2 = '\nconst newSkills = ["onnx"];\n';
    await submit(batch(py2, js2));
    const dialog = page.getByRole('alertdialog'); await dialog.waitFor();
    assert.equal(await pyEditor.inputValue(), py); assert.equal(await jsEditor.inputValue(), js);
    await page.getByRole('button', { name: 'Conservar borrador', exact: true }).click();
    await page.getByText('Importación cancelada', { exact: true }).waitFor();
    assert.equal(await pyEditor.inputValue(), py); assert.equal(await jsEditor.inputValue(), js);
    // A draft edited while the dialog is open invalidates the entire batch.
    await submit(batch(py2, js2)); await dialog.waitFor();
    await jsEditor.fill('const editedDuringConfirm = true;', { force: true });
    await page.getByRole('button', { name: 'Reemplazar código', exact: true }).click();
    await page.getByText('Un bloque cambió mientras confirmabas. Vuelve a importar el código.', { exact: true }).waitFor();
    assert.equal(await pyEditor.inputValue(), py); assert.equal(await jsEditor.inputValue(), 'const editedDuringConfirm = true;');
    await submit(batch(py2, js2)); await dialog.waitFor();
    await page.getByRole('button', { name: 'Reemplazar código', exact: true }).click();
    await page.waitForFunction(code => document.querySelector('#d5PythonHatchCodeInput')?.value === code, py2);
    assert.equal(await jsEditor.inputValue(), js2);
    // «Cerrar bloques» vuelve a la consola y a las fichas; el código se conserva.
    await page.getByRole('button', { name: 'Cerrar bloques', exact: true }).click();
    assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(), 0);
    await page.getByRole('heading', { name: 'Comandos de tus archivos' }).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-javascript-code:v1')), js2);
    // Mixed HTML/CSS opens in source mode, never as a live preview.
    await page.evaluate(() => { window.__stnetMessages=[]; addEventListener('message', e=>window.__stnetMessages.push(e.data)); });
    const html = '\n<!doctype html><html><body><script>parent.postMessage("stnet-executed", "*")</script></body></html>\n';
    const css = '\nbody { color: rebeccapurple; }\n';
    await submit(`st-net (${html};${css})`);
    await page.locator('#d5HtmlHatchCodeInput').waitFor();
    assert.equal(await page.locator('#d5HtmlHatchCodeInput').inputValue(), html);
    assert.equal(await page.locator('#d5CssHatchCodeInput').inputValue(), css);
    assert.equal(await page.locator('#d5HtmlHatchPreviewFrame').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.__stnetMessages), []);
    await page.getByRole('button', { name: 'Cerrar bloques', exact: true }).click();
    await input.fill('st-net (x = 1\n;\nconst a = 1;)');
    const select = page.getByLabel('Lenguaje del fragmento 1'); await select.waitFor();
    const run = page.getByRole('button', { name: 'Ejecutar', exact: true });
    assert.equal(await run.isDisabled(), true);
    await select.selectOption('javascript'); assert.equal(await run.isDisabled(), true);
    await select.selectOption('python'); assert.equal(await run.isDisabled(), false);
    await input.press('Control+Enter'); await dialog.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await dialog.evaluate(el => el.getBoundingClientRect().width <= innerWidth));
    await page.getByRole('button', { name: 'Conservar borrador', exact: true }).click();
    assert.ok(await page.locator('.hcc-pane').evaluate(el => el.scrollWidth <= el.clientWidth));
    // Enter creates a new line, never an accidental execution.
    await input.fill('st-net ('); await input.press('Enter'); assert.ok((await input.inputValue()).includes('\n'));
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('#d5HatchClose').click(); await page.reload(); await launch.click(); await input.waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-python-code:v1')), py2); assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-javascript-code:v1')), js2);
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcod:hatch-css-code:v1')), css);
    assert.equal(mutations, 0); assert.deepEqual(errors, []);
    console.log('st-net full bundle passed: code routing, active panes/show-all, atomic overwrite/cancel/stale guard, raw source, HTML/CSS preview safety, ambiguity/duplicate choices, reload persistence, no execution/API writes and mobile.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });



