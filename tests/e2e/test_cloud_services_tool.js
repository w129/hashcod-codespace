'use strict';
// Hashcod Cloud Services (Floci console launcher): the platform over HTTPS (php-cgi gateway), Chromium, desktop and phone.
// Without an operator-assigned private worker (HASHCOD_FLOCI_WORKSPACES unset, as in production today) the button opens the
// dialog, the status API answers «not configured», no console frame is created and /cloud-services/ answers 503 — never fake
// resources. A signed-out visitor gets 401. On a phone the nine first-screen tools wrap in two lines without overflow.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.CLOUD_SERVICES_SHOT_DIR || os.tmpdir();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-services-ui-'));
  let app, browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '', HASHCOD_FLOCI_WORKSPACES: '', HASHCOD_ADDONS_OPEN: '1' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    assert.equal((await fetch(base + '/api/floci-console?action=status')).status, 401, 'signed out: 401');
    browser = await chromium.launch();
    for (const [width, height] of [[1440, 900], [390, 844], [360, 740]]) {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      await ctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5CloudServicesTrigger', { timeout: 30000 });
      const ids = ['d5JupyterTrigger', 'd5ManualTrigger', 'd5FormsTrigger', 'd5SealTrigger', 'd5CloudroomTrigger', 'd5UbuntuTrigger', 'd5MailflareTrigger', 'd5SherlockTrigger', 'd5CloudServicesTrigger'];   // Jupyter first (left of the Manual)
      const boxes = await Promise.all(ids.map(id => page.locator('#' + id).boundingBox()));
      assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.hashcod-forms-row > button')].map(b => b.id)), ids, 'order of the tools');
      const [s, c] = [boxes[7], boxes[8]];
      assert(Math.abs(s.y - c.y) < 4 && c.x > s.x, 'Cloud Services sits right of Sherlock: ' + JSON.stringify([s, c]));
      for (const [i, b] of boxes.entries()) assert(b.x >= 0 && b.x + b.width <= width + 0.5, `${ids[i]} is on screen at ${width}px: ` + JSON.stringify(b));
      if (width < 1180) {
        assert(boxes.every(b => b.width >= 40 && b.height >= 44), 'phone: full-size touch targets: ' + JSON.stringify(boxes.map(b => [Math.round(b.width), Math.round(b.height)])));
        assert(boxes.slice(0, 5).every(b => Math.abs(b.y - boxes[0].y) < 4) && boxes.slice(5).every(b => Math.abs(b.y - boxes[5].y) < 4) && boxes[5].y > boxes[0].y + 40, 'phone: two lines of tools');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal scroll');
      }
      await page.screenshot({ path: path.join(shots, `cloud-services-row-${width}.png`), clip: { x: 0, y: Math.max(0, boxes[0].y - 30), width, height: 170 } });
      await page.click('#d5CloudServicesTrigger');
      const dialog = page.locator('dialog.hcs-dialog[open]');
      await dialog.locator('h3:has-text("Tu nube empieza aquí")').waitFor({ timeout: 20000 });
      assert.equal((await dialog.locator('.hcs-status').innerText()).trim(), 'Sin conexión');
      assert.equal(await dialog.locator('iframe').count(), 0, 'no console frame without an assigned environment');
      const status = await page.evaluate(async () => (await fetch('/api/floci-console?action=status', { credentials: 'same-origin' })).json());
      assert.deepEqual([status.ok, status.configured, status.ready], [true, false, false]);
      assert.equal((await ctx.request.get(base + '/cloud-services/')).status(), 503, 'the console itself is not reachable without an environment');
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(shots, `cloud-services-${width}.png`) });
      await page.keyboard.press('Escape');
      await page.waitForSelector('dialog.hcs-dialog', { state: 'detached' });
      await ctx.close();
    }
    console.log('Cloud Services (HTTPS, Chromium): button right of Sherlock; signed out 401; no assigned environment → dialog says so, no frame, console 503; nine tools in two full-size lines on phones (390 and 360px) without overflow; desktop one line');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
