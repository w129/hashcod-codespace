'use strict';
// Hashcod servers — Gratis / Pro plans, end to end (real PHP router, fake Cloudflare API, Chromium for both UIs):
//  - Gratis: 1 server, private only, 1 GB/month; a second pairing or "public" is refused with a plan code;
//  - Pro (paid period cookie): up to 5 servers, public allowed, 20 GB/month; recorded on the owner's servers so the
//    agents (no browser) get the same plan;
//  - Pro lapses: nothing is deleted — servers beyond the plan answer 503 at the edge and public becomes private;
//  - the account UI shows the plan strip, the Pro-only option and the upsell; the admin sees Pro/Gratis per server.
// Run: node tests/e2e/test_nodes_plans.cjs   (HASHCOD_NODES_SCREENSHOT_DIR=… saves screenshots)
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
const port = rnd(), cfPort = rnd();
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const ACCOUNT = 'a'.repeat(32), ZONE = 'b'.repeat(32), ADMIN_IP = '38.196.115.4';
const shots = process.env.HASHCOD_NODES_SCREENSHOT_DIR;
const env = { ...process.env, APP_ENV: 'test', HASHCOD_STATE_DATABASE_URL: 'off', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
  CLOUDFLARE_API_TOKEN: 'cf-test-token', CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_ZONE_ID: ZONE, HASHCOD_CLOUDFLARE_API_BASE: `http://127.0.0.1:${cfPort}` };
for (const k of Object.keys(env)) if (/^HASHCOD_NODES_/.test(k)) delete env[k];   // the defaults are what is tested
const php = (code, ...args) => execFileSync('php', ['-r', code, ...args], { cwd: root, env, encoding: 'utf8' }).trim();
const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o));
const now = () => Math.floor(Date.now() / 1000);
const UID = 'eeeeeeee-1111-4222-8333-444444444444';
const AUTH = 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid: UID, email: 'eva@example.com', exp: now() + 3600, ca: 0, ep: 0 });
const PRO = AUTH + '; hashcod_platform_period_v1=' + seal({ kind: 'platform-period-v1', host, state: 'active', days: 30, expiresAt: now() + 30 * 86400, token: 't'.repeat(24), proExpiresAt: now() + 30 * 86400 });
let cookie = AUTH;
const post = (p, body, extra = {}) => fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Requested-With': 'XMLHttpRequest', Cookie: cookie, ...extra }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
const list = () => fetch(origin + '/api/nodes', { headers: { Cookie: cookie } }).then(r => r.json());
const ticket = php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP);
const adminGet = p => new Promise((resolve, reject) => {
  http.request({ host: '127.0.0.1', port, path: p, headers: { Host: 'hashcodcodespace.dev', 'X-L8-Render-CF-IP': ADMIN_IP, Cookie: `__Host-hashcod_admin_ticket=${ticket}`, 'Sec-Fetch-Site': 'same-origin' } }, res => {
    let t = ''; res.on('data', c => { t += c; }); res.on('end', () => resolve(JSON.parse(t)));
  }).on('error', reject).end();
});
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Fake Cloudflare API: remembers each tunnel's ingress by hostname.
const edgeOf = new Map();
const cfServer = http.createServer((req, res) => {
  let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
    const ok = result => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, result })); };
    const u = req.url; let m;
    if (req.method === 'POST' && u.endsWith('/cfd_tunnel')) return ok({ id: crypto.randomUUID() });
    if (req.method === 'POST' && u.endsWith('/dns_records')) return ok({ id: crypto.randomBytes(16).toString('hex') });
    if (req.method === 'PUT' && /cfd_tunnel\/[a-f0-9-]{36}\/configurations$/.test(u)) { const first = JSON.parse(body).config.ingress[0]; edgeOf.set(first.hostname, first.service); return ok({}); }
    if (req.method === 'GET' && (m = u.match(/cfd_tunnel\/([a-f0-9-]{36})\/token$/))) return ok('eyJ' + m[1]);
    return ok({});
  });
});
const edge = n => edgeOf.get(`s${n}.hashcodcodespace.dev`);
const LIVE = 'http://127.0.0.1:47616';

/** Links a server the way the agent does (pair-start in the account, claim from the "machine"). */
const link = async name => {
  const start = await post('/api/nodes', { action: 'pair-start' });
  if (!start.ok) return start;
  const claim = await post('/api/nodes/agent', { action: 'claim', code: start.code, name, os: 'Linux', agent: '0.2.0', port: 3000 }, { Cookie: '' });
  return claim;
};
const heartbeat = token => post('/api/nodes/agent', { action: 'heartbeat', tunnel: 'running' }, { Cookie: '', Authorization: `Bearer ${token}` });

(async () => {
  fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  await new Promise(r => cfServer.listen(cfPort, '127.0.0.1', r));
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await sleep(120); } }

    // ---- Gratis
    let d = await list();
    assert.deepEqual([d.plan.pro, d.plan.servers, d.plan.gb, d.plan.public, d.max], [false, 1, 1, false, 1], 'Gratis defaults');
    assert.deepEqual([d.plans.pro.servers, d.plans.pro.gb, d.plans.pro.public], [5, 20, true], 'Pro defaults');
    const first = await link('Equipo uno');
    assert(first.ok, JSON.stringify(first));
    let s1 = (await list()).servers[0];
    assert.deepEqual([s1.plan.pro, s1.plan.overPlan, s1.usage.limit], [false, false, 1e9]);
    assert.equal(edge(s1.number), LIVE, 'the free server is published');
    const second = await post('/api/nodes', { action: 'pair-start' });
    assert.deepEqual([second.status, second.code], [409, 'plan_limit']); assert.match(second.error, /Gratis permite 1 servidor/);
    const pub = await post('/api/nodes', { action: 'settings', id: s1.id, port: 3000, visibility: 'public' });
    assert.deepEqual([pub.status, pub.code], [409, 'plan_public']);
    assert.equal((await heartbeat(first.token)).visibility, 'private');

    // ---- Pro (paid on this device): recorded on the owner's servers, more servers, public, 20 GB.
    cookie = PRO;
    d = await list();
    assert.deepEqual([d.plan.pro, d.max], [true, 5]);
    s1 = d.servers[0];
    assert.deepEqual([s1.plan.pro, s1.usage.limit], [true, 20e9], 'Pro raises the monthly limit');
    const tokens = [first.token];
    for (let i = 2; i <= 5; i++) { const c = await link(`Equipo ${i}`); assert(c.ok, JSON.stringify(c)); tokens.push(c.token); }
    const sixth = await post('/api/nodes', { action: 'pair-start' });
    assert.deepEqual([sixth.status, sixth.code], [409, 'plan_limit']); assert.match(sixth.error, /plan Pro permite 5/);
    assert((await post('/api/nodes', { action: 'settings', id: s1.id, port: 3000, visibility: 'public' })).ok, 'Pro can publish for everyone');
    const hb = await heartbeat(first.token);
    assert.deepEqual([hb.visibility, hb.publish.visibility, hb.publish.run], ['public', 'public', true]);
    // The agent has no browser: its heartbeat gets Pro from the record, even with no cookie at all.
    cookie = AUTH;
    assert.equal((await list()).plan.pro, true, 'Pro stays recorded on the account’s servers after the paid device is gone');
    d = await list();
    for (const s of d.servers) assert.equal(edge(s.number), LIVE, `#${s.number} live under Pro`);

    // ---- Pro lapses: the record is in the past. Nothing is deleted; the oldest server keeps its place.
    php("require 'hashcod-nodes-lib.php'; foreach (hnodesForOwner($argv[1]) as $n) hnodesUpdate('node:'.$n['id'], function($x){ $x['owner_pro_until'] = time() - 60; return $x; });", UID);
    for (const t of tokens) await heartbeat(t);
    d = await list();
    assert.equal(d.servers.length, 5, 'no server is deleted');
    assert.deepEqual([d.plan.pro, d.max], [false, 1]);
    const byNumber = [...d.servers].sort((a, b) => a.number - b.number);
    assert.deepEqual(byNumber.map(s => s.plan.overPlan), [false, true, true, true, true], 'only the oldest stays in the free plan');
    assert.equal(edge(byNumber[0].number), LIVE);
    for (const s of byNumber.slice(1)) assert.equal(edge(s.number), 'http_status:503', `#${s.number} answers 503 at the edge`);
    const hb1 = await heartbeat(first.token);
    assert.deepEqual([hb1.visibility, hb1.publish.visibility], ['private', 'private'], 'public falls back to private without Pro');
    assert.equal(byNumber[0].visibility, 'public', 'the choice is kept for when Pro comes back');
    assert.equal(byNumber[0].plan.effectiveVisibility, 'private');
    const hb2 = await heartbeat(tokens[1]);
    assert.equal(hb2.publish.run, false); assert.match(hb2.message, /fuera de tu plan/);
    const blocked = await post('/api/nodes', { action: 'open', id: byNumber[1].id });
    assert.deepEqual([blocked.status, blocked.code], [409, 'plan_limit']);
    // Deleting the in-plan server moves the next one into the plan.
    assert((await post('/api/nodes', { action: 'delete', id: byNumber[0].id })).ok);
    await heartbeat(tokens[1]);
    assert.equal(edge(byNumber[1].number), LIVE, 'the next server takes the free place');

    // Admin: plans and per-server plan.
    const admin = await adminGet('/api/admin/nodes');
    assert.deepEqual([admin.plans.free.servers, admin.plans.pro.servers], [1, 5]);
    assert(admin.servers.every(s => s.plan && s.plan.pro === false));

    // One server whose machine went quiet an hour ago: its card offers start / repair / log help.
    php("require 'hashcod-nodes-lib.php'; $k='seen:'.$argv[1]; $x=hnodesGet($k); $x['at']=time()-3600; $x['os']='Windows 11 (x64)'; hnodesPut($k,$x);", byNumber[4].id);
    assert.equal((await list()).servers.find(s => s.id === byNumber[4].id).online, false);

    // ---- Browser: account UI (Gratis with servers outside the plan) at desktop and phone width, then the admin.
    browser = await chromium.launch();
    for (const width of [1280, 390]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      const t = now();
      // The period cookie opens the platform but carries no paid Pro: the servers' plan is Gratis.
      await ctx.addCookies([
        { name: 'hashcod_auth_v1', value: AUTH.split('=').slice(1).join('='), url: origin, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: t + 86400, token: 'plans-test' }), url: origin, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: t }), url: origin, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: t + 864000 }, days: 10, expiresAt: t + 86400, serverNow: t } }));
      await page.goto(origin + '/');
      await page.waitForSelector('#d5ExpandingAction1', { timeout: 30000 });
      await page.evaluate(() => window.dispatchEvent(new Event('hashcod:nodes-open')));
      await page.locator('#d5NodesTool .hnd-plan', { hasText: 'Plan Gratis' }).waitFor({ timeout: 15000 });
      await page.locator('.hnd-publish', { hasText: 'Fuera de tu plan' }).first().waitFor();
      assert.match(await page.locator('.hnd-plan-up').textContent(), /Con Pro: 5 servidores/);
      assert(await page.locator('option[value="public"][disabled]').count() >= 1, 'public is Pro-only on Gratis');
      assert.equal(await page.locator('.hnd-card', { hasText: `Servidor #${byNumber[2].number}` }).locator('button:has-text("Abrir")').count(), 0, 'no Abrir outside the plan');
      assert(await page.locator('footer button:has-text("Conectar un equipo")').isDisabled(), 'no more servers on Gratis');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `plans-account-${width}.png`) }); }
      const quiet = page.locator('.hnd-card', { hasText: `Servidor #${byNumber[4].number}` });
      const help = quiet.locator('details.hnd-offline');
      assert.equal(await help.getAttribute('open'), '', 'silent for an hour: the help starts open');
      assert.equal(await page.locator('details.hnd-offline').count(), 1, 'only the offline server has it');
      assert.equal(await help.locator('.hnd-os-tab[aria-selected="true"]').textContent(), 'Windows', 'tab follows the server OS');
      assert.match(await help.locator('code').first().textContent(), /LOCALAPPDATA\\Hashcod\\servidor\\iniciar\.ps1/);
      assert.equal(await help.locator('a.hnd-download').getAttribute('href'), '/servidor/instalar.cmd?repair=1');
      await help.locator('.hnd-os-tab', { hasText: 'Mac / Linux' }).click();
      assert.equal(await help.locator('code').first().textContent(), 'nohup ~/.hashcod/servidor/iniciar.sh >/dev/null 2>&1 &');
      assert.match(await help.locator('code').nth(1).textContent(), /\/servidor\/instalar\.sh" \| sh$/);
      await help.scrollIntoViewIfNeeded();
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'offline help fits');
      if (shots) await help.screenshot({ path: path.join(shots, `offline-help-${width}.png`) });
      await help.locator('summary').click();
      assert.equal(await help.getAttribute('open'), null, 'folds');
      await page.evaluate(() => { window.__asked = false; window.addEventListener('hashcod:pro-required', () => { window.__asked = true; }, { once: true }); });
      await page.locator('.hnd-plan-up button:has-text("Pasar a Pro")').click();
      await page.waitForFunction(() => window.__asked === true, null, { timeout: 5000 });
      assert.equal(await page.locator('#d5NodesTool').count(), 0, 'the servers dialog closes for the checkout');
      assert.deepEqual(errors, []);
      await ctx.close();
    }
    const adminPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await adminPage.route(u => u.href.startsWith(origin), async route => {
      const url = route.request().url();
      if (url === origin + '/admin-test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
      if (url.includes('/api/admin/nodes')) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(await adminGet('/api/admin/nodes')) });
      if (url.includes('/api/admin/')) return route.fulfill({ json: { ok: true } });
      return route.continue();
    });
    await adminPage.goto(origin + '/admin-test#servidores');
    await adminPage.locator('.hadm-node', { hasText: 'Equipo 3' }).waitFor({ timeout: 30000 });
    assert.match(await adminPage.locator('#hadm-nodes-title + .hadm-note').textContent(), /Gratis 1 servidor · 1 GB\/mes · solo privado · Pro 5 servidores · 20 GB\/mes/);
    assert.match(await adminPage.locator('.hadm-node', { hasText: 'Equipo 3' }).textContent(), /Gratis.*fuera de plan/);
    await adminPage.click('.hadm-docs-filter:has-text("Fuera de plan")');
    assert.equal(await adminPage.locator('.hadm-node').count(), 3, 'three servers outside the plan');
    if (shots) await adminPage.screenshot({ path: path.join(shots, 'plans-admin-1440.png') });

    console.log('OK hashcod servers plans: Gratis (1 server, private, 1 GB), Pro (5, public, 20 GB) recorded for the agents, lapse → over-plan 503 + public→private with nothing deleted, admin plan tags, account plan strip + upsell');
  } finally {
    await browser?.close();
    server.kill(); cfServer.close();
    fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
