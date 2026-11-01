'use strict';
// Hashcod servers — traffic limits and abuse reports, end to end (real PHP router, REAL agent + gateway, real app,
// fake Cloudflare API + stand-in cloudflared, Chromium for /denunciar and the admin Denuncias view):
//  - the gateway counts served bytes and the agent reports them; the account and the admin see the month's usage;
//  - over the monthly limit the edge answers 503 (ingress) and the agent stops publishing; the admin raises the limit
//    or resets the usage and the server is back;
//  - the gateway limits requests per visitor and its pages link to /denunciar;
//  - /denunciar validates and files a report; the admin suspends the server from it (edge 503) or dismisses it.
// Run: node tests/e2e/test_nodes_abuse.cjs   (HASHCOD_NODES_SCREENSHOT_DIR=… saves screenshots)
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const rnd = () => 20000 + Math.floor(Math.random() * 20000);
const port = rnd(), cfPort = rnd(), appPort = rnd(), gwPort = rnd();
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const ACCOUNT = 'a'.repeat(32), ZONE = 'b'.repeat(32), CF_TOKEN = 'cf-test-token', ADMIN_IP = '38.196.115.4';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hnodes-abuse-'));
const shots = process.env.HASHCOD_NODES_SCREENSHOT_DIR;
const env = { ...process.env, APP_ENV: 'test', HASHCOD_NODES_FREE_SERVERS: '5', HASHCOD_NODES_FREE_PUBLIC: '1', HASHCOD_STATE_DATABASE_URL: 'off', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), HASHCOD_NODES_MONTHLY_GB: '1',
  CLOUDFLARE_API_TOKEN: CF_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_ZONE_ID: ZONE, HASHCOD_CLOUDFLARE_API_BASE: `http://127.0.0.1:${cfPort}` };
const php = (code, ...args) => execFileSync('php', ['-r', code, ...args], { cwd: root, env, encoding: 'utf8' }).trim();
const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o));
const A = 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid: 'dddddddd-1111-4222-8333-444444444444', email: 'dora@example.com', exp: Math.floor(Date.now() / 1000) + 3600, ca: 0, ep: 0 });
const ticket = php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP);
const post = (p, body, extra = {}) => fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Requested-With': 'XMLHttpRequest', Cookie: A, ...extra }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
const mine = () => fetch(origin + '/api/nodes', { headers: { Cookie: A } }).then(r => r.json()).then(d => d.servers);
const adminCall = (method, p, body) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const q = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: 'hashcodcodespace.dev', 'X-L8-Render-CF-IP': ADMIN_IP, Cookie: `__Host-hashcod_admin_ticket=${ticket}`,
    ...(data ? { Origin: 'https://hashcodcodespace.dev', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : { 'Sec-Fetch-Site': 'same-origin' }) } }, res => {
    let t = ''; res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t, json: () => JSON.parse(t || '{}') }));
  });
  q.on('error', reject); if (data) q.write(data); q.end();
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; let v; while (Date.now() < end) { if ((v = await fn())) return v; await sleep(250); } throw new Error('timeout'); };

const cf = { configs: new Map() };
const cfServer = http.createServer((req, res) => {
  let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
    const ok = result => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, result })); };
    const u = req.url; let m;
    if (req.method === 'POST' && u.endsWith('/cfd_tunnel')) return ok({ id: crypto.randomUUID() });
    if (req.method === 'POST' && u.endsWith('/dns_records')) return ok({ id: crypto.randomBytes(16).toString('hex') });
    if (req.method === 'PUT' && (m = u.match(/cfd_tunnel\/([a-f0-9-]{36})\/configurations$/))) { cf.configs.set(m[1], JSON.parse(body)); return ok({}); }
    if (req.method === 'GET' && (m = u.match(/cfd_tunnel\/([a-f0-9-]{36})\/token$/))) return ok('eyJ' + m[1]);
    return ok({});
  });
});
const edge = () => [...cf.configs.values()].at(-1)?.config.ingress[0].service;
const app = http.createServer((req, res) => res.end('x'.repeat(100000)));   // 100 kB per visit
const fakeCloudflared = path.join(tmp, 'cloudflared');
fs.writeFileSync(fakeCloudflared, `#!${process.execPath}\nprocess.stderr.write('INF Registered tunnel connection connIndex=0\\n');setInterval(()=>{},1000);\n`, { mode: 0o755 });
const cfgFile = path.join(tmp, 'server.json');
const runAgent = (args = []) => {
  const child = spawn(process.execPath, [path.join(root, 'local-agent/agent.js'), '--origin', origin, '--server-only', ...args],
    { env: { ...process.env, HASHCOD_SERVER_CONFIG: cfgFile, HASHCOD_CLOUDFLARED: fakeCloudflared, HASHCOD_GATEWAY_PORT: String(gwPort), HASHCOD_GATEWAY_RATE: '30' } });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  child.waitFor = re => until(() => re.test(out), 15000).catch(() => { throw new Error('agent: ' + out); });
  child.stopAndWait = () => new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); });
  return child;
};
const gw = (p = '/', headers = {}) => new Promise((resolve, reject) => {
  const q = http.request({ host: '127.0.0.1', port: gwPort, path: p, headers: { Host: 's1.hashcodcodespace.dev', ...headers } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: b })); });
  q.on('error', reject); q.end();
});

(async () => {
  fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  await new Promise(r => cfServer.listen(cfPort, '127.0.0.1', r));
  await new Promise(r => app.listen(appPort, '127.0.0.1', r));
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let agent, browser;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await sleep(120); } }
    const { code } = await post('/api/nodes', { action: 'pair-start' });
    agent = runAgent(['--connect', code, '--yes']); await agent.waitFor(/en línea/);
    let s = (await mine())[0];
    await post('/api/nodes', { action: 'settings', id: s.id, port: appPort, visibility: 'public' });
    await agent.stopAndWait(); agent = runAgent(); await agent.waitFor(/Túnel de Cloudflare conectado/);
    assert.deepEqual([s.usage.bytes, s.usage.limit], [0, 1e9], 'monthly limit from HASHCOD_NODES_MONTHLY_GB');

    // The gateway counts what it serves; the agent reports it within seconds; pages link to /denunciar.
    for (let i = 0; i < 5; i++) assert.equal((await gw('/')).status, 200);
    s = await until(async () => { const x = (await mine())[0]; return x.usage.bytes >= 500000 ? x : null; }, 25000);
    assert(s.usage.bytes >= 500000 && s.usage.bytes < 600000, 'about 5 × 100 kB counted: ' + s.usage.bytes);
    // Per-visitor request limit (30/min here).
    let r; for (let i = 0; i < 40 && (r = await gw('/', { 'CF-Connecting-IP': '203.0.113.50' })).status !== 429; i++);
    assert.equal(r.status, 429); assert.match(r.body, /Demasiadas visitas/); assert.match(r.body, /\/denunciar\?s=1/);
    assert.equal(r.headers['x-hashcod-report'], 'https://hashcodcodespace.dev/denunciar?s=1');
    assert.equal((await gw('/', { 'CF-Connecting-IP': '203.0.113.51' })).status, 200, 'other visitors unaffected');

    // Over the monthly limit → 503 at the edge, the agent stops; admin raises the limit / resets the usage.
    assert.equal(edge(), 'http://127.0.0.1:47616');
    const saved = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    const hb = await post('/api/nodes/agent', { action: 'heartbeat', bytes: 1e9 }, { Authorization: `Bearer ${saved.token}` });
    assert.equal(hb.publish.run, false, 'no longer published'); assert.match(hb.message, /límite de tráfico/);
    assert.equal(edge(), 'http_status:503', 'edge answers 503 over the limit');
    s = (await mine())[0]; assert.equal(s.usage.over, true);
    assert.equal((await adminCall('POST', '/api/admin/node', { id: s.id, action: 'quota', gb: -1 })).status, 400);
    assert((await adminCall('POST', '/api/admin/node', { id: s.id, action: 'quota', gb: 3 })).json().ok);
    assert.equal(edge(), 'http://127.0.0.1:47616', 'a higher limit publishes it again');
    s = (await mine())[0]; assert.deepEqual([s.usage.over, s.usage.limit, s.usage.customGb], [false, 3e9, 3]);
    await post('/api/nodes/agent', { action: 'heartbeat', bytes: 3e9 }, { Authorization: `Bearer ${saved.token}` });
    assert.equal(edge(), 'http_status:503');
    assert((await adminCall('POST', '/api/admin/node', { id: s.id, action: 'reset-usage' })).json().ok);
    assert.equal(edge(), 'http://127.0.0.1:47616', 'reset usage publishes it again');
    assert.equal((await mine())[0].usage.bytes, 0);

    // Abuse reports.
    let page = await fetch(origin + '/denunciar?s=1'); const html = await page.text();
    assert(page.ok && html.includes('value="s1.hashcodcodespace.dev"') && /default-src 'none'/.test(page.headers.get('content-security-policy')));
    // Reports are limited to 5 per hour per IP: each run reports from its own address.
    const runIp = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
    const report = (body, extra) => post('/api/nodes/report', body, { Cookie: '', 'X-Forwarded-For': runIp, ...extra });
    assert.equal((await report({ server: 's99.hashcodcodespace.dev', reason: 'phishing', details: 'Pide contraseñas del banco' })).status, 404);
    assert.equal((await report({ server: 's1.hashcodcodespace.dev', reason: 'nope', details: 'Pide contraseñas del banco' })).status, 400);
    assert.equal((await report({ server: 's1.hashcodcodespace.dev', reason: 'phishing', details: 'corto' })).status, 400);
    assert.equal((await report({ server: 's1.hashcodcodespace.dev', reason: 'spam', details: 'Muchos anuncios molestos aquí' }, { 'X-Requested-With': '' })).status, 403, 'same-origin form only');
    const r1 = await report({ server: 'https://s1.hashcodcodespace.dev/login', reason: 'spam', details: 'Muchos anuncios molestos aquí', contact: 'testigo@example.com' });
    assert(r1.ok, JSON.stringify(r1));

    // Browser: the public form, then the admin's Denuncias view (suspend from a report).
    browser = await chromium.launch();
    const p1 = await browser.newPage({ viewport: { width: 390, height: 860 } });
    const formIp = `198.51.100.${1 + Math.floor(Math.random() * 250)}`;
    await p1.route(u => u.href.startsWith(origin + '/api/'), async route => route.fulfill({ response: await route.fetch({ headers: { ...route.request().headers(), 'x-forwarded-for': formIp } }) }));
    await p1.goto(origin + '/denunciar?s=1');
    await p1.click('#send'); await p1.locator('#msg', { hasText: 'Elige un motivo' }).waitFor();
    await p1.selectOption('#reason', 'phishing');
    await p1.fill('#details', 'La página imita el inicio de sesión de un banco y pide la clave.');
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await p1.screenshot({ path: path.join(shots, 'report-form-390.png'), fullPage: true }); }
    await p1.click('#send'); await p1.locator('.done', { hasText: 'Gracias' }).waitFor();
    assert(await p1.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const list = (await adminCall('GET', '/api/admin/node-reports')).json();
    assert.equal(list.reports.length, 2); assert.equal(list.reports[0].reason, 'phishing'); assert.equal(list.reports[0].server.ownerEmail, 'dora@example.com');
    assert.equal((await adminCall('GET', '/api/admin/nodes')).json().totals.openReports, 2);
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await admin.route(u => u.href.startsWith(origin), async route => {
      const url = route.request().url();
      if (url === origin + '/admin-test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
      if (/\/api\/admin\/node(s|-reports|-report)?(\?|$)/.test(url)) { const q = route.request(); const res = await adminCall(q.method(), new URL(url).pathname, q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : undefined); return route.fulfill({ status: res.status, contentType: 'application/json', body: res.text }); }
      if (url.includes('/api/admin/')) return route.fulfill({ json: { ok: true } });
      return route.continue();
    });
    await admin.goto(origin + '/admin-test#denuncias');
    await admin.locator('.hadm-report', { hasText: 'imita el inicio de sesión' }).waitFor({ timeout: 30000 });
    if (shots) await admin.screenshot({ path: path.join(shots, 'reports-admin.png'), fullPage: true });
    await admin.locator('.hadm-report', { hasText: 'imita el inicio de sesión' }).locator('button:has-text("Suspender servidor")').click();
    await admin.fill('.hadm-node-confirm input', 'Phishing confirmado');
    await admin.click('.hadm-node-confirm button:has-text("Confirmar")');
    await admin.locator('.hadm-nodes-message', { hasText: 'Servidor suspendido' }).waitFor();
    assert.equal(edge(), 'http_status:503', 'suspended from the report: 503 at the edge');
    s = (await mine())[0]; assert.equal(s.status, 'suspended'); assert.match(s.suspendedReason, /Suplantación.*Phishing confirmado/);
    await admin.click('.hadm-docs-filter:has-text("Abiertas")');
    await admin.locator('.hadm-report', { hasText: 'anuncios molestos' }).locator('button:has-text("Descartar")').click();
    await admin.click('.hadm-node-confirm button:has-text("Confirmar")');
    await admin.locator('.hadm-docs-empty', { hasText: 'No hay denuncias abiertas' }).waitFor();
    await admin.goto(origin + '/admin-test#servidores');
    await admin.locator('.hadm-node .hadm-tag', { hasText: '/ 3 GB (propio)' }).waitFor({ timeout: 30000 });
    if (shots) await admin.screenshot({ path: path.join(shots, 'servers-admin-usage.png'), fullPage: true });
    console.log('OK hashcod servers abuse controls: gateway byte count → monthly usage, edge 503 over the limit, admin limit/reset, per-visitor rate limit, report links, /denunciar form, admin suspend/dismiss from reports');
  } finally {
    await browser?.close();
    if (agent) await agent.stopAndWait().catch(() => {});
    server.kill(); cfServer.close(); app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
