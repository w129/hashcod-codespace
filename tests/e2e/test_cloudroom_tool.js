'use strict';
// Cloudroom (button right of Constancias): connect the account's own Cloudroom core (fake core over HTTPS), put two agents in
// the same room (same folder), talk to them, and see what they write saved to Files automatically — Chromium over HTTPS
// (php-cgi gateway), desktop and phone. A wrong token is refused; disconnect forgets the core.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.CLOUDROOM_SHOT_DIR || os.tmpdir();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cloudroom-ui-'));
  fs.mkdirSync(path.join(tmp, 'core'));
  const servers = [];
  let browser;
  try {
    const core = await httpsPhp({ script: path.join(root, 'tests/fixtures/cloudroom-fake.php'), cwd: path.join(root, 'tests/fixtures'), env: { CR_DIR: path.join(tmp, 'core'), CR_TOKEN: 'tok-sala' }, tls });
    servers.push(core);
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', HASHCOD_CLOUDROOM_ALLOW_TEST_LOOPBACK: '1', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    assert(base.startsWith('https://') && core.url.startsWith('https://'), 'HTTPS only, the core too');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    browser = await chromium.launch();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      await ctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: width === 1440 ? '11111111-2222-4333-8444-555555555555' : '22222222-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5CloudroomTrigger', { timeout: 30000 });
      const [s, c] = await Promise.all(['#d5SealTrigger', '#d5CloudroomTrigger'].map(sel => page.locator(sel).boundingBox()));
      assert(Math.abs(s.y - c.y) < 4 && c.x > s.x, 'the Cloudroom button sits right of Constancias: ' + JSON.stringify([s, c]));

      // Files asks for a code per file and uploads it (its own tests cover that): stand-ins that record what Files receives,
      // and that only one upload runs at a time
      await page.evaluate(() => {
        window.__saved = []; window.__busy = 0; window.__overlap = false;
        const totp = { requestSetup: async () => ({ code: '123456', priceUsdCents: 0 }) };
        const fast = { upload: async file => {
          if (window.__busy++) window.__overlap = true;
          await new Promise(r => setTimeout(r, 150));
          window.__saved.push({ name: file.name, text: await file.text() }); window.__busy--;
          return { file: { cloud: true } };
        } };
        // pinned: Files loads its own modules later and would replace plain assignments
        Object.defineProperty(window, 'HashcodFileVaultTotp', { configurable: true, get: () => totp, set: () => {} });
        Object.defineProperty(window, 'HashcodFileVaultFastUpload', { configurable: true, get: () => fast, set: () => {} });
      });
      await page.click('#d5CloudroomTrigger');
      await page.waitForSelector('.crm-connect-form');
      // a wrong token is refused, the right one connects
      await page.fill('.crm-connect-form input[type=url]', core.url);
      await page.fill('.crm-connect-form input[type=password]', 'equivocado');
      await page.click('.crm-connect-form button[type=submit]');
      await page.waitForSelector('.crm-error');
      assert((await page.locator('.crm-error').innerText()).includes('token'), 'a wrong token is explained');
      await page.fill('.crm-connect-form input[type=password]', 'tok-sala');
      await page.click('.crm-connect-form button[type=submit]');
      await page.waitForSelector('.crm-new select option[value="claude-code"]', { state: 'attached', timeout: 20000 });
      assert((await page.locator('.crm-conn').innerText()).includes('127.0.0.1'), 'the room shows the connected core');
      assert(!(await page.content()).includes('tok-sala'), 'the token never comes back to the page');

      // two agents in the same room; the first gets a task with its first message
      await page.selectOption('.crm-new select >> nth=0', 'claude-code');
      await page.fill('.crm-new-prompt input', 'Crea una nota de bienvenida');
      await page.click('.crm-new button[type=submit]');
      await page.waitForSelector('.crm-agent:has-text("Claude Code")', { timeout: 20000 });
      await page.waitForSelector('.crm-agent:has-text("Hola, soy claude-code")', { timeout: 20000 });
      await page.waitForSelector('.crm-files li.saved:has-text("nota-1.md")', { timeout: 20000 })
        .catch(async e => { throw new Error(`(${width}px) files: ` + JSON.stringify(await page.locator('.crm-files li').allInnerTexts()) + ' saved: ' + JSON.stringify(await page.evaluate(() => window.__saved)) + ' notice: ' + await page.locator('.hfv-explorer-notice').allInnerTexts().catch(() => [])); });
      await page.selectOption('.crm-new select >> nth=0', 'codex');
      await page.click('.crm-new button[type=submit]');
      await page.waitForFunction(() => document.querySelectorAll('.crm-agent').length === 2, null, { timeout: 20000 });
      const state = JSON.parse(fs.readFileSync(path.join(tmp, 'core', 'state.json'), 'utf8'));
      const folders = [...new Set(Object.values(state.sessions).filter(x => x.state !== 'closed').map(x => x.workspace))];
      assert.equal(folders.length, 1, 'both agents work in the same folder: ' + JSON.stringify(folders));
      assert(Object.values(state.sessions).every(x => x.system_prompt_seen), 'every agent gets the room instructions');
      const codex = page.locator('.crm-agent:has-text("Codex")');
      await codex.locator('textarea').fill('Escribe el plan del proyecto');
      await codex.locator('button[type=submit]').click();
      await page.waitForSelector('.crm-agent:has-text("Codex") .crm-files li.saved:has-text("plan-1.md")', { timeout: 20000 });
      assert((await codex.innerText()).includes('Recibí: «Escribe el plan del proyecto»'), 'the reply arrives in its card');
      const saved = await page.evaluate(() => window.__saved);
      assert(saved.some(f => f.name === 'nota-1.md' && f.text.includes('Crea una nota de bienvenida')) && saved.some(f => f.name === 'plan-1.md'), 'what the agents wrote reached Files, with its content: ' + JSON.stringify(saved.map(f => f.name)));
      assert.equal(await page.evaluate(() => window.__overlap), false, 'one upload at a time');
      await page.screenshot({ path: path.join(shots, `cloudroom-${width}.png`) });
      if (width === 390) {
        const overflow = await page.evaluate(() => { const box = document.querySelector('#d5CloudroomTool'); const right = box.getBoundingClientRect().right + 1;
          return [...box.querySelectorAll('*')].filter(n => n.getBoundingClientRect().right > right).slice(0, 4).map(n => n.className); });
        assert.deepEqual(overflow, [], 'the room fits a phone');
      }
      // close an agent; disconnect forgets the core
      await codex.locator('button:has-text("Cerrar")').click();
      await page.waitForFunction(() => document.querySelectorAll('.crm-agent').length === 1, null, { timeout: 10000 });
      await page.click('.crm-head button:has-text("Desconectar")');
      await page.waitForSelector('.crm-connect-form');
      await page.keyboard.press('Escape');
      await ctx.close();
      fs.rmSync(path.join(tmp, 'core', 'state.json'), { force: true });
    }
    console.log('Cloudroom (HTTPS, Chromium): button right of Constancias, wrong token refused, core connected (token never returned), two agents in one folder, replies, files auto-saved to Files, close, disconnect; desktop and phone OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
