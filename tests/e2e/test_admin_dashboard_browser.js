// Administrator dashboard through the real PHP router: closed without the admin ticket, open with it (key entry with throw-away ML-DSA-87 test keys),
// and the ngx-admin-style layout built with Animate UI components works on desktop and phone.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.join(__dirname, '../..');
const tool = path.join(root, 'scripts/mldsa87_access.py');
const owner = JSON.parse(execFileSync('python3', [tool, 'keygen-json']).toString());
const sign = message => JSON.parse(execFileSync('python3', [tool, 'sign-json'], { input: JSON.stringify({ secret_key_b64: owner.secret_key_b64, message }) }).toString()).signature_b64;
const port = 18900 + Math.floor(Math.random() * 90);
const env = { ...process.env, HASHCOD_ADMIN_PUBKEY_B64: owner.public_key_b64, L8_AUTH_PEPPER: 'p'.repeat(40), RENDER: 'true' };
const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env, stdio: 'ignore' });
const shots = process.env.HASHCOD_AUTH_SHOTS;
const ip = '38.196.115.4';

const call = (method, route, body, headers) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: { ...headers, ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
    let text = ''; res.on('data', c => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, cookies: (res.headers['set-cookie'] || []).map(c => c.split(';')[0]), text }));
  });
  req.on('error', reject); if (data) req.write(data); req.end();
});
const net = { Host: 'hashcodcodespace.dev', Origin: 'https://hashcodcodespace.dev', 'X-L8-Render-CF-IP': ip, 'Content-Type': 'application/json' };

(async () => {
  for (let i = 0; i < 50; i++) { try { await call('GET', '/api/admin-device/status', undefined, net); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const closed = await call('GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': ip });
  assert.equal(closed.status, 302, 'without the admin ticket the dashboard redirects'); assert.equal(closed.headers.location, '/');
  const outside = await call('GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': '192.0.2.9' });
  assert.equal(outside.status, 302, 'outside the authorized network it redirects too');

  const c = JSON.parse((await call('POST', '/api/admin-device/key-challenge', {}, net)).text);
  const entered = await call('POST', '/api/admin-device/key', { token: c.token, signature: sign(c.message) }, net);
  assert.equal(entered.status, 200, 'the key entry opens the admin session');
  const cookie = entered.cookies.join('; ');
  const open = await call('GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': ip, Cookie: cookie });
  assert.equal(open.status, 200, 'with the ticket the dashboard is served');
  assert.match(open.headers['content-security-policy'] || '', /script-src 'self'/, 'strict CSP on the page');
  assert.match(open.headers['cache-control'] || '', /no-store/);

  const browser = await chromium.launch({ headless: true });
  const problems = [];
  for (const [label, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]]) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    page.on('console', m => { if (m.type() === 'error') problems.push(label + ': ' + m.text()); });
    page.on('pageerror', e => problems.push(label + ' pageerror: ' + e.message));
    // Chromium refuses __Host- cookies on plain http, so the page document is fetched server-side WITH the admin ticket and handed to the browser unchanged
    // (same headers, including the strict CSP); the scripts and styles it loads are public static files.
    await page.route('**/hashcod-admin', async route => {
      const r = await call('GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': ip, Cookie: cookie });
      await route.fulfill({ status: r.status, headers: { 'content-type': r.headers['content-type'], 'content-security-policy': r.headers['content-security-policy'], 'cache-control': r.headers['cache-control'] }, body: r.text });
    });
    await page.goto(`http://127.0.0.1:${port}/hashcod-admin`);
    await page.locator('.hadm-app').waitFor({ timeout: 20000 });
    for (const title of ['Ingresos', 'Solicitudes', 'Tráfico', 'Pedidos por país']) assert(await page.getByRole('heading', { name: title }).count() >= 1, label + ': card ' + title);
    assert.equal(await page.locator('.hadm-preview').count(), 1, 'the example-data notice is present');
    const overflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    assert(overflow[0] <= overflow[1], label + ': no horizontal scroll ' + overflow);

    // chart: legend checkboxes (Animate UI Checkbox) toggle series, tabs and period switch the data
    const lines = () => page.locator('.hadm-chart-plot svg path[stroke]').count();
    assert.equal(await lines(), 3, 'three series drawn');
    await page.getByRole('checkbox', { name: 'Canceladas' }).click();
    assert.equal(await lines(), 2, 'unchecking a series removes its line');
    await page.locator('select[aria-label="Periodo de la gráfica"]').selectOption('year');
    assert.equal(await page.locator('.hadm-chart-x span').first().textContent(), 'Ene', 'period switches the axis');
    await page.getByRole('tab', { name: 'Ingresos' }).click();
    assert.equal(await page.getByRole('tab', { name: 'Ingresos' }).getAttribute('aria-selected'), 'true');
    await page.locator('select[aria-label="Periodo del tráfico"]').selectOption('month');
    assert.equal(await page.locator('.hadm-rows li').first().locator('.hadm-row-name').textContent(), 'S1', 'traffic list follows the period');
    assert.equal(await page.locator('[data-slot="progress"]').count() >= 8, true, 'Animate UI progress bars rendered');

    if (width < 992) {
      assert.equal(await page.locator('.hadm-sidebar').evaluate(n => n.getBoundingClientRect().right <= 1), true, 'the sidebar is hidden on phones');
      await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      await page.getByRole('button', { name: /Usuarios/ }).waitFor({ state: 'visible' });
    }
    await page.getByRole('button', { name: /Usuarios/ }).click();
    await page.getByText('Cuentas').waitFor({ state: 'visible' });
    await page.waitForTimeout(600);
    if (shots) await page.screenshot({ path: path.join(shots, `admin-${label}.png`), fullPage: label === 'desktop' });
    await ctx.close();
  }
  assert.deepEqual(problems, [], 'no console errors (CSP, runtime): ' + problems.join(' | '));
  await browser.close();
  console.log('OK admin dashboard');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { server.kill(); fs.rmSync(path.join(root, 'data_storage/security/admin-key-nonces'), { recursive: true, force: true }); });
