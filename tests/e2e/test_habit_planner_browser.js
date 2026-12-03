'use strict';
// «Tu hora en Hashcod» (center-empty-state-build/habit/HabitPlanner.jsx), real de punta a punta: router.php por HTTPS (php-cgi, con su
// CSP), platform-habit-lib.php con su almacén de archivos, Horas pico real y Chromium con una cuenta con sesión en Santo Domingo.
//  - está donde estaba el Mercado (y el Mercado ya no está en la pantalla);
//  - el dial: anillos de tu reloj y de la plataforma, «Buscar la mejor hora» (nunca en una pausa TBU), teclado y puntero;
//  - el plan: días, jornada, intención («Si es … a las …, abro Hashcod y voy a …»), guardar; con la sesión abierta AHORA el servidor
//    apunta la asistencia (primera sesión, racha 1) y la tarjeta lo celebra; al recargar sigue ahí;
//  - el .ics trae la hora, la zona, los días y el aviso; una persona en Madrid se añade y se guarda; quitar el plan lo borra todo;
//  - a 390 px cabe sin desbordar; sin errores ni violaciones de CSP.
//   node tests/e2e/test_habit_planner_browser.js        (HABIT_SHOTS=<dir> guarda capturas)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.HABIT_SHOTS;
const TZ = 'America/Santo_Domingo';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'habit-'));
  let app, browser;
  const baseEnv = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
    APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_STATE_DATABASE_URL: '',
    HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', HASHCOD_PEAK_OFF: '1' };
  const uid = crypto.randomUUID();
  const dirs = ['platform-habit', 'platform-raas', 'platform-journal', 'platform-visits'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());
  try {
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: baseEnv, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...baseEnv } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    const cookies = Object.entries({
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-HABIT-2026', exp, ca: 0, ep: 0 }),
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(16) }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' }));

    const open = async (viewport, extra = {}) => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, timezoneId: TZ, locale: 'es-DO', deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true, ...extra });
      await ctx.addCookies(cookies);
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      const card = page.locator('[data-testid="habit-planner"]');
      await card.locator('[data-ring="platform"]').waitFor({ timeout: 30000 });
      await card.locator('[data-testid="habit-status-you"]:not(:empty)').waitFor();
      const api = (url, init = {}) => page.evaluate(([u, i]) => fetch(u, { credentials: 'same-origin', ...i, headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', ...(i.headers || {}) } })
        .then(async r => ({ status: r.status, body: await r.json().catch(() => null) })), [url, init]);
      return { ctx, page, card, api, errors, csp };
    };
    const minutesOf = text => { const [h, m] = text.trim().slice(0, 5).split(':').map(Number); return h * 60 + m; };
    const startOf = async card => minutesOf(await card.locator('[data-testid="habit-slider"]').getAttribute('aria-valuetext'));

    let s = await open({ width: 1440, height: 1100 });
    const { page, card, api } = s;

    // en el sitio del Mercado
    assert.equal(await page.locator('.hmarket').count(), 0, 'el Mercado ya no está en la pantalla');
    assert.equal(await page.evaluate(() => document.querySelector('[data-testid="habit-planner"]').parentElement.classList.contains('hashcod-workspace-recommendation')), true);
    assert.equal(await card.locator('h2').textContent(), 'Tu hora en Hashcod');
    const cb = await card.boundingBox(), pb = await page.locator('.hashcod-workspace-recommendation').boundingBox();
    assert.ok(Math.abs(cb.x + cb.width / 2 - (pb.x + pb.width / 2)) <= 2 && cb.width === 800, `centrada en su columna, como el Mercado: ${JSON.stringify([cb, pb])}`);
    assert.equal(await card.locator('[data-ring="you"] .htp-person-name').textContent(), 'Tu reloj');
    assert.match(await card.locator('[data-ring="platform"]').textContent(), /Plataforma.*Santo Domingo/);

    // un plan nuevo empieza en la mejor hora: nunca en una pausa TBU, dentro de tu jornada
    await card.locator('[data-testid="habit-best"]:has-text("Es la mejor hora")').waitFor();
    assert.notEqual(await card.locator('[data-testid="habit-status-platform"]').textContent(), 'Pausa · TBU');
    assert.equal(await card.locator('[data-testid="habit-status-you"]').textContent(), 'Trabajando');

    // teclado: flechas y +/−
    const slider = card.locator('[data-testid="habit-slider"]');
    const s0 = await startOf(card);
    await slider.focus(); await page.keyboard.press('ArrowRight');
    assert.equal(await startOf(card), (s0 + 15) % 1440, 'flecha derecha: +15 min');
    await page.keyboard.press('Shift+ArrowLeft');
    assert.equal(await startOf(card), (s0 - 45 + 1440) % 1440, 'mayúscula + flecha: −1 h');
    await page.keyboard.press('+');
    assert.equal(await card.locator('[data-testid="habit-length"]').textContent(), '1 h 15 min');
    await page.keyboard.press('-');
    assert.equal(await card.locator('[data-testid="habit-length"]').textContent(), '1 h');
    assert.equal(await card.locator('[data-testid="habit-best"]').textContent(), 'Buscar la mejor hora');

    // puntero: un toque arriba del dial (medianoche) centra la sesión ahí → 23:30
    const box = await card.locator('.htp-svg').boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * (170 - 110) / 340);
    await page.waitForFunction(() => /^23:30/.test(document.querySelector('[data-testid="habit-slider"]').getAttribute('aria-valuetext')));
    assert.equal(await card.locator('[data-testid="habit-status-you"]').textContent(), 'Durmiendo');

    // el plan: la sesión empieza en el cuarto de hora de ahora (Santo Domingo), así la ventana está abierta YA
    const local = await page.evaluate(tz => { const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', weekday: 'short', hourCycle: 'h23' }).formatToParts(new Date());
      const g = t => p.find(x => x.type === t).value; return { m: Number(g('hour')) * 60 + Number(g('minute')), wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')) }; }, TZ);
    const target = Math.floor(local.m / 15) * 15;
    await slider.focus();
    let cur = await startOf(card);
    const delta = ((target - cur + 2160) % 1440) - 720;
    for (let i = 0; i < Math.abs(delta) / 15; i++) await page.keyboard.press(delta > 0 ? 'ArrowRight' : 'ArrowLeft');
    assert.equal(await startOf(card), target, 'la sesión empieza ahora');
    // días: solo hoy y el día siguiente
    for (const d of [0, 1, 2, 3, 4, 5, 6]) {
      const want = d === local.wd || d === (local.wd + 1) % 7;
      const btn = card.locator(`[data-testid="habit-day-${d}"]`);
      if ((await btn.getAttribute('aria-pressed') === 'true') !== want) await btn.click();
    }
    await card.locator('[data-testid="habit-intent"]').fill('terminar el diseño');
    const hhmm = `${String(Math.floor(target / 60)).padStart(2, '0')}:${String(target % 60).padStart(2, '0')}`;
    assert.match(await card.locator('[data-testid="habit-sentence"]').textContent(), new RegExp(`^Si es .+ a las ${hhmm}, abro Hashcod y voy a terminar el diseño\\.$`));
    const save = card.locator('[data-testid="habit-save"]');
    assert.equal(await save.textContent(), 'Guardar mi hora');
    const checked = page.waitForResponse(r => r.url().endsWith('/api/platform-habit') && r.request().method() === 'POST' && r.request().postData().includes('checkin'));
    await save.click();
    const res = await (await checked).json();
    assert.equal(res.counted, true, 'el servidor apuntó la sesión de ahora');
    assert.deepEqual(res.milestone, { kind: 'total', value: 1 });
    assert.equal(await card.locator('[data-testid="habit-toast"]').textContent(), 'Primera sesión a tu hora. Así empiezan los hábitos.');
    await card.locator('[data-testid="habit-headline"]', { hasText: 'Sesión de hoy apuntada' }).waitFor();
    assert.match(await card.locator('[data-testid="habit-streak"]').textContent(), /^1 sesión/);
    assert.match(await card.locator('[data-testid="habit-total"]').textContent(), /^1 de 66/);
    assert.ok(Number((await card.locator('[data-testid="habit-strength"] b').textContent()).replace(/\D/g, '')) > 0, 'la fuerza sube');
    assert.equal(await card.locator('[data-testid="habit-week"] li[data-today]').getAttribute('data-status'), 'done');
    assert.equal(await save.getAttribute('data-state'), 'saved');
    assert.equal(await save.textContent(), 'Tu hora está guardada');
    if (shots) await card.screenshot({ path: path.join(shots, 'habit-1440.png') });

    // la API: lo mismo desde el servidor; un plan malo se rechaza; apuntar dos veces no suma
    const got = (await api('/api/platform-habit')).body;
    assert.equal(got.plan.start, target); assert.equal(got.plan.intent, 'terminar el diseño'); assert.equal(got.plan.timeZone, TZ);
    assert.equal(got.stats.total, 1);
    const bad = await api('/api/platform-habit', { method: 'POST', body: JSON.stringify({ plan: { ...got.plan, days: [] } }) });
    assert.equal(bad.status, 400); assert.equal(bad.body.error, 'Elige al menos un día.');
    assert.equal((await api('/api/platform-habit', { method: 'POST', body: JSON.stringify({ checkin: true }) })).body.counted, false);

    // el calendario
    const [dl] = await Promise.all([page.waitForEvent('download'), card.locator('[data-testid="habit-ics"]').click()]);
    assert.equal(dl.suggestedFilename(), 'tu-hora-hashcod.ics');
    const ics = fs.readFileSync(await dl.path(), 'utf8');
    const ICS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    assert.ok(ics.includes(`DTSTART;TZID=${TZ}:`) && ics.includes(`T${hhmm.replace(':', '')}00\r\n`), 'empieza a la hora del plan');
    assert.ok(ics.includes(`RRULE:FREQ=WEEKLY;BYDAY=${[local.wd, (local.wd + 1) % 7].sort((a, b) => a - b).map(i => ICS[i]).join(',')}\r\n`));
    assert.ok(ics.includes('TRIGGER:-PT10M') && ics.includes('Voy a terminar el diseño.'));

    // una persona en Madrid: anillo nuevo, se guarda
    await card.locator('[data-testid="habit-add-person"]').click();
    await card.getByLabel('Nombre').fill('Lucía');
    await card.getByLabel('Zona horaria').selectOption('Europe/Madrid');
    await card.getByRole('button', { name: 'Añadir', exact: true }).click();
    await card.locator('[data-ring="p0"]').waitFor();
    assert.match(await card.locator('[data-ring="p0"]').textContent(), /Madrid.*\+\d h.*Lucía/);
    assert.equal(await save.textContent(), 'Guardar cambios');
    await save.click();
    await card.locator('[data-testid="habit-save"][data-state="saved"]').waitFor();
    assert.deepEqual((await api('/api/platform-habit')).body.plan.people, [{ name: 'Lucía', timeZone: 'Europe/Madrid' }]);

    // al volver, todo sigue ahí
    await page.reload({ waitUntil: 'domcontentloaded' });
    await card.locator('[data-ring="p0"]').waitFor({ timeout: 30000 });
    await card.locator('[data-testid="habit-headline"]', { hasText: 'Sesión de hoy apuntada' }).waitFor();
    assert.equal(await startOf(card), target);
    assert.equal(await card.locator('[data-testid="habit-intent"]').inputValue(), 'terminar el diseño');
    assert.deepEqual(s.errors, []); assert.deepEqual(s.csp, []);
    await s.ctx.close();

    // 390 px y movimiento reducido: cabe, sin desbordar
    s = await open({ width: 390, height: 900 }, { reducedMotion: 'reduce' });
    const m = s.card;
    await m.scrollIntoViewIfNeeded();
    const fit = await s.page.evaluate(() => { const r = document.querySelector('[data-testid="habit-planner"]').getBoundingClientRect();
      return { left: r.left, right: r.right, scroll: document.scrollingElement.scrollWidth }; });
    assert.ok(fit.left >= 0 && fit.right <= 390 && fit.scroll <= 390, `cabe a 390 px: ${JSON.stringify(fit)}`);
    for (const sel of ['.htp-dial', '.htp-stats', '.htp-week']) {
      const b = await m.locator(sel).boundingBox();
      assert.ok(b && b.x >= 0 && b.x + b.width <= 390, `${sel} dentro de la pantalla`);
    }
    if (shots) await m.screenshot({ path: path.join(shots, 'habit-390.png') });
    // quitar el plan: empezar de cero
    await m.locator('[data-testid="habit-clear"]').click();
    await m.locator('[data-testid="habit-save"]:has-text("Guardar mi hora")').waitFor();
    assert.equal(await m.locator('[data-testid="habit-stats"]').count(), 0);
    assert.equal((await s.api('/api/platform-habit')).body.plan, null);
    assert.deepEqual(s.errors, []); assert.deepEqual(s.csp, []);
    await s.ctx.close();
    // una respuesta «ok» sin reloj (proxy, caché): aviso con reintento dentro de la tarjeta, la pantalla sigue en pie
    {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 900 }, timezoneId: TZ });
      await ctx.addCookies(cookies);
      const page2 = await ctx.newPage(), errs = [];
      page2.on('pageerror', e => errs.push(e.message));
      await page2.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
      await page2.route('**/api/platform-habit', r => r.fulfill({ json: { ok: true } }));
      await page2.goto(base + '/', { waitUntil: 'domcontentloaded' });
      const alert = page2.locator('[data-testid="habit-planner"] [role="alert"]');
      await alert.waitFor({ timeout: 30000 });
      assert.match(await alert.textContent(), /Tu hora no respondió\. Intenta de nuevo\./);
      assert.equal(await page2.locator('[data-testid="habit-planner"] button', { hasText: 'Reintentar' }).count(), 1);
      assert.deepEqual(errs, []);
      await ctx.close();
    }
    console.log('OK habit planner browser');
  } finally {
    await browser?.close();
    await app?.close?.();
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { force: true, recursive: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
