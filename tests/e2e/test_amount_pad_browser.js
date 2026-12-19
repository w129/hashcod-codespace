'use strict';
// «Tu límite» (el teclado bajo Horas pico, first-screen-branched-menu-build/AmountPad.tsx), real de punta a punta: router.php por HTTPS
// (php-cgi, con su CSP), la librería RaaS real con su almacén de archivos y Chromium con una cuenta con sesión.
//  - va justo debajo de Horas pico; sin límite dice cuánto lleva el mes;
//  - la cara cambia con un toque (la original o una de mujer del mismo estilo), es local (nada a api.dicebear.com) y queda guardada;
//  - se escribe con el teclado (en pantalla y físico), las comas salen solas, se rechaza lo que no cabe y «Guardar» lo guarda en el servidor;
//  - es un tope real: el servidor responde 402 «raas_budget» a lo que lo pasaría, la Toolbook no abre la herramienta (con aviso) y
//    Jupyter MFA no abre una entrada nueva; quitar el límite lo deja todo como antes;
//  - a 390 px cabe sin desbordar.
//   node tests/e2e/test_amount_pad_browser.js        (PAD_SHOTS=<dir> guarda capturas)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { openToolbookTools } = require('./lib/toolbook');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.PAD_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pad-'));
  // una Jupyter MFA mínima (dos páginas index.html) para probar la entrada de verdad sin construir JupyterLite
  fs.mkdirSync(path.join(tmp, 'jupyter', 'lab'), { recursive: true });
  for (const f of ['index.html', 'lab/index.html']) fs.writeFileSync(path.join(tmp, 'jupyter', f), '<!doctype html><title>lab</title><p>JupyterLab</p>');
  let app, browser;
  const baseEnv = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
    APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_STATE_DATABASE_URL: '',
    HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', HASHCOD_PEAK_OFF: '1', HASHCOD_JUPYTER_DIR: path.join(tmp, 'jupyter') };
  const uid = crypto.randomUUID();
  const dirs = ['platform-raas', 'platform-journal', 'platform-visits'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());
  try {
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: baseEnv, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...baseEnv } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    const cookies = Object.entries({
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-PAD-2026', exp, ca: 0, ep: 0 }),
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(16) }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' }));

    const open = async viewport => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, deviceScaleFactor: shots ? 2 : 1 });
      await ctx.addCookies(cookies);
      const page = await ctx.newPage(), errors = [], csp = [], outside = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      page.on('request', r => { if (/dicebear/i.test(r.url())) outside.push(r.url()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      // «Tu límite» vive en la pestaña «Cuenta» de la barra lateral (SideNav.tsx), en su propio desplegable
      await page.locator('#hcs-tab-cuenta').click();
      const fold = page.locator('[data-fold="budget"] .hcs-fold__toggle');
      if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click();
      const pad = page.locator('#d5FirstScreenBudget');
      await pad.locator('.v-pad__card[data-state="ready"]').waitFor({ timeout: 30000 });
      const api = (url, init = {}) => page.evaluate(([u, i]) => fetch(u, { credentials: 'same-origin', ...i, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(i.headers || {}) } })
        .then(async r => ({ status: r.status, body: await r.json().catch(() => null) })), [url, init]);
      return { ctx, page, pad, api, errors, csp, outside };
    };

    let s = await open({ width: 1440, height: 1000 });
    const { page, pad, api } = s;
    // primero en la pestaña «Cuenta» de la barra lateral
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#hcs-panel-cuenta [data-panel]')].map(n => n.dataset.panel).slice(0, 2)), ['budget', 'ussd'], 'Tu límite va primero en Cuenta, antes del acceso USSD');
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-panel="budget"] #d5FirstScreenBudget'))), true);
    assert.equal(await pad.locator('.v-calendar-example__eyebrow').textContent(), 'Tu límite');
    const note = pad.locator('[data-testid="pad-note"]'), amount = pad.locator('[data-testid="pad-amount"]'), save = pad.locator('[data-testid="pad-save"]');
    assert.equal(await note.textContent(), 'Sin límite · este mes llevas US$0.00');
    assert.equal(await save.textContent(), 'Escribe una cantidad');
    assert.equal(await amount.textContent(), 'US$0');

    // la cara: original → mujer, guardada en el servidor
    const face = pad.locator('[data-testid="pad-face"]');
    assert.equal(await face.getAttribute('data-face'), 'original');
    assert.equal(await face.getAttribute('aria-label'), 'Cambiar a la cara de mujer');
    assert.equal(await face.locator('svg').count(), 1, 'la cara es un SVG local');
    const saving = page.waitForResponse(r => r.url().endsWith('/api/platform-raas') && r.request().method() === 'POST');
    await face.click();
    await pad.locator('[data-testid="pad-face"][data-face="mujer"]').waitFor();
    assert.equal((await saving).status(), 200);
    assert.equal((await api('/api/platform-raas')).body.budget.avatar, 'mujer', 'la cara quedó guardada');

    // teclear: pantalla y teclado físico, comas, centavos, rechazo
    await pad.getByRole('button', { name: '1', exact: true }).click();
    await page.keyboard.type('2345');
    assert.equal(await amount.textContent(), 'US$12,345');
    await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace'); await page.keyboard.press('Backspace');
    assert.equal(await amount.textContent(), 'US$12');
    await page.keyboard.type(',5');
    assert.equal(await amount.textContent(), 'US$12.50', 'la coma es el punto y el centavo que falta sale tenue');
    await page.keyboard.type('59');   // solo dos centavos: el 9 no entra
    assert.equal(await amount.textContent(), 'US$12.55');
    assert.equal(await amount.getAttribute('data-shake') !== null, true, 'lo que no cabe sacude el importe');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
    await page.keyboard.type('9999999');
    await page.keyboard.type('9');
    assert.equal(await amount.textContent(), 'US$9,999,999', 'siete cifras enteras como mucho');
    for (let i = 0; i < 7; i++) await page.keyboard.press('Backspace');
    // un importe de un toque y guardar
    await pad.getByRole('button', { name: 'US$10', exact: true }).click();
    assert.equal(await amount.textContent(), 'US$10');
    await pad.getByRole('button', { name: 'Borrar' }).click();
    assert.equal(await amount.textContent(), 'US$1');
    await pad.getByRole('button', { name: 'Borrar' }).click();
    await page.keyboard.type('3');
    assert.equal(await save.textContent(), 'Guardar US$3');
    if (shots) await pad.screenshot({ path: path.join(shots, 'pad-escribiendo.png') });
    await save.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="pad-save"]')?.dataset.state === 'saved', null, { polling: 16 });
    assert.equal(await save.textContent(), 'Guardado US$3');
    assert.equal(await note.textContent(), 'Llevas US$0.00 de US$3.00 · quedan US$3.00');
    assert.equal(await pad.locator('.v-pad__who strong').textContent(), 'Límite US$3.00');
    assert.equal((await api('/api/platform-raas')).body.budget.limit, 3, 'guardado en el servidor');
    await pad.locator('[data-testid="pad-save"][data-state="empty"]').waitFor({ timeout: 4000 });

    // el tope en el servidor: Craft (US$1.99) cabe una vez en US$3; la segunda no
    assert.equal((await api('/api/platform-raas', { method: 'POST', body: JSON.stringify({ button: '3-2' }) })).status, 200);
    const over = await api('/api/platform-raas', { method: 'POST', body: JSON.stringify({ button: '3-2' }) });
    assert.equal(over.status, 402); assert.equal(over.body.code, 'raas_budget');
    assert.equal(over.body.error, 'Llegaste a tu límite de gasto del mes (US$3.00). Súbelo en «Tu límite» para seguir.');
    assert.equal(over.body.totalUsd, 1.99, 'lo que pasaría del límite no se cobró');
    // la pantalla: el teclado lo sabe; con US$2.09 de límite quedan US$0.10 y drawDB (Toolbook) no se abre
    await page.evaluate(() => window.dispatchEvent(new Event('hashcod:raas-recorded')));
    await pad.locator('[data-testid="pad-note"]', { hasText: 'quedan US$1.01' }).waitFor();
    await page.keyboard.type('2.09');
    await save.click();
    await pad.locator('[data-testid="pad-note"]', { hasText: 'Llevas US$1.99 de US$2.09 · quedan US$0.10' }).waitFor();
    const drawdb = (await api('/api/platform-raas')).body.prices['1-4'];
    assert.ok(drawdb.price > 0.10, 'drawDB cuesta más de lo que queda');
    await openToolbookTools(page);
    const slot = page.locator('button.htb-slot--tool[data-slot="1-4"]');
    await slot.waitFor({ timeout: 30000 }); await slot.click();
    const toast = page.locator('#hashcodBudgetToast[data-open="true"]');
    await toast.waitFor();
    assert.equal(await toast.textContent(), `Llegaste a tu límite de gasto (US$2.09): ${drawdb.label} cuesta US$${drawdb.price.toFixed(2)} y te quedan US$0.10. Súbelo en «Tu límite».`);
    await page.waitForTimeout(800);
    assert.equal(await page.locator('[role="dialog"]:visible').count(), 0, 'la herramienta no se abrió');
    assert.equal((await api('/api/platform-raas')).body.totalUsd, 1.99, 'nada se cobró');
    if (shots) await page.screenshot({ path: path.join(shots, 'pad-aviso.png') });
    // Jupyter MFA (US$0.50): una entrada nueva no se abre
    const jup = await page.evaluate(() => fetch('/jupyter/lab/index.html').then(async r => ({ status: r.status, text: await r.text() })));
    assert.equal(jup.status, 402); assert.match(jup.text, /Llegaste a tu límite de gasto/); assert.doesNotMatch(jup.text, /JupyterLab/);
    assert.equal((await api('/api/platform-raas')).body.totalUsd, 1.99, 'ni se cobró la entrada');

    // quitar el límite: todo como antes (Jupyter entra y cobra US$0.50)
    await pad.locator('[data-testid="pad-remove"]').click();
    await pad.locator('.v-pad__who strong', { hasText: 'Sin límite' }).waitFor();
    assert.equal(await pad.locator('[data-testid="pad-remove"]').count(), 0);
    const jup2 = await page.evaluate(() => fetch('/jupyter/lab/index.html').then(async r => ({ status: r.status, text: await r.text() })));
    assert.equal(jup2.status, 200); assert.match(jup2.text, /JupyterLab/);
    assert.equal((await api('/api/platform-raas')).body.totalUsd, 2.49, 'sin límite, la entrada se cobra');
    assert.equal((await api('/api/platform-raas')).body.budget.avatar, 'mujer', 'quitar el límite no cambia la cara');
    // otro límite inválido por la API: rechazado
    const bad = await api('/api/platform-raas', { method: 'POST', body: JSON.stringify({ budget: 0 }) });
    assert.deepEqual([bad.status, bad.body.error], [400, 'El límite debe estar entre US$0.01 y US$9,999,999.99.']);
    assert.deepEqual([s.errors, s.csp, s.outside], [[], [], []], 'sin errores, sin bloqueos de CSP y sin pedir nada a DiceBear');
    await s.ctx.close();

    // 390 px: la cara recordada, sin desbordar
    s = await open({ width: 390, height: 844 });
    await s.pad.scrollIntoViewIfNeeded();
    assert.equal(await s.pad.locator('[data-testid="pad-face"]').getAttribute('data-face'), 'mujer', 'la cara sigue guardada al volver');
    const box = await s.pad.locator('.v-pad__card').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, 'la tarjeta cabe a 390 px');
    assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sin desplazamiento horizontal');
    if (shots) await s.pad.screenshot({ path: path.join(shots, 'pad-390.png') });
    assert.deepEqual([s.errors, s.csp, s.outside], [[], [], []]);
    console.log('Tu límite: primero en la pestaña Cuenta, cara local cambiable y guardada, teclado (pantalla y físico), guardar, tope real (402, Toolbook, Jupyter MFA), quitar, 1440/390 px OK');
  } finally {
    if (browser) await browser.close();
    if (app) await app.close();
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
