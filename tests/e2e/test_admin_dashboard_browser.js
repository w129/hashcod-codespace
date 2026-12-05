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
const consent = execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify({ kind: 'policy-consent-v1', host: 'hashcodcodespace.dev', version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) })], { cwd: path.join(__dirname, '../..'), encoding: 'utf8', env: { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: SECRET } }).trim();
const consentCookie = 'hashcod_policy_consent_v1=' + consent;
const ip = '38.196.115.4', SERVICE_KEY = 'svc-test-key-' + 'k'.repeat(20);

// 450 accounts: 6 today, 40 in the last 7 days (6 of them today), 120 in the last 30, the rest older; 300 e-mail and 150 GitHub; some confirmed/active/banned
const now = Date.now(), DAY = 86400000;
const users = Array.from({ length: 450 }, (_, i) => {
  const ageDays = i < 6 ? 0.1 : i < 40 ? 1 + (i % 6) : i < 120 ? 8 + (i % 20) : 40 + (i % 300);
  return { id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, email: `person${i}@example.com`, encrypted_password: '$2a$10$never-leave-the-server', created_at: new Date(now - (ageDays + i * 0.0005) * DAY).toISOString(), email_confirmed_at: i % 5 === 0 ? null : new Date(now - ageDays * DAY).toISOString(),
    last_sign_in_at: i % 3 === 0 ? new Date(now - (i % 40) * DAY).toISOString() : null, banned_until: i === 7 ? new Date(now + 30 * DAY).toISOString() : null, app_metadata: { provider: i % 3 === 0 ? 'github' : 'email', ...(i < 8 ? { hashcod_logins: { n: 20 - i, t: Array.from({ length: Math.min(12, 20 - i) }, (_, k) => [Math.floor(now / 1000) - 600 * (k + 1) - i * 90, k % 4 === 3 ? 'g' : 'e']) } } : {}) } };
});
const recordedTotal = () => users.reduce((n, u) => n + (u.app_metadata.hashcod_logins?.n || 0), 0);   // earlier deletions may have removed accounts with history
const figures = () => ({
  total: users.length, d7: users.filter(u => now - Date.parse(u.created_at) < 7 * DAY).length, d30: users.filter(u => now - Date.parse(u.created_at) < 30 * DAY).length,
  github: users.filter(u => u.app_metadata.provider === 'github').length, confirmed: users.filter(u => u.email_confirmed_at).length,
});
const expected = figures();   // refreshed after every deletion
const stub = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const one = url.pathname.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/);
  if (one && req.headers.apikey === SERVICE_KEY) {
    const at = users.findIndex(u => u.id === one[1]);
    if (at < 0) { res.writeHead(404); return res.end('{}'); }
    if (req.method === 'PUT') { let b = ''; req.on('data', c => { b += c; }); req.on('end', () => { users[at].app_metadata = JSON.parse(b).app_metadata; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(users[at])); }); return; }
    if (req.method === 'DELETE') { users.splice(at, 1); res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end('{}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(users[at]));
  }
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
const runBlock = 1 + Math.floor(Math.random() * 250), runIp = n => `203.0.${runBlock}.${n}`;   // fresh public addresses per run: the hourly request limit is kept on disk
const net = { Host: 'hashcodcodespace.dev', Origin: 'https://hashcodcodespace.dev', 'X-L8-Render-CF-IP': ip, 'Content-Type': 'application/json' };
const same = { Host: 'hashcodcodespace.dev', 'Sec-Fetch-Site': 'same-origin', 'X-L8-Render-CF-IP': ip };

const aiFile = path.join(require('node:os').tmpdir(), 'hashcod-ai-requests-' + process.pid + '.json');
function startPhp(port, extra) {
  const env = { ...process.env, HASHCOD_ADMIN_PUBKEY_B64: owner.public_key_b64, L8_AUTH_PEPPER: 'p'.repeat(40), RENDER: 'true', L8_ACCESS_GATE_COOKIE_SECRET: SECRET, HASHCOD_AI_REQUESTS_FILE: aiFile, ADMIN_SEARCH_PYTHON: '/nonexistent/python', ADMIN_SEARCH_SOCKET: aiFile + '.sock', ...extra };   // no local models here: the search answers with words + relations
  delete env.SUPABASE_URL; delete env.SUPABASE_SECRET_KEY; delete env.OPENROUTER_API_KEY; delete env.ADMIN_SEARCH_LLM; delete env.DOKPLOY_URL; delete env.DOKPLOY_API_KEY;   // no local language model in this server (ADMIN_SEARCH_PYTHON below): the answer button says so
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
    assert.equal((await call(port, 'POST', '/api/admin/search', { q: 'x' }, { ...same, 'Content-Type': 'application/json', Origin: 'https://hashcodcodespace.dev' })).status, 403, 'the request search is closed without the ticket');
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

    // accounts: closed without the ticket, newest first, only the intended fields, delete guarded by the e-mail
    const withTicket = { ...same, Cookie: cookie + '; ' + consentCookie, 'Content-Type': 'application/json', Origin: 'https://hashcodcodespace.dev' };
    assert.equal((await call(port, 'GET', '/api/admin/accounts', undefined, same)).status, 403, 'the accounts API is closed without the ticket');
    assert.equal((await call(port, 'POST', '/api/admin/account-delete', { id: users[0].id, email: users[0].email }, { ...net, Cookie: consentCookie })).status, 403, 'deleting is closed without the ticket');
    const listed = JSON.parse((await call(port, 'GET', '/api/admin/accounts', undefined, { ...same, Cookie: cookie + '; ' + consentCookie })).text);
    assert.equal(listed.ok, true); assert.equal(listed.total, expected.total);
    assert.equal(listed.accounts[0].email, 'person0@example.com', 'the newest account comes first (stack order)');
    const times = listed.accounts.map(a => a.createdAt); assert.deepEqual(times, [...times].sort((a, b) => b - a), 'ordered newest to oldest');
    assert.deepEqual(Object.keys(listed.accounts[0]), ['id', 'email', 'provider', 'createdAt', 'lastSignIn', 'confirmed', 'banned', 'pro', 'addons']);   // addons: the tools sold apart (admin-accounts-lib.php)
    assert(!JSON.stringify(listed).includes('never-leave-the-server') && !JSON.stringify(listed).includes('encrypted'), 'no password hash ever leaves the server');
    // sessions: closed without the ticket, counts and dates from each account's own history, nothing else
    assert.equal((await call(port, 'GET', '/api/admin/sessions', undefined, same)).status, 403, 'the sessions API is closed without the ticket');
    const sess = JSON.parse((await call(port, 'GET', '/api/admin/sessions', undefined, { ...same, Cookie: cookie + '; ' + consentCookie })).text);
    assert.equal(sess.ok, true); assert.equal(sess.summary.recorded, recordedTotal(), 'the exact counters are added up');
    assert.equal(sess.accounts.find(a => a.email === 'person0@example.com').count, 20);
    assert.equal(sess.accounts.find(a => a.email === 'person0@example.com').recent.length, 10, 'ten dates per account');
    assert.equal(sess.accounts.find(a => a.email === 'person100@example.com').recorded, false, 'older accounts show only their last sign-in');
    assert(!JSON.stringify(sess).includes('never-leave-the-server') && !JSON.stringify(sess).includes('00000000-0000-4000'), 'no hash or id in the sessions report');
    const victim = users[users.length - 1];
    const wrong = await call(port, 'POST', '/api/admin/account-delete', { id: victim.id, email: 'someone-else@example.com' }, withTicket);
    assert.equal(wrong.status, 409, 'a mismatching e-mail deletes nothing'); assert(users.some(u => u.id === victim.id));
    assert.equal((await call(port, 'POST', '/api/admin/account-delete', { id: 'not-a-uuid', email: 'x@y.z' }, withTicket)).status, 400, 'malformed ids are refused');
    const gone = await call(port, 'POST', '/api/admin/account-delete', { id: victim.id, email: victim.email.toUpperCase() }, withTicket);
    assert.equal(gone.status, 200, 'the confirmed account is deleted: ' + gone.text); assert(!users.some(u => u.id === victim.id), 'and gone from Supabase');
    const audit = fs.readFileSync(path.join(root, 'data_storage/security/admin-audit.log'), 'utf8').trim().split('\n').pop();
    assert(audit.includes('account-delete') && audit.includes(victim.id) && !audit.includes(victim.email), 'the deletion is audited with a masked e-mail');
    Object.assign(expected, figures());

    const guide = JSON.parse((await call(port, 'GET', '/api/ai-access', undefined, { Host: 'hashcodcodespace.dev', 'X-Forwarded-For': runIp(50) })).text);
    assert(guide.ok && guide.steps.length === 4, 'the machine-readable guide is public');
    assert.equal((await call(port, 'GET', '/api/admin/ai-requests', undefined, { ...same, 'X-L8-Render-CF-IP': '203.0.113.50' })).status, 403, 'the admin list is closed without the admin ticket');
    assert.equal((await call(port, 'POST', '/api/admin/ai-request-decide', { id: 'x', decision: 'approve' }, { ...net, 'X-L8-Render-CF-IP': '203.0.113.50' })).status, 403, 'and so is the decision');
    let last = 0;
    for (let i = 0; i < 7; i++) last = (await call(port, 'POST', '/api/ai-access/request', { spam: i }, { Host: 'hashcodcodespace.dev', 'X-Forwarded-For': runIp(99), 'Content-Type': 'application/json' })).status;
    assert.equal(last, 429, 'the public endpoint is rate limited per address');

    const browser = await chromium.launch({ headless: true });
    const problems = [];
    for (const [label, width, height, upstream, upstreamCookie] of [['desktop', 1440, 900, port, cookie], ['phone', 390, 844, port, cookie], ['down', 1280, 800, downPort, downCookie]]) {
      const ctx = await browser.newContext({ viewport: { width, height } });
      const page = await ctx.newPage();
      let fakeLlm = null, polls = 0, dok = null;
      page.on('console', m => { if (m.type() === 'error' && !(label === 'down' && /503/.test(m.text())) && !/status of (403|409)/.test(m.text())) problems.push(label + ': ' + m.text()); });   // 403s come from the refused-key check in Suscripciones, which is meant to fail
      page.on('pageerror', e => problems.push(label + ' pageerror: ' + e.message));
      // Chromium refuses __Host- cookies on plain http: the document and the stats call are forwarded server-side WITH the admin ticket, headers (CSP) intact
      await page.route('**/hashcod-admin', async route => {
        const r = await call(upstream, 'GET', '/hashcod-admin', undefined, { 'X-L8-Render-CF-IP': ip, Cookie: upstreamCookie });
        await route.fulfill({ status: r.status, headers: { 'content-type': r.headers['content-type'], 'content-security-policy': r.headers['content-security-policy'], 'cache-control': r.headers['cache-control'] }, body: r.text });
      });
      await page.route('**/api/admin/**', async route => {
        const req = route.request(), u = new URL(req.url());
        const body = req.method() === 'POST' ? JSON.parse(req.postData() || '{}') : undefined;
        // this server has no local language model: for the answer panel the page gets a canned job shaped like the server's (the chain itself is covered by tests/security/test-admin-search-answer.php)
        if (fakeLlm && u.pathname === '/api/admin/search-answer') {   // start → a job id; then its state: running once, then the finished answer
          if (!body.job) { polls = 0; return route.fulfill({ status: 202, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, job: 'asa_' + 'a'.repeat(24), status: 'running', local: true }) }); }
          if (polls++ === 0) return route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, status: 'running', seconds: 1 }) });
          return route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ok: true, status: 'done', answer: 'Tres agentes pidieron <b>acceso</b> al editor [1][2].', citations: { 1: fakeLlm[0], 2: fakeLlm[1] }, grounded: true, found: true, dropped: 1, local: true, model: 'modelo-local', masked: 0 }) });
        }
        if (dok && u.pathname === '/api/admin/dokploy') {   // a connected Dokploy, as the server would describe it
          const reply = data => route.fulfill({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
          if (req.method() === 'GET') return reply({ ok: true, configured: true, online: true, version: 'v0.26.0', appsDomain: 'apps.hashcod.example', maxApps: 8, missing: [], accountsError: '', accounts: dok.accounts,
            buildTypes: { nixpacks: 'Nixpacks (automático)', dockerfile: 'Dockerfile', static: 'Sitio estático' } });
          dok.sent.push(body);
          const account = dok.accounts.find(a => a.dni === body.dni);
          if (body.op === 'create') { const host = body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-' + body.dni.slice(-4) + '.apps.hashcod.example'; account.apps.push({ id: 'app1xyz', name: body.name, status: 'running', statusLabel: 'Desplegando', source: body.source, host, createdAt: 1790001000 }); return reply({ ok: true, applicationId: 'app1xyz', host, deploying: true, note: '' }); }
          if (body.op === 'stop') { account.apps[0].status = 'idle'; account.apps[0].statusLabel = 'Sin desplegar'; }
          if (body.op === 'delete') account.apps = [];
          return reply({ ok: true });
        }
        const r = await call(upstream, req.method(), u.pathname, body, { ...same, Cookie: upstreamCookie + '; ' + consentCookie, 'Content-Type': 'application/json', ...(body ? { Origin: 'https://hashcodcodespace.dev' } : {}) });
        if (fakeLlm && u.pathname === '/api/admin/search') { const d = JSON.parse(r.text); d.llm = true; fakeLlm = d.results.slice(0, 2).map(x => x.id); return route.fulfill({ status: r.status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(d) }); }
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

      // Usuarios > Cuentas: the list in stack order with the two icon buttons; deleting goes through the Animate UI checkbox confirmation
      await page.locator('.hadm-sub-link', { hasText: 'Cuentas' }).click();
      await page.getByRole('heading', { name: 'Cuentas', exact: true }).waitFor();
      await page.locator('[data-testid="account-row"]').first().waitFor();
      assert.equal(await page.locator('[data-testid="account-row"]').count(), 50, 'the list shows 50 accounts at a time');
      const newestEmail = [...users].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0].email;   // earlier scenarios may already have deleted the first one
      assert.equal(await page.locator('.hadm-acct-email').first().textContent(), newestEmail, label + ': newest account on top');
      assert.match(await page.locator('.hadm-password-note').textContent(), /contraseñas no se pueden mostrar/, 'passwords are explained, not shown');
      assert.equal(await page.getByText('never-leave-the-server').count(), 0);
      await page.waitForTimeout(500);
      if (shots) await page.screenshot({ path: path.join(shots, `admin-cuentas-${label}.png`) });
      const first = page.locator('[data-testid="account-row"]').first();
      assert.equal(await first.getByRole('button', { name: /Entrar a la cuenta/ }).isDisabled(), true, 'the enter button waits for the owner\'s authorization');
      await page.getByPlaceholder('Buscar por correo').fill('person17@');
      assert.equal(await page.locator('[data-testid="account-row"]').count(), 1, 'search by e-mail'); await page.getByPlaceholder('Buscar por correo').fill('');
      const total = expected.total;
      await page.locator('[data-testid="account-row"]').first().getByRole('button', { name: /Eliminar la cuenta/ }).click();
      const danger = page.getByRole('button', { name: 'Eliminar cuenta', exact: true });
      await danger.waitFor();
      assert.equal(await danger.isDisabled(), true, 'deleting stays disabled until the checkbox is ticked');
      await page.getByRole('checkbox', { name: 'Entiendo que no se puede deshacer' }).click();
      assert.equal(await danger.isDisabled(), false);
      await danger.click();
      await page.getByText('Cuenta eliminada: ' + newestEmail).waitFor({ timeout: 10000 });
      Object.assign(expected, figures());
      await page.waitForFunction(t => document.querySelector('.hadm-accounts-head .hadm-note')?.textContent.includes(t), new Intl.NumberFormat('es').format(expected.total));
      assert.notEqual(await page.locator('.hadm-acct-email').first().textContent(), newestEmail, 'the deleted account left the list');
      assert.equal(users.some(u => u.email === newestEmail), false, 'and Supabase');
      if (width < 992) await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();   // choosing a section closed the drawer
      // Usuarios > Sesiones: summary, per-account counters with the Animate UI accordion, and the recent-activity feed
      await page.locator('.hadm-sub-link', { hasText: 'Sesiones' }).click();
      await page.getByRole('heading', { name: 'Sesiones', exact: true }).waitFor();
      await page.locator('.hadm-sess-item').first().waitFor();
      assert.equal(await page.locator('.hadm-sess-stat').count(), 3, label + ': three summary cards');
      assert.match(await page.locator('.hadm-sess-stat').nth(2).textContent(), new RegExp(new Intl.NumberFormat('es').format(recordedTotal())), 'the recorded total is shown');
      assert((await page.locator('.hadm-sess-count', { hasText: /entradas/ }).count()) >= 1, 'accounts with history show their number of entries');
      assert((await page.locator('.hadm-sess-count', { hasText: /sin registro/ }).count()) >= 1, 'older accounts say they have no recorded entries');
      const firstItem = page.locator('.hadm-sess-item', { has: page.locator('.hadm-sess-count', { hasText: /entradas/ }) }).first();
      await firstItem.locator('[data-slot="accordion-trigger"]').click();
      await firstItem.locator('.hadm-dates li').first().waitFor({ state: 'visible' });
      assert.equal(await firstItem.locator('.hadm-dates li').count() >= 1, true, 'the accordion lists the dates of the entries');
      await page.waitForTimeout(500);
      if (shots) await page.screenshot({ path: path.join(shots, `admin-sesiones-${label}.png`) });
      await page.getByRole('tab', { name: 'Actividad reciente' }).click();
      await page.locator('.hadm-feed-list li').first().waitFor({ state: 'visible' });
      assert.equal(await page.locator('.hadm-feed-day').first().textContent(), 'Hoy', 'the feed is grouped by day, newest first');
      await page.getByPlaceholder('Buscar por correo').fill('person3@');
      assert.equal(await page.locator('.hadm-feed-email', { hasText: 'person3@' }).count() >= 1 && await page.locator('.hadm-feed-email', { hasText: 'person4@' }).count() === 0, true, 'the search filters the feed');
      const sessOverflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(sessOverflow[0] <= sessOverflow[1], label + ': no horizontal scroll in Sesiones ' + sessOverflow);
      // Negocio > Suscripciones: assign Premium+ to an existing account, see it listed, take it away; payments and requests keep their key gate
      if (width < 992) await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      await page.getByRole('button', { name: /Negocio/ }).click();
      await page.locator('.hadm-sub-link', { hasText: 'Suscripciones' }).click();
      await page.getByRole('heading', { name: 'Asignar Premium+ a una cuenta' }).waitFor();
      const assign = page.getByRole('button', { name: 'Asignar Premium+', exact: true });
      assert.equal(await assign.isDisabled(), true, 'assigning needs an account first');
      await page.getByPlaceholder('Escribe al menos 2 letras del correo').fill('person21@');
      await page.locator('.hadm-pick button', { hasText: 'person21@example.com' }).click();
      await page.locator('.hadm-plan', { hasText: 'A medida' }).click();
      await page.getByLabel('Días (1 a 3650)').fill('0');
      assert.equal(await assign.isDisabled(), true, 'custom days must be 1 to 3650');
      await page.getByLabel('Días (1 a 3650)').fill('45');
      await assign.click();
      await page.getByText('Premium+ asignado a person21@example.com').waitFor({ timeout: 10000 });
      const granted = users.find(u => u.email === 'person21@example.com').app_metadata.hashcod_pro;
      assert(granted && Math.abs(granted.until - (Date.now() / 1000 + 45 * 86400)) < 120 && granted.plan === 'custom', 'the grant is saved in the account (' + JSON.stringify(granted) + ')');
      assert.equal(users.find(u => u.email === 'person21@example.com').app_metadata.provider, 'github', 'the rest of app_metadata is kept');
      const proRow = page.locator('[data-testid="pro-row"]', { hasText: 'person21@example.com' });
      await proRow.waitFor();
      if (shots) await page.screenshot({ path: path.join(shots, `admin-suscripciones-${label}.png`) });
      await proRow.getByRole('button', { name: /Quitar Premium\+/ }).click();
      await proRow.getByRole('button', { name: 'Confirmar' }).click();
      await page.getByText('Premium+ quitado a person21@example.com').waitFor({ timeout: 10000 });
      assert.equal(users.find(u => u.email === 'person21@example.com').app_metadata.hashcod_pro, undefined, 'the grant is removed');
      await page.waitForFunction(() => ![...document.querySelectorAll('[data-testid="pro-row"]')].some(n => n.textContent.includes('person21@')), null, { timeout: 10000 });   // the list reloads after the notice
      // since RaaS the tabs are «Premium+ por cuenta», «Herramientas aparte» and «Solicitudes»; only «Solicitudes» keeps the key gate
      await page.getByRole('tab', { name: 'Herramientas aparte' }).click();
      await page.getByRole('tab', { name: 'Herramientas aparte', selected: true }).waitFor();
      for (const tab of ['Solicitudes']) {
        await page.getByRole('tab', { name: tab }).click();
        await page.getByLabel('Clave del área privada').fill('wrong-key');
        await page.getByRole('button', { name: 'Validar acceso' }).click();
        await page.locator('.hadm-sub-card [role="alert"]').waitFor({ timeout: 10000 });
        assert((await page.locator('.hadm-sub-card [role="alert"]').textContent()).length > 5, tab + ': a refused key shows a message');
      }
      const subOverflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(subOverflow[0] <= subOverflow[1], label + ': no horizontal scroll in Suscripciones ' + subOverflow);
      // Negocio > Solicitudes de IA: requests sent through the public endpoint, approved (Premium+ to the account), refused for a missing account, rejected with a reason
      const n = label === 'desktop' ? 0 : 4;
      const pub = { Host: 'hashcodcodespace.dev', 'X-Forwarded-For': runIp(10 + n), 'Content-Type': 'application/json' };
      const ask = async (agent, email) => JSON.parse((await call(port, 'POST', '/api/ai-access/request', { agent, email, task: 'Hacer <b>cosas</b> con el editor', plan: 'monthly', reference: 'PAGO-' + email.slice(0, 8) }, pub)).text);
      const okMail = `person${22 + n}@example.com`, noMail = `nobody${n}@example.com`, noMail2 = `person${24 + n}@example.com`;
      const a1 = await ask('Agente <i>uno</i>', okMail), a2 = await ask('Agente dos', noMail), a3 = await ask('Agente tres', noMail2);
      assert(a1.ok && a2.ok && a3.ok && a1.secret.length === 48, 'the public endpoint accepts requests: ' + JSON.stringify(a1));
      assert.equal(JSON.parse((await call(port, 'POST', '/api/ai-access/request', { agent: 'Agente <i>uno</i>', email: okMail, task: 'x', plan: 'monthly' }, pub)).text).ok, false, 'one pending request per e-mail');
      const askStatus = async a => JSON.parse((await call(port, 'POST', '/api/ai-access/status', { id: a.id, secret: a.secret }, pub)).text);
      assert.equal((await askStatus(a1)).status, 'pending', 'the agent sees its request as pending');
      if (width < 992) await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      await page.locator('.hadm-sub-link', { hasText: 'Solicitudes de IA' }).click();
      await page.getByRole('heading', { name: 'Solicitudes de IA' }).waitFor();
      await page.locator('[data-testid="ai-request"]').first().waitFor();
      assert.equal(await page.locator('[data-testid="ai-request"]').count(), n ? 4 : 3, 'the pending requests are in the stack (the account-less one from the first pass stays pending)');
      assert.equal(await page.locator('.hadm-ai-task b, .hadm-acct-email i').count(), 0, 'the agent\'s text is shown as plain text, never as markup');
      assert.match(await page.locator('[data-testid="ai-request"]', { hasText: okMail }).locator('.hadm-ai-task').textContent(), /<b>cosas<\/b>/);
      const card = mail => page.locator('[data-testid="ai-request"]', { hasText: mail });
      if (shots) await page.screenshot({ path: path.join(shots, `admin-solicitudes-ia-${label}.png`) });
      await card(noMail).getByRole('button', { name: 'Aprobar', exact: true }).click();
      await card(noMail).getByRole('button', { name: 'Confirmar aprobación' }).click();
      await card(noMail).getByRole('alert').waitFor();
      assert.match(await card(noMail).getByRole('alert').textContent(), /Todavía no existe una cuenta/, 'a request without an account is not approved');
      assert.equal((await askStatus(a2)).status, 'pending', 'and stays pending');
      await card(okMail).getByRole('button', { name: 'Aprobar', exact: true }).click();
      await card(okMail).getByRole('button', { name: 'Confirmar aprobación' }).click();
      await page.getByText(`Aprobada: ${okMail} ya tiene Premium+.`).waitFor({ timeout: 10000 });
      const approved = users.find(u => u.email === okMail).app_metadata.hashcod_pro;
      assert(approved && approved.plan === 'monthly' && Math.abs(approved.until - (Date.now() / 1000 + 30 * 86400)) < 120, 'approving gives Pro to the account with that e-mail');
      assert.equal((await askStatus(a1)).status, 'approved', 'the agent sees the approval');
      await card(noMail2).getByRole('button', { name: 'Rechazar' }).click();
      await card(noMail2).getByLabel(/Motivo/).fill('Pago no recibido');
      await card(noMail2).getByRole('button', { name: 'Confirmar rechazo' }).click();
      await page.getByText(`Rechazada: ${noMail2}.`).waitFor({ timeout: 10000 });
      const refused = await askStatus(a3);
      assert(refused.status === 'rejected' && refused.note === 'Pago no recibido', 'the agent sees the rejection and its reason');
      assert.equal(users.find(u => u.email === noMail2)?.app_metadata.hashcod_pro, undefined, 'a rejected request grants nothing');
      await page.getByRole('tab', { name: 'Resueltas' }).click();
      await page.locator('[data-testid="ai-request"]').nth(1).waitFor();
      assert.equal(await page.locator('[data-testid="ai-request"]').count(), 2 + n / 2, 'resolved requests move to their own tab');
      const aiOverflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(aiOverflow[0] <= aiOverflow[1], label + ': no horizontal scroll in Solicitudes de IA ' + aiOverflow);
      // Negocio > Buscar solicitudes: one question over every kind of request (admin-search-lib.php). This server has no local models,
      // so words + relations answer, and the page says so instead of pretending.
      if (width < 992) await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      await page.locator('.hadm-sub-link', { hasText: 'Buscar solicitudes' }).click();
      await page.getByRole('heading', { name: 'Buscar solicitudes' }).waitFor();
      await page.locator('[data-testid="search-result"]').first().waitFor({ timeout: 15000 });
      assert.match(await page.locator('.hadm-find-caption').textContent(), /recientes/, 'without a question: the newest requests');
      await page.getByLabel('Buscar en todas las solicitudes').fill('cosas con el editor');
      await page.locator('.hadm-find-passage mark').first().waitFor({ timeout: 15000 });
      assert((await page.locator('[data-testid="search-result"]').count()) >= 3, 'the requests that say it are found');
      assert.match(await page.locator('.hadm-find-passage').first().textContent(), /<b>cosas<\/b>/, 'the passage is the request\'s own text');
      assert.equal(await page.locator('.hadm-find-item b, .hadm-find-item i:not([aria-hidden])').count(), 0, 'and it is plain text, never markup');
      assert.deepEqual(await page.locator('.hadm-find-passage mark').first().evaluateAll(() => [...document.querySelectorAll('.hadm-find-item')[0].querySelectorAll('mark')].map(m => m.textContent)), ['cosas', 'editor'], 'the matched words are marked');
      assert.equal(await page.locator('.hadm-find-stages li[data-on="true"]').first().textContent().then(t => t.startsWith('Palabras')), true, 'the page says which stages answered');
      await page.getByText(/no tiene los modelos locales instalados/).waitFor();
      await page.getByLabel('Buscar en todas las solicitudes').fill(okMail);
      await page.locator('[data-testid="search-result"]').first().filter({ hasText: okMail }).waitFor({ timeout: 15000 });   // the new answer, not the previous list
      assert.match(await page.locator('[data-testid="search-result"]').first().textContent(), new RegExp(okMail.replace('.', '\\.')), 'an e-mail finds its request first');
      await page.getByRole('button', { name: 'Denuncias', exact: true }).click();
      await page.getByText('Ninguna solicitud responde a eso').waitFor({ timeout: 15000 });
      await page.getByRole('button', { name: 'Denuncias', exact: true }).click();
      await page.getByLabel('Buscar en todas las solicitudes').fill('editor');
      await page.locator('.hadm-find-passage mark').first().waitFor({ timeout: 15000 });
      // related words (the step before the prompt) come with the results; without a language-model key the answer button says why it is off
      await page.locator('[data-testid="search-related"] .hadm-find-word').first().waitFor();
      assert.equal(await page.getByRole('button', { name: 'Responder con IA' }).isDisabled(), true, 'no local model: the answer button is off');
      await page.getByText(/no tiene instalado el modelo de lenguaje local/).waitFor();
      const direct = await call(port, 'POST', '/api/admin/search-answer', { q: 'editor' }, { ...same, Cookie: cookie + '; ' + consentCookie, 'Content-Type': 'application/json', Origin: 'https://hashcodcodespace.dev' });
      assert.equal(direct.status, 503, 'and the server refuses to answer without it: ' + direct.text.slice(0, 120));
      assert.equal((await call(port, 'POST', '/api/admin/search-answer', { q: 'editor' }, { ...same, 'Content-Type': 'application/json', Origin: 'https://hashcodcodespace.dev' })).status, 403, 'closed without the admin ticket');
      const word = await page.locator('.hadm-find-word').first().textContent();
      await page.locator('.hadm-find-word').first().click();
      assert.equal(await page.getByLabel('Buscar en todas las solicitudes').inputValue(), 'editor ' + word, 'a related word is added to the question');
      // with a model: question → retrieval → related words → prompt → generation, the answer is plain text with citations that lead to the sources
      fakeLlm = [];
      await page.getByLabel('Buscar en todas las solicitudes').fill('editor');
      await page.getByRole('button', { name: 'Responder con IA' }).and(page.locator(':enabled')).click({ timeout: 15000 });
      await page.locator('.hadm-find-answer-text').waitFor({ timeout: 15000 });
      assert.match(await page.locator('.hadm-find-answer-text').textContent(), /<b>acceso<\/b> al editor/, 'the answer is shown as text');
      assert.equal(await page.locator('.hadm-find-answer-text b').count(), 0, 'never as markup');
      assert.equal(await page.locator('.hadm-find-cite').count(), 2, 'citations confirmed by the server are buttons');
      await page.locator('.hadm-find-cite').first().click();
      await page.locator('[data-testid="search-result"][data-cited="true"]').waitFor();
      await page.getByText(/modelo de lenguaje local \(modelo-local\)/).waitFor();
      await page.getByText('1 frase sin respaldo quitada').waitFor();
      if (shots) await page.screenshot({ path: path.join(shots, `admin-buscar-respuesta-${label}.png`), fullPage: true });
      fakeLlm = null;
      const findOverflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(findOverflow[0] <= findOverflow[1], label + ': no horizontal scroll in Buscar solicitudes ' + findOverflow);
      if (shots) await page.screenshot({ path: path.join(shots, `admin-buscar-${label}.png`), fullPage: true });
      await page.locator('[data-testid="search-result"]').first().getByRole('link', { name: /Abrir en Solicitudes de IA/ }).click();
      await page.getByRole('heading', { name: 'Solicitudes de IA' }).waitFor();
      // Dokploy, below everything in the menu, with the Dokploy mark: the users' platforms by DNI account (admin-dokploy-lib.php).
      if (width < 992) await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      const dokLink = page.locator('.hadm-menu-link--tool', { hasText: 'Dokploy' });
      assert.deepEqual(await page.locator('.hadm-menu .hadm-menu-link--tool').allTextContents(), ['Dokploy', 'OpencriptG', 'Mercado', 'MRN'], 'Dokploy opens the tools group at the end of the menu');
      assert.equal(await dokLink.locator('svg path').count(), 3, 'with the three paths of the original Dokploy icon, left of the text');
      assert(await dokLink.evaluate(a => a.querySelector('svg').getBoundingClientRect().right <= [...a.querySelector('.hadm-menu-label').childNodes].find(n => n.nodeType === 3).parentElement.getBoundingClientRect().right), 'icon inside the label');
      await dokLink.click();
      await page.getByRole('heading', { name: 'Dokploy' }).waitFor();
      // this server has no Dokploy configured: the page says how to connect one and lists the DNI accounts without offering actions
      await page.locator('[data-testid="dokploy-setup"]').waitFor({ timeout: 15000 });
      assert.match(await page.locator('[data-testid="dokploy-setup"]').textContent(), /DOKPLOY_URL y DOKPLOY_API_KEY/);
      assert.equal(await page.locator('.hdok-conn').textContent(), 'Sin configurar');
      const dokApi = await call(port, 'GET', '/api/admin/dokploy', undefined, { ...same, Cookie: cookie + '; ' + consentCookie });
      assert.equal(dokApi.status, 200); assert.equal(JSON.parse(dokApi.text).configured, false);
      assert.equal((await call(port, 'GET', '/api/admin/dokploy', undefined, same)).status, 403, 'closed without the admin ticket');
      assert.equal((await call(port, 'POST', '/api/admin/dokploy', { op: 'create', dni: '10000000009', name: 'X y', source: { type: 'docker', image: 'nginx' } }, { ...same, Cookie: cookie + '; ' + consentCookie, 'Content-Type': 'application/json', Origin: 'https://hashcodcodespace.dev' })).status, 503, 'and nothing can be launched without a Dokploy');
      // with a Dokploy connected (the page gets the server's shapes from a small in-test state; the backend itself is covered by tests/security/test-admin-dokploy.php)
      dok = { accounts: [{ id: 'a', dni: '10000000009', dniLabel: '1000-0000-009', createdAt: 1790000000, pro: true, banned: false, project: null, apps: [] }, { id: 'b', dni: '20000000008', dniLabel: '2000-0000-008', createdAt: 1790000500, pro: false, banned: false, project: null, apps: [] }], sent: [] };
      await page.getByRole('button', { name: 'Actualizar' }).click();
      await page.locator('[data-testid="dokploy-account"]').nth(1).waitFor({ timeout: 15000 });
      assert.match(await page.locator('.hdok-conn').textContent(), /Conectado · v0\.26\.0/);
      assert.equal(await page.locator('[data-testid="dokploy-setup"]').count(), 0);
      await page.getByPlaceholder('Buscar por DNI').fill('2000-0000');
      assert.equal(await page.locator('[data-testid="dokploy-account"]').count(), 1, 'search by DNI');
      await page.getByPlaceholder('Buscar por DNI').fill('');
      const acct = page.locator('[data-testid="dokploy-account"]', { hasText: '1000-0000-009' });
      await acct.getByRole('button', { name: 'Nueva plataforma' }).click();
      assert.equal(await acct.getByRole('button', { name: 'Crear y desplegar' }).isDisabled(), true, 'nothing to send yet');
      await acct.getByLabel('Nombre de la plataforma').fill('Mi <b>Tienda</b>'.replace(/[<>/]/g, ''));
      await acct.getByLabel('Dirección del repositorio').fill('https://github.com/usuario/tienda.git');
      await acct.getByLabel('Cómo se construye').selectOption('dockerfile');
      if (shots) await page.screenshot({ path: path.join(shots, `admin-dokploy-nueva-${label}.png`), fullPage: true });
      await acct.getByRole('button', { name: 'Crear y desplegar' }).click();
      await acct.locator('[data-testid="dokploy-app"]').waitFor({ timeout: 15000 });
      assert.deepEqual(dok.sent[0], { op: 'create', dni: '10000000009', name: 'Mi bTiendab', port: '', source: { type: 'git', url: 'https://github.com/usuario/tienda.git', branch: 'main', path: '/', buildType: 'dockerfile' } }, 'the form sends exactly what was typed');
      assert.match(await acct.locator('[data-testid="dokploy-app"]').textContent(), /Desplegando/);
      assert.equal(await acct.locator('.hdok-host').getAttribute('href'), 'https://mi-btiendab-0009.apps.hashcod.example', 'the platform link is https');
      await acct.getByRole('button', { name: 'Detener' }).click();
      await acct.getByText('Sin desplegar').waitFor({ timeout: 15000 });
      await acct.getByRole('button', { name: 'Eliminar' }).click();
      await acct.getByText(/¿Eliminar «Mi bTiendab»\?/).waitFor();
      if (shots) await page.screenshot({ path: path.join(shots, `admin-dokploy-${label}.png`), fullPage: true });
      await acct.getByRole('button', { name: 'Sí, eliminar' }).click();
      await page.getByText('«Mi bTiendab» eliminada.').waitFor({ timeout: 15000 });
      assert.equal(await acct.locator('[data-testid="dokploy-app"]').count(), 0);
      assert.deepEqual(dok.sent.map(x => x.op), ['create', 'stop', 'delete']);
      const dokOverflow = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
      assert(dokOverflow[0] <= dokOverflow[1], label + ': no horizontal scroll in Dokploy ' + dokOverflow);
      dok = null;
      if (width < 992) await page.getByRole('button', { name: 'Abrir o cerrar el menú' }).click();
      await page.locator('.hadm-menu-link', { hasText: 'Panel' }).click();
      await page.getByRole('heading', { name: 'Usuarios registrados' }).waitFor();
      await page.waitForTimeout(600);
      if (shots) await page.screenshot({ path: path.join(shots, `admin-${label}.png`), fullPage: label === 'desktop' });
      await ctx.close();
    }
    assert.deepEqual(problems, [], 'no console errors (CSP, runtime): ' + problems.join(' | '));
    await browser.close();
    console.log('OK admin dashboard (real statistics)');
  } finally { live.kill(); down.kill(); stub.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(path.join(root, 'data_storage/security/admin-key-nonces'), { recursive: true, force: true }); fs.rmSync(aiFile, { force: true }); setTimeout(() => process.exit(), 200); });
