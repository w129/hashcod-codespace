'use strict';
// «Acceso USSD» real de punta a punta: router.php por HTTPS (php-cgi, con su CSP), la librería USSD real con su almacén de archivos,
// el límite y la bitácora RaaS reales, y Chromium con una cuenta con sesión.
//  - la tarjeta va justo debajo de «Tu límite» y encima de «Invitar», con el código de USSD_SHORTCODE y el número SMS_NUMBER;
//  - vincular (número E.164 + PIN de 4 dígitos), errores del servidor a la vista, número enmascarado;
//  - el webhook POST /ussd (form-urlencoded y JSON, text/plain, CON/END) con el gasto y el límite reales de la cuenta;
//  - USSD_WEBHOOK_SECRET: sin el secreto, 401; 5 PIN malos bloquean y la tarjeta lo muestra; un PIN nuevo desbloquea;
//  - desvincular con confirmación; sin sesión, solo un aviso; a 390 px cabe sin desbordar; sin errores ni bloqueos de CSP.
//   node tests/e2e/test_ussd_access_browser.js        (USSD_SHOTS=<dir> guarda capturas)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.USSD_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ussd-'));
  let app, browser;
  const secret = crypto.randomBytes(24).toString('hex');
  const baseEnv = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
    APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_STATE_DATABASE_URL: '',
    HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', HASHCOD_PEAK_OFF: '1', USSD_SHORTCODE: '*1290#', USSD_WEBHOOK_SECRET: secret, SMS_NUMBER: '+1 809 555 0100' };
  const uid = crypto.randomUUID();
  const phone = '+1809' + (2000000 + crypto.randomInt(7999999));
  const dirs = ['platform-raas', 'platform-journal', 'platform-visits'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());
  const ussdFile = path.join(root, 'data_storage', 'platform-ussd', 'ussd.json');
  const ussdSaved = fs.existsSync(ussdFile) ? fs.readFileSync(ussdFile) : null;
  try {
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: baseEnv, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...baseEnv } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    const policy = { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }) };
    const cookies = [
      { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-USSD-2026', exp, ca: 0, ep: 0 }) },
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(16) }) },
      policy,
    ].map(c => ({ ...c, url: base, httpOnly: true, sameSite: 'Strict' }));

    // el agregador (Africa's Talking y similares): POST /ussd, sin sesión ni CSRF
    const dial = async (text, { json = false, auth = secret, from = phone, sessionId = 'ATUid_' + crypto.randomBytes(6).toString('hex') } = {}) => {
      const fields = { sessionId, serviceCode: '*1290#', phoneNumber: from, text };
      const headers = auth ? { 'X-USSD-Secret': auth } : {};
      const r = await fetch(base + '/ussd', { method: 'POST',
        headers: { ...headers, 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
        body: json ? JSON.stringify(fields) : new URLSearchParams(fields).toString() });
      return { status: r.status, type: r.headers.get('content-type') || '', body: await r.text() };
    };

    const open = async (viewport, withSession = true) => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, deviceScaleFactor: shots ? 2 : 1 });
      await ctx.addCookies(withSession ? cookies : cookies.filter(c => c.name === policy.name));
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      // El acceso USSD vive en la pestaña «Cuenta» de la barra lateral (SideNav.jsx), en su propio desplegable
      await page.locator('#hcs-tab-cuenta').click();
      const fold = page.locator('[data-fold="ussd"] .hcs-fold__toggle');
      if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click();
      const card = page.locator('#d5FirstScreenUssd');
      await card.locator('.v-ussd__card:is([data-state="ready"],[data-state="session"])').waitFor({ timeout: 30000 });
      const api = (url, init = {}) => page.evaluate(([u, i]) => fetch(u, { credentials: 'same-origin', ...i, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(i.headers || {}) } })
        .then(async r => ({ status: r.status, body: await r.json().catch(() => null) })), [url, init]);
      return { ctx, page, card, api, errors, csp };
    };

    let s = await open({ width: 1440, height: 1000 });
    const { page, card, api } = s;
    // en la pestaña «Cuenta»: justo debajo de «Tu límite» y encima de «Invitar» (cuenta Premium+)
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#hcs-panel-cuenta [data-panel]')].map(n => n.dataset.panel)), ['budget', 'ussd', 'invite'], 'va entre «Tu límite» e «Invitar»');
    assert.equal(await page.evaluate(() => Boolean(document.querySelector('[data-panel="ussd"] #d5FirstScreenUssd'))), true);
    assert.equal(await card.locator('.v-calendar-example__eyebrow').textContent(), 'Acceso USSD');
    assert.equal(await card.locator('.v-ussd__who strong').textContent(), 'Consulta sin internet');
    assert.equal(await card.locator('[data-testid="ussd-shortcode"]').textContent(), 'Marca *1290# desde tu teléfono');
    assert.equal(await card.locator('[data-testid="ussd-status"]').textContent(), 'No vinculado');
    const save = card.locator('[data-testid="ussd-save"]'), note = card.locator('[data-testid="ussd-note"]');
    const phoneIn = card.locator('[data-testid="ussd-phone-input"]'), pinIn = card.locator('[data-testid="ussd-pin-input"]');
    assert.equal(await save.textContent(), 'Vincular teléfono');
    assert.equal(await save.getAttribute('data-state'), 'empty');
    assert.deepEqual(await pinIn.evaluate(e => [e.type, e.inputMode, e.maxLength, e.autocomplete]), ['password', 'numeric', 4, 'new-password']);
    assert.equal(await card.locator('text=/simulador|probar/i').count(), 0, 'sin simulador ni botones de prueba');
    if (shots) await card.screenshot({ path: path.join(shots, 'ussd-sin-vincular.png') });

    // antes de vincular, el número no existe para el webhook
    assert.equal((await dial('')).body, 'END Numero no vinculado a ninguna cuenta.');

    // validación en la tarjeta y en el servidor
    await phoneIn.fill('809-555');
    await pinIn.pressSequentially('12ab34');
    assert.equal(await pinIn.inputValue(), '1234', 'el PIN solo admite 4 dígitos');
    await save.click();
    assert.equal(await note.textContent(), 'Escribe el número en formato internacional, por ejemplo +18095551234.');
    await phoneIn.fill(phone);
    await save.click();
    await note.filter({ hasText: 'Ese PIN es muy fácil de adivinar. Elige otro.' }).waitFor();
    assert.equal(await note.getAttribute('data-tone'), 'bad');
    // vincular de verdad
    await pinIn.fill('4826');
    assert.equal(await save.getAttribute('data-state'), 'ready');
    const linking = page.waitForResponse(r => r.url().endsWith('/api/ussd/vincular') && r.request().method() === 'POST');
    await save.click();
    assert.equal((await linking).status(), 200);
    const masked = phone.slice(0, 5) + '***' + phone.slice(-4);
    await card.locator('[data-testid="ussd-phone"]').waitFor();
    assert.equal(await card.locator('[data-testid="ussd-status"]').textContent(), 'Vinculado · ' + masked);
    assert.equal(await note.textContent(), `Listo: ${masked} vinculado.`);
    assert.equal(await card.locator('.v-ussd__how').first().textContent(), 'Marca *1290#, escribe tu PIN y elige: 1 límite, 2 gasto, 3 resumen.');
    assert.equal(await card.locator('[data-testid="ussd-sms"]').textContent(), 'O envía un SMS al +1 809 555 0100 con tu PIN y la opción, por ejemplo «PIN 3». Funciona en cualquier teléfono, sin internet.');
    const cfg = await api('/api/ussd/config');
    assert.deepEqual([cfg.status, cfg.body.linked, cfg.body.phone, cfg.body.shortcode, cfg.body.sms, cfg.body.locked], [200, true, masked, '*1290#', '+1 809 555 0100', false]);
    assert.ok(!JSON.stringify(cfg.body).includes(phone.slice(5, 8) + phone.slice(-4)), 'la API no devuelve el número completo');
    assert.ok(!fs.readFileSync(ussdFile, 'utf8').includes('"4826"'), 'el PIN no se guarda en claro');
    if (shots) await card.screenshot({ path: path.join(shots, 'ussd-vinculado.png') });

    // gasto y límite reales: límite US$50 en «Tu límite» y una herramienta de US$1.99 cobrada en la bitácora
    assert.equal((await api('/api/platform-raas', { method: 'POST', body: JSON.stringify({ budget: 50 }) })).status, 200);
    assert.equal((await api('/api/platform-raas', { method: 'POST', body: JSON.stringify({ button: '3-2' }) })).status, 200);
    assert.equal((await api('/api/platform-raas')).body.totalUsd, 1.99);

    // el webhook: form-urlencoded y JSON, text/plain, 200
    let r = await dial('');
    assert.deepEqual([r.status, r.body], [200, 'CON Hashcod\nIngresa tu PIN de 4 digitos:']);
    assert.match(r.type, /^text\/plain/);
    r = await dial('4826', { json: true });
    assert.deepEqual([r.status, r.body], [200, 'CON Gasto RaaS del mes:\n1. Ver limite y disponible\n2. Ver gasto actual\n3. Resumen completo']);
    assert.match(r.type, /^text\/plain/);
    assert.equal((await dial('4826*1')).body, 'END Limite: US$50.00\nDisponible: US$48.01');
    assert.equal((await dial('4826*2', { json: true })).body, 'END Gasto RaaS del mes: US$1.99');
    assert.equal((await dial('4826*3')).body, 'END Gasto: US$1.99 de US$50.00\nQuedan: US$48.01');
    assert.equal((await dial('4826*7')).body, 'END Opcion no valida.');
    assert.equal((await dial('4826*1', { from: '+18090000001' })).body, 'END Numero no vinculado a ninguna cuenta.');
    // el número sin «+» como lo mandan algunos agregadores
    assert.equal((await dial('4826*2', { from: phone.slice(1) })).body, 'END Gasto RaaS del mes: US$1.99');
    // USSD_WEBHOOK_SECRET: sin él o con otro, nada
    r = await dial('4826*3', { auth: '' });
    assert.deepEqual([r.status, r.body], [401, 'END No autorizado.']);
    r = await dial('4826*3', { auth: 'x'.repeat(48) });
    assert.deepEqual([r.status, r.body], [401, 'END No autorizado.']);
    r = await fetch(base + '/ussd?token=' + secret, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ sessionId: 's1', phoneNumber: phone, text: '' }).toString() });
    assert.deepEqual([r.status, await r.text()], [200, 'CON Hashcod\nIngresa tu PIN de 4 digitos:'], 'el secreto también vale como ?token=');
    r = await fetch(base + '/ussd', { headers: { 'X-USSD-Secret': secret } });
    assert.equal(r.status, 405, 'solo POST');
    assert.equal((await dial('4826*1;drop')).body, 'END Opcion no valida.');

    // la tarjeta muestra el último uso
    await page.reload({ waitUntil: 'domcontentloaded' });
    await card.locator('[data-testid="ussd-phone"]').waitFor({ timeout: 30000 });
    await card.locator('.v-ussd__note', { hasText: 'Última consulta:' }).waitFor();

    // cambiar el PIN (sin escribir el número otra vez)
    await card.locator('[data-testid="ussd-change-pin"]').click();
    assert.equal(await phoneIn.count(), 0, 'cambiar el PIN no pide el número');
    assert.equal(await save.textContent(), 'Guardar PIN nuevo');
    await pinIn.fill('7391');
    await save.click();
    await note.filter({ hasText: 'PIN actualizado.' }).waitFor();
    assert.equal((await dial('4826')).body, 'END PIN incorrecto.', 'el PIN viejo ya no sirve');
    assert.match((await dial('7391')).body, /^CON Gasto RaaS/);

    // 5 PIN malos: bloqueado, la tarjeta lo muestra; un PIN nuevo desbloquea
    for (let i = 0; i < 5; i++) assert.equal((await dial(String(5000 + i) + '*3')).body, 'END PIN incorrecto.');
    assert.equal((await dial('7391*3')).body, 'END Acceso bloqueado por intentos fallidos. Restablece tu PIN en la plataforma.');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await card.locator('[data-testid="ussd-status"][data-status="locked"]').waitFor({ timeout: 30000 });
    assert.equal(await card.locator('[data-testid="ussd-status"]').textContent(), 'Bloqueado · ' + masked);
    if (shots) await card.screenshot({ path: path.join(shots, 'ussd-bloqueado.png') });
    await pinIn.fill('2580');
    await save.click();
    await card.locator('[data-testid="ussd-status"][data-status="linked"]').waitFor();
    assert.equal((await dial('2580*3')).body, 'END Gasto: US$1.99 de US$50.00\nQuedan: US$48.01', 'desbloqueado con el PIN nuevo');

    // el número de otra cuenta: rechazado por el servidor
    const other = await api('/api/ussd/vincular', { method: 'POST', body: JSON.stringify({ phone: '+12', pin: '4826' }) });
    assert.deepEqual([other.status, other.body.error], [400, 'Escribe el número en formato internacional, por ejemplo +18095551234.']);

    // desvincular, con confirmación
    await card.locator('[data-testid="ussd-unlink"]').click();
    await card.locator('.v-ussd__confirm', { hasText: `¿Desvincular ${masked}?` }).waitFor();
    if (shots) await card.screenshot({ path: path.join(shots, 'ussd-confirmar.png') });
    await card.locator('[data-testid="ussd-unlink-confirm"]').click();
    await card.locator('[data-testid="ussd-status"]', { hasText: 'No vinculado' }).waitFor();
    assert.equal(await note.textContent(), 'Teléfono desvinculado.');
    assert.equal((await dial('2580*3')).body, 'END Numero no vinculado a ninguna cuenta.');
    assert.deepEqual([s.errors, s.csp], [[], []], 'sin errores ni bloqueos de CSP');
    await s.ctx.close();

    // sin sesión: solo un aviso, y la API no deja vincular
    s = await open({ width: 1440, height: 1000 }, false);
    if (await s.page.locator('#d5FirstScreenUssd').count()) {
      await s.card.locator('[data-testid="ussd-session"]').waitFor();
      assert.equal(await s.card.locator('[data-testid="ussd-phone-input"]').count(), 0);
    }
    const anon = await s.api('/api/ussd/vincular', { method: 'POST', body: JSON.stringify({ phone, pin: '4826' }) });
    assert.equal(anon.status, 401);
    await s.ctx.close();

    // 390 px: cabe sin desbordar
    s = await open({ width: 390, height: 844 });
    await s.card.scrollIntoViewIfNeeded();
    const box = await s.card.locator('.v-ussd__card').boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, 'la tarjeta cabe a 390 px');
    assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sin desplazamiento horizontal');
    const h = await s.card.locator('[data-testid="ussd-pin-input"]').boundingBox();
    assert.ok(h.height >= 44, 'campos de 44 px en pantallas táctiles');
    if (shots) await s.card.screenshot({ path: path.join(shots, 'ussd-390.png') });
    assert.deepEqual([s.errors, s.csp], [[], []]);
    console.log('Acceso USSD: bajo «Tu límite», vincular/PIN/bloqueo/desvincular, webhook form y JSON (text/plain, CON/END) con gasto y límite reales, secreto, 1440/390 px OK');
  } finally {
    if (browser) await browser.close();
    if (app) await app.close();
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { recursive: true, force: true });
    if (ussdSaved !== null) fs.writeFileSync(ussdFile, ussdSaved); else fs.rmSync(ussdFile, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
