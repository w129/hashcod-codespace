'use strict';
// La tooldock de la Toolbook (docs/TOOLDOCK.md), real de punta a punta en Chromium: router.php por HTTPS (php-cgi, con su CSP), la
// librería de verdad con su almacén, y un GitHub falso también por HTTPS (tests/fixtures/github-fake.php). Sin simulaciones en la página.
//  - vacía al entrar; el botón «Herramientas» abre las herramientas de la plataforma (una abre su ventana por su evento; el menú sigue
//    abierto y el mismo botón lo cierra);
//  - (+) pide el enlace: un repositorio privado se rechaza, uno público entra con la foto de su dueño (PNG servido por la plataforma);
//    si la «foto» no es una imagen, salen sus iniciales;
//  - tocar un repositorio abre su tarjeta (dueño/repo, descripción, temas, estrellas, licencia, Abrir en GitHub);
//  - </> guarda un bloque de código que se dibuja con el Markdown del MCSI skill-creation; se edita;
//  - los íconos se ordenan arrastrándolos con el ratón y con Alt+flecha; el orden queda en la cuenta (se recarga la página);
//  - la dock se arrastra a otro borde y se vuelve vertical; quitar un repositorio;
//  - 1280 y 390 px sin desbordes. TOOLDOCK_SHOTS=<dir> guarda capturas.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { openToolbookTools } = require('./lib/toolbook');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.TOOLDOCK_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tooldock-e2e-'));
  const github = await httpsPhp({ script: path.join(root, 'tests/fixtures/github-fake.php'), cwd: root, env: {}, tls });
  const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true',
    L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
    HASHCOD_STATE_DATABASE_URL: '', HASHCOD_SEAL_DATABASE_URL: '', HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud',
    HASHCOD_GITHUB_API: github.url, HASHCOD_GITHUB_AVATARS: github.url, HASHCOD_GITHUB_CA: tls.certPath, GITHUB_TOKEN: '', GH_TOKEN: '' };
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
  const base = app.url, host = base.replace('https://', '');
  const uid = crypto.randomUUID();
  const dockFile = path.join(root, 'data_storage', 'toolbook-dock', crypto.createHash('sha256').update('u:' + uid).digest('hex') + '.json');
  const avatars = ['4242', '777'].map(id => path.join(root, 'data_storage', 'toolbook-avatars', id + '.img'));
  avatars.forEach(f => fs.rmSync(f, { force: true }));
  const dirs = ['platform-raas', 'platform-journal', 'platform-visits'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const now = Math.floor(Date.now() / 1000), exp = now + 86400;
  const cookies = Object.entries({
    hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-DOCK-2026', exp, ca: 0, ep: 0 }),
    hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) }),
    hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
  }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' }));
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const open = async (viewport, ctx) => {
    ctx = ctx || await browser.newContext({ ignoreHTTPSErrors: true, viewport, deviceScaleFactor: shots ? 2 : 1, locale: 'es-ES' });
    if (!ctx.__cookies) { await ctx.addCookies(cookies); ctx.__cookies = true; }
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const stage = page.locator('.tdk-stage');
    await stage.waitFor({ timeout: 30000 });
    await stage.evaluate(el => el.scrollIntoView({ block: 'center' }));   // away from the fixed consent bar at the bottom of the page
    return { page, ctx, stage, errors, csp };
  };
  const ids = page => page.locator('.tdk-board [data-item]').evaluateAll(n => n.map(x => x.dataset.item));
  const shot = async (page, name) => { if (shots) { await page.waitForTimeout(450); await page.locator('.htb-panel').screenshot({ path: path.join(shots, name) }); } };
  try {
    // ---- 1. empty dock and the tools button
    let s = await open({ width: 1280, height: 900 });
    let { page, stage } = s;
    await stage.locator('.tdk-note-title', { hasText: 'Tu tooldock está vacía' }).waitFor({ timeout: 20000 });
    assert.equal(await page.locator('.tdk-bar').getAttribute('aria-orientation'), 'horizontal');
    assert.equal(await page.locator('.tdk-dock').getAttribute('data-edge'), 'bottom', 'docked at the bottom by default');
    await shot(page, 'tooldock-vacia.png');
    const panel = await openToolbookTools(page);
    const toolCount = await panel.locator('.htb-slot--tool').count();
    assert.ok(toolCount >= 18, `the platform tools are in the menu (${toolCount})`);
    assert.equal(await panel.locator('.htb-slot--tool[data-slot="1-1"]').getAttribute('aria-label'), 'Abrir Cuaderno de IA');
    assert.equal(await page.locator('[data-testid="tooldock-tools"]').getAttribute('aria-expanded'), 'true');
    await shot(page, 'tooldock-herramientas.png');
    await page.evaluate(() => { window.__opened = []; window.addEventListener('hashcod:drawdb-open', () => window.__opened.push('drawdb')); });
    await panel.locator('.htb-slot--tool[data-slot="1-4"]').click();
    assert.deepEqual(await page.evaluate(() => window.__opened), ['drawdb'], 'the tool opens through its event');
    assert.ok(await panel.isVisible(), 'the menu stays open while a tool is used (its circle gets the focus back)');
    // Each tool loads its own file the first time it opens (build-entry-split.cjs): close its window once it is there.
    await page.locator('.htk-backdrop').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.keyboard.press('Escape');   // the tool window that opened
    await page.waitForTimeout(400);
    if (await panel.isVisible()) await page.locator('[data-testid="tooldock-tools"]').click();
    await panel.waitFor({ state: 'detached' });

    // ---- 1b. expand the canvas to almost the whole screen and back (button, then Escape)
    await page.locator('[data-testid="tooldock-expand"]').click();
    // The entrance starts at scale(.98). Measuring during that frame is 25px short of the 16px inset.
    await page.waitForFunction(() => {
      const s = document.querySelector('.tdk-stage');
      if (!s?.hasAttribute('data-expanded')) return false;
      if (s.getAnimations().some(a => a.playState === 'running')) return false;
      const r = s.getBoundingClientRect();
      return r.width >= innerWidth - 40 && r.height >= innerHeight - 40;
    });
    const fit = await page.evaluate(() => {
      const s = document.querySelector('.tdk-stage').getBoundingClientRect();
      return { w: s.width, h: s.height, iw: window.innerWidth, ih: window.innerHeight };
    });
    // The expanded canvas is inset 16px. innerWidth already excludes a classic scrollbar, so the budget is that inset.
    assert.ok(fit.w >= fit.iw - 40 && fit.h >= fit.ih - 40, `expanded: ${Math.round(fit.w)}×${Math.round(fit.h)} of ${fit.iw}×${fit.ih}`);
    const big = await stage.boundingBox();
    const bigBar = await page.locator('.tdk-bar').boundingBox();
    assert.ok(bigBar.y + bigBar.height <= big.y + big.height && bigBar.y + bigBar.height > big.y + big.height - 40, 'the dock follows the bottom of the bigger canvas');
    // the fixed buttons at the bottom of the page (Cerrar sesión, consent bar, Control IA) stay behind the open canvas
    const onTop = await page.evaluate(() => ['.hac', '#d5PreviewPolicyFooter', '.hwm-status', '.hrd-banner'].map(sel => {
      const el = document.querySelector(sel), r = el?.getBoundingClientRect();
      if (!r || !r.width || !r.height) return null;
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit && el.contains(hit) ? sel : null;
    }).filter(Boolean));
    assert.deepEqual(onTop, [], 'nothing of the page shows above the expanded canvas');
    if (shots) await page.screenshot({ path: path.join(shots, 'tooldock-ampliada.png') });
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('.tdk-stage')?.hasAttribute('data-expanded'));
    assert.equal(await page.locator('.tdk-backdrop').count(), 0);

    // ---- 2. (+) add a repository by its link
    await page.locator('[data-testid="tooldock-add"]').click();
    const addDialog = page.locator('dialog.tdk-dialog[open]');
    await addDialog.getByRole('heading', { name: 'Agregar un repositorio' }).waitFor();
    const link = addDialog.getByLabel('Enlace de GitHub');
    assert.ok(await link.evaluate(el => el === document.activeElement), 'the link field has the focus');
    await link.fill('https://github.com/acme/secret');
    await addDialog.getByRole('button', { name: 'Agregar a la dock' }).click();
    await addDialog.locator('.tdk-form-error:not([hidden])').waitFor();
    assert.match(await addDialog.locator('.tdk-form-error').textContent(), /privado/, 'a private repository is refused');
    await shot(page, 'tooldock-agregar-error.png');
    await link.fill('https://github.com/acme/rocket');
    await addDialog.getByRole('button', { name: 'Agregar a la dock' }).click();
    await addDialog.waitFor({ state: 'detached' }).catch(() => {});
    await page.waitForSelector('dialog.tdk-dialog[open]', { state: 'detached' });
    const rocket = page.locator('.tdk-board [data-type="repo"]').first();
    await rocket.waitFor();
    const avatar = rocket.locator('img.tdk-avatar');
    await page.waitForFunction(() => { const i = document.querySelector('.tdk-board img.tdk-avatar'); return i && i.complete && i.naturalWidth > 0; });
    assert.match(await avatar.getAttribute('src'), /^\/api\/toolbook\/avatar\?id=4242$/, 'the owner photo comes from the platform, not from GitHub');
    assert.equal(await avatar.getAttribute('data-org'), 'true', 'an organisation: square avatar like GitHub');
    assert.equal(await rocket.locator('button').getAttribute('aria-label'), 'Abrir acme/rocket');
    assert.match(await page.locator('.tdk-toast').textContent(), /en el lienzo.*Arrástralo/);
    assert.equal(await page.locator('.tdk-bar [data-item]').count(), 0, 'the repository goes on the dotted canvas, not in the bar');
    assert.ok(await rocket.evaluate(el => !!el.closest('.tdk-canvas')), 'it is a card on the canvas');
    assert.match(await rocket.locator('.tdk-tile-title').textContent(), /^rocket$/);
    assert.match(await rocket.locator('.tdk-tile-sub').textContent(), /^acme$/);
    assert.match(await rocket.locator('.tdk-tile-meta').textContent(), /TypeScript.*1\.2 k/, 'language and stars on the card');
    // a second repo, whose «photo» is not an image: initials
    await page.locator('[data-testid="tooldock-add"]').click();
    await page.locator('dialog.tdk-dialog[open]').getByLabel('Enlace de GitHub').fill('lune/notes');
    await page.locator('dialog.tdk-dialog[open]').getByRole('button', { name: 'Agregar a la dock' }).click();
    await page.waitForSelector('dialog.tdk-dialog[open]', { state: 'detached' });
    const lune = page.locator('.tdk-board [data-type="repo"]').nth(1);
    await lune.locator('.tdk-avatar--initials').waitFor();
    assert.equal(await lune.locator('.tdk-avatar--initials').textContent(), 'LU', 'no image: the owner initials');

    // ---- 3. the repo card
    await rocket.locator('button').click();
    const card = page.locator('dialog.tdk-dialog[open] [data-testid="repo-card"]');
    await card.waitFor();
    assert.equal((await card.locator('h3').textContent()).replace(/\s/g, ''), 'acme/rocket');
    assert.match(await card.locator('.tdk-repo-desc').textContent(), /Cohete <b>de prueba<\/b>/, 'the description is text, never HTML');
    assert.deepEqual(await card.locator('.tdk-repo-topics li').allTextContents(), ['ui', 'react', 'dock']);
    assert.match(await card.locator('.tdk-repo-stats').textContent(), /TypeScript.*1\.2 k.*56.*7.*3/);
    assert.match(await card.locator('.tdk-repo-foot').textContent(), /MIT/);
    assert.equal(await card.getByRole('link', { name: 'Abrir en GitHub' }).getAttribute('href'), 'https://github.com/acme/rocket');
    assert.equal(await card.locator('.tdk-repo-home').count(), 0, 'a «javascript:» homepage is never a link');
    assert.equal(await rocket.locator('button').getAttribute('data-active'), 'true', 'the plate marks the open repository');
    await card.locator('[aria-busy]').waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});
    await shot(page, 'tooldock-dock.png');
    if (shots) await page.screenshot({ path: path.join(shots, 'tooldock-repocard.png') });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.tdk-dialog[open]', { state: 'detached' });

    // ---- 4. a code block, drawn with the skills editor Markdown
    await page.locator('[data-testid="tooldock-code"]').click();
    const codeDialog = page.locator('dialog.tdk-dialog[open]');
    await codeDialog.getByLabel('Título').fill('Saludo');
    await codeDialog.getByLabel('Lenguaje').selectOption('python');
    await codeDialog.getByLabel('Código').fill('def hola(nombre):\n    return f"Hola, {nombre}"');
    await codeDialog.getByRole('button', { name: 'Agregar a la dock' }).click();
    await page.waitForSelector('dialog.tdk-dialog[open]', { state: 'detached' });
    const block = page.locator('.tdk-board [data-type="code"]');
    await block.waitFor();
    assert.equal(await block.locator('.tdk-code-chip').textContent(), 'PY');
    await block.locator('button').click();
    const view = page.locator('dialog.tdk-dialog[open] [data-testid="code-view"]');
    await view.locator('.hce-md').waitFor({ timeout: 20000 });
    assert.match(await view.locator('.hce-md pre code').textContent(), /def hola\(nombre\):\n {4}return f"Hola, \{nombre\}"/, 'rendered by the skills editor core');
    assert.equal(await view.locator('.hce-md .hce-language-block .hce-language-head').getAttribute('aria-label'), 'Código Python', 'with its language header, like the skills editor');
    if (shots) await page.screenshot({ path: path.join(shots, 'tooldock-bloque.png') });
    await view.getByRole('button', { name: 'Editar' }).click();
    await page.locator('dialog.tdk-dialog[open]').getByLabel('Código').fill('print("hola")');
    await page.locator('dialog.tdk-dialog[open]').getByRole('button', { name: 'Guardar cambios' }).click();
    await view.locator('.hce-md pre code', { hasText: 'print("hola")' }).waitFor();
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog.tdk-dialog[open]', { state: 'detached' });

    // ---- 5. reorder: drag the code block to the front with the mouse, then Alt+→ with the keyboard
    let order = await ids(page);
    assert.equal(order.length, 3);
    const from = await block.boundingBox(), to = await rocket.boundingBox();
    const fx = from.x + from.width / 2, fy = from.y + from.height / 2, tx = to.x + to.width / 2, ty = to.y + to.height / 2;
    await page.mouse.move(fx, fy);
    await page.mouse.down();
    for (let i = 1; i <= 14; i++) await page.mouse.move(fx + (tx - fx) * i / 14, fy + (ty - fy) * i / 14, { steps: 2 });
    await page.waitForTimeout(250);
    await page.mouse.up();
    await page.waitForFunction(o => [...document.querySelectorAll('.tdk-board [data-item]')][0]?.dataset.item === o, order[2]);
    assert.deepEqual(await ids(page), [order[2], order[0], order[1]], 'dragged to the front');
    assert.equal(await page.locator('dialog.tdk-dialog[open]').count(), 0, 'a drag never opens the item');
    await page.waitForTimeout(600);
    assert.deepEqual(await ids(page), [order[2], order[0], order[1]], 'the dropped order is the one saved (no flicker back while the cards slide)');
    await page.locator(`.tdk-board [data-item="${order[0]}"] button`).focus();
    await page.keyboard.press('Alt+ArrowRight');
    await page.waitForTimeout(600);
    order = await ids(page);
    assert.equal(order[2], (await page.locator('.tdk-board [data-type="repo"]').last().getAttribute('data-item')), 'Alt+→ moved acme/rocket one place');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Abrir acme/rocket', 'the moved item keeps the focus');
    // in the grid, Alt+↑ / Alt+↓ move a whole row
    const cols = await page.locator('.tdk-board').evaluate(g => getComputedStyle(g).gridTemplateColumns.split(' ').length);
    assert.ok(cols >= 2, `the canvas fits several cards per row (${cols})`);
    const rocketId = order[2];
    await page.keyboard.press('Alt+ArrowUp');
    await page.waitForTimeout(600);
    assert.equal((await ids(page)).indexOf(rocketId), 2 - cols, 'Alt+↑ moves it one row up');
    await page.keyboard.press('Alt+ArrowDown');
    await page.waitForTimeout(600);
    assert.equal((await ids(page)).indexOf(rocketId), 2, 'Alt+↓ moves it back');

    // ---- 6. the dock: a quick flick upward throws it to the top (its speed is projected); dragged and held on the left, it docks there, vertical
    await stage.evaluate(el => el.scrollIntoView({ block: 'center' }));
    const dragGrip = async (target, hold) => {
      const st = await stage.boundingBox(), g = await page.locator('.tdk-grip').boundingBox();
      const [tx, ty] = target(st, g);
      await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(g.x + g.width / 2 + (tx - g.x - g.width / 2) * i / 10, g.y + g.height / 2 + (ty - g.y - g.height / 2) * i / 10);
      if (hold) await page.waitForTimeout(250);
      await page.mouse.up();
    };
    await dragGrip((st, g) => [g.x + g.width / 2, g.y - 90], false);   // a short, fast flick straight up
    await page.waitForFunction(() => document.querySelector('.tdk-dock')?.dataset.edge === 'top');
    assert.equal(await page.locator('.tdk-bar').getAttribute('aria-orientation'), 'horizontal', 'thrown to the top: still horizontal');
    await page.waitForTimeout(700);
    await dragGrip(st => [st.x + 30, st.y + st.height / 2], true);
    await page.waitForFunction(() => document.querySelector('.tdk-dock')?.dataset.edge === 'left');
    assert.equal(await page.locator('.tdk-bar').getAttribute('aria-orientation'), 'vertical', 'vertical on the side');
    await page.waitForTimeout(700);
    const dockBox = await page.locator('.tdk-bar').boundingBox(), st = await stage.boundingBox();
    assert.ok(dockBox.x >= st.x && dockBox.x - st.x < 20 && dockBox.y >= st.y && dockBox.y + dockBox.height <= st.y + st.height + 1, 'resting against the left edge, inside the canvas');
    await shot(page, 'tooldock-izquierda.png');
    // dropped in the middle of the canvas it stays there, floating and horizontal
    await dragGrip(st => [st.x + st.width / 2, st.y + st.height / 2], true);
    await page.waitForFunction(() => document.querySelector('.tdk-dock')?.dataset.edge === 'free');
    await page.waitForTimeout(700);
    assert.equal(await page.locator('.tdk-bar').getAttribute('aria-orientation'), 'horizontal', 'free: horizontal');
    const freeBox = await page.locator('.tdk-bar').boundingBox(), st2 = await stage.boundingBox();
    const fcx = freeBox.x + freeBox.width / 2 - st2.x, fcy = freeBox.y + freeBox.height / 2 - st2.y;
    assert.ok(Math.abs(fcx - st2.width / 2) < 30 && Math.abs(fcy - st2.height / 2) < 30, `left where it was dropped (${Math.round(fcx)}, ${Math.round(fcy)} in ${Math.round(st2.width)}×${Math.round(st2.height)})`);
    // Alt + arrows on the grip move it by one dot of the canvas
    await page.locator('.tdk-grip').focus();
    await page.keyboard.press('Alt+ArrowRight');
    await page.waitForTimeout(600);
    assert.ok(Math.abs((await page.locator('.tdk-bar').boundingBox()).x - freeBox.x - 20) <= 2, 'Alt+→ moves the free dock 20 px');
    await shot(page, 'tooldock-suelta.png');

    // ---- 7. saved in the account: a fresh page keeps the items and their order (and this browser keeps the edge)
    const saved = await ids(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.tdk-board [data-item]').nth(2).waitFor({ timeout: 30000 });
    await stage.evaluate(el => el.scrollIntoView({ block: 'center' }));
    assert.deepEqual(await ids(page), saved, 'same order after reloading');
    assert.equal(await page.locator('.tdk-dock').getAttribute('data-edge'), 'free', 'the free place is remembered in this browser');
    const stored = JSON.parse(fs.readFileSync(dockFile, 'utf8'));
    assert.deepEqual(stored.items.map(i => i.id), saved, 'and stored on the server in that order');

    // ---- 8. remove a repository
    await page.getByRole('button', { name: 'Abrir acme/rocket' }).click();
    const card2 = page.locator('dialog.tdk-dialog[open] [data-testid="repo-card"]');
    await card2.getByRole('button', { name: 'Quitar' }).click();
    await card2.getByRole('button', { name: '¿Quitar? Confirmar' }).click();
    await page.waitForSelector('dialog.tdk-dialog[open]', { state: 'detached' });
    await page.waitForFunction(() => document.querySelectorAll('.tdk-board [data-item]').length === 2);
    assert.match(await page.locator('[data-testid="tooldock-count"]').textContent(), /1 repositorio · 1 bloque/);
    assert.deepEqual(s.errors, [], 'no page errors');
    assert.deepEqual(s.csp, [], 'no CSP violations');
    await s.ctx.close();

    // ---- 9. a phone
    s = await open({ width: 390, height: 844 });
    ({ page, stage } = s);
    await page.locator('.tdk-board [data-item]').nth(1).waitFor({ timeout: 30000 });
    // back to the bottom edge with the keyboard: Enter on the grip moves it edge by edge
    const edge = await page.locator('.tdk-dock').getAttribute('data-edge');
    if (edge !== 'bottom') { await page.locator('.tdk-grip').focus(); for (let i = 0; i < 3 && (await page.locator('.tdk-dock').getAttribute('data-edge')) !== 'bottom'; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(500); } }
    assert.equal(await page.locator('.tdk-dock').getAttribute('data-edge'), 'bottom', 'Enter on the grip walks the dock around the edges');
    await page.waitForTimeout(500);
    const sb = await stage.boundingBox(), bb = await page.locator('.tdk-bar').boundingBox();
    assert.ok(bb.x >= sb.x - 1 && bb.x + bb.width <= sb.x + sb.width + 1, 'the dock fits the phone canvas');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal page scroll at 390 px');
    await shot(page, 'tooldock-390.png');
    await openToolbookTools(page);
    assert.ok(await page.locator('[data-testid="tooldock-tools-panel"] .htb-slot--tool').first().isVisible());
    await shot(page, 'tooldock-390-herramientas.png');
    await page.keyboard.press('Escape');
    await page.locator('.tdk-board [data-type="code"] button').click();
    await page.locator('dialog.tdk-dialog[open] [data-testid="code-view"] .hce-md').waitFor({ timeout: 20000 });
    const dlg = await page.locator('dialog.tdk-dialog[open]').boundingBox();
    assert.ok(dlg.x >= 0 && dlg.x + dlg.width <= 390, 'the code window fits the phone');
    if (shots) await page.screenshot({ path: path.join(shots, 'tooldock-390-bloque.png') });
    assert.deepEqual(s.errors, []);
    assert.deepEqual(s.csp, []);
    await s.ctx.close();
    console.log('tooldock: empty, tools menu, add (private refused), owner avatar, initials, repo card, code block (skills editor Markdown), edit, drag + Alt reorder, edge throw, saved in the account, remove, 1280/390 px OK');
  } finally {
    await browser.close(); app.close(); github.close();
    [dockFile, ...avatars].forEach(f => fs.rmSync(f, { force: true }));
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
