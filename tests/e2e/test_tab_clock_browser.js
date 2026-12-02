'use strict';
// Pestaña del navegador (decisión del dueño, 2026-12-02), real de punta a punta: router.php por HTTPS con su CSP y Chromium.
//  - El icono de la pestaña es el monitor de Hashcod en blanco y sin fondo (favicon-tab.svg), también en /favicon.ico vía Caddy.
//  - El título lleva « | » y la hora local en vivo (HH:MM:SS), que avanza cada segundo y sobrevive a cambios de título.
//   node tests/e2e/test_tab_clock_browser.js
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { chromium } = require('playwright');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const root = path.resolve(__dirname, '../..');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tab-clock-'));
  let app, browser;
  try {
    // El SVG de la pestaña: blanco, sin rectángulo de fondo, y el mismo dibujo que favicon.svg.
    const tab = fs.readFileSync(path.join(root, 'favicon-tab.svg'), 'utf8'), main = fs.readFileSync(path.join(root, 'favicon.svg'), 'utf8');
    assert.doesNotMatch(tab, /<rect/, 'sin fondo');
    assert.doesNotMatch(tab, /#000000|#fff\b(?!fff)/i);
    assert.equal((tab.match(/#ffffff/g) || []).length, 2, 'marco y triángulo en blanco');
    const shapes = s => [...s.matchAll(/ d="([^"]+)"/g)].map(m => m[1]);
    assert.deepEqual(shapes(tab), shapes(main), 'el mismo icono de la plataforma, tal cual');
    assert.match(fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8'), /handle \/favicon\.ico \{\s*root \* \/var\/www\/html\s*rewrite \* \/favicon-tab\.svg/);

    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), APP_ENV: 'test', L8_AUTH_PEPPER: 'p'.repeat(40),
      L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), REDIS_URL: '', HASHCOD_OTS_CALENDARS: 'off' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls: trustedTls() });
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, timezoneId: 'America/Lima', viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage(), csp = [], errors = [];
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.install({ time: new Date('2026-12-02T19:05:20.000Z') });
    await page.goto(app.url + '/', { waitUntil: 'domcontentloaded' });

    const icon = await page.locator('link[rel="icon"]').getAttribute('href');
    assert.match(icon, /favicon-tab\.svg/, 'la pestaña usa el icono blanco');
    const res = await page.request.get(new URL(icon, app.url).href);
    assert.equal(res.status(), 200);
    assert.match(res.headers()['content-type'], /image\/svg\+xml/);

    await page.waitForFunction(() => / \| \d{2}:\d{2}:\d{2}$/.test(document.title), null, { timeout: 15000 });
    await page.clock.pauseAt(new Date('2026-12-02T19:05:32.200Z'));   // 14:05:32 en Lima
    assert.equal(await page.title(), 'Hashcod Codespace | 14:05:32', 'nombre, « | » y la hora local');
    await page.clock.runFor(1000);
    assert.equal(await page.title(), 'Hashcod Codespace | 14:05:33', 'avanza cada segundo');
    await page.clock.runFor(27 * 1000);
    assert.equal(await page.title(), 'Hashcod Codespace | 14:06:00', 'minutos');
    // Si la página cambia su título, el reloj se queda con el nuevo y no repite « | hora ».
    await page.evaluate(() => { document.title = 'Constancias · Hashcod Codespace'; });
    await page.clock.runFor(1000);
    assert.equal(await page.title(), 'Constancias · Hashcod Codespace | 14:06:01');
    await page.clock.runFor(1000);
    assert.equal(await page.title(), 'Constancias · Hashcod Codespace | 14:06:02', 'una sola hora al final');
    assert.equal(await page.evaluate(() => document.querySelectorAll('script[src*="tab-clock.js"]').length), 1);
    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors.filter(e => /tab-clock/.test(e)), []);
    console.log('Pestaña: icono blanco sin fondo (también /favicon.ico), «Hashcod Codespace | HH:MM:SS» en hora local, avanza cada segundo y respeta cambios de título.');
  } finally {
    await browser?.close(); await app?.close?.(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
