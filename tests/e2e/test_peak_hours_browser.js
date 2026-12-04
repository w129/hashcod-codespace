'use strict';
// Horas pico (docs/PEAK_HOURS.md), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP), la bitácora real y Chromium.
// El reloj de la plataforma se fija con HASHCOD_PEAK_CLOCK (solo pruebas) para estar dentro y fuera de las horas:
//  - la tarjeta «Horas pico» ocupa el sitio del MCSI skill-creation en la pantalla principal (que ya no está ahí), con ERDT, TBU, HUM y
//    Database, 48 medias horas, rojo en la hora y amarillo la hora antes, la lupa de Kokonut UI, teclado y la media hora fijada;
//  - 16:05 (TBU): un clic en una herramienta de la Toolbook o de la barra no la abre ni la cobra, sale el aviso, y el servidor
//    responde 403 «peak_pause» en las rutas de herramientas (no en el guardado automático del espacio de trabajo);
//  - 12:05 (ERDT): la herramienta abre, pero tarde; 15:10: aviso «Pausa a las 16:00 · 50 min»; 10:00: «Todo disponible»;
//  - HUM y Database salen de lo que la cuenta hizo de verdad (herramientas abiertas y un archivo subido).
//   node tests/e2e/test_peak_hours_browser.js        (PEAK_SHOTS=<dir> guarda capturas)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.PEAK_SHOTS;

// a time today in Dominican Republic (UTC−4 all year)
const rdDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const at = hhmm => Math.floor(Date.parse(`${rdDay}T${hhmm}:00-04:00`) / 1000);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'peak-'));
  let app, browser;
  const baseEnv = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
    APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_STATE_DATABASE_URL: '',
    HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
  const uid = crypto.randomUUID();
  const journalFile = path.join(root, 'data_storage', 'platform-journal', crypto.createHash('sha256').update('u:' + uid).digest('hex') + '.jsonl');
  // files this run leaves (this browser's RaaS bucket, the visitor's journal): removed at the end
  const dirs = ['platform-raas', 'platform-journal', 'platform-visits'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());
  try {
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    /** One server with the platform clock at `clock` (null: the real clock), and a signed-in page on the main screen. */
    const open = async (clock, viewport = { width: 1440, height: 1000 }) => {
      if (app) await app.close();
      app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: { ...baseEnv, HASHCOD_PEAK_CLOCK: clock === null ? '' : String(clock) }, tls });
      const base = app.url, host = base.replace('https://', '');
      const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...baseEnv } }).trim();
      const now = Math.floor(Date.now() / 1000), exp = now + 86400;
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, deviceScaleFactor: shots ? 2 : 1, timezoneId: 'America/New_York' });
      await ctx.addCookies(Object.entries({
        hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-PEAK-2026', exp, ca: 0, ep: 0 }),
        hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) }),
        hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
      }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      const card = page.locator('#d5FirstScreenPeak');
      await card.locator('.v-peak__track').first().waitFor({ timeout: 30000 });
      const api = (url, init = {}) => page.evaluate(([u, i]) => fetch(u, { credentials: 'same-origin', ...i, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(i.headers || {}) } }).then(async r => ({ status: r.status, body: await r.json().catch(() => null), retry: r.headers.get('retry-after') })), [url, init]);
      return { page, card, ctx, errors, csp, api, base };
    };
    const raasTotal = async api => (await api('/api/platform-raas')).body.totalUsd;

    // 1) 16:05 — TBU: herramientas en pausa
    let s = await open(at('16:05'));
    const { page, card, api } = s;
    assert.equal(await page.locator('section.hce').count(), 0, 'el MCSI skill-creation ya no está en la pantalla principal');
    assert.equal(await card.locator('.v-calendar-example__eyebrow').textContent(), 'Horas pico');
    assert.deepEqual(await card.locator('.v-peak__label abbr').allTextContents(), ['ERDT', 'TBU', 'HUM', 'Database']);
    assert.deepEqual(await card.locator('.v-peak__label abbr').evaluateAll(a => a.map(x => x.title)), ['Ecosystem of rapid-deployment tools', 'Tool-based usage', 'Hours when you use it most', 'Lo que guardas en las herramientas']);
    for (const row of await card.locator('.v-peak__track').all()) assert.equal(await row.locator('.v-peak__bar').count(), 48, '48 medias horas por fila');
    const statuses = key => card.locator(`.v-peak__row[data-service="${key}"] .v-peak__bar`).evaluateAll(b => b.map(x => x.dataset.status));
    const erdt = await statuses('erdt'), tbu = await statuses('tbu');
    assert.deepEqual([erdt[24], erdt[22], erdt[23], erdt[25]], ['down', 'degraded', 'degraded', 'up'], 'ERDT: rojo a las 12:00, amarillo de 11:00 a 12:00');
    assert.deepEqual(tbu.flatMap((v, i) => v === 'down' ? [i] : []), [0, 32, 36, 40], 'TBU: rojo a las 00:00, 16:00, 18:00 y 20:00');
    assert.deepEqual(tbu.flatMap((v, i) => v === 'degraded' ? [i] : []), [30, 31, 34, 35, 38, 39, 46, 47], 'TBU: amarillo la hora antes de cada una');
    const color = (key, i) => card.locator(`.v-peak__row[data-service="${key}"] .v-peak__bar`).nth(i).evaluate(b => getComputedStyle(b).backgroundColor);
    assert.equal(await color('tbu', 32), 'rgb(244, 63, 94)', 'rojo');
    assert.equal(await color('tbu', 31), 'rgb(251, 191, 36)', 'amarillo');
    assert.equal(await color('tbu', 10), 'rgb(16, 185, 129)', 'verde');
    assert.equal(await card.locator('.v-peak__bar[data-now]').count(), 4, 'la media hora de ahora marcada en cada fila');
    assert.equal(await card.locator('.v-peak__row[data-service="tbu"] .v-peak__bar').nth(32).evaluate(b => b.hasAttribute('data-now')), true, '16:05 es la barra de las 16:00');
    const state = card.locator('.v-peak__state');
    assert.equal(await state.textContent(), 'Herramientas en pausa · vuelven 16:30');
    assert.equal(await state.getAttribute('data-tone'), 'down');
    assert.equal(await card.locator('.v-peak__row[data-service="tbu"] .v-peak__value').textContent(), 'ahora');
    assert.equal(await card.locator('.v-peak__row[data-service="erdt"] .v-peak__value').textContent(), '12:00', 'mañana a las 12:00');
    if (shots) await card.screenshot({ path: path.join(shots, 'peak-pausa.png') });

    // el freno: un clic en la Toolbook no abre la herramienta ni la cobra, sale el aviso
    const before = await raasTotal(api);
    const slot = page.locator('button.htb-slot--tool[data-slot="1-4"]');
    await openToolbookTools(page);
    await slot.waitFor({ timeout: 30000 }); await slot.click();
    const toast = page.locator('#hashcodPeakToast[data-open="true"]');
    await toast.waitFor();
    assert.equal(await toast.textContent(), 'Hora pico (TBU): las herramientas están en pausa hasta las 16:30.');
    await page.waitForTimeout(800);
    assert.equal(await page.locator('[role="dialog"]:visible').count(), 0, 'la herramienta no se abrió');
    const sherlock = page.locator('#d5SherlockTrigger');
    await sherlock.click(); await page.waitForTimeout(800);
    assert.equal(await sherlock.getAttribute('aria-expanded').catch(() => null) !== 'true', true, 'Sherlock tampoco se abre');
    assert.equal(await raasTotal(api), before, 'nada se cobra en la pausa');
    if (shots) await page.screenshot({ path: path.join(shots, 'peak-aviso.png') });
    // el servidor, aunque alguien se salte la pantalla
    const charge = await api('/api/platform-raas', { method: 'POST', body: JSON.stringify({ button: '1-4' }) });
    assert.equal(charge.status, 403); assert.equal(charge.body.code, 'peak_pause');
    const vault = await api('/api/hashcod-file-vault');
    assert.equal(vault.status, 403); assert.equal(vault.body.code, 'peak_pause', 'las rutas de herramientas paran (Files)');
    assert.match(vault.body.error, /vuelven a las 16:30/);
    assert.equal(Number(vault.retry), at('16:30') - at('16:05'), 'Retry-After hasta el final de la pausa');
    const ws = await api('/hashcod-workspace-state.php');
    assert.notEqual(ws.body?.code, 'peak_pause', 'el guardado automático del espacio de trabajo no se corta');
    const skills = await page.evaluate(() => fetch('/skills-editor').then(async r => ({ status: r.status, text: await r.text() })));
    assert.equal(skills.status, 403); assert.match(skills.text, /Hora pico \(TBU\): las herramientas vuelven a las 16:30/, 'el MCSI skill-creation tampoco abre');
    const jup = await page.evaluate(() => fetch('/jupyter/lab/index.html').then(async r => ({ status: r.status, text: await r.text() })));
    assert.equal(jup.status, 403); assert.match(jup.text, /peak_pause/, 'Jupyter MFA tampoco abre');

    // la lupa (Kokonut UI): el ratón ensancha la barra de debajo; clic la fija y abre su detalle; teclado; Esc
    const bars = card.locator('.v-peak__bars');
    await bars.scrollIntoViewIfNeeded();
    const box = await bars.boundingBox();
    await page.mouse.move(box.x + box.width * (30 / 48), box.y + box.height / 2);
    await page.mouse.move(box.x + box.width * (32.5 / 48), box.y + box.height / 2, { steps: 4 });
    await page.waitForTimeout(500);
    const widths = await card.locator('.v-peak__row[data-service="tbu"] .v-peak__bar').evaluateAll(b => b.map(x => x.getBoundingClientRect().width));
    const lit = widths.indexOf(Math.max(...widths));
    assert.ok(Math.abs(lit - 32) <= 1 && widths[lit] > widths[5] * 3, `la barra bajo el puntero crece (${lit}: ${widths[lit].toFixed(1)} vs ${widths[5].toFixed(1)})`);
    const summary = card.locator('.v-peak__summary');
    await page.mouse.move(box.x + 4, box.y + box.height / 2); await page.waitForTimeout(300);
    assert.match(await summary.textContent(), /^00:00–00:30 · TBU pausa$/, 'el resumen dice qué pasa en esa media hora');
    await bars.focus();
    await page.keyboard.press('Home');
    for (let i = 0; i < 24; i++) await page.keyboard.press('ArrowRight');
    assert.equal(await summary.textContent(), '12:00–12:30 · ERDT lenta');
    assert.equal(await bars.getAttribute('aria-valuenow'), '25');
    await page.keyboard.press('Enter');
    const log = card.locator('.v-peak__log[data-open="true"]');
    await log.waitFor();
    assert.equal(await log.locator('.v-peak__log-head p').textContent(), '12:00–12:30');
    assert.deepEqual(await log.locator('.v-peak__chip').allTextContents(), ['Lenta', 'Libre', ...(await log.locator('.v-peak__chip').allTextContents()).slice(2)]);
    assert.match(await log.locator('li').first().textContent(), /La plataforma va lenta/);
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');
    assert.equal(await summary.textContent(), '11:00–11:30 · aviso');
    await page.keyboard.press('Escape');
    await card.locator('.v-peak__log[data-open="false"]').waitFor();
    assert.deepEqual(s.errors, []); assert.deepEqual(s.csp, [], 'sin bloqueos de la CSP');
    await s.ctx.close();

    // 2) 12:05 — ERDT: la herramienta abre, pero tarde, y el servidor espera
    s = await open(at('12:05'));
    assert.equal(await s.card.locator('.v-peak__state').textContent(), 'Plataforma lenta · hasta 12:30');
    const t0 = Date.now();
    await openToolbookTools(s.page);
    await s.page.locator('button.htb-slot--tool[data-slot="1-4"]').click();
    await s.page.locator('#hashcodPeakToast[data-open="true"]', { hasText: 'ERDT: la plataforma va lenta hasta las 12:30. Abriendo…' }).waitFor();
    // the open is recorded (RaaS) only when the click finally goes through
    let opened = 0;
    for (let i = 0; i < 40 && !opened; i++) { if ((await raasTotal(s.api)) > 0) opened = Date.now() - t0; else await s.page.waitForTimeout(250); }
    assert.ok(opened >= 2400 && opened < 8000, `abre tarde, pero abre (${opened} ms)`);
    await s.page.keyboard.press('Escape');
    const t1 = Date.now(); const slow = await s.api('/api/hashcod-file-vault');
    assert.notEqual(slow.body?.code, 'peak_pause'); assert.ok(Date.now() - t1 >= 850, 'el servidor espera en ERDT');
    if (shots) await s.card.screenshot({ path: path.join(shots, 'peak-lenta.png') });
    assert.deepEqual(s.errors, []);
    await s.ctx.close();

    // 3) 15:10 — aviso: la pausa de las 16:00 en 50 minutos; nada se frena todavía
    s = await open(at('15:10'));
    assert.equal(await s.card.locator('.v-peak__state').textContent(), 'Pausa a las 16:00 · 50 min');
    assert.equal(await s.card.locator('.v-peak__state').getAttribute('data-tone'), 'degraded');
    assert.notEqual((await s.api('/api/hashcod-file-vault')).body?.code, 'peak_pause');
    if (shots) await s.card.screenshot({ path: path.join(shots, 'peak-aviso-hora.png') });
    await s.ctx.close();

    // 4) HUM y Database con lo que la cuenta hizo de verdad: se abrieron herramientas (bitácora) y ahora sube un archivo a Files
    fs.mkdirSync(path.dirname(journalFile), { recursive: true });
    execFileSync('php', ['-r', "require 'platform-journal-lib.php'; for ($i = 0; $i < 3; $i++) pjAppend($argv[1], 'upload', 'Subió «prueba.txt» a Files');", 'u:' + uid], { cwd: root, env: { ...process.env, ...baseEnv } });
    s = await open(null, { width: 390, height: 844 });
    const hum = await s.card.locator('.v-peak__row[data-service="hum"] .v-peak__bar').evaluateAll(b => b.map(x => x.dataset.status));
    const dbRow = await s.card.locator('.v-peak__row[data-service="database"] .v-peak__bar').evaluateAll(b => b.map(x => x.dataset.status));
    const nowHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santo_Domingo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
    assert.equal(hum[nowHour * 2], 'down', 'HUM: la hora en que más se usó, en rojo');
    assert.equal(dbRow[nowHour * 2], 'down', 'Database: tres archivos guardados en esta hora, en rojo');
    assert.equal(hum.filter(v => v !== 'none').length, 2, 'solo esa hora tiene uso');
    assert.equal(await s.card.locator('.v-peak__row[data-service="hum"] .v-peak__value').textContent(), `pico ${String(nowHour).padStart(2, '0')}:00`);
    // móvil: la tarjeta cabe sin desplazar la página de lado
    assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'sin desplazamiento horizontal en 390 px');
    if (shots) { await s.card.scrollIntoViewIfNeeded(); await s.card.screenshot({ path: path.join(shots, 'peak-movil.png') }); }
    assert.deepEqual(s.errors, []);
    await s.ctx.close();
    console.log('Horas pico: tarjeta en el sitio del MCSI skill-creation (ERDT, TBU, HUM, Database; 48 medias horas, rojo y amarillo, lupa, teclado y detalle), pausa TBU que no abre ni cobra herramientas y 403 peak_pause en el servidor (sin cortar el guardado automático, MCSI skill-creation y Jupyter tampoco), ERDT lenta en cliente y servidor, aviso una hora antes, HUM y Database con la bitácora real y móvil OK');
  } finally {
    await browser?.close();
    await app?.close();
    fs.rmSync(journalFile, { force: true });
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
