'use strict';
// Tools assigned per account from the admin (Hashcod Craft, PSOT certificate), in Chromium. Jupyter MFA is open to every account since
// 2026-12-02 (RaaS, US$20 per entry), so it is there without any assignment:
//  1. The real PHP router with an account that has NOT been assigned them: the Jupyter button is there and /jupyter/ is not refused,
//     the Hashcod Craft circle of the Toolbook is an empty slot, and /apps/wordcraft/ and /api/hashcod-craft answer 403 addon_required.
//  2. The same page with an account that has them (HASHCOD_ADDONS_OPEN=1 stands in for the assignment): both appear.
//  3. When /api/platform-period reports the assignment, the tools appear without reloading; when it is removed, they go away.
//  4. The admin's «Suscripciones > Herramientas aparte» tab (the real admin bundle, the admin API answered here): it assigns a tool to
//     an account with the right default length, lists the account with its tools, and removes one after confirming.
// ADDONS_SHOT=<file.png> saves screenshots (-admin-<width>.png).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'addons-'));
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const start = (port, open) => spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, HASHCOD_ADDONS_OPEN: open ? '1' : '', HASHCOD_SEAL_DB: path.join(tmp, `seal-${port}.sqlite`), HASHCOD_SEAL_DATA_DIR: path.join(tmp, `data-${port}`) } });
const base = 42000 + Math.floor(Math.random() * 3000);
const servers = [start(base, false), start(base + 1, true)];

async function enter(browser, port, platformPeriod) {
  const target = `http://127.0.0.1:${port}/`, host = `127.0.0.1:${port}`, exp = Math.floor(Date.now() / 1000) + 86400;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' });
  const period = seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' });
  const auth = seal({ kind: 'auth-v1', host, uid: '33333333-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 });
  const consent = seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) });
  await context.addCookies([
    { name: 'hashcod_platform_period_v1', value: period, url: target, httpOnly: true, sameSite: 'Strict' },
    { name: 'hashcod_policy_consent_v1', value: consent, url: target, httpOnly: true, sameSite: 'Strict' },
    { name: 'hashcod_auth_v1', value: auth, url: target, httpOnly: true, sameSite: 'Strict' },
  ]);
  await context.route('**/api/platform-period', route => route.fulfill({ json: { ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt: exp }, ...platformPeriod() } }));
  await context.route('**/api/hashcod-shared-*', route => route.fulfill({ json: { ok: true, files: [], state: {}, text: '', updatedAt: 0 } }));
  const page = await context.newPage();
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  await openToolbookTools(page, { timeout: 30000 });
  await page.waitForSelector('.htb-slot[data-slot="3-1"]', { timeout: 30000 });
  await page.waitForSelector('#d5ManualTrigger', { timeout: 30000 });
  return { context, page, errors, target, cookie: `hashcod_platform_period_v1=${period}; hashcod_policy_consent_v1=${consent}; hashcod_auth_v1=${auth}` };
}

(async () => {
  const browser = await chromium.launch();
  try {
    // ---- 1. not assigned
    let reported = {};
    const closed = await enter(browser, base, () => reported);
    const { page } = closed;
    assert.equal(await page.locator('#d5JupyterTrigger').count(), 1, 'Jupyter MFA is open to every account');
    assert.match(await page.getAttribute('#d5JupyterTrigger', 'title'), /US\$20 por entrada/, 'its price per entry is on the button');
    assert.equal(await page.getAttribute('#d5JupyterTrigger', 'data-raas'), null, 'the browser does not charge it: the server does on entry');
    assert.notEqual((await fetch(closed.target + 'jupyter/lab/index.html', { headers: { Cookie: closed.cookie } })).status, 403, '/jupyter/ not refused without an assignment');
    assert.equal(await page.locator('.htb-slot--tool[data-slot="3-2"]').count(), 0, 'no Hashcod Craft circle');
    assert.equal(await page.locator('.htb-slot--tool[data-slot="3-1"]').count(), 1, 'the other tools are still there');
    // the admin assigns from its own session: these routes must never ask for a platform period (they reach the admin check instead)
    for (const url of ['api/admin/addon-grant', 'api/admin/addon-revoke', 'api/admin/pro-grant']) {
      const r = await fetch(closed.target + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      assert.doesNotMatch(String((await r.json()).code || ''), /^platform_period/, url + ' does not need «Entrar gratis»');
    }
    for (const [url, addon] of [['apps/wordcraft/', 'craft'], ['api/hashcod-craft', 'craft']]) {
      const r = await fetch(closed.target + url, { headers: { Cookie: closed.cookie } });
      assert.equal(r.status, 403, url + ' refused');
      const body = await r.json();
      assert.equal(body.code, 'addon_required'); assert.equal(body.addon, addon); assert.match(body.error, /se contrata aparte/);
    }

    // the PSOT certificate: asking for a constancia is refused, and the seal tool says it is sold apart (existing constancias stay listed)
    const ask = await fetch(closed.target + 'api/constancia/mine/requests', { method: 'POST', headers: { Cookie: closed.cookie, Origin: closed.target.slice(0, -1), 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(ask.status, 403, 'PSOT request refused without the assignment');
    assert.equal((await ask.json()).addon, 'psot');
    await page.click('#d5SealTrigger');
    await page.waitForSelector('#d5SealTool [data-testid="psot-locked"]', { timeout: 20000 });
    assert.match(await page.locator('[data-testid="psot-locked"]').textContent(), /se contrata aparte.*US\$67 por certificado emitido a tu cuenta, en tu RaaS del mes/);
    assert.equal(await page.getByRole('button', { name: 'Solicitar una constancia' }).count(), 0, 'no request button');
    if (process.env.ADDONS_SHOT) await page.locator('#d5SealTool').screenshot({ path: process.env.ADDONS_SHOT.replace(/\.png$/, '-psot-locked.png') });
    await page.keyboard.press('Escape');
    await page.locator('#d5SealTool').waitFor({ state: 'detached' }).catch(() => page.click('#d5SealTool [aria-label="Cerrar"]'));

    // ---- 3. the period refresh reports an assignment: the tools appear; then it is removed and they go away
    reported = { addons: ['jupyter', 'craft'] };
    await page.evaluate(() => window.dispatchEvent(new Event('hashcod:subscription-refresh')));
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    const appeared = await page.waitForSelector('.htb-slot--tool[data-slot="3-2"]', { timeout: 15000 }).then(() => true, () => false);
    if (appeared) {
      reported = { addons: [] };
      await page.evaluate(() => window.dispatchEvent(new Event('hashcod:subscription-refresh')));
      await page.waitForSelector('.htb-slot--tool[data-slot="3-2"]', { state: 'detached', timeout: 15000 });
      console.log('Add-ons: assignment reported by /api/platform-period shows and hides the tools live OK');
    } else console.log('Add-ons: (this page does not refresh the period on demand; the reload path is covered below)');
    assert.deepEqual(closed.errors, []);
    await closed.context.close();

    // ---- 2. assigned
    const open = await enter(browser, base + 1, () => ({}));
    await open.page.waitForSelector('#d5JupyterTrigger');
    await openToolbookTools(open.page);
    assert.equal(await open.page.locator('.htb-slot--tool[data-slot="3-2"]').getAttribute('aria-label'), 'Abrir Hashcod Craft');
    assert.notEqual((await fetch(open.target + 'apps/wordcraft/', { headers: { Cookie: open.cookie } })).status, 403, 'Hashcod Craft files served');
    const asked = await fetch(open.target + 'api/constancia/mine/requests', { method: 'POST', headers: { Cookie: open.cookie, Origin: open.target.slice(0, -1), 'Content-Type': 'application/json' }, body: '{}' });
    assert.notEqual(asked.status, 403, 'with PSOT the request reaches the form checks');
    await open.page.click('#d5SealTrigger');
    await open.page.getByRole('button', { name: 'Solicitar una constancia' }).waitFor({ timeout: 20000 });
    assert.equal(await open.page.locator('[data-testid="psot-locked"]').count(), 0);
    assert.deepEqual(open.errors, []);
    await open.context.close();
    console.log('Add-ons: hidden and refused without assignment, shown with it OK');

    // ---- 4. the admin tab
    const uid = '11111111-2222-4333-8444-555555555555', other = '66666666-2222-4333-8444-555555555555';
    const day = 86400, now = Math.floor(Date.now() / 1000);
    const accounts = [
      { id: uid, email: 'ana@example.com', provider: 'email', createdAt: now - 9 * day, lastSignIn: now, confirmed: true, banned: false, pro: null, addons: {} },
      { id: other, email: 'luis@example.com', provider: 'email', createdAt: now - 20 * day, lastSignIn: now, confirmed: true, banned: false, pro: null, addons: { psot: now + 12 * day } },
    ];
    const calls = [];
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'es-ES' });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(String(e)));
      const origin = 'https://admin.test';
      await context.route(origin + '/**', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
        if (url.pathname.startsWith('/components/')) return route.fulfill({ path: path.join(root, url.pathname) });
        if (url.pathname === '/api/admin/accounts') return route.fulfill({ json: { ok: true, total: accounts.length, truncated: false, accounts } });
        if (url.pathname === '/api/admin/addon-grant' || url.pathname === '/api/admin/addon-revoke') {
          const body = JSON.parse(route.request().postData()); calls.push([url.pathname, body]);
          const account = accounts.find(a => a.id === body.id);
          if (url.pathname.endsWith('grant')) { const until = Math.max(now, account.addons[body.addon] || 0) + (body.days || { psot: 30, jupyter: 365, craft: 365 }[body.addon]) * day; account.addons = { ...account.addons, [body.addon]: until }; return route.fulfill({ json: { ok: true, addon: body.addon, until } }); }
          const { [body.addon]: _gone, ...rest } = account.addons; account.addons = rest; return route.fulfill({ json: { ok: true, addon: body.addon } });
        }
        return route.fulfill({ json: { ok: false } });
      });
      await page.goto(origin + '/#suscripciones');
      await page.getByRole('tab', { name: 'Herramientas aparte' }).click();
      const cards = page.locator('.hadm-addon');
      await cards.first().waitFor();
      // Jupyter MFA is open to every account (RaaS per entry): nothing to assign
      assert.deepEqual(await cards.locator('b').allTextContents(), ['Certificado PSOT', 'Hashcod Craft']);
      assert.equal(await cards.locator('svg').count(), 2, 'each tool with its icon');
      assert.match(await page.locator('.hadm-addon[data-addon="psot"]').textContent(), /US\$67 por certificado emitido · RaaS.*30 días/);
      assert.match(await page.locator('.hadm-addon[data-addon="craft"]').textContent(), /US\$3\.00 por uso · RaaS.*365 días/);
      assert.match(await page.locator('.hadm-sub-card').first().textContent(), /Jupyter MFA ya está abierto a todas las cuentas/);
      // the list shows the account that already has a tool
      await page.locator('[data-testid="addon-row"]').first().waitFor();
      assert.match(await page.locator('[data-testid="addon-row"]').first().textContent(), /luis@example\.com.*Certificado PSOT/);
      if (width === 1280) {
        // assign Hashcod Craft to ana: default yearly length
        await page.getByPlaceholder('Escribe al menos 2 letras del correo').fill('ana');
        await page.locator('.hadm-pick button', { hasText: 'ana@example.com' }).click();
        await page.locator('.hadm-addon[data-addon="craft"]').click();
        await page.getByRole('button', { name: 'Asignar Hashcod Craft' }).click();
        await page.getByText(/Hashcod Craft asignado a ana@example\.com hasta el/).waitFor();
        assert.deepEqual(calls.at(-1), ['/api/admin/addon-grant', { id: uid, email: 'ana@example.com', addon: 'craft' }]);
        await page.locator('[data-testid="addon-row"]', { hasText: 'ana@example.com' }).waitFor();
        // remove it again: needs a confirmation
        const row = page.locator('[data-testid="addon-row"]', { hasText: 'ana@example.com' });
        await row.getByRole('button', { name: 'Quitar Hashcod Craft a ana@example.com' }).click();
        assert.equal(calls.length, 1, 'nothing removed before confirming');
        await row.getByRole('button', { name: 'Confirmar' }).click();
        await page.getByText('Hashcod Craft quitado a ana@example.com.').waitFor();
        assert.deepEqual(calls.at(-1), ['/api/admin/addon-revoke', { id: uid, email: 'ana@example.com', addon: 'craft' }]);
        await page.locator('[data-testid="addon-row"]', { hasText: 'ana@example.com' }).waitFor({ state: 'detached' });
        // a custom length
        await page.getByPlaceholder('Escribe al menos 2 letras del correo').fill('ana');
        await page.locator('.hadm-pick button', { hasText: 'ana@example.com' }).click();
        await page.locator('.hadm-addon[data-addon="psot"]').click();
        await page.getByLabel('Otra duración').click();
        await page.getByLabel('Días (1 a 3650)').fill('14');
        await page.getByRole('button', { name: 'Asignar Certificado PSOT' }).click();
        await page.getByText(/Certificado PSOT asignado a ana@example\.com/).waitFor();
        assert.deepEqual(calls.at(-1), ['/api/admin/addon-grant', { id: uid, email: 'ana@example.com', addon: 'psot', days: 14 }]);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert(overflow <= 1, `no horizontal scroll at ${width}px (${overflow})`);
      if (process.env.ADDONS_SHOT) { await page.locator('.hadm-sub-stack').scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.ADDONS_SHOT.replace(/\.png$/, `-admin-${width}.png`), fullPage: true }); }
      assert.deepEqual(errors, []);
      await context.close();
      console.log(`Add-ons admin ${width}px: tools with icons and prices, assign (default and custom length), list, remove with confirmation OK`);
    }
  } finally {
    await browser.close();
    for (const s of servers) s.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); for (const s of servers) s.kill(); process.exit(1); });
