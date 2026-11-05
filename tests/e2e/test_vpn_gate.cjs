'use strict';
// VPN gate against the real PHP router (detection stubbed per IP with APP_ENV=test) and in Chromium:
// VPN/Tor/proxy visitors get the "Desactiva tu VPN" page (HTML) or 403 vpn_blocked (API); a direct connection enters;
// public/static/admin surfaces stay reachable; the administrator is never gated; a VPN switched on mid-session closes
// the platform on the next check, and switching it off + "Ya la desactivé" lets the visitor back in.
// Run: node tests/e2e/test_vpn_gate.cjs   (HASHCOD_VPN_SCREENSHOT_DIR=… saves screenshots)
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const port = 9300 + Math.floor(Math.random() * 400);
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const VPN = '203.0.113.10', TOR = '203.0.113.11', PROXY = '203.0.113.12', CLEAN = '198.51.100.20', ADMIN = '38.196.115.4';
const APPROVED_AI = '8.8.4.4', EXPIRED_AI = '8.8.8.8'; // Synthetic loopback request fixtures only; not real provider approvals.
const env = { ...process.env, APP_ENV: 'test', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
  HASHCOD_AI_BROWSER_EGRESS_ALLOW: JSON.stringify([
    {provider:'fixture-ai',expiresAt:Math.floor(Date.now()/1000)+3600,ips:[APPROVED_AI]},
    {provider:'expired-ai',expiresAt:Math.floor(Date.now()/1000)-60,ips:[EXPIRED_AI]},
  ]),
  HASHCOD_VPN_GATE_STUB: JSON.stringify({ [APPROVED_AI]:'vpn', [EXPIRED_AI]:'vpn', [VPN]: 'vpn', [TOR]: 'tor', [PROXY]: 'proxy', [ADMIN]: 'vpn', [CLEAN]: null }) };
const php = (code, ...args) => execFileSync('php', ['-r', code, ...args], { cwd: root, env, encoding: 'utf8' }).trim();
const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o));
const shots = process.env.HASHCOD_VPN_SCREENSHOT_DIR;
// Verdicts are cached per IP: start from a clean cache for the test addresses.
const clearCache = () => { for (const ip of [VPN, TOR, PROXY, CLEAN, ADMIN, APPROVED_AI, EXPIRED_AI]) fs.rmSync(path.join(root, 'data_storage/security/vpn-gate', crypto.createHash('sha256').update(ip).digest('hex').slice(0, 40) + '.json'), { force: true }); };

(async () => {
  clearCache();
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await new Promise(r => setTimeout(r, 120)); } }
    const as = (ip, p, headers = {}) => fetch(origin + p, { redirect: 'manual', headers: { 'X-Forwarded-For': ip, Accept: 'text/html', ...headers } });

    // Blocked: HTML page and API.
    let r = await as(VPN, '/'); let html = await r.text();
    assert.equal(r.status, 403); assert.match(html, /Desactiva tu VPN para entrar/); assert.match(html, /una VPN/);
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/, 'the gate page has its own strict CSP');
    assert.match(await (await as(TOR, '/')).text(), /<b>Tor<\/b>/, 'Tor is named');
    assert.match(await (await as(PROXY, '/')).text(), /un proxy/, 'proxies too');
    r = await as(VPN, '/api/platform-period', { Accept: 'application/json' }); let j = await r.json();
    assert.equal(r.status, 403); assert.equal(j.code, 'vpn_blocked'); assert.equal(j.kind, 'vpn');
    r = await as(VPN, '/api/hashcod-file-code', { Accept: '*/*' }); assert.equal((await r.json()).code, 'vpn_blocked', 'every API route is gated');
    // The gate's own status answers blocked visitors.
    j = await (await as(VPN, '/api/vpn-gate')).json(); assert.deepEqual([j.ok, j.blocked, j.kind], [true, true, 'vpn']);
    // Approved AI egress receives a network-policy exception, not an account/session.
    j = await (await as(APPROVED_AI, '/api/vpn-gate')).json();
    assert.equal(j.blocked, false, 'periodic status must honor the same AI exception');
    r = await as(APPROVED_AI, '/api/platform-auth?action=session', { Accept:'application/json' });
    const approvedBody = await r.text();
    assert(!approvedBody.includes('vpn_blocked'), 'session route must be reachable from approved egress');
    const approvedAuth = JSON.parse(approvedBody);
    assert.notEqual(approvedAuth.signedIn, true, 'network exception must not create a signed-in account');
    j = await (await as(EXPIRED_AI, '/api/vpn-gate')).json();
    assert.equal(j.blocked, true, 'expired egress is blocked');
    r = await as(VPN, '/api/platform-auth?ai_browser=1', { Accept:'application/json', 'User-Agent':'ChatGPT Agent', 'X-Hashcod-AI-Browser':'trusted' });
    assert.equal((await r.json()).code, 'vpn_blocked', 'spoofed names, headers and query parameters grant no exception');
    // Direct connection enters.
    r = await as(CLEAN, '/'); assert.notEqual(r.status, 403); assert.doesNotMatch(await r.text(), /Desactiva tu VPN/);
    j = await (await as(CLEAN, '/api/vpn-gate')).json(); assert.equal(j.blocked, false);
    // Never gated: static assets, public verification, robots, admin dashboard surfaces.
    for (const p of ['/components/vpn-gate.js', '/robots.txt', '/.well-known/did.json', '/verify/HC-2026-000001', '/api/constancia/public/HC-2026-000001', '/admin']) {
      const res = await as(VPN, p); const body = await res.text();
      assert(!(res.status === 403 && /vpn_blocked|Desactiva tu VPN/.test(body)), 'not gated: ' + p);
    }
    // The administrator is never gated, even through a VPN.
    const ticket = php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN);
    r = await as(ADMIN, '/api/vpn-gate-probe', { Accept: 'application/json', 'X-L8-Render-CF-IP': ADMIN, Cookie: `__Host-hashcod_admin_ticket=${ticket}` });
    assert.notEqual((await r.text()).includes('vpn_blocked'), true, 'admin passes');
    r = await as(ADMIN, '/api/vpn-gate-probe', { Accept: 'application/json', 'X-L8-Render-CF-IP': ADMIN });
    assert.equal((await r.json()).code, 'vpn_blocked', 'the same network without the admin credential is gated');

    // Browser: enter clean, VPN switches on mid-session -> gate; off + "Ya la desactivé" -> back in.
    browser = await chromium.launch();
    for (const width of [1280, 390]) {
      clearCache();
      const context = await browser.newContext({ viewport: { width, height: 860 } });
      const now = Math.floor(Date.now() / 1000);
      await context.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: 'vpn-test' }), url: origin, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: crypto.randomUUID(), acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' }]);
      const page = await context.newPage();
      let ip = CLEAN;
      await page.route(u => u.href.startsWith(origin), async route => route.fulfill({ response: await route.fetch({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }) }));
      await page.goto(origin + '/');
      await page.waitForFunction(() => window.__hashcodVpnGate === true, null, { timeout: 30000 });
      assert.equal(await page.locator('#vg-title').count(), 0, 'direct connection: the platform loads');
      ip = VPN;                                                        // the user switches a VPN on
      await page.evaluate(() => window.dispatchEvent(new Event('online')));
      await page.waitForSelector('#vg-title', { timeout: 20000 });
      assert.equal(await page.locator('#vg-title').textContent(), 'Desactiva tu VPN para entrar');
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      await page.click('#vg-retry');                                   // still on: stays, says so
      await page.locator('#vg-status', { hasText: 'Todavía detectamos una VPN' }).waitFor();
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `vpn-gate-${width}.png`) }); }
      ip = CLEAN;                                                      // switched off
      await Promise.all([page.waitForNavigation(), page.click('#vg-retry')]);
      await page.waitForFunction(() => window.__hashcodVpnGate === true, null, { timeout: 30000 });
      assert.equal(await page.locator('#vg-title').count(), 0, 'back in the platform');
      console.log(`OK vpn gate ${width}px: enter direct, VPN mid-session closes the platform, off + retry reopens it`);
      await context.close();
    }
    console.log('OK vpn gate: HTML/API blocking (VPN, Tor, proxy), direct entry, exempt surfaces, admin exemption');
  } finally {
    await browser?.close();
    server.kill();
    clearCache();
  }
})().catch(error => { console.error(error); process.exit(1); });
