'use strict';
// Barra lateral de la página de comienzo (first-screen-branched-menu-build/SideNav.jsx), real de punta a punta: router.php por HTTPS
// (php-cgi, con su CSP) y Chromium. Tarjeta del alto de la ventana con pestañas, desplegables, tarjeta de gasto, las 10 IA (antes en
// la barra flotante, components/ai-orbit.js) y perfil; la fila de Hashcod Command no queda debajo de la tarjeta; teclado completo.
// Los SVG de las IA no traen scripts ni enlaces.
//   node tests/e2e/test_side_nav_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.SIDENAV_SHOTS;

const AIS = ['claude', 'chatgpt', 'gemini', 'mistral', 'deepseek', 'grok', 'meta', 'perplexity', 'qwen', 'copilot'];

(async () => {
  // Los logos son solo dibujo: sin scripts, manejadores, enlaces externos ni objetos incrustados.
  for (const id of AIS) {
    const svg = fs.readFileSync(path.join(root, 'components/ai-orbit', `${id}.svg`), 'utf8');
    assert.match(svg, /^<svg[\s>]/, `${id}.svg es un SVG`);
    assert.doesNotMatch(svg, /<script|\son[a-z]+=|href=|<foreignObject|url\(\s*https?:/i, `${id}.svg sin nada ejecutable ni externo`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'side-nav-'));
  let app, browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const open = async viewport => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, deviceScaleFactor: shots ? 2 : 1 });
      await ctx.addCookies(Object.entries({
        hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-SIDENAV-2026', exp, ca: 0, ep: 0 }),
        hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
      }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      return { ctx, page, errors, csp };
    };

    // 1) A 1440 × 900: la tarjeta ocupa la columna y el alto; las 10 IA con sus logos cargados; ya no hay barra flotante.
    const { ctx, page, errors, csp } = await open({ width: 1440, height: 900 });
    const side = page.locator('aside.hcs');
    await side.locator('#hcs-tab-ia').waitFor({ timeout: 30000 });
    await side.locator('#hcs-tab-ia').click();
    await side.locator('#hcs-panel-ia .hcs-ai[data-ai="claude"]').waitFor();
    await page.waitForFunction(() => [...document.querySelectorAll('#hcs-panel-ia .hcs-ai img')].length === 10 && [...document.querySelectorAll('#hcs-panel-ia .hcs-ai img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
    assert.deepEqual(await side.locator('#hcs-panel-ia .hcs-ai').evaluateAll(b => b.map(x => x.dataset.ai)), AIS);
    // esquinas rectas en toda la barra y el logotipo en cursiva cargado arriba
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.hcs, .hcs *')].filter(n => parseFloat(getComputedStyle(n).borderTopLeftRadius) > 0).length), 0, 'sin bordes redondeados');
    assert.equal(await page.evaluate(() => { const i = document.querySelector('.hcs-head .hcs-wordmark'); return i.complete && i.naturalWidth > 0; }), true, 'el logotipo en cursiva carga arriba');
    assert.equal(await page.locator('.hc-ai-orbit').count(), 0, 'la barra flotante ya no se carga');
    await page.locator('.hashcod-empty-state-actions-row').first().waitFor({ timeout: 30000 });   // la fila central monta después de la barra
    const geo = await page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const card = box('.hcs'), row = box('.hashcod-empty-state-actions-row'), foot = box('.hcs-foot');
      return { card: { l: card.left, r: card.right, t: card.top, b: card.bottom }, row: { l: row.left, r: row.right }, foot: foot.bottom, vh: innerHeight };
    });
    assert.ok(Math.abs(geo.card.l) < 1 && Math.abs(geo.card.t) < 1, 'la barra va pegada arriba y a la izquierda, sin espacio');
    assert.ok(Math.abs(geo.card.b - geo.vh) < 1, 'la barra llega al pie de la ventana, sin espacio');
    // el logotipo en cursiva queda al nivel de «/ Inicio»: el centro del cuerpo de sus letras (39 % de su alto; la «p» baja más) con el centro del texto
    const align = await page.evaluate(() => { const i = document.querySelector('.hcs-head .hcs-wordmark').getBoundingClientRect(), t = document.querySelector('.hcs-crumb--current').getBoundingClientRect(); return { letters: i.top + i.height * 0.39, text: t.top + t.height / 2 }; });
    assert.ok(Math.abs(align.letters - align.text) <= 3, `logotipo alineado con «/ Inicio» (${align.letters.toFixed(1)} vs ${align.text.toFixed(1)})`);
    assert.ok(geo.foot <= geo.vh, 'la tarjeta del plan queda a la vista abajo');
    assert.ok(geo.row.l >= geo.card.r + 8, `la fila de Hashcod Command no queda debajo de la tarjeta (${Math.round(geo.row.l)} vs ${Math.round(geo.card.r)})`);
    const rowLines = await page.evaluate(() => new Set([...document.querySelector('.hashcod-empty-state-actions-row').children].filter(k => k.getBoundingClientRect().width).map(k => { const b = k.getBoundingClientRect(); return Math.round((b.top + b.bottom) / 2 / 8); })).size);
    assert.equal(rowLines, 1, 'a 1440 la fila de Hashcod Command va en un renglón');
    if (shots) await side.screenshot({ path: path.join(shots, 'barra-lateral.png') });

    // 2) Tocar una IA abre su chat (docs/AI_CHAT.md) y la fila queda marcada; al cerrarlo se desmarca.
    await page.evaluate(() => { window.__ai = []; window.addEventListener('hashcod:ai-orbit', e => window.__ai.push(e.detail)); });
    await side.locator('#hcs-panel-ia .hcs-ai[data-ai="deepseek"]').click();
    await page.locator('.hai[data-ai="deepseek"]').waitFor();
    assert.equal(await side.locator('#hcs-panel-ia .hcs-ai[aria-pressed="true"]').getAttribute('data-ai'), 'deepseek');
    assert.deepEqual(await page.evaluate(() => window.__ai), [{ id: 'deepseek', name: 'DeepSeek', selected: true }]);
    await page.keyboard.press('Escape');
    await page.locator('.hai').waitFor({ state: 'detached' });
    assert.equal(await side.locator('.hcs-ai[aria-pressed="true"]').count(), 0);

    // 2b) Tarjeta del plan: todo cabe en el ancho y, sobre el límite, la barra va llena y dice por cuánto.
    await page.route('**/api/platform-raas', r => (r.request().method() === 'GET' ? r.fulfill({ json: { ok: true, items: [], totalUsd: 281.46, budget: { limit: 250, spent: 281.46 } } }) : r.continue()));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await side.locator('.hcs-plan[data-over]').waitFor({ timeout: 30000 });
    const plan = await page.evaluate(() => { const c = document.querySelector('.hcs-plan'), bar = c.querySelector('.hcs-plan__bar i'), bb = c.getBoundingClientRect();
      return { status: c.querySelector('.hcs-plan__status').textContent, amount: c.querySelector('.hcs-plan__amount').textContent, bar: bar.getBoundingClientRect().width / bar.parentElement.getBoundingClientRect().width,
        fits: [...c.querySelectorAll('*')].every(n => { const r = n.getBoundingClientRect(); return !r.width || (r.left >= bb.left - 0.5 && r.right <= bb.right + 0.5); }) }; });
    assert.equal(plan.status, 'Sobre el límite por US$31.46');
    assert.equal(plan.amount, 'US$281.46de US$250113 %');
    assert.ok(plan.bar > 0.99, 'barra llena');
    assert.equal(plan.fits, true, 'nada de la tarjeta se sale de su ancho');
    await page.unroute('**/api/platform-raas');

    // 3) Riel con flechas, desplegables recordados, plegar el panel, búsqueda y menú «Nuevo».
    await side.locator('#hcs-tab-inicio').click();
    await side.locator('#hcs-tab-inicio').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await side.locator('#hcs-tab-agenda').getAttribute('aria-selected'), 'true');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'hcs-tab-agenda');
    await page.keyboard.press('ArrowDown');
    assert.equal(await side.locator('#hcs-tab-cuenta').getAttribute('aria-selected'), 'true');
    await side.locator('[data-fold="ussd"] .hcs-fold__toggle').click();
    await side.locator('#d5FirstScreenUssd').waitFor({ state: 'visible' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await side.locator('#d5FirstScreenUssd').waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await side.locator('#hcs-tab-cuenta').getAttribute('aria-selected'), 'true', 'la pestaña se recuerda');
    await side.getByRole('button', { name: 'Plegar el panel' }).click();
    assert.ok(Math.abs((await page.locator('#d5FirstBranchedMenuStage').boundingBox()).width - 54) < 2, 'plegado: solo queda el riel');
    await side.locator('#hcs-tab-cuenta').click();
    assert.equal(await side.locator('.hcs-body').isVisible(), true, 'tocar el riel vuelve a abrir el panel');
    await side.locator('.hcs-rail [aria-label="Buscar en la barra"]').click();
    await page.keyboard.type('gemini');
    assert.deepEqual(await side.locator('.hcs-results [data-result]').evaluateAll(n => n.map(x => x.dataset.result)), ['ai-gemini']);
    await page.keyboard.press('Enter');
    await page.locator('.hai[data-ai="gemini"]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('.hai').waitFor({ state: 'detached' });
    await side.locator('#hcs-tab-inicio').click();
    await side.getByRole('button', { name: 'Crear' }).click();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Nuevo documento', 'las flechas recorren el menú');
    await page.keyboard.press('Escape');
    assert.equal(await side.locator('.hcs-menu').count(), 0);
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Crear', 'Esc devuelve el foco al botón');

    // 4) A 1366 × 768 la fila de Hashcod Command sigue fuera de la tarjeta; en teléfono la tarjeta es un bloque de la página.
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(600);
    const low = await page.evaluate(() => { const c = document.querySelector('.hcs').getBoundingClientRect(), row = document.querySelector('.hashcod-empty-state-actions-row').getBoundingClientRect(); return { right: c.right, bottom: c.bottom, rowLeft: row.left }; });
    assert.ok(low.bottom <= 768, 'a 1366 × 768 la tarjeta cabe en la pantalla');
    assert.ok(low.rowLeft >= low.right + 8, 'a 1366 × 768 la fila de Hashcod Command tampoco llega a la tarjeta');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    assert.equal(await side.evaluate(n => getComputedStyle(n).height === 'auto' || n.scrollHeight <= n.clientHeight + 1), true, 'en teléfono la tarjeta no recorta su contenido');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sin desplazamiento horizontal');
    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log('Barra lateral: tarjeta del alto de la ventana, 10 IA con logos locales que abren su chat, pestañas con flechas, desplegables y pestaña recordados, búsqueda, menú «+», fila de Hashcod Command fuera de la tarjeta (1440/1366) y bloque en teléfono.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
