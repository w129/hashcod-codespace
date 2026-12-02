'use strict';
// Órbita de IA de la página de comienzo (components/ai-orbit.js), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP)
// y Chromium. Los 10 logos originales cargan, el círculo queda en la franja entre el panel del menú y el contenido central (sin
// taparlos ni tapar la fila de Hashcod Command), el nombre sale al pasar o enfocar, flechas recorren el círculo, elegir uno lo marca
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
        hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
      }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text()) && /ai-orbit/i.test(m.text())) csp.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      return { ctx, page, errors, csp };
    };

    // 1) A 1440 × 900: el círculo aparece en la franja, con los 10 logos originales cargados.
    const { ctx, page, errors, csp } = await open({ width: 1440, height: 900 });
    const orbit = page.locator('nav.hc-ai-orbit');
    await page.waitForSelector('nav.hc-ai-orbit[data-ready="true"]', { timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('.hc-ai-orbit__item img').length === 10 && [...document.querySelectorAll('.hc-ai-orbit__item img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
    assert.deepEqual(await orbit.locator('.hc-ai-orbit__item').evaluateAll(b => b.map(x => x.dataset.ai)), AIS);
    assert.deepEqual(await orbit.locator('.hc-ai-orbit__item').evaluateAll(b => b.map(x => x.getAttribute('aria-label'))),
      ['Claude (Anthropic)', 'ChatGPT (OpenAI)', 'Gemini (Google)', 'Mistral (Mistral AI)', 'DeepSeek (DeepSeek)', 'Grok (xAI)', 'Meta AI (Meta · Llama)', 'Perplexity (Perplexity AI)', 'Qwen (Alibaba Cloud)', 'Copilot (Microsoft)']);
    const geo = await page.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect();
      const o = box('.hc-ai-orbit'), st = box('#d5FirstBranchedMenuStage'), c = box('#d5CenterEmptyStateStage'), row = box('.hashcod-empty-state-actions-row');
      const items = [...document.querySelectorAll('.hc-ai-orbit__item')].map(b => b.getBoundingClientRect());
      const hub = box('.hc-ai-orbit__hub'), cx = hub.left + hub.width / 2, cy = hub.top + hub.height / 2;
      const radii = items.map(r => Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy));
      return { o: { l: o.left, r: o.right, t: o.top }, st: st.right, c: c.left, rowBottom: row.bottom, minR: Math.min(...radii), maxR: Math.max(...radii) };
    });
    assert.ok(geo.o.l >= geo.st && geo.o.r <= geo.c, `en la franja entre el menú (${geo.st}) y el contenido (${geo.c}): ${Math.round(geo.o.l)}–${Math.round(geo.o.r)}`);
    assert.ok(geo.o.t >= geo.rowBottom, 'debajo de la fila de Hashcod Command, sin taparla');
    assert.ok(geo.maxR - geo.minR < 1.5 && geo.minR > 50, `los 10 botones en un círculo (radio ${Math.round(geo.minR)}–${Math.round(geo.maxR)})`);

    // 2) Pasar el ratón o enfocar muestra el nombre debajo; las flechas recorren el círculo.
    const caption = orbit.locator('.hc-ai-orbit__caption');
    assert.equal(await caption.textContent(), 'Elige una IA');
    await orbit.locator('[data-ai="claude"]').hover();
    assert.equal(await caption.textContent(), 'ClaudeAnthropic');
    if (shots) { const b = await orbit.boundingBox(); await page.screenshot({ path: path.join(shots, 'orbita-ia.png'), clip: { x: b.x - 340, y: b.y - 90, width: 760, height: 360 } }); }
    await orbit.locator('[data-ai="claude"]').focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'chatgpt');
    assert.equal(await caption.textContent(), 'ChatGPTOpenAI');
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'copilot');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.ai), 'claude', 'da la vuelta');
    assert.equal(await orbit.locator('.hc-ai-orbit__item[tabindex="0"]').count(), 1, 'un solo botón en el orden de tabulación');

    // 3) Elegir una lo marca y avisa (para conectarla después); volver a tocarla la desmarca.
    await page.evaluate(() => { window.__orbit = []; window.addEventListener('hashcod:ai-orbit', e => window.__orbit.push(e.detail)); });
    await orbit.locator('[data-ai="deepseek"]').click();
    assert.equal(await orbit.locator('[aria-pressed="true"]').getAttribute('data-ai'), 'deepseek');
    await orbit.locator('[data-ai="deepseek"]').click();
    assert.equal(await orbit.locator('[aria-pressed="true"]').count(), 0);
    assert.deepEqual(await page.evaluate(() => window.__orbit), [{ id: 'deepseek', name: 'DeepSeek', selected: true }, { id: 'deepseek', name: 'DeepSeek', selected: false }]);

    // 4) Al cambiar el tamaño de la ventana se recoloca; en pantallas angostas no aparece.
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.waitForTimeout(400);
    const wide = await page.evaluate(() => { const o = document.querySelector('.hc-ai-orbit').getBoundingClientRect(); return { l: o.left, r: o.right, st: document.getElementById('d5FirstBranchedMenuStage').getBoundingClientRect().right, c: document.getElementById('d5CenterEmptyStateStage').getBoundingClientRect().left }; });
    assert.ok(wide.l >= wide.st && wide.r <= wide.c, 'recolocado en la franja a 1920');
    await page.setViewportSize({ width: 820, height: 900 });
    await page.waitForTimeout(400);
    assert.equal(await orbit.isVisible(), false, 'no aparece en pantallas angostas');
    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log('Órbita de IA: 10 logos originales cargados y sin nada ejecutable, en círculo en la franja entre el menú y Hashcod Command, nombre al pasar/enfocar, flechas, elegir avisa, se recoloca y se oculta en pantallas angostas.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
