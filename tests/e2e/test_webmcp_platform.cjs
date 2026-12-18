// Full shared React entry + actual browser bridge + the visual MCP adapter, with local API fixtures only.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');

async function main() {
  const { HashcodBrowser } = await import(pathToFileURL(path.join(root, 'mcp/hashcod-agent/dist/browser.js')));
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  let periodCalls = 0;
  let consentPosts = 0;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) {
      const name = path.basename(url.pathname);
      if (!['hashcod-webmcp.js', 'center-empty-state.bundle.js', 'center-empty-state.bundle.css'].includes(name)) { response.writeHead(404).end(); return; }
      response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'application/javascript');
      response.end(fs.readFileSync(name === 'center-empty-state.bundle.js' ? path.join(root, 'center-empty-state-build/dist/center-empty-state.iife.js') : path.join(root, 'components', name))); return;
    }
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/policy-consent' && request.method === 'POST') consentPosts++;
      response.setHeader('Content-Type', 'application/json');
      if (url.pathname === '/api/platform-period') periodCalls++;
      response.end(JSON.stringify(url.pathname === '/api/platform-period'
        ? { ok: true, state: 'active', days: 1, expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt }, secretInternal: 'DO-NOT-EXPOSE' }
        : url.pathname === '/api/platform-auth'
          ? { ok: true, signedIn: true, required: true, email: 'private@example.test', privateKey: 'DO-NOT-EXPOSE' }
          : { ok: true, files: [], requests: [], user: null })); return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hashcod fixture</title><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head>
      <body data-hashcod-entry-intro="1" ${url.searchParams.get('policy') === '0' ? '' : 'data-hashcod-policy-consent="1"'} data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-days="1" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}">
      <div id="d5CenterEmptyStateMount"></div><footer id="d5PreviewPolicyFooter"><div id="d5PolicyConsentMount"></div></footer><script src="/components/hashcod-webmcp.js" defer></script><script src="/components/center-empty-state.bundle.js" defer></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-platform-mcp-'));
  const driver = new HashcodBrowser({ ...process.env, HASHCOD_PLATFORM_ORIGIN: origin, HASHCOD_MCP_HEADLESS: '1', HASHCOD_BROWSER_PROFILE: profile });
  const call = (name, args = {}) => driver.execute(name, args);
  try {
    const connected = await driver.connect();
    assert.equal(connected.connected, true);
    assert.equal(connected.tools.length, 11);
    const page = driver.page; // Test-only inspection; never exported as a model tool.
    const failures = []; page.on('pageerror', error => failures.push(error.message));
    await page.locator('#d5AnalysisLibraryTrigger').waitFor();
    const status = await call('hashcod_backend_status');
    assert.equal(status.session.signedIn, true);
    assert.equal(status.period.subscription.tier, 'pro');
    assert.ok(!JSON.stringify(status).includes('DO-NOT-EXPOSE'));
    assert.ok(!JSON.stringify(status).includes('private@example.test'));
    assert.ok(periodCalls > 0);
    assert.equal((await call('hashcod_open_tool', { tool: 'analysis' })).ok, true);
    await page.getByRole('button', { name: 'Crear primera ficha' }).waitFor();
    async function ref(label) {
      const view = await call('hashcod_get_view');
      assert.equal(view.ok, true);
      const node = view.controls.find(item => item.label === label && !item.disabled);
      assert.ok(node, `Missing actionable reference: ${label}; available: ${view.controls.map(item => item.label).join(', ')}`);
      return node.ref;
    }
    assert.equal((await call('hashcod_click', { ref: await ref('Crear') })).ok, true);
    await page.getByLabel('Nombre del análisis').waitFor();
    const view = await call('hashcod_get_view');
    const title = view.controls.find(item => item.label.startsWith('Nombre del análisis'));
    const summary = view.controls.find(item => item.label.startsWith('De qué trata'));
    assert.ok(title && summary);
    assert.equal((await call('hashcod_fill', { ref: title.ref, value: 'Ficha creada por WebMCP' })).ok, true);
    assert.equal((await call('hashcod_fill', { ref: summary.ref, value: 'El agente usa la interfaz real y conserva los controles de la plataforma.' })).ok, true);
    assert.equal(await page.getByLabel('Nombre del análisis').inputValue(), 'Ficha creada por WebMCP', 'React receives the input event');
    assert.equal((await call('hashcod_click', { ref: await ref('Post') })).ok, true);
    await page.getByRole('button', { name: 'Publicado', exact: true }).waitFor();
    const output = await call('hashcod_get_view');
    assert.ok(output.text.includes('Tu ficha ya está en la biblioteca'));
    assert.equal((await driver.screenshot()).subarray(1, 4).toString(), 'PNG');
    // A real person can pause even while a Radix modal owns focus. Agents cannot target the control panel.
    assert.ok(!output.controls.some(item => /Pausar acceso|Reanudar acceso|Conexión y control de IA/.test(item.label)));
    await page.keyboard.press('Control+Alt+p');
    assert.equal((await call('hashcod_get_view')).error, 'paused');
    await assert.rejects(driver.screenshot());
    await page.keyboard.press('Control+Alt+p');
    assert.equal((await call('hashcod_get_view')).ok, true);
    await page.locator('.hwm-status summary').click();
    await page.locator('.hwm-status button').click();
    assert.equal((await call('hashcod_get_view')).error, 'paused', 'manual pointer stop works above an open modal');
    await page.locator('.hwm-status button').click();
    assert.equal((await call('hashcod_get_view')).ok, true);
    // The initial policy lock must keep the manual stop available without accepting policy or unlocking tools.
    await page.goto(origin + '/?policy=0');
    await page.waitForFunction(() => document.body.classList.contains('hpc-locked') && document.getElementById('d5CenterEmptyStateMount').inert);
    assert.equal(await page.locator('.hwm-status').evaluate(node => node.inert), false);
    await page.locator('.hwm-status summary').click();
    await page.locator('.hwm-status button').click();
    assert.equal((await call('hashcod_get_view')).error, 'paused');
    await assert.rejects(driver.screenshot());
    await page.locator('.hwm-status button').click();
    assert.equal((await call('hashcod_open_tool', { tool: 'analysis' })).ok, false, 'Policy lock still blocks workspace actions');
    assert.equal(await page.locator('#d5CenterEmptyStateMount').evaluate(node => node.inert), true);
    assert.equal(await page.locator('body').getAttribute('data-hashcod-policy-consent'), null);
    assert.equal(consentPosts, 0, 'Connection controls never accept the policy');
    assert.deepEqual(failures, []);
    console.log('PASS: actual Hashcod entry, visual adapter, bridge, React form creation, safe backend data, screenshot, manual pause inside a modal and before consent, policy lock preserved.');
  } finally {
    await driver.close();
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

