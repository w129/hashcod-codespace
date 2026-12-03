'use strict';
// Hashcod servers, phase 1, end to end against the real PHP router and the REAL local agent (local-agent/agent.js):
// pairing code (single use, account-bound) → the agent asks and links this machine → presence (heartbeat) →
// the account manages its own servers only → the administrator lists, suspends, resumes, deletes →
// a deleted server's agent forgets its token. Then both UIs in Chromium (Mis servidores + admin Servidores).
// Run: node tests/e2e/test_nodes.cjs   (HASHCOD_NODES_SCREENSHOT_DIR=… saves screenshots)
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const port = 9500 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const ADMIN_IP = '38.196.115.4';
const env = { ...process.env, HASHCOD_NODES_FREE_SERVERS: '5', HASHCOD_NODES_FREE_PUBLIC: '1', HASHCOD_STATE_DATABASE_URL: 'off', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40) };
const php = (code, ...args) => execFileSync('php', ['-r', code, ...args], { cwd: root, env, encoding: 'utf8' }).trim();
const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o));
const exp = Math.floor(Date.now() / 1000) + 3600;
const account = (uid, email) => 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid, email, exp, ca: 0, ep: 0 });
const A = account('aaaaaaaa-1111-4222-8333-444444444444', 'ana@example.com'), B = account('bbbbbbbb-1111-4222-8333-444444444444', 'beto@example.com');
const adminTicket = php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP);
const ADMIN = { Cookie: `__Host-hashcod_admin_ticket=${adminTicket}`, 'X-L8-Render-CF-IP': ADMIN_IP };
// The admin routes insist on the production host name and origin (adminSameOrigin): node:http can set the Host header.
const adminCall = (method, p, body) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { ...ADMIN, Host: 'hashcodcodespace.dev',
    ...(data ? { Origin: 'https://hashcodcodespace.dev', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : { 'Sec-Fetch-Site': 'same-origin' }) } }, res => {
    let text = ''; res.on('data', c => { text += c; }); res.on('end', () => resolve({ status: res.statusCode, text, json: () => JSON.parse(text || '{}') }));
  });
  req.on('error', reject); if (data) req.write(data); req.end();
});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hnodes-'));
const shots = process.env.HASHCOD_NODES_SCREENSHOT_DIR;

const get = (p, cookie) => fetch(origin + p, { headers: cookie ? { Cookie: cookie } : {} });
const post = (p, body, cookie, extra = {}) => fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Requested-With': 'XMLHttpRequest', ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: JSON.stringify(body) });
const json = async r => ({ status: r.status, ...(await r.json()) });
const agent = (args, configFile) => new Promise((resolve) => {
  const child = spawn(process.execPath, [path.join(root, 'local-agent/agent.js'), '--origin', origin, ...args], { env: { ...process.env, HASHCOD_SERVER_CONFIG: configFile } });
  let out = '';
  child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  const timer = setTimeout(() => child.kill(), 20000);
  child.on('exit', code => { clearTimeout(timer); resolve({ code, out }); });
  child.waitFor = (re) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('agent output timeout: ' + out)), 15000); const check = () => { if (re.test(out)) { clearTimeout(t); res(out); } else setTimeout(check, 100); }; check(); });
  resolve.child = child;
  agent.last = child;
});

(async () => {
  fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await new Promise(r => setTimeout(r, 120)); } }
    // Account routes need a signed-in account and same-origin POSTs.
    assert.equal((await get('/api/nodes')).status, 401);
    assert.equal((await post('/api/nodes', { action: 'pair-start' }, A, { 'X-Requested-With': '' })).status, 403, 'CSRF guard');
    assert.equal((await post('/api/nodes', { action: 'pair-start' }, A, { Origin: 'https://evil.example' })).status, 403, 'foreign origin refused');
    let r = await json(await post('/api/nodes', { action: 'pair-start' }, A));
    assert(r.ok && /^HCN-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/.test(r.code), 'pairing code: ' + JSON.stringify(r));
    const code = r.code;

    // The real agent: without --yes and no terminal, it refuses to link (consent is asked on the machine).
    const cfg = path.join(tmp, 'server.json');
    const refused = await agent(['--connect', code, '--server-only'], cfg);
    assert.notEqual(refused.code, 0); assert.match(refused.out, /cancelada/); assert(!fs.existsSync(cfg));
    // With consent (--yes stands for the "s" typed on the machine) it links and reports presence.
    const runP = agent(['--connect', code.toLowerCase().replace(/-/g, ' '), '--name', 'PC de Ana', '--server-only', '--yes'], cfg);
    const child = agent.last;
    await child.waitFor(/en línea/);
    child.kill(); await runP;
    const saved = JSON.parse(fs.readFileSync(cfg, 'utf8'));
    assert.match(saved.token, /^n[a-z0-9]{10}\.[a-f0-9]{64}$/); assert.equal(saved.number, 1);
    if (process.platform !== 'win32') assert.equal(fs.statSync(cfg).mode & 0o777, 0o600, 'token file is private');
    assert.equal((await json(await post('/api/nodes/agent', { action: 'claim', code, name: 'x' }, null, { 'X-Forwarded-For': '198.51.100.77' }))).status, 404, 'a code works once');
    assert.equal((await post('/api/nodes/agent', { action: 'heartbeat' }, null, { Authorization: `Bearer ${saved.id}.${'0'.repeat(64)}` })).status, 401, 'a wrong token is refused');

    // The owner sees it online; another account sees nothing and cannot touch it.
    let mine = await json(await get('/api/nodes', A));
    assert.equal(mine.servers.length, 1); const s = mine.servers[0];
    assert.deepEqual([s.number, s.name, s.online, s.status, s.visibility], [1, 'PC de Ana', true, 'active', 'private']);
    assert(s.os && s.os !== '' && s.agent === require(path.join(root, 'local-agent/package.json')).version, 'the machine reported its OS and agent version: ' + JSON.stringify(s));
    assert(!JSON.stringify(mine).includes(saved.token.split('.')[1]) && !('secret_hash' in s), 'the secret never comes back');
    assert.equal((await json(await get('/api/nodes', B))).servers.length, 0);
    assert.equal((await json(await post('/api/nodes', { action: 'delete', id: s.id }, B))).status, 404, 'not your server');
    assert.equal((await json(await post('/api/nodes', { action: 'settings', id: s.id, port: 70000, visibility: 'private' }, A))).status, 400);
    r = await json(await post('/api/nodes', { action: 'settings', id: s.id, port: 3000, visibility: 'public' }, A));
    assert(r.ok && r.server.port === 3000 && r.server.visibility === 'public');

    // Administrator: list with owners, suspend (agent learns it, owner cannot resume), resume.
    assert.equal((await get('/api/admin/nodes', A)).status, 403, 'accounts cannot reach the admin list');
    let all = (await adminCall('GET', '/api/admin/nodes')).json();
    assert(all.ok && all.servers[0].ownerEmail === 'ana@example.com' && all.totals.online === 1, JSON.stringify(all));
    r = (await adminCall('POST', '/api/admin/node', { id: s.id, action: 'suspend', reason: 'Prueba de suspensión' })).json();
    assert(r.ok && r.server.status === 'suspended');
    let hb = await json(await post('/api/nodes/agent', { action: 'heartbeat' }, null, { Authorization: `Bearer ${saved.token}` }));
    assert.equal(hb.state, 'suspended'); assert.match(hb.message, /suspendi/);
    assert.equal((await json(await post('/api/nodes', { action: 'resume', id: s.id }, A))).status, 409, 'the owner cannot lift a suspension');
    assert.equal((await json(await get('/api/nodes', A))).servers[0].suspendedReason, 'Prueba de suspensión');
    await adminCall('POST', '/api/admin/node', { id: s.id, action: 'resume' });
    r = await json(await post('/api/nodes', { action: 'pause', id: s.id }, A)); assert.equal(r.server.status, 'paused');
    hb = await json(await post('/api/nodes/agent', { action: 'heartbeat' }, null, { Authorization: `Bearer ${saved.token}` })); assert.equal(hb.state, 'paused');
    await post('/api/nodes', { action: 'resume', id: s.id }, A);

    // Browser: Mis servidores (pairing → the new server appears), then the admin view.
    browser = await chromium.launch();
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 860 } });
      const now = Math.floor(Date.now() / 1000);
      await context.addCookies([
        { name: 'hashcod_auth_v1', value: A.split('=').slice(1).join('='), url: origin, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: 'nodes-test' }), url: origin, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' }]);
      const page = await context.newPage();
      await page.route('**/api/platform-period', r2 => r2.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, serverNow: now } }));
      await page.goto(origin + '/');
      await page.waitForSelector('#d5ExpandingAction1', { timeout: 30000 });   // the Pro tools (Toolbook included) are mounted
      await page.evaluate(() => window.dispatchEvent(new Event('hashcod:nodes-open')));
      await page.locator('#d5NodesTool .hnd-card', { hasText: 'PC de Ana' }).waitFor({ timeout: 15000 });
      assert.match(await page.locator('.hnd-card .hnd-pill').first().textContent(), /En línea/);
      await page.click('button:has-text("Conectar un equipo")');
      const shown = (await page.locator('.hnd-code').textContent()).trim();
      assert.match(shown, /^HCN-/); assert.match(await page.locator('.hnd-command code').first().textContent(), new RegExp(shown));   // the installer line for this OS carries the code
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `nodes-pair-${width}.png`) }); }
      // The machine claims the code (as the agent would) → the dialog notices and lists it.
      const claimed = await json(await post('/api/nodes/agent', { action: 'claim', code: shown, name: `Servidor ${width}`, os: 'Linux 6 (x64)', agent: '0.1.0' }, null, { 'X-Forwarded-For': `198.51.100.${width % 250}` }));
      assert(claimed.ok);
      await page.locator('.htk-notice', { hasText: `Servidor ${width}` }).waitFor({ timeout: 15000 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      if (shots) await page.screenshot({ path: path.join(shots, `nodes-list-${width}.png`), fullPage: true });
      await context.close();
    }
    // Admin view (the dashboard's own /api/admin/* stats need the production host; the nodes routes use the real credential).
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.route(u => u.href.startsWith(origin), async route => {
      const url = route.request().url();
      if (url === origin + '/admin-test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
      if (url.includes('/api/admin/node')) {   // the real admin routes, with the production Host/Origin they insist on
        const req = route.request(); const res = await adminCall(req.method(), new URL(url).pathname, req.method() === 'POST' ? JSON.parse(req.postData() || '{}') : undefined);
        return route.fulfill({ status: res.status, contentType: 'application/json', body: res.text });
      }
      if (url.includes('/api/admin/')) return route.fulfill({ json: { ok: true } });
      return route.continue();
    });
    await page.goto(origin + '/admin-test#servidores');
    await page.locator('.hadm-node', { hasText: 'PC de Ana' }).waitFor({ timeout: 30000 });
    assert.equal(await page.locator('.hadm-node').count(), 3, 'all three servers listed');
    await page.locator('.hadm-node', { hasText: 'PC de Ana' }).locator('button:has-text("Suspender")').click();
    await page.fill('.hadm-node-confirm input', 'Uso indebido');
    await page.click('.hadm-node-confirm button:has-text("Confirmar")');
    await page.locator('.hadm-node', { hasText: 'PC de Ana' }).locator('.hadm-node-pill', { hasText: 'Suspendido' }).waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, 'nodes-admin.png'), fullPage: true });
    await page.locator('.hadm-node', { hasText: 'PC de Ana' }).locator('button:has-text("Eliminar")').click();
    await page.click('.hadm-node-confirm button:has-text("Confirmar")');
    await page.waitForFunction(() => document.querySelectorAll('.hadm-node').length === 2);

    // The deleted server's agent learns it on its next start and forgets the token.
    const gone = await agent(['--server-only'], cfg);
    assert.match(gone.out, /eliminado de tu cuenta/); assert(!fs.existsSync(cfg), 'token forgotten');
    console.log('OK hashcod servers phase 1: pairing, real agent consent + link + presence, ownership, admin suspend/resume/delete, both UIs (1280/390/1440)');
  } finally {
    await browser?.close();
    server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
