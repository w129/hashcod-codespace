'use strict';
// Control de versiones en la página de comienzo (docs/VERSIONS.md), real de punta a punta: router.php por HTTPS (php-cgi) y Chromium.
// La insignia arriba a la derecha muestra la versión de version.json (200.10.9); al pulsarla sale el historial; al subir la versión
// con scripts/release-version.py la página muestra la nueva; un version.json roto solo oculta la insignia.
//   node tests/e2e/test_release_badge_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.RELEASE_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'release-'));
  let app, browser;
  try {
    const versionFile = path.join(tmp, 'version.json');
    fs.copyFileSync(path.join(root, 'version.json'), versionFile);
    const repoVersion = JSON.parse(fs.readFileSync(path.join(root, 'version.json'), 'utf8'));
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_VERSION_FILE: versionFile,
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-VERS-2026', exp, ca: 0, ep: 0 }),
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const badge = page.locator('#hashcodReleaseBadge'), card = page.locator('#hashcodReleaseCard');
    const open = async () => { await page.goto(base + '/?intro=1', { waitUntil: 'domcontentloaded' }); await page.locator('#hashcodPlatformIntro').waitFor(); };

    // 1) La versión del repositorio, arriba a la derecha de la página de comienzo, a la altura del logo.
    // Las versiones esperadas salen de la del repositorio (sube con cada cambio): fix +0.0.1, feature +0.1.0, major +1.0.0.
    const [vMaj, vMin, vPat] = repoVersion.version.split('.').map(Number);
    const v = repoVersion.version, vFix = `${vMaj}.${vMin}.${vPat + 1}`, vFeat = `${vMaj}.${vMin + 1}.0`, vMajor = `${vMaj + 1}.0.0`;
    const re = x => x.replace(/\./g, '\\.');
    await open();
    await badge.waitFor();
    assert.match(await badge.textContent(), new RegExp('^v' + re(v)));
    const box = await badge.boundingBox(), logo = await page.locator('.hpi-logo').boundingBox(), vw = page.viewportSize().width;
    assert.ok(box.x + box.width <= vw && vw - (box.x + box.width) < 48, 'pegada al borde derecho');
    assert.ok(box.y < 60 && box.x > logo.x + logo.width, 'arriba, a la derecha del logo');
    // El ticker de HSC, a la izquierda de la versión: icono de la plataforma, símbolo, valor y alza en verde.
    const ticker = page.locator('.hpi-ticker');
    assert.deepEqual(await ticker.locator('.hpi-ticker-symbol, .hpi-ticker-price, .hpi-ticker-change').allTextContents(), ['HSC', '234.06', '$34.02']);
    assert.match(await ticker.locator('.hpi-ticker-icon img').getAttribute('src'), /favicon\.svg/);
    assert.equal(await ticker.locator('.hpi-ticker-icon img').evaluate(i => i.complete && i.naturalWidth > 0), true, 'el icono carga');
    assert.equal(await ticker.locator('.hpi-ticker-change').evaluate(n => getComputedStyle(n).color), 'rgb(22, 163, 74)', 'el alza en verde');
    const tb = await ticker.boundingBox();
    assert.ok(tb.x + tb.width <= box.x && box.x - (tb.x + tb.width) <= 14 && Math.abs((tb.y + tb.height / 2) - (box.y + box.height / 2)) < 2, 'justo a la izquierda de la versión, alineado: ' + JSON.stringify({ tb, box }));
    if (shots) { await page.waitForTimeout(900); await page.screenshot({ path: path.join(shots, 'version-insignia.png') }); }

    // 2) Al pulsarla: la tarjeta con la versión, su título y los cambios. Escape y un clic fuera la cierran.
    await badge.click();
    await card.waitFor();
    assert.equal(await badge.getAttribute('aria-expanded'), 'true');
    assert.match(await card.textContent(), new RegExp('v' + re(v) + '.*estable.*' + repoVersion.history[0].title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 's'));
    assert.equal(await card.locator('.hpi-release-changes li').count(), repoVersion.history[0].changes.length);
    if (shots) await page.locator('.hpi-release').screenshot({ path: path.join(shots, 'version-historial.png') });
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#hashcodPlatformIntro').count(), 1, 'Escape solo cierra la tarjeta');
    const tickerBefore = await ticker.boundingBox();
    await badge.click(); await card.waitFor();
    assert.deepEqual(await ticker.boundingBox(), tickerBefore, 'abrir el historial no mueve el ticker');
    await page.mouse.click(700, 500);
    await card.waitFor({ state: 'hidden' });

    // 3) Un cambio sube la versión con el script y la página muestra la nueva; la anterior pasa al historial.
    const bump = (...args) => execFileSync('python3', [path.join(root, 'scripts/release-version.py'), ...args, '--file', versionFile], { encoding: 'utf8' }).trim();
    assert.equal(bump('fix', 'Arreglo de prueba', 'Un arreglo.'), vFix);
    assert.equal(bump('feature', 'Función de prueba', 'Una función nueva.'), vFeat);
    await open();
    assert.match(await badge.textContent(), new RegExp('^v' + re(vFeat)));
    await badge.click();
    assert.match(await card.locator('.hpi-release-older').textContent(), new RegExp('v' + re(vFix) + '.*Arreglo de prueba.*v' + re(v), 's'));
    assert.equal(bump('major', 'Cambio grande', 'Algo grande.', '--pre'), vMajor);
    await open();
    assert.match(await badge.textContent(), new RegExp('v' + re(vMajor) + '\\s*pre'));
    assert.throws(() => bump('fix', 'Sin cambios'), /falta el título o al menos un cambio/);

    // 4) La insignia no estorba la entrada: el botón de entrar sigue funcionando.
    await page.locator('#hashcodPlatformIntroEnter').click();
    await page.locator('#hashcodPlatformIntro').waitFor({ state: 'detached' });

    // 5) Móvil: compacta y dentro de la pantalla.
    await page.setViewportSize({ width: 390, height: 844 });
    await open();
    const m = await badge.boundingBox();
    assert.ok(m.x + m.width <= 390 && m.height <= 30, 'compacta en móvil: ' + JSON.stringify(m));
    const [lg, tk] = [await page.locator('.hpi-logo').boundingBox(), await page.locator('.hpi-ticker').boundingBox()];
    assert.ok(tk.y >= lg.y + lg.height || tk.x >= lg.x + lg.width, 'en móvil el ticker no tapa el logo: ' + JSON.stringify({ lg, tk }));
    assert.ok(tk.x >= 0, 'el ticker cabe en la pantalla');
    if (shots) { await page.waitForTimeout(900); await page.screenshot({ path: path.join(shots, 'version-movil.png') }); }

    // 6) Un version.json roto no rompe la página: solo no hay insignia.
    fs.writeFileSync(versionFile, '{ roto');
    await open();
    assert.equal(await badge.count(), 0);
    assert.deepEqual(errors, []);
    console.log('Control de versiones: v' + v + ' arriba a la derecha de la página de comienzo, historial al pulsar (Escape y clic fuera lo cierran), fix/feature/major suben la versión y la página la muestra, pre-release, entrada intacta, móvil y version.json roto sin errores.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
