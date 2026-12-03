'use strict';
// Barra de IA de la página de comienzo (components/ai-orbit.js), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP)
// y Chromium. Los 10 logos originales cargan, los botones redondos quedan en vertical sobre la línea que divide el menú de Hashcod
// Command (sin tapar la fila de Hashcod Command), el nombre sale a la derecha al pasar o enfocar, flechas los recorren, elegir uno lo marca
// y avisa con «hashcod:ai-orbit», y en pantallas angostas no aparece. Los SVG no traen scripts ni enlaces.
//   node tests/e2e/test_ai_orbit_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.ORBIT_SHOTS;

const AIS = ['claude', 'chatgpt', 'gemini', 'mistral', 'deepseek', 'grok', 'meta', 'perplexity', 'qwen', 'copilot'];

(async () => {
  // Los logos son solo dibujo: sin scripts, manejadores, enlaces externos ni objetos incrustados.
  for (const id of AIS) {
    const svg = fs.readFileSync(path.join(root, 'components/ai-orbit', `${id}.svg`), 'utf8');
    assert.match(svg, /^<svg[\s>]/, `${id}.svg es un SVG`);
    assert.doesNotMatch(svg, /<script|\son[a-z]+=|href=|<foreignObject|url\(\s*https?:/i, `${id}.svg sin nada ejecutable ni externo`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-orbit-'));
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
        hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-ORBIT-2026', exp, ca: 0, ep: 0 }),
        hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
      }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text()) && /ai-orbit/i.test(m.text())) csp.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      return { ctx, page, errors, csp };
    };

    // 1) A 1440 × 900: la barra aparece con los 10 logos originales cargados.
    const { ctx, page, errors, csp } = await open({ width: 1440, height: 900 });
    const orbit = page.locator('nav.hc-ai-orbit');
    await page.waitForSelector('nav.hc-ai-orbit[data-ready="true"]', { timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('.hc-ai-orbit__item img').length === 10 && [...document.querySelectorAll('.hc-ai-orbit__item img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
    assert.deepEqual(await orbit.locator('.hc-ai-orbit__item').evaluateAll(b => b.map(x => x.dataset.ai)), AIS);
    assert.deepEqual(await orbit.locator('.hc-ai-orbit__item').evaluateAll(b => b.map(x => x.getAttribute('aria-label'))),
      ['Claude (Anthropic)', 'ChatGPT (OpenAI)', 'Gemini (Google)', 'Mistral (Mistral AI)', 'DeepSeek (DeepSeek)', 'Grok (xAI)', 'Meta AI (Meta · Llama)', 'Perplexity (Perplexity AI)', 'Qwen (Alibaba Cloud)', 'Copilot (Microsoft)']);
    // En vertical sobre la línea de división (borde derecho del panel del menú), centrada en ella, desde la altura de los logos hacia
    // abajo; la fila de Hashcod Command empieza después de la barra (no se tapan).
    const geo = await page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const st = box('#d5FirstBranchedMenuStage'), row = box('.hashcod-empty-state-actions-row'), bar = box('.hc-ai-orbit'), logo = box('#d5BrandHero img');
      const items = [...document.querySelectorAll('.hc-ai-orbit__item')].map(b => b.getBoundingClientRect());
      return { line: st.right, logoTop: logo.top, row: { l: row.left, r: row.right, t: row.top, b: row.bottom }, bar: { l: bar.left, r: bar.right, t: bar.top, b: bar.bottom }, xs: items.map(r => r.left + r.width / 2), ys: items.map(r => r.top), ws: items.map(r => r.width), hs: items.map(r => r.height), vh: innerHeight };
    });
    assert.ok(Math.max(...geo.xs) - Math.min(...geo.xs) < 1, 'todos en la misma columna (vertical)');
    assert.ok(geo.ys.every((y, i) => i === 0 || y > geo.ys[i - 1] + geo.hs[i - 1]), 'uno debajo de otro, en orden, sin encimarse');
    assert.ok(geo.ws.every((w, i) => Math.abs(w - geo.hs[i]) < 0.5 && w >= 26), 'botones redondos');
    assert.ok(Math.abs((geo.bar.l + geo.bar.r) / 2 - geo.line) < 2, `centrada en la línea de división (${Math.round((geo.bar.l + geo.bar.r) / 2)} vs ${Math.round(geo.line)})`);
    assert.ok(Math.abs(geo.bar.t - geo.logoTop) < 2, `empieza arriba, a la altura de los logos (${Math.round(geo.bar.t)} vs ${Math.round(geo.logoTop)})`);
    assert.ok(geo.row.l >= geo.bar.r + 8, `la fila de Hashcod Command empieza después de la barra (${Math.round(geo.row.l)} vs ${Math.round(geo.bar.r)})`);
    // y a 1440 sigue en un solo renglón, como sin la barra: se corre lo justo a la derecha en vez de partirse (antes bajaban 4 iconos).
    const rowLines = await page.evaluate(() => new Set([...document.querySelector('.hashcod-empty-state-actions-row').children].filter(k => k.getBoundingClientRect().width).map(k => { const b = k.getBoundingClientRect(); return Math.round((b.top + b.bottom) / 2 / 8); })).size);
    assert.equal(rowLines, 1, 'a 1440 la fila de Hashcod Command va en un renglón');
    const kb = await page.evaluate(() => { const k = document.querySelector('.hkm'); return k ? k.getBoundingClientRect().left : Infinity; });
    assert.ok(geo.row.r <= kb, `y no llega a la columna de la derecha (${Math.round(geo.row.r)} vs ${Math.round(kb)})`);
    assert.ok(geo.bar.b <= geo.vh, 'cabe en la pantalla');

    // 2) Pasar el ratón o enfocar muestra el nombre a la derecha del botón; las flechas recorren la barra.
    const tip = page.locator('.hc-ai-orbit__tip');
    await orbit.locator('[data-ai="claude"]').hover();
    await page.waitForSelector('.hc-ai-orbit__tip.is-visible');
    assert.equal(await tip.textContent(), 'ClaudeAnthropic');
    const [tb, cb] = [await tip.boundingBox(), await orbit.locator('[data-ai="claude"]').boundingBox()];
    assert.ok(tb.x > cb.x + cb.width && Math.abs((tb.y + tb.height / 2) - (cb.y + cb.height / 2)) < 2, 'a la derecha del botón, a su altura');
    if (shots) { const b = await orbit.boundingBox(); await page.screenshot({ path: path.join(shots, 'barra-ia.png'), clip: { x: b.x - 300, y: b.y - 110, width: 640, height: b.height + 150 } }); }
    await orbit.locator('[data-ai="claude"]').focus();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'chatgpt');
    assert.equal(await tip.textContent(), 'ChatGPTOpenAI');
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'copilot');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'claude', 'da la vuelta');
    await page.keyboard.press('ArrowUp');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'copilot');
    assert.equal(await orbit.locator('.hc-ai-orbit__item[tabindex="0"]').count(), 1, 'un solo botón en el orden de tabulación');

    // 3) Tocar una abre su chat (docs/AI_CHAT.md) y queda marcada mientras está abierto; al cerrarlo se desmarca.
    await page.evaluate(() => { window.__orbit = []; window.addEventListener('hashcod:ai-orbit', e => window.__orbit.push(e.detail)); });
    await orbit.locator('[data-ai="deepseek"]').click();
    await page.locator('.hai[data-ai="deepseek"]').waitFor();
    assert.equal(await orbit.locator('[aria-pressed="true"]').getAttribute('data-ai'), 'deepseek');
    assert.deepEqual(await page.evaluate(() => window.__orbit), [{ id: 'deepseek', name: 'DeepSeek', selected: true }]);
    await page.keyboard.press('Escape');
    await page.locator('.hai').waitFor({ state: 'detached' });
    assert.equal(await orbit.locator('[aria-pressed="true"]').count(), 0);

    // 4) A 1366 × 768 (donde la fila de Hashcod Command llegaba a la línea): se le hace sitio; en pantallas angostas no aparece.
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.waitForTimeout(500);
    const low = await page.evaluate(() => { const o = document.querySelector('.hc-ai-orbit').getBoundingClientRect(), row = document.querySelector('.hashcod-empty-state-actions-row').getBoundingClientRect(), logo = document.querySelector('#d5BrandHero img').getBoundingClientRect(); return { top: o.top, bottom: o.bottom, right: o.right, rowLeft: row.left, logoTop: logo.top, ready: document.querySelector('.hc-ai-orbit').dataset.ready }; });
    assert.equal(low.ready, 'true');
    assert.ok(low.bottom <= 768 && Math.abs(low.top - low.logoTop) < 2, 'a 1366 × 768: desde los logos y cabe en la pantalla');
    assert.ok(low.rowLeft >= low.right + 8, 'a 1366 × 768 la fila de Hashcod Command tampoco llega a la barra');
    await page.setViewportSize({ width: 820, height: 900 });
    await page.waitForTimeout(400);
    assert.equal(await orbit.isVisible(), false, 'no aparece en pantallas angostas');
    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log('Barra de IA: 10 logos originales sin nada ejecutable, botones redondos en vertical sobre la línea de división, nombre a la derecha al pasar/enfocar, flechas, elegir avisa, se achica en pantallas bajas y se oculta en las angostas.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
