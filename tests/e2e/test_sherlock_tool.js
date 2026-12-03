'use strict';
// Sherlock (button right of Mailflare): the platform over HTTPS (php-cgi gateway) runs the Sherlock CLI in a detached background
// job and the page follows it — the REAL Sherlock (pip package sherlock-project, 400+ sites over the network) when SHERLOCK_REAL_BIN
// is given, otherwise a stand-in printing Sherlock's exact output format (tests/fixtures/sherlock-fake). Chromium, desktop and phone:
// button with the original logo; results appear while the search runs; one search at a time; bad usernames refused (no option
// injection); filter; results saved to Files as CSV; the last search is there again when the panel is reopened.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.SHERLOCK_SHOT_DIR || os.tmpdir();
const REAL = process.env.SHERLOCK_REAL_BIN || '';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sherlock-ui-'));
  const servers = []; let browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '',
      SHERLOCK_BIN: REAL || path.join(root, 'tests/fixtures/sherlock-fake/sherlock'),
      // the real Sherlock checks real sites: give it the system's CA bundle, not this test's throwaway certificate
      ...(REAL ? { REQUESTS_CA_BUNDLE: process.env.SHERLOCK_REAL_CA || '/etc/ssl/certs/ca-certificates.crt', SSL_CERT_FILE: process.env.SHERLOCK_REAL_CA || '/etc/ssl/certs/ca-certificates.crt' } : {}) };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    browser = await chromium.launch();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const uid = crypto.randomUUID();   // fresh account each run (the 6-an-hour limit is per account)
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      await ctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid, email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5SherlockTrigger', { timeout: 30000 });
      const [m, s] = await Promise.all(['#d5MailflareTrigger', '#d5SherlockTrigger'].map(sel => page.locator(sel).boundingBox()));
      assert(Math.abs(m.y - s.y) < 4 && s.x > m.x && s.x + s.width <= width, 'the Sherlock button sits right of Mailflare, same row, on screen: ' + JSON.stringify([m, s]));
      assert.equal(await page.locator('#d5SherlockTrigger img[src="/assets/sherlock/sherlock-logo-96.png"]').count(), 1, "Sherlock's original logo");
      assert.equal((await ctx.request.get(base + '/assets/sherlock/sherlock-logo-96.png')).status(), 200);
      await page.evaluate(() => {
        window.__saved = [];
        const totp = { requestSetup: async () => ({ code: '123456', priceUsdCents: 0 }) };
        const fast = { upload: async file => { window.__saved.push({ name: file.name, text: await file.text() }); return { file: { cloud: true } }; } };
        Object.defineProperty(window, 'HashcodFileVaultTotp', { configurable: true, get: () => totp, set: () => {} });
        Object.defineProperty(window, 'HashcodFileVaultFastUpload', { configurable: true, get: () => fast, set: () => {} });
      });
      const api = (body) => page.evaluate(async b => { const r = await fetch('/api/sherlock', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, body);
      for (const bad of ['--help', '-rm', 'a b', 'x'.repeat(41), 'user{?}']) assert.equal((await api({ action: 'start', username: bad })).status, 422, 'refused: ' + bad);

      await page.click('#d5SherlockTrigger');
      const tool = page.locator('#d5SherlockTool');
      await tool.locator('.shk-intro').waitFor();
      const user = REAL ? 'torvalds' : (width === 1440 ? 'ana_dev' : 'ana.movil');
      await tool.locator('#shkUser').fill(user);
      await tool.locator('.shk-go').click();
      await tool.locator('.shk-go:has-text("Buscando")').waitFor();
      // results appear while it runs, and a second search is refused meanwhile
      await tool.locator('.shk-results li').first().waitFor({ timeout: 60000 });
      const midway = await tool.locator('.shk-go').innerText();
      assert.equal((await api({ action: 'start', username: 'otro' })).status, 409, 'one search at a time');
      await tool.locator('.shk-go:has-text("Buscar")').waitFor({ timeout: REAL ? 300000 : 30000 });
      const count = await tool.locator('.shk-results li').count();
      if (!REAL) {
        assert.equal(midway, 'Buscando…');
        assert.equal(count, 9, 'every account found is listed');
        assert.equal(await tool.locator('.shk-progress-head').innerText().then(t => /12 redes revisadas/.test(t)), true, 'all sites checked');
        assert.equal(await tool.locator(`.shk-results a[href="https://github.example.com/${user}"][target=_blank][rel*=noopener]`).count(), 1, 'links open safely in a new tab');
        await tool.locator('.shk-filter').fill('git');
        await page.waitForFunction(() => document.querySelectorAll('#d5SherlockTool .shk-results li').length === 2, null, { timeout: 5000 });   // filter: GitHub, GitLab
        await tool.locator('.shk-filter').fill('');
        await page.waitForFunction(n => document.querySelectorAll('#d5SherlockTool .shk-results li').length === n, count, { timeout: 5000 });
      } else assert(count > 20, 'the real Sherlock finds accounts: ' + count);
      await tool.locator('button:has-text("Guardar en Files")').click();
      await tool.locator('button:has-text("En Files ✓")').waitFor({ timeout: 15000 });
      const saved = await page.evaluate(() => window.__saved);
      assert.equal(saved.length, 1); assert.equal(saved[0].name, `sherlock-${user}.csv`);
      assert(saved[0].text.startsWith('sitio,enlace\n') && saved[0].text.split('\n').length - 2 === count, 'the CSV has every result');
      await page.waitForTimeout(300);
      await page.screenshot({ path: path.join(shots, `sherlock-${width}.png`) });
      if (width === 390) {
        const overflow = await page.evaluate(() => [...document.querySelectorAll('#d5SherlockTool *')].filter(n => n.getBoundingClientRect().right > innerWidth + 1).slice(0, 4).map(n => n.className));
        assert.deepEqual(overflow, [], 'the panel fits a phone');
      }
      // reopen: the last search is still there
      await page.keyboard.press('Escape');
      await page.waitForSelector('#d5SherlockTool', { state: 'detached' });
      await page.click('#d5SherlockTrigger');
      await tool.locator('.shk-results li').nth(count - 1).waitFor({ timeout: 15000 });
      assert.equal(await tool.locator('#shkUser').inputValue(), user);
      await page.keyboard.press('Escape');
      await ctx.close();
    }
    console.log(`Sherlock (HTTPS, Chromium, ${REAL ? 'REAL Sherlock' : 'stand-in'}): button right of Mailflare with the original logo; detached background search followed live; one at a time; option-like and invalid usernames refused; filter; CSV saved to Files; last search on reopen; desktop and phone`);
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
