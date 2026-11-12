'use strict';
// Mailflare (button right of Ubuntu): the platform over HTTPS (php-cgi gateway) talking to Mailflare's admin API over HTTPS —
// the REAL, unmodified Mailflare when MAILFLARE_REAL_URL points at a running build (behind the HTTPS front below), otherwise a
// small stand-in (tests/fixtures/mailflare-fake.php). Chromium, desktop and phone:
//   service down → «Sin servicio»; up without the admin key → the user is sent to Mailflare; with the key but no license →
//   Mailflare's own 403 is explained; (stand-in with a license) the account creates <usuario>@hashcodcodespace.dev once,
//   reserved names and short passwords are refused, the password is never stored by the platform.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), https = require('node:https'), http = require('node:http');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.MAILFLARE_SHOT_DIR || os.tmpdir();

/** HTTPS in front of a loopback Mailflare (test only: the real service is https on Railway). */
function httpsFront(target) {
  const t = new URL(target);
  const server = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    const up = http.request({ host: t.hostname, port: t.port, path: req.url, method: req.method, headers: { ...req.headers, host: t.host } }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ url: `https://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mailflare-ui-'));
  const servers = []; let browser;
  try {
    const real = process.env.MAILFLARE_REAL_URL ? await httpsFront(process.env.MAILFLARE_REAL_URL) : null;
    if (real) servers.push(real);
    const fakeKey = 'mfk_' + crypto.randomBytes(16).toString('hex');
    const fake = await httpsPhp({ script: path.join(root, 'tests/fixtures/mailflare-fake.php'), cwd: path.join(root, 'tests/fixtures'), env: { MF_KEY: fakeKey, MF_DIR: tmp, MF_LICENSED: '1' }, tls });
    servers.push(fake);
    const dbEnv = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '' };
    const app = async extra => { const a = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: { ...dbEnv, ...extra }, tls }); servers.push(a); return a; };
    const scenarios = [
      ['down', await app({ MAILFLARE_URL: 'https://127.0.0.1:9' })],
      ['nokey', await app({ MAILFLARE_URL: (real || fake).url })],
      ['unlicensed', await app(real ? { MAILFLARE_URL: real.url, MAILFLARE_ADMIN_KEY: process.env.MAILFLARE_REAL_KEY } : { MAILFLARE_URL: fake.url, MAILFLARE_ADMIN_KEY: 'wrong' })],
      ['licensed', await app({ MAILFLARE_URL: fake.url, MAILFLARE_ADMIN_KEY: fakeKey })],
    ];
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...dbEnv } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    browser = await chromium.launch();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const uid = width === 1440 ? '44444444-2222-4333-8444-555555555555' : '55555555-2222-4333-8444-555555555555';
      for (const [name, a] of scenarios) {
        const host = a.url.replace('https://', '');
        const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
        await ctx.addCookies([
          { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: a.url, httpOnly: true, sameSite: 'Strict' },
          { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: a.url, httpOnly: true, sameSite: 'Strict' },
          { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid, email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: a.url, httpOnly: true, sameSite: 'Strict' }]);
        const page = await ctx.newPage();
        await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
        await page.goto(a.url + '/', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#d5MailflareTrigger', { timeout: 30000 });
        if (name === 'down') {
          const [u, m, t] = await Promise.all(['#d5UbuntuTrigger', '#d5MailflareTrigger', '.hashcod-tortoise'].map(s => page.locator(s).first().boundingBox()));
          // with Jupyter first there are ten items: desktop, one line of buttons (the Tortoise wraps below); phone, two lines of five,
          // Ubuntu opening the second one and Mailflare right of it. Either way Mailflare sits right of Ubuntu on the same line.
          assert(Math.abs(u.y - m.y) < 4 && m.x > u.x, 'the Mailflare button sits right of Ubuntu, same row: ' + JSON.stringify([u, m]));
          assert.equal(await page.evaluate(() => document.querySelector('#d5UbuntuTrigger').nextElementSibling.id), 'd5MailflareTrigger', 'Mailflare comes right after Ubuntu');
          await page.screenshot({ path: path.join(shots, `mailflare-row-${width}.png`), clip: { x: Math.max(0, u.x - 260), y: m.y - 30, width: Math.min(width - Math.max(0, u.x - 260), 520), height: 110 } });
          assert.equal(await page.evaluate(() => { const row = document.querySelector('.hashcod-forms-row'); return row.lastElementChild.contains(document.querySelector('.hashcod-tortoise')); }), true, 'the Tortoise still closes the row');
          assert(t.y + t.height / 2 >= m.y + m.height / 2 - 12, 'the Tortoise is on the same line as Mailflare or below it: ' + JSON.stringify([m, t]));
          assert(m.x + m.width <= width, 'the row fits the screen');
          assert.equal(await page.locator('#d5MailflareTrigger img[src="/assets/mailflare/mailflare-icon-96.png"]').count(), 1, "Mailflare's own logo");
          assert.equal((await ctx.request.get(a.url + '/assets/mailflare/mailflare-icon-96.png')).status(), 200, 'the logo is served');
        }
        await page.click('#d5MailflareTrigger');
        const tool = page.locator('#d5MailflareTool');
        await tool.waitFor();
        if (name === 'down') {
          await tool.locator('text=El servicio de correo aún no está en marcha').waitFor({ timeout: 15000 });
          assert.equal(await tool.locator('.mfl-pill').innerText(), 'Sin servicio');
        } else if (name === 'nokey') {
          await tool.locator('text=Tu dirección personal la crea el administrador').waitFor({ timeout: 15000 });
          assert.equal(await tool.locator('.mfl-pill').innerText(), 'En línea');
          const [popup] = await Promise.all([ctx.waitForEvent('page'), tool.locator('button:has-text("Abrir Mailflare")').click()]);
          await popup.waitForLoadState('domcontentloaded').catch(() => {});
          assert(popup.url().startsWith((real || fake).url + '/'), 'Mailflare opens in its own tab: ' + popup.url());
          await popup.close();
        } else if (name === 'unlicensed') {
          await tool.locator(real ? 'text=licencia Pro o Team' : 'text=aún no está conectada').waitFor({ timeout: 15000 });
        } else {
          await tool.locator('#mflUser').waitFor({ timeout: 15000 });
          assert.equal(await tool.locator('.mfl-address-field span').innerText(), '@hashcodcodespace.dev');
          const create = async (u, p) => { await tool.locator('#mflUser').fill(u); await tool.locator('#mflPass').fill(p); await tool.locator('button[type=submit]').click(); };
          // the browser's own checks stop a short password; the server refuses a reserved name
          await create('postmaster', 'una-clave-larga-123');
          await tool.locator('.mfl-error:has-text("reservado")').waitFor();
          const user = width === 1440 ? 'ana.dev' : 'ana-movil';
          await create(user, 'una-clave-larga-123');
          await tool.locator(`.mfl-address:has-text("${user}@hashcodcodespace.dev")`).waitFor({ timeout: 15000 });
          const accounts = JSON.parse(fs.readFileSync(path.join(tmp, 'accounts.json'), 'utf8'));
          assert.equal(accounts[user].passwordLength, 'una-clave-larga-123'.length, 'Mailflare received the password');
          const dbFile = fs.readFileSync(dbEnv.HASHCOD_SEAL_DB);
          assert(!dbFile.includes('una-clave-larga-123'), 'the platform never stores the password');
          const again = await page.evaluate(async () => (await fetch('/api/mailflare', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ action: 'create', username: 'otra', password: 'una-clave-larga-123' }) })).status);
          assert.equal(again, 409, 'one mailbox per account');
          await page.reload({ waitUntil: 'domcontentloaded' });
          await page.click('#d5MailflareTrigger');
          await tool.locator(`.mfl-address:has-text("${user}@hashcodcodespace.dev")`).waitFor({ timeout: 15000 });
        }
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(shots, `mailflare-${name}-${width}.png`) });
        if (width === 390) {
          const overflow = await page.evaluate(() => { const box = document.querySelector('#d5MailflareTool'); const right = innerWidth + 1;
            return [...box.querySelectorAll('*')].filter(n => n.getBoundingClientRect().right > right).slice(0, 4).map(n => n.className); });
          assert.deepEqual(overflow, [], 'the panel fits a phone');
        }
        await page.keyboard.press('Escape');
        await page.waitForSelector('#d5MailflareTool', { state: 'detached' });
        await ctx.close();
      }
    }
    console.log(`Mailflare (HTTPS, Chromium, ${real ? 'REAL Mailflare' : 'stand-in'}): button right of Ubuntu with its logo; down / no key / ${real ? "Mailflare's own license 403" : 'wrong key'} / licensed create (reserved name refused, one per account, password never stored); opens in its own tab; desktop and phone`);
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
