'use strict';
// Velocidad de internet al lado de «Inicio» (docs/INTERNET_SPEED.md), real de punta a punta: router.php por HTTPS (php-cgi) y Chromium.
// La API entrega bytes aleatorios sin compresión ni caché, recibe la subida y responde la latencia; la página mide sola al entrar,
// muestra la gráfica y la velocidad al lado de «Inicio · Suscripción», el detalle con bajada/subida/latencia, el historial y sin red.
//   node tests/e2e/test_internet_speed_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.SPEED_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'speed-'));
  let app, browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');

    // 1) La API: latencia, bytes aleatorios exactos sin compresión ni caché, subida contada, límites y mismo origen.
    const H = { Origin: base, 'X-Requested-With': 'XMLHttpRequest' };
    let r = await fetch(base + '/api/speedtest?ping=1', { headers: H });
    assert.equal(r.status, 200); assert.equal((await r.json()).ok, true);
    r = await fetch(base + '/api/speedtest?bytes=300000', { headers: H });
    const body = Buffer.from(await r.arrayBuffer());
    assert.equal(body.length, 300000);
    assert.equal(r.headers.get('content-encoding'), 'identity'); assert.match(r.headers.get('cache-control'), /no-store/);
    const again = Buffer.from(await (await fetch(base + '/api/speedtest?bytes=300000', { headers: H })).arrayBuffer());
    assert.notDeepEqual(body.subarray(0, 64), again.subarray(0, 64), 'cada muestra es aleatoria (no se puede cachear ni comprimir)');
    assert.equal((await fetch(base + '/api/speedtest?bytes=' + (26 << 20), { headers: H })).status, 422);
    r = await fetch(base + '/api/speedtest', { method: 'POST', headers: { ...H, 'Content-Type': 'application/octet-stream' }, body: crypto.randomBytes(1 << 20) });
    assert.equal((await r.json()).bytes, 1 << 20);
    assert.equal((await fetch(base + '/api/speedtest?ping=1')).status, 403, 'sin cabecera de mismo origen');

    // 2) La página mide sola al entrar y lo muestra a la derecha de «Inicio · Suscripción».
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-SPED-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/platform-period', rt => rt.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const pill = page.locator('.v-speed-pill');
    await pill.waitFor({ timeout: 30000 });
    await page.locator('.v-speed.is-measuring').waitFor({ timeout: 15000 });
    if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: path.join(shots, 'velocidad-midiendo.png'), clip: { x: 0, y: 0, width: 640, height: 160 } }); }
    await page.waitForFunction(() => !document.querySelector('.v-speed.is-measuring') && /Mbps|Gbps/.test(document.querySelector('.v-speed-value')?.textContent || ''), null, { timeout: 60000 });
    let hist = await page.evaluate(() => JSON.parse(localStorage.getItem('hashcodInternetSpeed')));
    assert.equal(hist.length, 1);
    assert.ok(hist[0].down > 0 && hist[0].up > 0 && hist[0].ping >= 0, 'bajada, subida y latencia medidas: ' + JSON.stringify(hist[0]));
    const shown = await page.locator('.v-speed-value').textContent();
    assert.match(shown, /Mbps|Gbps/);
    const [badgeBox, pillBox] = [await page.locator('.bm-badge').first().boundingBox(), await pill.boundingBox()];
    assert.ok(pillBox.x > badgeBox.x + badgeBox.width, 'a la derecha de la insignia');
    // la insignia de una cuenta activa con RaaS (2026-12-03): «Premium+» negra con letras blancas y el «+» un poco más grande
    const badge = await page.locator('.bm-badge').first().evaluate(el => ({ text: el.textContent, bg: getComputedStyle(el).backgroundColor, fg: getComputedStyle(el).color, size: parseFloat(getComputedStyle(el).fontSize), plus: parseFloat(getComputedStyle(el.querySelector('b')).fontSize) }));
    assert.equal(badge.text, 'Premium+'); assert.deepEqual([badge.bg, badge.fg], ['rgb(10, 10, 10)', 'rgb(255, 255, 255)']);
    assert.ok(badge.plus > badge.size, 'el «+» destaca: ' + JSON.stringify(badge));
    if (shots) await page.locator('.bm-badge').first().screenshot({ path: path.join(shots, 'insignia-premium.png') });
    assert.ok(Math.abs((pillBox.y + pillBox.height / 2) - (badgeBox.y + badgeBox.height / 2)) < 8, 'en la misma fila que «Inicio»');
    assert.ok(await page.locator('.v-speed-chart path').count() >= 2, 'gráfica con área y línea de la velocidad instantánea');
    const stage = await page.locator('#d5FirstBranchedMenuStage').boundingBox();
    assert.ok(pillBox.x + pillBox.width <= stage.x + stage.width, 'cabe entera en la columna del menú (no se corta): ' + JSON.stringify({ pillBox, stage }));

    // 3) El detalle: bajada, subida y latencia; otra medición suma al historial (barras) y muestra la tendencia.
    await pill.click();
    const card = page.locator('#hashcodInternetSpeedCard');
    await card.waitFor();
    const cb = await card.boundingBox();
    assert.ok(cb.x >= 0 && cb.y >= 0 && cb.x + cb.width <= 1440 && cb.y + cb.height <= 900, 'la tarjeta se ve completa: ' + JSON.stringify(cb));
    assert.equal(await page.evaluate(() => { const c = document.getElementById('hashcodInternetSpeedCard').getBoundingClientRect(); const e = document.elementFromPoint(c.x + c.width - 12, c.y + c.height / 2); return Boolean(e?.closest('#hashcodInternetSpeedCard')); }), true, 'nada la tapa ni la corta');
    assert.match(await card.locator('.v-speed-stats').textContent(), /Bajada.*(Mbps|Gbps).*Subida.*(Mbps|Gbps).*Latencia.*ms/s);
    await card.getByRole('button', { name: 'Medir de nuevo' }).click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('hashcodInternetSpeed') || '[]').length === 2, null, { timeout: 60000 });
    await page.waitForFunction(() => !document.querySelector('.v-speed.is-measuring'));
    assert.equal(await card.locator('.v-speed-history rect').count(), 2, 'una barra por medición');
    assert.match(await page.locator('.v-speed-trend').textContent(), /%$/);
    if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, 'velocidad-detalle.png'), clip: { x: 0, y: 0, width: 640, height: 400 } }); }
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });

    // 4) Al recargar con una medición reciente no vuelve a medir (no gasta datos); sin red lo dice.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await pill.waitFor();
    await page.waitForTimeout(3500);
    hist = await page.evaluate(() => JSON.parse(localStorage.getItem('hashcodInternetSpeed')));
    assert.equal(hist.length, 2, 'una medición reciente no se repite al recargar');
    await ctx.setOffline(true);
    await page.locator('.v-speed-value', { hasText: 'Sin conexión' }).waitFor();
    await ctx.setOffline(false);
    assert.deepEqual(errors, []);
    console.log(`Velocidad de internet: API real (latencia, bajada aleatoria sin compresión ni caché, subida, límites), medición sola al entrar a la derecha de «Inicio» (${shown.trim()}), detalle con bajada/subida/latencia, historial y tendencia, sin repetir al recargar y sin conexión.`);
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
