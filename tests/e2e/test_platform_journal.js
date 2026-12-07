'use strict';
// Bitácora diaria (docs/JOURNAL.md), real de punta a punta: router.php por HTTPS (php-cgi), PostgreSQL real (shared-kv) y Chromium.
// La entrada del día se anota una sola vez; un clic real en una herramienta del Toolbook queda como paso con su cobro RaaS y el total
// del mes cuadra con el resumen RaaS; la bitácora no se puede modificar ni borrar por la API; si alguien altera un registro en la
// base de datos, la página muestra «Cadena alterada».
//   HASHCOD_STATE_DATABASE_URL=postgresql://hc@127.0.0.1:54329/hcstate node tests/e2e/test_platform_journal.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const db = process.env.HASHCOD_STATE_DATABASE_URL || 'postgresql://hc@127.0.0.1:54329/hcstate';
// «Hoy» es el día de la persona, no el del servidor (UTC): el navegador va en Lima (UTC−5), donde de 19:00 a 24:00 aún es el día anterior en UTC+0.
const ZONE = 'America/Lima';
const localDay = (t, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-'));
  let app, browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: db,
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', REDIS_URL: '' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const uid = crypto.randomUUID(), now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 }, timezoneId: ZONE });
    const cookies = {
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-JRNL-2026', exp, ca: 0, ep: 0 }),
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    };
    await ctx.addCookies(Object.entries(cookies).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
    const journal = () => page.evaluate(() => fetch('/api/platform-journal', { headers: { 'X-Requested-With': 'XMLHttpRequest', 'X-Hashcod-Time-Zone': Intl.DateTimeFormat().resolvedOptions().timeZone } }).then(r => r.json()));

    // 1) Al entrar: «Hoy» con la entrada del día, en la cuenta; recargar no la repite.
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const block = page.locator('#d5FirstScreenJournal');
    await block.getByText('Entró a Hashcod Codespace').waitFor({ timeout: 30000 });
    await page.reload({ waitUntil: 'domcontentloaded' }); await block.getByText('Entró a Hashcod Codespace').waitFor({ timeout: 30000 });
    let j = await journal();
    assert.equal(j.owner, 'account'); assert.equal(j.verified, true);
    assert.equal(j.days[0].entries.filter(e => e.kind === 'visit').length, 1, 'la entrada del día se anota una sola vez');
    assert.equal(await block.locator('[data-slot="stepper-item"][data-status="active"] .jui-step-title').textContent().then(t => t.startsWith('Hoy')), true);
    assert.equal(j.timeZone, ZONE); assert.equal(j.today, localDay(new Date(), ZONE), 'hoy es el día de Lima');
    assert.equal(localDay(j.days[0].entries[0].t * 1000, ZONE), j.days[0].day, 'cada entrada va en su día local');
    const hoy = new Intl.DateTimeFormat('es-DO', { weekday: 'short', day: 'numeric', month: 'short', timeZone: ZONE }).format(new Date());
    assert.equal(await block.locator('[data-slot="stepper-item"][data-status="active"] .jui-step-title').textContent(), 'Hoy · ' + hoy);
    const bogusZone = await page.evaluate(() => fetch('/api/platform-journal', { headers: { 'X-Requested-With': 'XMLHttpRequest', 'X-Hashcod-Time-Zone': '../../etc/passwd' } }).then(r => r.json()));
    assert.equal(bogusZone.timeZone, 'UTC', 'una zona inventada no se acepta');

    // 2) Un clic real en el Toolbook: paso con su cobro RaaS, al momento y cuadrando con el resumen RaaS.
    const slot = page.locator('button.htb-slot--tool[data-slot="1-4"]');
    await openToolbookTools(page);
    await slot.waitFor({ timeout: 30000 }); await slot.click();
    await block.getByText('Abrió drawDB').waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape');
    j = await journal();
    const raas = await page.evaluate(() => fetch('/api/platform-raas', { headers: { 'X-Requested-With': 'XMLHttpRequest' } }).then(r => r.json()));
    assert.equal(j.monthUsd, raas.totalUsd, 'el total de la bitácora cuadra con el cobro RaaS');
    assert.equal(j.days[0].entries.find(e => e.kind === 'raas').usd, 0.20, 'drawDB: precio de herramienta del navegador');
    assert.equal(await block.locator('.v-journal__usd').first().textContent(), 'US$0.20');
    assert.equal(await block.getByText('Cadena íntegra').count(), 1);

    // 2b) La barra de herramientas de la pantalla principal también cobra, cada una con su precio; un doble clic seguido cobra una
    //     vez; Files (la base de la plataforma) no se cobra; una clave inventada no se acepta.
    const sherlock = page.locator('#d5SherlockTrigger');
    await sherlock.dblclick();
    await block.getByText('Abrió Sherlock').waitFor({ timeout: 15000 });
    await page.keyboard.press('Escape'); await page.waitForTimeout(400); await page.keyboard.press('Escape');
    await page.locator('#d5FileVaultTrigger').click(); await page.waitForTimeout(800); await page.keyboard.press('Escape');
    j = await journal();
    const raasToday = j.days[0].entries.filter(e => e.kind === 'raas');
    assert.deepEqual(raasToday.map(e => [e.label, e.usd]).sort(), [['Abrió Sherlock', 0.45], ['Abrió drawDB', 0.20]], 'Sherlock una vez a US$0.45, Files sin cobro');
    const summary = await page.evaluate(() => fetch('/api/platform-raas', { headers: { 'X-Requested-With': 'XMLHttpRequest' } }).then(r => r.json()));
    assert.equal(summary.pricing, 'per-tool');
    assert.deepEqual(summary.items.map(i => [i.key, i.count, i.price, i.usd]).sort(), [['1-4', 1, 0.20, 0.20], ['m-sherlock', 1, 0.45, 0.45]]);
    assert.equal(summary.totalUsd, 0.65); assert.equal(j.monthUsd, 0.65, 'la bitácora cuadra con el cobro');
    const bogus = await page.evaluate(() => fetch('/api/platform-raas', { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' }, body: JSON.stringify({ button: 'm-inventada' }) }).then(r => r.status));
    assert.equal(bogus, 400, 'una herramienta que no está en el catálogo no se cobra');

    // 3) Solo lectura: ni modificar ni borrar por la API.
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const status = await page.evaluate(m => fetch('/api/platform-journal', { method: m, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json' }, body: '{}' }).then(r => r.status), method);
      assert.equal(status, 405, method + ' no se admite');
    }
    if (process.env.JOURNAL_SHOTS) { fs.mkdirSync(process.env.JOURNAL_SHOTS, { recursive: true }); await block.scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await block.screenshot({ path: path.join(process.env.JOURNAL_SHOTS, 'bitacora.png') }); }

    // 4) Alterar un registro directamente en PostgreSQL: la cadena deja de cuadrar y la página lo dice.
    const psql = sql => execFileSync('psql', [db, '-qtAc', sql], { encoding: 'utf8' });
    psql(`update hc_kv set v = replace(v, 'Abrió drawDB', 'Abrió Diagramas') where ns = 'journal' and k like 'e:u:${uid}:%'`);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await block.getByText('Cadena alterada').waitFor({ timeout: 30000 });
    assert.equal((await journal()).verified, false);
    if (process.env.JOURNAL_SHOTS) { await block.scrollIntoViewIfNeeded(); await page.waitForTimeout(500); await block.screenshot({ path: path.join(process.env.JOURNAL_SHOTS, 'bitacora-alterada.png') }); }
    assert.deepEqual(errors, []);
    console.log('Bitácora diaria: entrada del día una vez, clics reales en el Toolbook y en la barra principal anotados con el precio de cada herramienta (doble clic = un cobro, Files gratis) y cuadrando con RaaS, solo lectura (405), cadena HMAC que detecta una alteración en PostgreSQL.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
