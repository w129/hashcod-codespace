'use strict';
// Explorador de archivos y menú «Crear» (+) del editor de código (docs/CODE_EDITOR.md), reales de punta a punta: router.php por HTTPS
// (php-cgi, con su CSP) y Chromium. Árbol con carpetas y el archivo actual resaltado; abrir, plegar y teclado; menú (+) que se abre
// hacia abajo con teclado de menú; crear carpetas (anidadas, repetidas rechazadas), archivos dentro de una carpeta y plantillas;
// borrar carpetas vacías; ZIP con las carpetas vacías verificado con unzip; todo se recuerda al recargar; móvil y tema oscuro.
//   node tests/e2e/test_code_editor_files_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-files-'));
  let app, browser;
  try {
    assert.ok(fs.existsSync(path.join(root, 'components/code-editor/bundle-entry.js')), 'falta el núcleo: npm run build en first-screen-branched-menu-build');
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),   // /skills-editor needs a period (2026-12-03: the editor left the main screen)
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-TREE-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    const open = async () => {
      await page.goto(base + '/skills-editor', { waitUntil: 'domcontentloaded' });
      const card = page.locator('section.hce');
      await card.waitFor({ timeout: 30000 }); await card.scrollIntoViewIfNeeded();
      await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
      return card;
    };
    let card = await open();
    const doc = () => page.evaluate(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-content').textContent);
    const toast = text => page.locator('.hce-toast', { hasText: text }).waitFor({ timeout: 15000 });
    const tool = id => card.locator(`.hce-toolbar [data-tool="${id}"]`);
    const tree = () => card.locator('.hce-explorer [role="tree"]');
    const row = p => tree().locator(`[role="treeitem"][data-path="${p}"] > .hce-ft-row`);
    const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('hashcodCodeEditor')));
    const waitStored = fn => page.waitForFunction(fn, null, { timeout: 5000 });
    const menu = page.locator('.hce-create');
    const pick = async id => { await tool('create').click(); await menu.waitFor(); await menu.locator(`[data-create="${id}"]`).click(); await menu.waitFor({ state: 'detached' }); };

    // 1) (+) y Archivos van primero en la barra; el explorador empieza cerrado y se abre con «Archivos».
    assert.deepEqual((await card.locator('.hce-toolbar .hce-tool').evaluateAll(n => n.slice(0, 3).map(b => b.dataset.tool))), ['create', 'files', 'github']);
    assert.equal(await card.locator('.hce-explorer').count(), 0);
    await tool('files').click();
    await tree().waitFor();
    assert.equal(await tool('files').getAttribute('aria-pressed'), 'true');
    // El ejemplo vive en app/api/chat/route.ts: tres carpetas abiertas y el archivo actual resaltado con su insignia de TypeScript.
    assert.deepEqual(await tree().locator('.hce-ft-name').allTextContents(), ['app', 'api', 'chat', 'route.ts']);
    assert.equal(await row('app/api/chat/route.ts').getAttribute('class'), 'hce-ft-row is-file is-current');
    assert.equal(await row('app/api/chat/route.ts').locator('.hce-ft-badge').textContent(), 'TS');
    assert.equal(await row('app/api/chat/route.ts').evaluate(b => getComputedStyle(b.querySelector('.hce-ft-badge')).color), 'rgb(49, 120, 198)');
    const [ex, content] = [await card.locator('.hce-explorer').boundingBox(), await card.locator('.hce-content').boundingBox()];
    // En su página (/skills-editor, 2026-12-03) el editor va a lo ancho: el explorador queda a la izquierda del código, a su misma altura.
    assert.ok((await card.locator('.hce-block').boundingBox()).width > 900, 'el editor ocupa el ancho de la página');
    assert.ok(ex.x + ex.width <= content.x + 1 && Math.abs(ex.y - content.y) < 2, `el explorador va a la izquierda del código (${JSON.stringify({ ex, content })})`);

    // 2) Menú (+): se abre hacia abajo, debajo del botón; teclado de menú; Esc lo cierra y devuelve el foco al (+).
    await tool('create').click();
    await menu.waitFor();
    const [btn, mb] = [await tool('create').boundingBox(), await menu.boundingBox()];
    assert.ok(mb.y >= btn.y + btn.height, 'la ventanita se abre hacia abajo');
    assert.equal(await tool('create').getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await menu.locator('.hce-create-group').allTextContents(), ['Nuevo', 'Plantillas']);
    assert.deepEqual(await menu.locator('.hce-create-text b').allTextContents(), ['Archivo nuevo', 'Carpeta nueva', 'Abrir de tu equipo', 'README.md', '.gitignore', 'package.json', 'index.html', 'Proyecto web']);
    assert.equal(await page.evaluate(() => document.activeElement.dataset.create), 'file', 'el foco entra al primer elemento');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.create), 'folder');
    await page.keyboard.press('End');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.create), 'tpl-web');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.dataset.create), 'file', 'da la vuelta');
    if (shots) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(shots, 'crear-menu.png'), clip: { x: btn.x - 12, y: btn.y - 12, width: 760, height: 520 } }); }
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), 'create');
    // Clic fuera también lo cierra.
    await tool('create').click(); await menu.waitFor();
    await card.locator('.hce-intro').click(); await menu.waitFor({ state: 'detached' });

    // 3) Carpeta nueva desde el menú, anidada: «src/components» crea las dos; vacía, con su aviso.
    await pick('folder');
    const folderInput = card.locator('.hce-explorer-new input');
    await folderInput.fill('src/components'); await folderInput.press('Enter');
    await toast('Carpeta «src/components» creada.');
    await folderInput.waitFor({ state: 'detached' });
    assert.deepEqual(await tree().locator('.hce-ft-name').allTextContents(), ['app', 'api', 'chat', 'route.ts', 'src', 'components']);
    assert.equal(await tree().locator('[data-path="src/components"] .hce-ft-empty').textContent(), 'Carpeta vacía');
    await waitStored(() => JSON.stringify(JSON.parse(localStorage.getItem('hashcodCodeEditor')).folders) === '["src","src/components"]');
    // Repetida: se rechaza y no se duplica. Esc cancela sin crear.
    await pick('folder');
    await folderInput.fill('src'); await folderInput.press('Enter');
    await toast('La carpeta «src» ya existe.');
    await folderInput.press('Escape'); await folderInput.waitFor({ state: 'detached' });
    assert.deepEqual((await stored()).folders, ['src', 'src/components']);
    // Nombres limpios: sin «..», sin caracteres prohibidos.
    await card.getByRole('button', { name: 'Carpeta nueva en la raíz' }).click();
    await folderInput.fill('../do<cs>/./'); await folderInput.press('Enter');
    await toast('Carpeta «docs» creada.');

    // 4) Archivo nuevo dentro de una carpeta (acción de la fila): nombre con su ruta, se abre y queda resaltado.
    await row('src/components').hover();
    await card.getByRole('button', { name: 'Archivo nuevo en src/components', exact: true }).click();
    const nameInput = card.locator('.hce-name-input');
    assert.equal(await nameInput.inputValue(), 'src/components/sin-titulo-1.ts');
    await nameInput.fill('src/components/header.tsx'); await nameInput.press('Enter');
    await card.locator('.cm-content').focus();
    await page.keyboard.insertText('export const Header = () => null;');
    await row('src/components/header.tsx').waitFor();
    assert.match(await row('src/components/header.tsx').getAttribute('class'), /is-current/);
    assert.equal(await row('src/components/header.tsx').locator('.hce-ft-badge').textContent(), 'TX');
    assert.equal(await tree().locator('[data-path="src/components"] .hce-ft-empty').count(), 0);
    // Carpeta dentro de otra con su acción: «src» + «lib».
    await row('src').hover();
    await card.getByRole('button', { name: 'Carpeta nueva en src', exact: true }).click();
    assert.equal(await card.locator('.hce-explorer-parent').textContent(), 'src/');
    await folderInput.fill('lib'); await folderInput.press('Enter');
    await toast('Carpeta «src/lib» creada.');
    // Una carpeta con algo dentro no se puede borrar; una vacía sí.
    await row('src').hover();
    assert.equal(await card.getByRole('button', { name: 'Borrar la carpeta vacía src', exact: true }).count(), 0);
    await row('src/lib').hover();
    await card.getByRole('button', { name: 'Borrar la carpeta vacía src/lib', exact: true }).click();
    await toast('Carpeta «src/lib» borrada.');
    assert.equal(await tree().locator('[data-path="src/lib"]').count(), 0);

    // 5) Plantillas reales: README.md y «Proyecto web» (carpeta con HTML, CSS y JS que se enlazan entre sí).
    await pick('tpl-readme');
    await toast('Creado «README.md».');
    assert.match(await doc(), /^# Mi proyecto/);
    await pick('tpl-web');
    await toast('Proyecto web: 3 archivos en «web».');
    assert.match(await doc(), /<link rel="stylesheet" href="style\.css">.*<script src="main\.js" type="module">/s);
    assert.deepEqual(await tree().locator('[data-path="web"] [role="group"] .hce-ft-name').allTextContents(), ['index.html', 'main.js', 'style.css']);
    assert.match(await row('web/index.html').getAttribute('class'), /is-current/);
    // Repetirla no pisa nada: va a «web-2».
    await pick('tpl-web');
    await toast('Proyecto web: 3 archivos en «web-2».');
    assert.equal(await card.locator('.hce-tab').count(), 9);
    // Hasta 12 archivos abiertos: la tercera copia cabe justa; la cuarta avisa en vez de crear a medias.
    await pick('tpl-web');
    await toast('Proyecto web: 3 archivos en «web-3».');
    await pick('tpl-web');
    await toast('Máximo 12 archivos abiertos: esto crea 3, cierra 3 antes.');
    assert.equal(await card.locator('.hce-tab').count(), 12, 'no se creó nada a medias');
    assert.equal(await tree().locator('[data-path="web-4"]').count(), 0);

    // 6) Abrir desde el árbol, plegar y teclado (→ abre, ← cierra, ↑/↓, Inicio).
    await row('app/api/chat/route.ts').click();
    assert.match(await doc(), /streamText/);
    assert.equal(await card.locator('.hce-tab[data-active] [role="tab"]').textContent(), 'route.ts');   // the name (the tab also has its save and close buttons)
    await row('app').click();
    assert.equal(await tree().locator('[data-path="app"]').getAttribute('aria-expanded'), 'false');
    assert.equal(await row('app/api/chat/route.ts').count(), 0);
    await row('app').focus();
    await page.keyboard.press('ArrowRight');
    await row('app/api').waitFor();
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement.closest('[role="treeitem"]').dataset.path), 'app/api');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await tree().locator('[data-path="app/api"]').getAttribute('aria-expanded'), 'false');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Home');
    assert.equal(await page.evaluate(() => document.activeElement.closest('[role="treeitem"]').dataset.path), 'app');
    await card.getByRole('button', { name: 'Plegar todas las carpetas' }).click();
    assert.deepEqual(await tree().locator(':scope > [role="treeitem"] > .hce-ft-row .hce-ft-name').allTextContents(), ['app', 'docs', 'src', 'web', 'web-2', 'web-3', 'README.md']);
    assert.equal(await tree().locator('[aria-expanded="true"]').count(), 0);
    if (shots) { await row('src').click(); await row('web').click(); await row('app/api/chat/route.ts').count(); await page.waitForTimeout(250); await card.screenshot({ path: path.join(shots, 'explorador.png') }); await card.getByRole('button', { name: 'Plegar todas las carpetas' }).click(); }

    // 7) ZIP: la carpeta vacía «docs/» viaja como carpeta; unzip lo verifica (CRC) y trae el texto exacto.
    const [dl] = await Promise.all([page.waitForEvent('download'), tool('zip').click()]);
    await toast('y 1 carpeta vacía');
    const zipPath = path.join(tmp, dl.suggestedFilename()); await dl.saveAs(zipPath);
    assert.match(execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' }), /No errors detected/);
    const listing = execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n');
    assert.equal(listing[0], 'docs/');
    assert.ok(listing.includes('src/components/header.tsx') && listing.includes('web-2/main.js'));
    assert.match(execFileSync('unzip', ['-Z', '-l', zipPath], { encoding: 'utf8' }), /^d.*docs\/$/m, 'entrada de directorio');
    const out = path.join(tmp, 'unzipped'); execFileSync('unzip', ['-q', zipPath, '-d', out]);
    assert.ok(fs.statSync(path.join(out, 'docs')).isDirectory());
    assert.equal(fs.readFileSync(path.join(out, 'src/components/header.tsx'), 'utf8'), 'export const Header = () => null;');

    // 8) Al recargar sigue todo: carpetas, explorador abierto y carpetas plegadas.
    await waitStored(() => JSON.parse(localStorage.getItem('hashcodCodeEditor')).folders.includes('docs'));
    card = await open();
    await tree().waitFor();
    assert.deepEqual((await stored()).folders, ['src', 'src/components', 'docs', 'web', 'web-2', 'web-3']);
    assert.equal(await tree().locator('[aria-expanded="true"]').count(), 0, 'siguen plegadas');
    await row('docs').click();
    assert.equal(await tree().locator('[data-path="docs"] .hce-ft-empty').textContent(), 'Carpeta vacía');

    // 9) Tema oscuro: el menú (+) y el árbol también.
    await tool('theme').click();
    await tool('create').click(); await menu.waitFor();
    assert.equal(await menu.evaluate(m => m.classList.contains('is-dark')), true);
    assert.equal(await menu.evaluate(m => getComputedStyle(m).backgroundColor), 'rgb(17, 17, 19)');
    await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' });
    assert.equal(await card.locator('.hce-explorer').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(17, 17, 19)');
    await tool('theme').click();

    // 10) Vista amplia: el explorador y el menú (+) también; Esc cierra el menú primero y luego la vista amplia.
    await card.getByRole('button', { name: 'Vista amplia' }).click();
    const wide = page.locator('.hce-wide');
    await wide.locator('.hce-explorer [role="tree"]').waitFor();
    // measure after the opening animations (the explorer slides in)
    await wide.evaluate(w => Promise.all(w.getAnimations({ subtree: true }).filter(a => Number.isFinite(a.effect?.getComputedTiming?.().endTime)).map(a => a.finished.catch(() => {}))));
    const [wex, wcontent] = [await wide.locator('.hce-explorer').boundingBox(), await wide.locator('.hce-content').boundingBox()];
    assert.ok(wex.x + wex.width <= wcontent.x + 1 && Math.abs(wex.y - wcontent.y) < 2 && wcontent.width > 800, 'en la vista amplia, a la izquierda del código');
    await wide.locator('[data-tool="create"]').click(); await menu.waitFor();
    const [wbtn, wmb] = [await wide.locator('[data-tool="create"]').boundingBox(), await menu.boundingBox()];
    assert.ok(wmb.y >= wbtn.y + wbtn.height, 'en la vista amplia también se abre hacia abajo del (+) de esa barra');
    await page.keyboard.press('Escape'); await menu.waitFor({ state: 'detached' });
    assert.equal(await wide.count(), 1, 'el primer Esc solo cierra el menú');
    const [wbar, last] = [await wide.locator('.hce-toolbar').boundingBox(), await wide.locator('[data-tool="palette"]').boundingBox()];
    assert.ok(last.x + last.width <= wbar.x + wbar.width, 'toda la barra cabe en la vista amplia');
    if (shots) await page.screenshot({ path: path.join(shots, 'explorador-amplio.png') });
    await page.keyboard.press('Escape'); await wide.waitFor({ state: 'detached' });

    // 11) Móvil: el explorador va encima del código, a lo ancho.
    await page.setViewportSize({ width: 390, height: 844 });
    await card.scrollIntoViewIfNeeded();
    const [mex, mcontent] = [await card.locator('.hce-explorer').boundingBox(), await card.locator('.hce-content').boundingBox()];
    assert.ok(mex.y + mex.height <= mcontent.y + 1 && mex.width > 300, 'en móvil, encima y a lo ancho');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'sin desplazamiento horizontal');
    if (shots) await card.screenshot({ path: path.join(shots, 'explorador-movil.png') });

    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    console.log('Explorador y menú (+): árbol con el archivo actual resaltado, abrir/plegar/teclado, menú hacia abajo con teclado, carpetas anidadas y repetidas rechazadas, archivo dentro de carpeta, plantillas, borrar vacías, ZIP con carpetas verificado con unzip, recarga, oscuro, vista amplia y móvil.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
