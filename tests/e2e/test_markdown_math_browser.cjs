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
    await page.getByRole('textbox', { name: 'Título del documento', exact: true }).fill('Matemáticas verificadas');
    await editor.fill('Fórmula inline $x^2 + y^2 = z^2$.\n');
    await page.locator('.hmd-preview [data-math-formula="true"]').waitFor();
    await page.getByRole('button', { name: /Fórmulas y símbolos/ }).click();
    const latex = page.getByRole('textbox', { name: 'Fórmula LaTeX', exact: true });
    const fraction = '\\frac{1}{2}+\\sqrt{9}';
    await latex.fill(fraction);
    await page.locator('.hmdm-preview .katex').waitFor();
    await page.waitForFunction(() => Array.from(document.fonts).some(face => face.family.replaceAll('"', '') === 'KaTeX_Main' && face.status === 'loaded'));
    const exported = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Exportar MathML', exact: true }).click();
    const download = await exported;
    assert.equal(download.suggestedFilename(), 'formula.mathml');
    const xml = fs.readFileSync(await download.path(), 'utf8');
    assert(xml.includes('encoding="LaTeX"'));
    await page.getByRole('button', { name: 'Insertar fórmula', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('$$'));
    assert((await editor.inputValue()).includes(fraction));
    assert.equal(await page.locator('.hmd-preview [data-math-formula="true"]').count(), 2);
    await latex.fill('x+1');
    await page.getByText('Importar MathML de MathType/WIRIS', { exact: true }).click();
    await page.getByRole('textbox', { name: 'MathML para importar', exact: true }).fill(xml);
    await page.getByRole('button', { name: 'Importar MathML', exact: true }).click();
    assert.equal(await latex.inputValue(), fraction);
    await page.getByRole('textbox', { name: 'MathML para importar', exact: true }).fill('<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mi>x</mi><annotation encoding="LaTeX">x%' + 'a'.repeat(5000) + '</annotation></semantics></math>');
    await page.getByRole('button', { name: 'Importar MathML', exact: true }).click();
    await page.getByRole('alert').filter({ hasText: '4096' }).waitFor();
    assert.equal(await latex.inputValue(), fraction, 'oversized import preserves current formula');
    assert.equal(await page.getByText('Fórmula MathML importada. Revisa su vista previa.', { exact: true }).count(), 0);
    await page.getByRole('button', { name: '2000 símbolos', exact: true }).click();
    assert((await page.locator('.hmdm-note').filter({ hasText: 'caracteres únicos' }).textContent()).includes('2000'));
    await page.getByRole('button', { name: 'Símbolos siguientes', exact: true }).click();
    assert((await page.locator('.hmdm-pages').textContent()).includes('Página 2 de 25'));
    const symbolSearch = page.getByRole('searchbox', { name: 'Buscar símbolo matemático', exact: true });
    await symbolSearch.fill('U+2211');
    assert.equal(await page.locator('.hmdm-symbols button').count(), 1);
    await page.locator('.hmdm-symbols button').click();
    assert((await editor.inputValue()).includes('∑'));
    await page.waitForFunction(() => Array.from(document.fonts).some(face => face.family.replaceAll('"', '') === 'HashcodMathSymbols' && face.status === 'loaded'));
    await page.getByRole('button', { name: 'Calcular', exact: true }).click();
    const expression = page.getByRole('textbox', { name: 'Expresión para calcular', exact: true });
    await expression.fill('SUM([1,2,3], SQRT(16))');
    await page.getByRole('button', { name: 'Calcular expresión', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('output[aria-label="Resultado del cálculo"]')?.textContent === '10');
    assert.equal(await page.locator('output[aria-label="Resultado del cálculo"]').textContent(), '10');
    await expression.fill('2+2');
    assert(await page.getByRole('button', { name: 'Insertar resultado', exact: true }).isDisabled(), 'changed expression cannot insert stale result');
    await page.getByRole('button', { name: 'Calcular expresión', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('output[aria-label="Resultado del cálculo"]')?.textContent === '4');
    await page.getByRole('button', { name: 'Insertar resultado', exact: true }).click();
    assert((await editor.inputValue()).includes('∑4'));
    await expression.fill('constructor("return window.mathXss=1")()');
    await page.getByRole('button', { name: 'Calcular expresión', exact: true }).click();
    await page.getByRole('alert').waitFor();
    assert.equal(await page.evaluate(() => window.mathXss), undefined);
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await page.getByText('Documento guardado en este navegador.', { exact: true }).waitFor();
    await page.reload(); await open(page);
    await page.locator('.hmd-document').filter({ hasText: 'Matemáticas verificadas' }).click();
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="Contenido Markdown"]').value.includes('∑4'));
    assert.equal(await page.locator('.hmd-preview [data-math-formula="true"]').count(), 2);
    await page.setViewportSize({ width: 390, height: 844 });
    await editor.scrollIntoViewIfNeeded();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'mobile no horizontal overflow');
    if (process.env.MARKDOWN_SCREENSHOTS) { fs.mkdirSync(process.env.MARKDOWN_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: path.join(process.env.MARKDOWN_SCREENSHOTS, 'markdown-math-mobile.png') }); }
    assert.deepEqual(errors, []); assert.deepEqual(remote, []); assert.equal(mutations, 0);
    console.log('PASS: inline/block math, real local KaTeX/STIX fonts, insertion, MathML roundtrip, rejected oversized import, 2000-symbol search/pages, Formula.js calculation/stale-result protection, local persistence, XSS and mobile');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
