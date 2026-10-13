// Dynamo/Strix tool windows, now compiled from platform-src (TypeScript): behaviour + XSS escaping + page wiring.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const bundle = fs.readFileSync(path.join(root, 'components/platform-tools.js'), 'utf8');

for (const page of ['index.php', 'index.html', '404.html']) {
  const html = fs.readFileSync(path.join(root, page), 'utf8');
  assert(/<script defer src="components\/platform-tools\.js\?v=[\w-]+"><\/script>/.test(html), page + ' must load platform-tools.js');
  assert(!html.includes('window.openDynamoToolWindow = function') && !html.includes('window.openStrixToolWindow = function'), page + ' must not keep the inline copy');
}

const fixture = `<!doctype html><html><body>
<button id="slot-2-1"></button><button id="slot-2-2"></button>
<div id="dynamoToolOverlay" style="display:none"></div>
<input id="dynApiKeyInput"><select id="dynModelSelect"><option>m1</option></select><textarea id="dynPromptInput"></textarea>
<pre id="dynStreamOutput"></pre><div id="dynMarkdownOutput" style="display:none"><pre id="dynRawMarkdownText"></pre></div>
<button id="dynTabStreamBtn"></button><button id="dynTabMdBtn"></button>
<div id="strixToolOverlay" style="display:none"></div><input id="strixTargetIp"><select id="strixScanProfile"><option>quick</option></select>
<pre id="strixAgentLog"></pre><span id="strixScanTimestamp"></span></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.route('http://platform.test/', (route) => route.fulfill({ contentType: 'text/html', body: fixture }));
  await page.goto('http://platform.test/');
  await page.evaluate(() => { window.__alerts = []; window.alert = (m) => window.__alerts.push(m); window.xssHit = false; });
  await page.addScriptTag({ content: bundle });

  // Overlay open/close, button bound at load.
  await page.click('#slot-2-1');
  assert.strictEqual(await page.$eval('#dynamoToolOverlay', (e) => getComputedStyle(e).display), 'flex');
  assert.strictEqual(await page.$eval('#dynamoToolOverlay', (e) => e.getAttribute('aria-hidden')), 'false');
  await page.evaluate(() => window.closeDynamoToolWindow());
  assert.strictEqual(await page.$eval('#dynamoToolOverlay', (e) => getComputedStyle(e).display), 'none');
  await page.click('#slot-2-2');
  assert.strictEqual(await page.$eval('#strixToolOverlay', (e) => getComputedStyle(e).display), 'flex');

  // Tabs.
  await page.evaluate(() => window.switchDynamoTab('markdown'));
  assert.strictEqual(await page.$eval('#dynMarkdownOutput', (e) => e.style.display), 'block');
  assert.strictEqual(await page.$eval('#dynTabMdBtn', (e) => e.style.background.includes('rgb(118, 185, 0)') || e.style.background === '#76B900'), true);

  // Dynamo: missing key stops before any request.
  let requests = 0;
  await page.route('**/api/route_prompt', async (route) => { requests++; await route.fulfill({ json: { status: 'ok', content: '<img src=x onerror="window.xssHit=true">', auth_key_masked: '****1234', latency_ms: 5, throughput_tok_s: 9, tokens_generated: 3, kv_cache_hit: true, markdown: '# md' } }); });
  await page.evaluate(() => window.runDynamoInference());
  assert.strictEqual(requests, 0, 'no request without API key');
  assert((await page.$eval('#dynStreamOutput', (e) => e.textContent)).includes('Error de Autenticación'));

  // Dynamo: success path escapes server content, keeps markdown, copy asks to run first when empty.
  await page.fill('#dynApiKeyInput', 'sk-test-abcd');
  await page.evaluate(() => window.runDynamoInference());
  assert.strictEqual(requests, 1);
  const out = await page.$eval('#dynStreamOutput', (e) => e.textContent);
  assert(out.includes('CACHE HIT') && out.includes('<img src=x onerror="window.xssHit=true">'), 'server text shown literally');
  assert.strictEqual(await page.$$eval('#dynStreamOutput img', (n) => n.length), 0, 'no element injected');
  assert.strictEqual(await page.evaluate(() => window.xssHit), false);
  assert.strictEqual(await page.$eval('#dynRawMarkdownText', (e) => e.textContent), '# md');

  // Dynamo: error response escapes too.
  await page.unroute('**/api/route_prompt');
  await page.route('**/api/route_prompt', (route) => route.fulfill({ status: 400, json: { status: 'error', error: '<b id=inj>bad</b>', message: '<i>m</i>' } }));
  await page.evaluate(() => window.runDynamoInference());
  assert.strictEqual(await page.$$eval('#dynStreamOutput b, #dynStreamOutput i', (n) => n.length), 0);

  // Strix: ip input and server fields escaped.
  await page.route('**/api/strix/scan', (route) => route.fulfill({ json: { status: 'success', markdown_report: 'R', target: '<u>t</u>', security_score: 80, risk_level: 'low', open_ports: [{ port: 22, service: '<s>ssh</s>' }], findings: [1, 2] } }));
  await page.fill('#strixTargetIp', '<img src=x onerror="window.xssHit=true">');
  await page.evaluate(() => window.runStrixScan());
  await page.waitForFunction(() => document.getElementById('strixAgentLog').textContent.includes('STRIX COMPLETE'));
  assert.strictEqual(await page.$$eval('#strixAgentLog img, #strixAgentLog u, #strixAgentLog s', (n) => n.length), 0);
  assert.strictEqual(await page.evaluate(() => window.xssHit), false);
  assert((await page.$eval('#strixAgentLog', (e) => e.textContent)).includes('• Hallazgos Detectados: 2 reglas'));
  assert((await page.$eval('#strixScanTimestamp', (e) => e.textContent)).startsWith('Última auditoría'));
  await page.evaluate(() => window.copyStrixReport()); // clipboard unavailable in headless: must not throw

  assert.deepStrictEqual(errors, []);
  await browser.close();
  console.log('Herramientas Dynamo/Strix (TypeScript): apertura, pestañas, validación de clave, escape XSS y cableado de página OK');
})().catch((e) => { console.error(e); process.exit(1); });
