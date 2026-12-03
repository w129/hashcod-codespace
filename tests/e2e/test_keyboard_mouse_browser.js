'use strict';
// Mouse de teclado en Chromium contra el router PHP real: teclado dibujado bajo la mascota (centrado, sin pegarse), F2, flechas por bloques,
// desplazamiento de la página en los bordes, doble toque = avance continuo con su cuadrito sombreado, parar, clic en el puntero y respeto a los campos de texto.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
    ]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#hashcodPageMascotDock.is-page-visible', { timeout: 20000 });
    await page.waitForSelector('#hashcodKeyMouse:not([hidden])', { timeout: 10000 });

    // --- placement: in the white space on the right, BELOW the mascot, centred with it, not glued
    const box = async sel => page.locator(sel).evaluate(e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, bottom: r.bottom, right: r.right }; });
    const mascot = await box('#hashcodPageMascotDock'), kb = await box('#hashcodKeyMouse');
    assert(kb.y - mascot.bottom >= 16 && kb.y - mascot.bottom <= 60, `below the mascot with a gap, not glued: gap=${kb.y - mascot.bottom}`);
    assert(Math.abs(kb.cx - mascot.cx) <= 3, `centred under the mascot: ${kb.cx} vs ${mascot.cx}`);
    assert(kb.right <= 1440 && kb.x >= 1440 / 2, 'inside the viewport, on the right');
    assert.equal(await page.locator('#hashcodKeyMouse .hkm-key').count(), 10, '5 squares + 5 keys of the cross');
    assert.deepEqual(await page.locator('#hashcodKeyMouse .hkm-row5 .hkm-key').evaluateAll(l => l.map(e => e.dataset.key)), ['s1', 's2', 's3', 's4', 's5']);
    assert.deepEqual(await page.locator('#hashcodKeyMouse .hkm-pad .hkm-key').evaluateAll(l => l.map(e => e.dataset.key)), ['up', 'left', 'center', 'right', 'down'], 'cross layout: ^ / < O > / v');
    const ink = await page.locator('#hashcodKeyMouse .hkm-key .o').first().evaluate(e => getComputedStyle(e).stroke); assert.equal(ink, 'rgb(17, 17, 17)', 'black ink');
    if (process.env.HASHCOD_KEYMOUSE_SCREENSHOT) await page.screenshot({ path: process.env.HASHCOD_KEYMOUSE_SCREENSHOT.replace(/\.png$/, '-off.png') });
    assert.equal(await page.locator('.hkm-cursor').isVisible(), false, 'no pointer while off');

    // --- a long page and a test button right under where the pointer will be
    await page.evaluate(() => { const s = document.createElement('div'); s.id = 'kmSpacer'; s.style.cssText = 'position:absolute;left:0;top:0;width:1px;height:6000px;pointer-events:none'; document.body.appendChild(s);
      window.__clicks = []; const b = document.createElement('button'); b.id = 'kmTarget'; b.textContent = 'x'; b.style.cssText = 'position:fixed;left:0;top:0;width:36px;height:36px;z-index:2147483000;opacity:.01'; b.addEventListener('click', e => window.__clicks.push([e.clientX, e.clientY])); document.body.appendChild(b); });
    const status = () => page.evaluate(() => window.HashcodKeyMouse.status());
    await page.keyboard.press('ArrowDown'); assert.equal((await status()).active, false, 'arrows do nothing while the mouse is off'); await sleep(400); assert(await page.evaluate(() => scrollY) > 0, 'and the page keeps its normal scrolling'); await page.evaluate(() => scrollTo(0, 0));
    await page.keyboard.press('F2'); await page.waitForSelector('.hkm-cursor', { state: 'visible' });
    let s = await status(); assert.equal(s.active, true); assert.equal(await page.locator('#hashcodKeyMouse').getAttribute('data-active'), 'true');
    const start = { col: s.col, row: s.row };

    // --- one arrow = one block; the pressed key is shaded
    await page.keyboard.press('ArrowRight'); s = await status(); assert.equal(s.col, start.col + 1); assert.equal(s.x - (await page.evaluate(() => window.HashcodKeyMouse.status().x)), 0);
    assert(await page.locator('.hkm-key[data-key="right"]').evaluate(e => e.classList.contains('is-down')), 'the touched key is shaded');
    assert.equal(await page.locator('.hkm-key[data-key="right"] .ink').evaluate(e => getComputedStyle(e).opacity), '0.9');
    await sleep(300); assert.equal(await page.locator('.hkm-key[data-key="right"]').evaluate(e => e.classList.contains('is-down')), false, 'shading fades');
    await page.keyboard.press('ArrowLeft'); await sleep(400); await page.keyboard.press('ArrowLeft'); s = await status(); assert.equal(s.col, start.col - 1, 'two slow taps are two single steps');
    const px = await page.evaluate(() => { const c = document.querySelector('.hkm-cell'); return [getComputedStyle(c).getPropertyValue('--x'), getComputedStyle(c).getPropertyValue('--y')]; });
    assert(px[0].endsWith('px') && Number.parseFloat(px[0]) % 1 === 0, 'the block outline follows the pointer');

    // --- vertical: blocks until the screen edge, then the PAGE scrolls north/south by one block
    await page.keyboard.press('ArrowUp'); s = await status(); assert.equal(s.row, start.row - 1);
    assert.equal(await page.evaluate(() => scrollY), 0);
    for (let i = 0; i < 40; i++) { await page.keyboard.press('ArrowDown'); await sleep(380); if (await page.evaluate(() => scrollY) > 0) break; }
    const sy = await page.evaluate(() => scrollY); assert(sy >= 40 && sy % 40 === 0, 'the page scrolled a block at the bottom edge: ' + sy);
    const bottomRow = (await status()).row; await page.keyboard.press('ArrowUp'); await sleep(0);
    assert.equal((await status()).row, bottomRow - 1, 'back up moves the pointer first');

    // --- double tap = keep going on its own; its square is shaded; any arrow stops it
    await page.evaluate(() => scrollTo(0, 0)); await sleep(100);
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft');   // second tap within 350 ms
    await page.waitForFunction(() => window.HashcodKeyMouse.status().auto === 'left');
    assert(await page.locator('.hkm-key[data-key="s3"]').evaluate(e => e.classList.contains('is-on')), 'square 3 (←) stays shaded while it runs');
    await page.waitForFunction(() => window.HashcodKeyMouse.status().col === 0, null, { timeout: 8000 });
    await page.waitForFunction(() => window.HashcodKeyMouse.status().auto === null, null, { timeout: 3000 });
    assert.equal(await page.locator('.hkm-key[data-key="s3"]').evaluate(e => e.classList.contains('is-on')), false, 'it stops by itself at the edge and the square clears');
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.waitForFunction(() => window.HashcodKeyMouse.status().auto === 'right');
    const c1 = (await status()).col; await sleep(400); assert((await status()).col > c1, 'it keeps advancing without touching the key again');
    await page.keyboard.press('ArrowUp'); s = await status(); assert.equal(s.auto, null, 'any arrow stops it'); const stoppedAt = s.col; await sleep(400); assert.equal((await status()).col, stoppedAt);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.waitForFunction(() => window.HashcodKeyMouse.status().auto === 'down');
    await page.locator('.hkm-key[data-key="s5"]').click(); assert.equal((await status()).auto, null, 'square 5 stops it');
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await page.waitForFunction(() => window.HashcodKeyMouse.status().auto === 'left'); await page.keyboard.press('x'); assert.equal((await status()).auto, null, 'X also stops it');

    // --- the circle = click, exactly where the pointer is
    await page.evaluate(() => { const p = window.HashcodKeyMouse.status(); const b = document.getElementById('kmTarget'); b.style.left = (p.x - 18) + 'px'; b.style.top = (p.y - 18) + 'px'; });
    await page.evaluate(() => document.activeElement.blur());
    await page.keyboard.press('Enter');
    assert.equal((await page.evaluate(() => window.__clicks)).length, 0, 'Enter is not a virtual click');
    assert.equal(await page.locator('.hkm-key[data-key="center"]').evaluate(e => e.classList.contains('is-down')), false, 'Enter does not flash O');
    await page.keyboard.press('Space');
    const clicks = await page.evaluate(() => window.__clicks); assert.equal(clicks.length, 1, 'Space clicks what is under the pointer'); const p2 = await status(); assert(Math.abs(clicks[0][0] - p2.x) <= 1 && Math.abs(clicks[0][1] - p2.y) <= 1, 'at the pointer position');
    assert(await page.locator('.hkm-key[data-key="center"]').evaluate(e => e.classList.contains('is-down')), 'the O shades when it clicks');
    await page.locator('.hkm-key[data-key="center"]').click(); assert.equal((await page.evaluate(() => window.__clicks)).length, 2, 'the drawn O clicks too');
    await page.locator('.hkm-key[data-key="center"]').focus();
    await page.keyboard.press('Enter');
    assert.equal((await page.evaluate(() => window.__clicks)).length, 2, 'Enter does not activate focused O');
    await page.locator('#kmTarget').focus();
    await page.keyboard.press('Enter');
    assert.equal((await page.evaluate(() => window.__clicks)).length, 3, 'ordinary focused button keeps native Enter');
    assert.match(await page.locator('.hkm-cap').textContent(), /Espacio: clic/);

    // --- text fields keep their own arrows; Escape leaves the field
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'kmInput'; i.value = 'abc'; i.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:2147483000'; document.body.appendChild(i); i.focus(); i.setSelectionRange(3, 3); });
    const before = await status(); await page.keyboard.press('ArrowLeft'); assert.deepEqual({ c: (await status()).col, r: (await status()).row }, { c: before.col, r: before.row }, 'inside a text field the arrows are the field\'s');
    assert.equal(await page.evaluate(() => document.getElementById('kmInput').selectionStart), 2);
    await page.keyboard.press('Escape'); assert.equal(await page.evaluate(() => document.activeElement.id), '', 'Escape leaves the field'); await page.keyboard.press('ArrowRight'); assert.notEqual((await status()).col, before.col, 'and the mouse works again');
    await page.keyboard.press('Control+ArrowRight'); // modifiers are never taken over
    assert.equal(await page.evaluate(() => document.getElementById('kmInput').isConnected), true);

    // --- activating from the drawn keyboard, F2 off
    await page.keyboard.press('F2'); await page.waitForSelector('.hkm-cursor', { state: 'hidden' }); assert.equal((await status()).active, false);
    await page.locator('.hkm-key[data-key="up"]').click(); assert.equal((await status()).active, true, 'touching a drawn key turns the mouse on');
    await sleep(500); assert.deepEqual(await page.locator('#hashcodKeyMouse .hkm-key.is-down, #hashcodKeyMouse .hkm-key.is-on').evaluateAll(l => l.map(e => e.dataset.key)), [], 'no key stays shaded after its flash');
    if (process.env.HASHCOD_KEYMOUSE_SCREENSHOT) await page.screenshot({ path: process.env.HASHCOD_KEYMOUSE_SCREENSHOT });
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
    console.log('Mouse de teclado: bajo la mascota y centrado, F2, flechas por bloques, página que se desplaza, doble toque + cuadrito sombreado, parar, clic y campos de texto OK');
  } finally { await browser.close(); app.kill(); }
})().catch(error => { console.error(error); app.kill(); process.exit(1); });
