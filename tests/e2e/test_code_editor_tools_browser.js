'use strict';
// Herramientas de IDE del editor de código (docs/CODE_EDITOR.md), reales de punta a punta: router.php por HTTPS (php-cgi, con su CSP) y
// Chromium. Barra de herramientas; ejecutar JavaScript (salida, bucle infinito detenido, error de sintaxis, sin red); formatear con
// Prettier y deshacer; vista previa de Markdown saneada; tema oscuro y tamaño de letra; plegar, buscar, ir a línea; ZIP verificado
// con unzip; paleta de comandos; GitHub contra la API real (token con formato inválido y token falso rechazado por GitHub).
//   node tests/e2e/test_code_editor_tools_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-tools-'));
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
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-TOOL-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/skills-editor', { waitUntil: 'domcontentloaded' });
    const card = page.locator('section.hce');
    await card.waitFor({ timeout: 30000 }); await card.scrollIntoViewIfNeeded();
    await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    const shadow = fn => page.evaluate(fn);
    const doc = () => shadow(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-content').textContent);
    const toast = text => page.locator('.hce-toast', { hasText: text }).waitFor({ timeout: 15000 });
    const tool = id => card.locator(`.hce-toolbar [data-tool="${id}"]`);
    const newFile = async (name, text) => {
      await card.getByRole('button', { name: 'Archivo nuevo' }).click();
      const input = card.locator('.hce-name-input'); await input.fill(name); await input.press('Enter');
      await card.locator('.cm-content').click();
      if (text) await page.keyboard.insertText(text);
    };

    // 1) La barra de herramientas va encima de las pestañas; (+) Crear y Archivos primero, luego GitHub con su icono.
    const tb = await card.locator('.hce-toolbar').boundingBox(), tabsBox = await card.locator('.hce-tabs').boundingBox();
    assert.ok(tb.y + tb.height <= tabsBox.y + 1, 'arriba de las pestañas');
    // the whole bar, in order (a count alone would not say which tool went missing or which one came in)
    assert.deepEqual(await card.locator('.hce-toolbar .hce-tool').evaluateAll(n => n.map(b => b.dataset.tool)),
      ['create', 'files', 'github', 'gist', 'run', 'format', 'preview', 'search', 'goto', 'fold', 'unfold', 'wrap', 'sync', 'copy', 'tokenize', 'console', 'theme', 'zoomout', 'zoomin', 'zip', 'palette']);
    assert.deepEqual(await card.locator('.hce-toolbar .hce-tool').evaluateAll(n => n.slice(0, 3).map(b => b.dataset.tool)), ['create', 'files', 'github'], '(+) Crear y Archivos, luego GitHub');
    assert.equal(await tool('github').locator('svg path').count(), 1, 'icono de GitHub');
    if (shots) { await page.waitForTimeout(300); await card.screenshot({ path: path.join(shots, 'ide-barra.png') }); }

    // 2) Ejecutar JavaScript: la salida llega a la consola; el código no tiene red; un bucle infinito se detiene; un error de sintaxis dice su línea.
    await newFile('main.js', "console.log('hola', 2 + 3)\nconsole.warn('cuidado')\nawait new Promise(r => setTimeout(r, 30))\nconsole.log({ a: 1 }, typeof fetch)");
    await tool('run').click();
    const consoleBox = card.locator('.hce-console');
    await consoleBox.locator('.hce-run.is-ok').waitFor({ timeout: 15000 });
    const out = await consoleBox.locator('.hce-console-line').allTextContents();
    assert.match(out[0], /hola 5$/); assert.match(out[1], /cuidado$/); assert.match(out[2], /"a": 1\s*\}\s*undefined$/, 'sin fetch en el código');
    assert.equal(await consoleBox.locator('.hce-console-line.is-warn').count(), 1);
    await card.locator('.cm-content').click(); await page.keyboard.press('Control+a'); await page.keyboard.insertText('while (true) {}');
    await page.keyboard.press('Control+Enter');
    await consoleBox.locator('.hce-run.is-timeout').waitFor({ timeout: 15000 });
    assert.match(await consoleBox.textContent(), /tardó más de 5 s/);
    await page.keyboard.press('Control+a'); await page.keyboard.insertText('const a = 1\nconst b = (\nconsole.log(a)');
    await page.keyboard.press('Control+Enter');
    await consoleBox.locator('.hce-run.is-error').waitFor({ timeout: 15000 });
    assert.match(await consoleBox.locator('.hce-console-line.is-error').textContent(), /SyntaxError|Unexpected/i);

    // 3) Formatear con Prettier (botón y Shift+Alt+F) y deshacer con Ctrl+Z.
    await page.keyboard.press('Control+a'); await page.keyboard.insertText('const   x={a:1,b:2};function f( ){return x}');
    await tool('format').click();
    await toast('Formateado con Prettier');
    assert.equal(await shadow(() => [...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n')),
      'const x = { a: 1, b: 2 };\nfunction f() {\n  return x;\n}\n');
    await card.locator('.cm-content').click(); await page.keyboard.press('Control+z');
    assert.equal(await doc(), 'const   x={a:1,b:2};function f( ){return x}');
    await page.keyboard.press('Shift+Alt+F');
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-content').textContent.startsWith('const x = { a: 1, b: 2 };'));

    // 4) Vista previa de Markdown, saneada (sin scripts) y con enlaces en pestaña nueva.
    await newFile('README.md', '# Título\n\nTexto **fuerte** y [un enlace](https://example.com).\n\n<script>window.__md = 1</script>\n<img src=x onerror="window.__md = 2">');
    await tool('preview').click();
    const md = card.locator('.hce-md');
    await md.locator('h1', { hasText: 'Título' }).waitFor({ timeout: 15000 });
    assert.equal(await md.locator('strong').textContent(), 'fuerte');
    assert.equal(await md.locator('a').getAttribute('target'), '_blank');
    assert.equal(await md.locator('script').count(), 0);
    assert.equal(await md.locator('[onerror]').count(), 0);
    assert.equal(await page.evaluate(() => window.__md), undefined, 'nada del Markdown se ejecuta');
    await tool('preview').click();

    // 5) Tema oscuro (también dentro del editor) y tamaño de letra; se recuerdan.
    await tool('theme').click();
    assert.equal(await card.locator('.hce-block.is-dark').count(), 1);
    assert.equal(await shadow(() => getComputedStyle(document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-editor')).color), 'rgb(230, 237, 243)');
    await tool('zoomin').click(); await tool('zoomin').click();
    assert.equal(await shadow(() => getComputedStyle(document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-editor')).fontSize), '14.5px');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('hashcodCodeEditorPrefs'))), { dark: true, fontSize: 14.5, explorer: false, collapsed: [],
      mdRules: { enye: true, dashes: true, ellipsis: true, guillemets: true, symbols: true, inverted: true }, keyboardLayout: 'en' });   // en-US browser: English keyboard by default

    // 6) Plegar y desplegar todo, buscar, ir a línea.
    await card.locator('.hce-tab button', { hasText: 'route.ts' }).click();
    await tool('fold').click();
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-foldPlaceholder').length > 0);
    await tool('unfold').click();
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-foldPlaceholder').length === 0);
    await tool('search').click();
    await card.locator('.cm-search input[name="search"]').waitFor();
    await page.keyboard.press('Escape');
    await tool('goto').click();
    await card.locator('.cm-panel input[name="line"]').waitFor();
    await page.keyboard.type('12'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => /Ln 12,/.test(document.querySelector('section.hce .hce-status').textContent));

    // 7) ZIP con todos los archivos: unzip lo verifica (CRC) y trae el texto exacto.
    const [dl] = await Promise.all([page.waitForEvent('download'), tool('zip').click()]);
    const zipPath = path.join(tmp, dl.suggestedFilename());
    await dl.saveAs(zipPath);
    assert.equal(dl.suggestedFilename(), 'app.zip');
    assert.match(execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' }), /No errors detected/);
    assert.deepEqual(execFileSync('unzip', ['-Z1', zipPath], { encoding: 'utf8' }).trim().split('\n'), ['app/api/chat/route.ts', 'main.js', 'README.md']);
    assert.match(execFileSync('unzip', ['-p', zipPath, 'README.md'], { encoding: 'utf8' }), /^# Título/);

    // 8) Paleta de comandos (Ctrl+Shift+P): buscar y ejecutar; Escape la cierra.
    await card.locator('.cm-content').click(); await page.keyboard.press('Control+Shift+P');
    const palette = page.locator('.hce-palette');
    await palette.waitFor();
    assert.ok(await palette.locator('[role="option"]').count() >= 20);
    await page.keyboard.type('tema');
    assert.deepEqual(await palette.locator('[role="option"] .hce-picker-label').allTextContents(), ['Tema claro']);
    if (shots) await page.screenshot({ path: path.join(shots, 'ide-paleta.png') });
    await page.keyboard.press('Enter');
    await palette.waitFor({ state: 'detached' });
    await card.locator('.hce-block.is-dark').waitFor({ state: 'detached', timeout: 5000 }); // la paleta ejecutó «Tema claro»

    // 9) GitHub: pasos para crear el token, y la API real de GitHub rechaza un token falso.
    await tool('github').click();
    const gh = page.locator('.hce-gh');
    await gh.waitFor();
    assert.match(await gh.getByRole('link', { name: 'Crear token' }).getAttribute('href'), /^https:\/\/github\.com\/settings\/tokens\/new\?scopes=repo,gist/);
    const tokenInput = gh.getByLabel('Token personal de GitHub');
    await tokenInput.fill('esto-no-es-un-token'); await gh.getByRole('button', { name: 'Conectar con GitHub' }).click();
    await gh.locator('.hce-error-box', { hasText: 'no parece un token de GitHub' }).waitFor();
    await tokenInput.fill('ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'); await gh.getByRole('button', { name: 'Conectar con GitHub' }).click();
    await gh.locator('.hce-error-box').filter({ hasText: /GitHub no aceptó el token|permiso|No se pudo conectar/ }).waitFor({ timeout: 20000 });
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodGithubToken') || localStorage.getItem('hashcodGithubToken')), null, 'un token rechazado no se guarda');
    if (shots) await page.screenshot({ path: path.join(shots, 'ide-github.png') });
    await page.keyboard.press('Escape');
    await gh.waitFor({ state: 'detached' });

    // 10) Vista amplia: barra con nombres, consola y división de vista previa.
    await card.locator('.hce-tab button', { hasText: 'main.js' }).click();
    await tool('console').click();
    await card.getByRole('button', { name: 'Vista amplia' }).click();
    const wide = page.locator('.hce-wide');
    await wide.locator('.cm-editor').waitFor();
    assert.equal(await wide.locator('.hce-tool-label', { hasText: 'Ejecutar' }).isVisible(), true, 'en la vista amplia se ven los nombres');
    const [wbar, last] = [await wide.locator('.hce-toolbar').boundingBox(), await wide.locator('[data-tool="palette"]').boundingBox()];
    assert.ok(last.x + last.width <= wbar.x + wbar.width, 'toda la barra cabe en la vista amplia (Comandos a la vista)');
    if (shots) await page.screenshot({ path: path.join(shots, 'ide-amplio.png') });
    await page.keyboard.press('Escape');

    assert.deepEqual(csp, [], 'sin bloqueos de la CSP (Prettier, marked y el worker funcionan con la CSP real)');
    assert.deepEqual(errors, []);
    console.log('Herramientas de IDE: barra encima de las pestañas, ejecutar JS (salida, sin red, bucle detenido, error de sintaxis), Prettier y deshacer, Markdown saneado, tema oscuro y letra, plegar/buscar/ir a línea, ZIP verificado con unzip, paleta de comandos y GitHub contra la API real.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
