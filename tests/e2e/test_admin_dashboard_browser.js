// Administrator dashboard with REAL registration statistics, through the real PHP router and a stub of the Supabase GoTrue admin API:
// closed without the admin ticket, only aggregates in the API, the page shows the real numbers, and an unreachable service shows an error (never invented figures).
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
const shots = process.env.HASHCOD_AUTH_SHOTS;
const SECRET = 'cookie-secret-' + 'c'.repeat(40);
// the platform's API gate asks for the accepted Use and Privacy Policy (the administrator accepted it on the account screen before getting here)
const consent = execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify({ kind: 'policy-consent-v1', host: 'hashcodcodespace.dev', version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) })], { cwd: path.join(__dirname, '../..'), encoding: 'utf8', env: { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: SECRET } }).trim();
const consentCookie = 'hashcod_policy_consent_v1=' + consent;
const ip = '38.196.115.4', SERVICE_KEY = 'svc-test-key-' + 'k'.repeat(20);

// 450 accounts: 6 today, 40 in the last 7 days (6 of them today), 120 in the last 30, the rest older; 300 e-mail and 150 GitHub; some confirmed/active/banned
const now = Date.now(), DAY = 86400000;
const users = Array.from({ length: 450 }, (_, i) => {
  const ageDays = i < 6 ? 0.1 : i < 40 ? 1 + (i % 6) : i < 120 ? 8 + (i % 20) : 40 + (i % 300);
  return { id: `uid-${i}`, email: `person${i}@example.com`, created_at: new Date(now - ageDays * DAY).toISOString(), email_confirmed_at: i % 5 === 0 ? null : new Date(now - ageDays * DAY).toISOString(),
    last_sign_in_at: i % 3 === 0 ? new Date(now - (i % 40) * DAY).toISOString() : null, banned_until: i === 7 ? new Date(now + 30 * DAY).toISOString() : null, app_metadata: { provider: i % 3 === 0 ? 'github' : 'email' } };
});
const expected = {
  total: users.length, d7: users.filter(u => now - Date.parse(u.created_at) < 7 * DAY).length, d30: users.filter(u => now - Date.parse(u.created_at) < 30 * DAY).length,
  github: users.filter(u => u.app_metadata.provider === 'github').length, confirmed: users.filter(u => u.email_confirmed_at).length,
};
const stub = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/auth/v1/admin/users' || req.headers.apikey !== SERVICE_KEY || req.headers.authorization !== 'Bearer ' + SERVICE_KEY) { res.writeHead(401); return res.end('{}'); }
  const page = Number(url.searchParams.get('page')), per = Number(url.searchParams.get('per_page'));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ users: users.slice((page - 1) * per, page * per), aud: 'authenticated' }));
});

const call = (port, method, route, body, headers) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path: route, method, headers: { ...headers, ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
    let text = ''; res.on('data', c => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, cookies: (res.headers['set-cookie'] || []).map(c => c.split(';')[0]), text }));
  });
  req.on('error', reject); if (data) req.write(data); req.end();
});
const net = { Host: 'hashcodcodespace.dev', Origin: 'https://hashcodcodespace.dev', 'X-L8-Render-CF-IP': ip, 'Content-Type': 'application/json' };
const same = { Host: 'hashcodcodespace.dev', 'Sec-Fetch-Site': 'same-origin', 'X-L8-Render-CF-IP': ip };

function startPhp(port, extra) {
  const env = { ...process.env, HASHCOD_ADMIN_PUBKEY_B64: owner.public_key_b64, L8_AUTH_PEPPER: 'p'.repeat(40), RENDER: 'true', L8_ACCESS_GATE_COOKIE_SECRET: SECRET, ...extra };
  delete env.SUPABASE_URL; delete env.SUPABASE_SECRET_KEY;
  return spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env, stdio: 'ignore' });
}
async function enter(port) {
  for (let i = 0; i < 50; i++) { try { await call(port, 'GET', '/api/admin-device/status', undefined, net); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const c = JSON.parse((await call(port, 'POST', '/api/admin-device/key-challenge', {}, net)).text);
  const r = await call(port, 'POST', '/api/admin-device/key', { token: c.token, signature: sign(c.message) }, net);
  assert.equal(r.status, 200, 'the key entry opens the admin session');
  return r.cookies.join('; ');
}

(async () => {
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const stubPort = stub.address().port, port = 18900 + Math.floor(Math.random() * 40), downPort = port + 50;
  const live = startPhp(port, { HASHCOD_AUTH_SUPABASE_URL: `http://127.0.0.1:${stubPort}`, HASHCOD_AUTH_SUPABASE_SERVICE_KEY: SERVICE_KEY });
  const down = startPhp(downPort, { HASHCOD_AUTH_SUPABASE_URL: 'http://127.0.0.1:9', HASHCOD_AUTH_SUPABASE_SERVICE_KEY: SERVICE_KEY });
  try {
    const cookie = await enter(port), downCookie = await enter(downPort);

    // closed doors
    assert.equal((await call(port, 'GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': ip })).status, 302, 'the page redirects without the ticket');
    assert.equal((await call(port, 'GET', '/api/admin/user-stats', undefined, same)).status, 403, 'the statistics API is closed without the ticket');
    assert.equal((await call(port, 'GET', '/api/admin/user-stats', undefined, { ...same, 'X-L8-Render-CF-IP': '192.0.2.9', Cookie: cookie + '; ' + consentCookie })).status, 403, 'and outside the authorized network');

    // the real numbers, aggregates only
    const api = await call(port, 'GET', '/api/admin/user-stats', undefined, { ...same, Cookie: cookie + '; ' + consentCookie });
    assert.equal(api.status, 200, 'stats API status: ' + api.text.slice(0, 200));
    const stats = JSON.parse(api.text);
    assert.equal(stats.total, expected.total, 'total registered accounts read through every page of the admin API');
    assert.equal(stats.new.d7, expected.d7); assert.equal(stats.new.d30, expected.d30);
    assert.equal(stats.providers.github, expected.github); assert.equal(stats.confirmed, expected.confirmed);
    assert.equal(stats.banned, 1);
    assert(!api.text.includes('@example.com') && !api.text.includes('uid-'), 'no e-mail or id in the response');
    assert.match(api.headers['cache-control'] || '', /no-store/);

    const browser = await chromium.launch({ headless: true });
    const problems = [];
    for (const [label, width, height, upstream, upstreamCookie] of [['desktop', 1440, 900, port, cookie], ['phone', 390, 844, port, cookie], ['down', 1280, 800, downPort, downCookie]]) {
      const ctx = await browser.newContext({ viewport: { width, height } });
      const page = await ctx.newPage();
      page.on('console', m => { if (m.type() === 'error' && !(label === 'down' && /503/.test(m.text()))) problems.push(label + ': ' + m.text()); });
      page.on('pageerror', e => problems.push(label + ' pageerror: ' + e.message));
      // Chromium refuses __Host- cookies on plain http: the document and the stats call are forwarded server-side WITH the admin ticket, headers (CSP) intact
      await page.route('**/hashcod-admin', async route => {
        const r = await call(upstream, 'GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': ip, Cookie: upstreamCookie });
        await route.fulfill({ status: r.status, headers: { 'content-type': r.headers['content-type'], 'content-security-policy': r.headers['content-security-policy'], 'cache-control': r.headers['cache-control'] }, body: r.text });
      });
      await page.route('**/api/admin/user-stats', async route => {
        const r = await call(upstream, 'GET', '/api/admin/user-stats', undefined, { ...same, Cookie: upstreamCookie + '; ' + consentCookie });
        await route.fulfill({ status: r.status, headers: { 'content-type': 'application/json' }, body: r.text });
      });
      await page.goto(`http://127.0.0.1:${port}/hashcod-admin`);
      await page.locator('.hadm-app').waitFor({ timeout: 20000 });

      if (label === 'down') {
        await page.getByText('No se pudieron leer las cuentas').waitFor({ timeout: 15000 });
        assert.equal(await page.getByRole('button', { name: 'Reintentar' }).count(), 1, 'an unreachable service shows an error and a retry button');
        assert.equal(await page.locator('.hadm-stat').count(), 0, 'and no figures at all');
        await ctx.close(); continue;
      }
      await page.getByRole('heading', { name: 'Usuarios registrados' }).waitFor({ timeout: 15000 });
      const totalText = await page.locator('.hadm-stat').first().locator('.hadm-stat-value').textContent();
      assert.equal(totalText, new Intl.NumberFormat('es').format(expected.total), label + ': the card shows the real total (' + totalText + ')');
      assert.match(await page.locator('.hadm-preview').textContent(), /Datos reales/, 'the header says the data is real');
      for (const title of ['Nuevos en 30 días', 'Registros por día', 'Cuentas por método de acceso']) assert(await page.getByRole('heading', { name: title }).count() >= 1, label + ': card ' + title);
      assert.equal(await page.getByText('ejemplo').count(), 0, 'no sample-data wording is left');
      const overflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(overflow[0] <= overflow[1], label + ': no horizontal scroll ' + overflow);

      // chart: tabs and period switch over the real series
      const labelsAt = async () => page.locator('.hadm-chart-x span').allTextContents();
      const l30 = await labelsAt();
      await page.locator('select[aria-label="Periodo de la gráfica"]').selectOption('7');
      assert.notDeepEqual(await labelsAt(), l30, 'the period changes the axis');
      await page.getByRole('tab', { name: 'Total acumulado' }).click();
      assert.equal(await page.getByRole('tab', { name: 'Total acumulado' }).getAttribute('aria-selected'), 'true');
      const summary = await page.locator('.hadm-summary b').allTextContents();
      assert.equal(summary.at(-1), new Intl.NumberFormat('es').format(expected.total), 'the summary ends with the real total');
      assert((await page.locator('[data-slot="progress"]').count()) >= 6, 'Animate UI progress bars rendered');
      assert.match(await page.locator('.hadm-method').filter({ hasText: 'GitHub' }).first().textContent(), new RegExp(String(expected.github)), 'GitHub accounts counted');

      if (width < 992) {
        assert.equal(await page.locator('.hadm-sidebar').evaluate(n => n.getBoundingClientRect().right <= 1), true, 'the sidebar is hidden on phones');
        await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      }
      await page.getByRole('button', { name: /Usuarios/ }).click();
      await page.locator('.hadm-sub-item').first().waitFor({ state: 'visible' });
      await page.waitForTimeout(600);
      if (shots) await page.screenshot({ path: path.join(shots, `admin-${label}.png`), fullPage: label === 'desktop' });
      await ctx.close();
    }
    assert.deepEqual(problems, [], 'no console errors (CSP, runtime): ' + problems.join(' | '));
    await browser.close();
    console.log('OK admin dashboard (real statistics)');
  } finally { live.kill(); down.kill(); stub.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(path.join(root, 'data_storage/security/admin-key-nonces'), { recursive: true, force: true }); setTimeout(() => process.exit(), 200); });
