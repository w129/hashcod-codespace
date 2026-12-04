'use strict';
// Icono del título del editor de código (docs/CODE_EDITOR.md), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP) y
// Chromium. Con una cabecera «---» arriba y abajo aparece el árbol africano en el canal de números, junto al título; al tocarlo se
// abre a su derecha la ventanita de iconos (buscador, colores con negro predeterminado, cuadrícula); el icono elegido queda a la
// derecha del título en el editor y en la vista previa, se guarda en la cabecera (icon / icon-color), se cambia, se quita y se
// deshace con Ctrl+Z. Sin cabecera no hay botón.
//   node tests/e2e/test_code_editor_title_icon_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-ti-'));
  let app, browser;
  try {
    assert.ok(fs.existsSync(path.join(root, 'components/code-editor/bundle-entry.js')), 'falta el núcleo: npm run build en first-screen-branched-menu-build');
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),   // /skills-editor needs a period (2026-12-03: the editor left the main screen)
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-TICON-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/skills-editor', { waitUntil: 'domcontentloaded' });
    const card = page.locator('section.hce');
    await card.waitFor({ timeout: 30000 }); await card.scrollIntoViewIfNeeded();
    await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    const doc = () => page.evaluate(() => [...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n'));
    const toast = text => page.locator('.hce-toast', { hasText: text }).waitFor({ timeout: 15000 });
    const editor = card.locator('.cm-content');
    const trigger = card.locator('.hce-ti-btn'), widget = card.locator('.cm-line .hce-title-icon');
    const picker = page.locator('.hce-create.hce-ti');
    const lineBox = n => card.locator('.cm-line').nth(n - 1).boundingBox();

    // 1) Sin cabecera «---» no hay botón; con ella, el árbol africano sale junto al número del título, a la derecha de los números.
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name = card.locator('.hce-name-input'); await name.fill('skill.md'); await name.press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    await editor.focus(); await page.keyboard.insertText('# Sin cabecera\n');
    await page.waitForTimeout(300);
    assert.equal(await trigger.count(), 0, 'sin cabecera no hay botón');
    await page.keyboard.press('Control+A'); await page.keyboard.press('Delete');
    await page.keyboard.insertText('---\nName: Execution of a new process\nIUSK: NSK021226\n---\n\n# Proceso\n');
    await trigger.waitFor();
    const [tb, l2, nums] = [await trigger.boundingBox(), await lineBox(2), await card.locator('.cm-lineNumbers').boundingBox()];
    assert.ok(Math.abs((tb.y + tb.height / 2) - (l2.y + l2.height / 2)) < 6, 'en la fila del título (línea 2)');
    assert.ok(tb.x >= nums.x + nums.width - 1 && tb.x + tb.width <= l2.x + 1, 'a la derecha de los números, antes del texto');
    assert.equal(await trigger.locator('svg path').count(), 5, 'el árbol africano (5 trazos)');
    assert.equal(await trigger.getAttribute('aria-label'), 'Poner un icono al título');

    // 2) Al tocarlo se abre la ventanita a su derecha: buscador, 10 colores con negro elegido, iconos por grupos.
    await trigger.click();
    await picker.waitFor(); await page.waitForTimeout(200);
    const pb = await picker.boundingBox();
    assert.ok(pb.x >= tb.x + tb.width, 'se despliega hacia la derecha del botón');
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Buscar icono');
    assert.equal(await picker.locator('.hce-ti-swatch').count(), 10);
    assert.equal(await picker.locator('.hce-ti-swatch[aria-checked="true"]').getAttribute('aria-label'), 'Negro', 'negro, el predeterminado');
    assert.equal(await picker.locator('.hce-ti-cell').count(), 300, '300 iconos');
    assert.deepEqual(await picker.locator('.hce-ti-group').allTextContents(), ['Naturaleza', 'Trabajo', 'Tecnología', 'Símbolos', 'Lugares y personas', 'Vida y objetos',
      'Animales y paisajes', 'Clima y cielo', 'Viajes y transporte', 'Lugares', 'Comida y bebida', 'Salud y ciencia', 'Casa y herramientas', 'Ropa y accesorios',
      'Arte y ocio', 'Dinero y comercio', 'Datos y conexiones', 'Escritura', 'Formas y emociones']);
    // los nuevos también se encuentran en español, sin acentos
    await page.keyboard.type('guitarra');
    assert.deepEqual(await picker.locator('.hce-ti-cell').evaluateAll(c => c.map(b => b.dataset.icon)), ['guitar']);
    await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
    await page.keyboard.type('platano');
    assert.deepEqual(await picker.locator('.hce-ti-cell').evaluateAll(c => c.map(b => b.dataset.icon)), ['banana']);
    await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
    assert.equal(await picker.locator('.hce-ti-remove').count(), 0, 'sin icono todavía no hay «Quitar»');
    if (shots) await page.screenshot({ path: path.join(shots, 'titulo-iconos.png'), clip: { x: tb.x - 220, y: tb.y - 60, width: 640, height: 520 } });
    // Buscar en español (sin acentos) y elegir con el teclado.
    await page.keyboard.type('cohete');
    assert.deepEqual(await picker.locator('.hce-ti-cell').evaluateAll(c => c.map(b => b.dataset.icon)), ['rocket']);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter');
    await picker.waitFor({ state: 'detached' });
    await toast('Icono «Cohete» al final de la fila del título.');
    assert.equal(await doc(), '---\nName: Execution of a new process\nIUSK: NSK021226\nicon: rocket\n---\n\n# Proceso\n');
    // En el editor, al final de la fila del título (línea 2, pegado al borde derecho), a 18 px y en negro (el color del texto).
    await widget.waitFor();
    const [wb, l2b] = [await widget.boundingBox(), await lineBox(2)];
    assert.equal(await widget.getAttribute('data-icon'), 'rocket');
    assert.ok(Math.abs((wb.y + wb.height / 2) - (l2b.y + l2b.height / 2)) < 6, 'en la línea del título');
    assert.ok(l2b.x + l2b.width - (wb.x + wb.width) < 16, `al final de la fila (a ${Math.round(l2b.x + l2b.width - wb.x - wb.width)} px del borde)`);
    assert.equal(await widget.locator('svg').getAttribute('width'), '18', 'tamaño predeterminado');
    assert.equal(await widget.locator('path').first().getAttribute('stroke'), 'currentColor');
    assert.equal(await widget.evaluate(w => getComputedStyle(w).color), 'rgb(24, 24, 27)');
    assert.equal(await trigger.getAttribute('aria-label'), 'Cambiar el icono del título');

    // 3) Color: rojo cambia el icono puesto al momento (sin cerrar); luego otro icono hereda ese color.
    await trigger.click(); await picker.waitFor();
    assert.equal(await picker.locator('.hce-ti-cell.is-current').getAttribute('data-icon'), 'rocket');
    await picker.locator('.hce-ti-swatch[data-color="red"]').click();
    await page.waitForFunction(() => /icon-color: "#D44C47"/.test([...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n')));
    assert.equal(await picker.count(), 1, 'cambiar el color no cierra la ventanita');
    await picker.locator('[data-icon="african-tree"]').click();
    await picker.waitFor({ state: 'detached' });
    assert.match(await doc(), /\nicon: african-tree\nicon-color: "#D44C47"\n---\n/);
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.hce-title-icon[data-icon="african-tree"] path')?.getAttribute('stroke') === '#D44C47');
    // Ctrl+Z deshace el último cambio de icono.
    await editor.focus(); await page.keyboard.press('Control+Z');
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.hce-title-icon')?.dataset.icon === 'rocket');

    // 3b) Tamaño: deslizador y −/+; se ve al momento en el editor (la fila crece si hace falta), se guarda como icon-size y vuelve a 18.
    await trigger.click(); await picker.waitFor();
    const range = picker.locator('.hce-ti-size input[type="range"]');
    assert.equal(await range.inputValue(), '18');
    await range.fill('32');
    await page.waitForFunction(() => /\nicon-size: 32\n/.test([...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n')));
    assert.equal(await picker.locator('.hce-ti-size-value').textContent(), '32 px');
    assert.equal(await picker.locator('.hce-ti-size-preview svg').getAttribute('width'), '32', 'la muestra a su tamaño real');
    await picker.getByRole('button', { name: 'Más pequeño' }).click();
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.hce-title-icon svg')?.getAttribute('width') === '30');
    const [big, line2] = [await widget.boundingBox(), await lineBox(2)];
    assert.ok(line2.height >= 36, `la fila del título crece para el icono (${line2.height} px)`);
    assert.ok(big.y >= line2.y - 1 && big.y + big.height <= line2.y + line2.height + 1, 'el icono cabe en su fila');
    assert.ok(line2.x + line2.width - (big.x + big.width) < 16, 'sigue al final de la fila');
    // El árbol del canal de números sigue a la altura del número «2», arriba de la fila (no baja al centro).
    const [tb2, num2] = [await trigger.boundingBox(), await card.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^2$/ }).boundingBox()];
    assert.ok(Math.abs((tb2.y + tb2.height / 2) - (num2.y + 11)) < 5, 'el botón a la altura del número');
    if (shots) await page.screenshot({ path: path.join(shots, 'titulo-icono-tamano.png'), clip: { x: (await trigger.boundingBox()).x - 60, y: line2.y - 60, width: 900, height: 480 } });
    await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' });
    assert.match(await doc(), /\nicon: rocket\nicon-color: "#D44C47"\nicon-size: 30\n---\n/);

    // 4) Vista previa: la cabecera sigue como tabla (sin columnas de icono) y el icono va a la derecha del título, con su color.
    await card.locator('.hce-toolbar [data-tool="preview"]').click();
    const view = card.locator('.hce-md');
    await view.locator('table.hce-md-frontmatter').waitFor({ timeout: 15000 });
    assert.deepEqual(await view.locator('table.hce-md-frontmatter th').allTextContents(), ['Name', 'IUSK']);
    // El icono va fuera de la tabla, en el borde derecho de la vista previa y nivelado con la tabla (centrado con ella).
    const cell = view.locator('table.hce-md-frontmatter td').first(), vicon = view.locator('.hce-md-fm > .hce-md-title-icon');
    assert.equal(await view.locator('table.hce-md-frontmatter .hce-md-title-icon').count(), 0, 'no dentro de la tabla');
    assert.equal((await cell.textContent()).trim(), 'Execution of a new process');
    assert.equal(await vicon.getAttribute('data-icon'), 'rocket');
    assert.equal(await vicon.locator('path').first().getAttribute('stroke'), '#D44C47');
    assert.equal(await vicon.locator('svg').getAttribute('width'), '30', 'el mismo tamaño en la vista previa');
    const level = async () => {
      const [tb, ib] = [await view.locator('table.hce-md-frontmatter').boundingBox(), await vicon.boundingBox()];
      const edge = await view.evaluate(v => { const r = v.getBoundingClientRect(), cs = getComputedStyle(v); return r.left + v.clientWidth - parseFloat(cs.paddingRight); });
      assert.ok(ib.x >= tb.x + tb.width + 4, 'a la derecha, fuera de la tabla');
      assert.ok(Math.abs(edge - (ib.x + ib.width)) < 6, `en el borde derecho (${Math.round(edge - ib.x - ib.width)} px)`);
      assert.ok(Math.abs((ib.y + ib.height / 2) - (tb.y + tb.height / 2)) < 2, 'nivelado con la tabla (mismo centro)');
      assert.ok(ib.y >= tb.y - 0.5 && ib.y + ib.height <= tb.y + tb.height + 0.5, 'sin salirse por arriba ni por abajo de la tabla');
    };
    await level();
    // También con el tamaño máximo (48 px): sigue nivelado con la tabla.
    await card.locator('.hce-toolbar [data-tool="preview"]').click();
    await trigger.click(); await picker.waitFor();
    await picker.locator('.hce-ti-size input[type="range"]').fill('48');
    await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' });
    await card.locator('.hce-toolbar [data-tool="preview"]').click();
    await page.waitForFunction(() => document.querySelector('section.hce .hce-md .hce-md-fm > .hce-md-title-icon svg')?.getAttribute('width') === '48', null, { timeout: 15000 });
    await level();
    if (shots) await card.screenshot({ path: path.join(shots, 'titulo-icono-vista.png') });
    await card.locator('.hce-toolbar [data-tool="preview"]').click();

    // 5) El icono puesto también abre la ventanita; Esc la cierra; «Quitar» lo borra de la cabecera.
    await widget.click(); await picker.waitFor();
    await page.keyboard.press('Escape'); await picker.waitFor({ state: 'detached' });
    await trigger.click(); await picker.waitFor();
    await card.locator('.hce-intro').click(); await picker.waitFor({ state: 'detached' }); // tocar fuera la cierra
    await trigger.click(); await picker.waitFor();
    await picker.locator('.hce-ti-remove').click();
    await toast('Se quitó el icono del título.');
    assert.equal(await doc(), '---\nName: Execution of a new process\nIUSK: NSK021226\n---\n\n# Proceso\n');
    assert.equal(await widget.count(), 0);

    // 6) En la vista amplia funciona igual; y otra pestaña que no es Markdown no tiene botón.
    await card.getByRole('button', { name: 'Vista amplia' }).click();
    const wide = page.locator('.hce-wide');
    await wide.locator('.hce-ti-btn').click(); await picker.waitFor();
    await picker.locator('[data-icon="idea"]').click();
    await wide.locator('.cm-line .hce-title-icon[data-icon="idea"]').waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, 'titulo-icono-amplia.png') });
    await page.keyboard.press('Escape'); await wide.waitFor({ state: 'detached' });
    await card.locator('.hce-tab button', { hasText: 'route.ts' }).click();
    await card.locator('.hce-mdbar').waitFor({ state: 'detached' });
    assert.equal(await trigger.count(), 0, 'fuera de Markdown no hay botón');

    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    console.log('Icono del título: árbol africano junto al número del título solo con cabecera «---»; ventanita a la derecha con buscador, colores (negro predeterminado) e iconos; icono a la derecha del título en el editor y en la vista previa, guardado en la cabecera, con color, cambio, Ctrl+Z, Quitar, vista amplia y nada fuera de Markdown.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
