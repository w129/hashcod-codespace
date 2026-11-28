'use strict';
// Shogi al entrar a la plataforma (docs/SHOGI.md), en Chromium real contra router.php por HTTPS, PostgreSQL y el motor hashcod-shogi.
// Ventana blanca con la plataforma borrosa detrás; jugar con clic y arrastrando; respuesta de la IA; pista; deshacer; revisar;
// «Continuar» y Ctrl + H (con la partida guardada); promoción; piezas soltadas, uchifuzume y mate; móvil.
//   HASHCOD_STATE_DATABASE_URL=postgresql://hc@127.0.0.1:54329/hcstate node tests/e2e/test_shogi_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const db = process.env.HASHCOD_STATE_DATABASE_URL || 'postgresql://hc@127.0.0.1:54329/hcstate';
const shots = process.env.SHOGI_SHOTS;
const sq = name => (('abcdefghi'.indexOf(name[1])) * 9) + (9 - Number(name[0]));

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shogi-ui-'));
  let app, browser;
  try {
    const bin = path.join(tmp, 'hashcod-shogi');
    execFileSync('go', ['build', '-trimpath', '-o', bin, './cmd/shogi'], { cwd: path.join(root, 'opencriptg-web'), stdio: 'inherit' });
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: db,
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud', REDIS_URL: '', HASHCOD_SHOGI_BIN: bin };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const uid = crypto.randomUUID(), now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 940 }, deviceScaleFactor: shots ? 2 : 1 });
    const cookies = {
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-SHOG-2026', exp, ca: 0, ep: 0 }),
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    };
    await ctx.addCookies(Object.entries(cookies).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
    const overlay = page.locator('#hashcodShogi');
    const cell = name => page.locator(`.hsg-board [data-sq="${sq(name)}"]`);
    const movesShown = () => page.locator('.hsg-moves-list li').count();
    const waitMoves = n => page.waitForFunction(k => document.querySelectorAll('.hsg-moves-list li').length === k, n, { timeout: 30000 });

    // 1) Al entrar aparece la ventana blanca con el juego y la plataforma borrosa e inerte detrás.
    await page.goto(base + '/?shogi=1', { waitUntil: 'domcontentloaded' });
    await overlay.locator('.hsg-board').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => document.querySelectorAll('.hsg-board .hsg-koma').length === 40, null, { timeout: 15000 });
    const look = await page.evaluate(() => ({
      window: getComputedStyle(document.querySelector('.hsg-window')).backgroundColor,
      blur: getComputedStyle(document.querySelector('.hsg-scrim')).backdropFilter,
      inert: document.getElementById('d5FirstBranchedMenuMount')?.closest('[inert]') !== null,
      font: document.fonts.check('600 20px "Hashcod Shogi Kanji"', '歩'),
    }));
    assert.equal(look.window, 'rgb(255, 255, 255)', 'ventana con fondo blanco');
    assert.match(look.blur, /blur\(16px\)/, 'la plataforma se ve borrosa detrás');
    assert.equal(look.inert, true, 'la plataforma de detrás no recibe clics ni foco');
    assert.equal(await page.locator('.hsg-board [role="gridcell"]').count(), 81);
    assert.match(await page.locator('.hsg-status').textContent(), /Tu turno/);
    await page.evaluate(() => document.fonts.ready);
    if (shots) { await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, 'shogi-entrada.png') }); }

    // 2) Clic: el peón de 7g muestra su única casilla y se juega; la IA responde sola.
    await cell('7g').click();
    assert.equal(await page.locator('.hsg-sq.is-dest').count(), 1);
    await cell('7f').click();
    await waitMoves(2);
    assert.match(await page.locator('.hsg-moves-list li').first().textContent(), /▲７六歩/);
    assert.match(await page.locator('.hsg-moves-list li').first().textContent(), /P-7f/);

    // 3) Arrastrar y soltar: 2g → 2f.
    await page.waitForFunction(() => /Tu turno/.test(document.querySelector('.hsg-status').textContent));
    const from = await cell('2g').boundingBox(), to = await cell('2f').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2); await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 20, { steps: 4 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    assert.equal(await page.locator('.hsg-drag').count(), 1, 'la pieza sigue al puntero');
    await page.mouse.up();
    await waitMoves(4);
    assert.match(await page.locator('.hsg-moves-list li').nth(2).textContent(), /２六歩/);

    // 4) Pista: una jugada legal resaltada; deshacer quita la respuesta de la IA y la propia.
    await page.waitForFunction(() => /Tu turno/.test(document.querySelector('.hsg-status').textContent));
    await page.getByRole('button', { name: 'Pista' }).click();
    await page.locator('.hsg-toast', { hasText: 'Pista:' }).waitFor({ timeout: 20000 });
    assert.ok(await page.locator('.hsg-sq.is-hint').count() >= 1);
    await page.getByRole('button', { name: 'Deshacer' }).click();
    await waitMoves(2);

    // 5) Revisar: la jugada 1 se ve en el tablero y se vuelve a la partida.
    await page.locator('.hsg-moves-list button').first().click();
    await page.locator('.hsg-status', { hasText: 'Revisando la jugada 1 de 2' }).waitFor();
    await page.getByRole('button', { name: 'Volver a la partida' }).first().click();
    await page.locator('.hsg-status', { hasText: 'Tu turno' }).waitFor();

    // 6) Continuar entra a la plataforma; Ctrl + H vuelve al juego con la partida guardada y lo cierra otra vez.
    await page.locator('#hashcodShogiContinue').click();
    await overlay.waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.getElementById('d5FirstBranchedMenuMount')?.closest('[inert]') === null), true, 'la plataforma vuelve a funcionar');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodShogiSeen')), '1');
    await page.keyboard.press('Control+KeyH');
    await overlay.locator('.hsg-board').waitFor();
    assert.equal(await movesShown(), 2, 'la partida sigue donde estaba');
    await page.keyboard.press('Control+KeyH');
    await overlay.waitFor({ state: 'hidden' });

    // 7) Recargar: no vuelve a salir sola en esta pestaña, y Ctrl + H la abre con la partida del servidor.
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.HashcodShogi, null, { timeout: 30000 });
    assert.equal(await overlay.count(), 0);
    await page.keyboard.press('Control+KeyH');
    await waitMoves(2);

    // 7b) Sin teclado (móvil): Centro de información → Atajos → «Jugar Shogi» abre el juego con la misma partida.
    await page.locator('#hashcodShogiContinue').click();
    await overlay.waitFor({ state: 'hidden' });
    await page.goto(base + '/#info-keys', { waitUntil: 'domcontentloaded' }); await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Jugar Shogi (将棋)' }).click();
    await overlay.locator('.hsg-board').waitFor();
    await waitMoves(2);
    assert.equal(await page.getByRole('dialog', { name: 'Atajos de teclado' }).count(), 0, 'el Centro de información se cierra');

    // 8) Promoción: con una posición importada (dos personas), la plata que entra en la zona pregunta y promueve.
    await page.getByRole('button', { name: 'Importar SFEN' }).click();
    await page.locator('.hsg-sheet textarea').fill('k8/9/9/4S4/9/9/9/9/4K4 b - 1');
    await page.locator('.hsg-sheet').getByRole('button', { name: 'Dos personas' }).click();
    await page.getByRole('button', { name: 'Importar y jugar' }).click();
    await page.locator('.hsg-status', { hasText: 'Turno de Sente' }).waitFor();
    await cell('5d').click(); await cell('5c').click();
    await page.locator('.hsg-promo').waitFor();
    if (shots) await page.locator('.hsg-board-frame').screenshot({ path: path.join(shots, 'shogi-promocion.png') });
    await page.getByRole('button', { name: /^Promover/ }).click();
    await waitMoves(1);
    assert.match(await page.locator('.hsg-moves-list li').first().textContent(), /５三銀成/);
    assert.equal(await cell('5c').locator('.hsg-koma.is-promoted').count(), 1, 'la plata promovida se ve en rojo');

    // 9) Piezas en mano: el peón no puede dar mate soltado (uchifuzume); el oro sí, y la partida termina.
    await page.getByRole('button', { name: 'Importar SFEN' }).click();
    await page.locator('.hsg-sheet textarea').fill('8k/6G2/7S1/9/9/9/9/9/4K4 b GP 1');
    await page.getByRole('button', { name: 'Importar y jugar' }).click();
    await page.locator('.hsg-hand-piece[aria-label^="Peón"]').waitFor();
    await page.locator('.hsg-hand-piece[aria-label^="Peón"]').click();
    assert.equal(await cell('1b').evaluate(n => n.classList.contains('is-dest')), false, 'uchifuzume: el peón soltado no puede dar mate');
    assert.ok(await page.locator('.hsg-sq.is-dest').count() > 40);
    await page.locator('.hsg-hand-piece[aria-label^="General de oro"]').click();
    await cell('1b').click();
    await page.locator('.hsg-result', { hasText: 'Gana Sente' }).waitFor({ timeout: 15000 });
    assert.match(await page.locator('.hsg-result').textContent(), /Jaque mate/);
    if (shots) { await page.waitForTimeout(300); await page.locator('.hsg-window').screenshot({ path: path.join(shots, 'shogi-mate.png') }); }

    // 10) Reglas y nueva partida contra la IA.
    await page.getByRole('button', { name: 'Cómo se juega' }).click();
    assert.equal(await page.locator('.hsg-pieces li').count(), 12);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.hsg-sheet').count(), 0, 'Escape cierra el panel, no el juego');
    assert.equal(await overlay.isVisible(), true);
    await page.locator('.hsg-result').getByRole('button', { name: 'Nueva partida' }).click();
    await page.locator('.hsg-sheet').getByRole('button', { name: 'La IA' }).click();
    await page.locator('.hsg-levels button', { hasText: 'Normal' }).click();
    await page.getByRole('button', { name: 'Empezar' }).click();
    await page.locator('.hsg-status', { hasText: 'Tu turno' }).waitFor();
    assert.equal(await movesShown(), 0);
    assert.match(await page.locator('.hsg-player').first().textContent(), /Hashcod IA.*Nivel Normal/);

    // 11) Móvil: todo cabe a lo ancho, sin desplazamiento horizontal.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const fit = await page.evaluate(() => {
      const w = document.querySelector('.hsg-window'), b = document.querySelector('.hsg-board').getBoundingClientRect();
      return { overflow: w.scrollWidth - w.clientWidth, body: document.querySelector('.hsg-body').scrollWidth - document.querySelector('.hsg-body').clientWidth, right: b.right, vw: innerWidth };
    });
    assert.ok(fit.overflow <= 0 && fit.body <= 0, 'sin desplazamiento horizontal en móvil: ' + JSON.stringify(fit));
    assert.ok(fit.right <= fit.vw, 'el tablero cabe en la pantalla');
    if (shots) await page.screenshot({ path: path.join(shots, 'shogi-movil.png') });
    assert.deepEqual(errors, []);
    console.log('Shogi en la plataforma: ventana blanca al entrar con la plataforma borrosa e inerte, clic y arrastre, IA real, pista, deshacer, revisión, Continuar y Ctrl+H con la partida guardada, promoción, uchifuzume y mate con oro soltado, reglas, nueva partida y móvil sin desbordes.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
