'use strict';
// Barra de Markdown del editor de código (docs/CODE_EDITOR.md), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP) y
// Chromium tecleando de verdad. La barra sale debajo de las pestañas solo con Markdown; negrita/resaltar se ponen y se quitan;
// títulos, listas, tabla en cuadrícula, aviso e índice; controles de escritura («"» → ñ, Ñ, raya, …, «», ©, ¿?) con Ctrl+Z que
// devuelve lo tecleado, nunca en código y apagables; vista previa con <mark>, aviso, índice que baja y casillas que marcan el texto.
//   node tests/e2e/test_code_editor_markdown_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-md-'));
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
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),   // /skills-editor needs a period (2026-12-03: the editor left the main screen)
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-MDBAR-2026', exp, ca: 0, ep: 0 }),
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
    const bar = card.locator('.hce-mdbar'), md = id => bar.locator(`[data-md="${id}"]`);
    const pop = page.locator('.hce-create');
    const editor = card.locator('.cm-content');
    const clear = async () => { await editor.focus(); await page.keyboard.press('Control+A'); await page.keyboard.press('Delete'); };
    const typeIn = text => page.keyboard.type(text, { delay: 8 });

    // The transfer viewer uses exactly the editor's renderer in read-only mode.
    const renderCheck=await page.evaluate(async()=>{
      const {core}=await import('/components/code-editor/bundle-entry.js?v=20261129-markdown-container-view1');
      const trace='~~~hashcod-trace\n{"id":"test","icon":"terminal","color":"red","status":"error","language":"diff","open":false,"diff":true}\n**Trace**\nDetalle\n---code---\n-old\n+new\n~~~';
      const md='# Documento\n\n- [x] Tarea\n\n| A | B |\n|---|---|\n| Uno | Dos |\n\n'+trace+'\n\n<img src="x" onerror="alert(1)"><span data-trace-action="toggle">texto</span>';
      const render=async opts=>{const box=document.createElement('div');box.innerHTML=await core.tools.renderMarkdown(md,opts);return box;};
      const view=await render({readOnly:true}), edit=await render({});
      return {title:view.querySelector('h1')?.textContent,table:!!view.querySelector('table'),task:view.querySelector('input[type=checkbox]')?.disabled,trace:!!view.querySelector('.hmt-row.hmt-color-red'),icon:!!view.querySelector('.hmt-icon svg'),folded:view.querySelector('.hmt-body')?.hidden,added:!!view.querySelector('.hmt-line.is-added'),removed:!!view.querySelector('.hmt-line.is-removed'),editControls:view.querySelectorAll('[data-trace-action="edit"],[data-trace-action="icon"]').length,editorControls:edit.querySelectorAll('[data-trace-action="edit"]').length,unsafe:!!view.querySelector('[onerror],script,span[data-trace-action]')};
    });
    assert.deepEqual(renderCheck,{title:'Documento',table:true,task:true,trace:true,icon:true,folded:true,added:true,removed:true,editControls:0,editorControls:1,unsafe:false});

    // 1) Solo con Markdown, y debajo de las pestañas (antes del nombre del archivo).
    assert.equal(await bar.count(), 0, 'route.ts no es Markdown');
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name = card.locator('.hce-name-input'); await name.fill('notas.md'); await name.press('Enter');
    await bar.waitFor(); await page.waitForTimeout(250); // tras su entrada suave
    const [tabsBox, barBox, headBox] = [await card.locator('.hce-tabs').boundingBox(), await bar.boundingBox(), await card.locator('.hce-header').boundingBox()];
    assert.ok(tabsBox.y + tabsBox.height <= barBox.y + 1 && barBox.y + barBox.height <= headBox.y + 1, 'debajo de la tablilla de pestañas');
    assert.equal(await md('heading').textContent(), 'Párrafo');

    // The toolbar stays a single row with a usable horizontal scrollbar in narrow layouts.
    await bar.evaluate(el => { el.style.maxWidth = '240px'; el.scrollLeft = 0; });
    try {
      const geometry = await bar.evaluate(el => {
        const s = getComputedStyle(el);
        return { overflow: el.scrollWidth > el.clientWidth, wrap: s.flexWrap, overflowX: s.overflowX,
          mask: s.maskImage, scrollbar: getComputedStyle(el, '::-webkit-scrollbar').height,
          hidden: s.scrollbarWidth === 'none' };
      });
      assert.deepEqual(geometry, { overflow: true, wrap: 'nowrap', overflowX: 'auto', mask: 'none', scrollbar: '5px', hidden: false });
      await bar.focus();
      await bar.press('ArrowRight');
      assert.ok(await bar.evaluate(el => el.scrollLeft > 0));
      await bar.press('End');
      assert.ok(await bar.evaluate(el => el.scrollLeft + el.clientWidth >= el.scrollWidth - 1));
      const last = await bar.locator('[data-md]').last().boundingBox(), visibleBar = await bar.boundingBox(); // el último botón de la barra
      assert.ok(last.x >= visibleBar.x && last.x + last.width <= visibleBar.x + visibleBar.width + 1);
      await bar.press('Home');
      assert.equal(await bar.evaluate(el => el.scrollLeft), 0);
      await md('heading').click();
      await pop.getByRole('menuitemradio').first().waitFor();
      await page.keyboard.press('Escape');
    } finally {
      await bar.evaluate(el => { el.style.removeProperty('max-width'); el.scrollLeft = 0; });
      await editor.focus();
    }

    // Dedicated Python block: source, cursor and undo.
    await md('python-block').click();
    assert.equal(await doc(), '```python\n\n```');
    await page.keyboard.insertText('print("hola")');
    assert.equal(await doc(), '```python\nprint("hola")\n```');
    await md('python-block').click();
    assert.equal(await doc(), '```python\nprint("hola")\n```');
    await clear();

    // Dedicated Java block: source, cursor and nested insertion guard.
    await md('java-block').click();
    assert.equal(await doc(), '```java\n\n```');
    await page.keyboard.insertText('System.out.println("hola");');
    assert.equal(await doc(), '```java\nSystem.out.println("hola");\n```');
    await md('java-block').click();
    assert.equal(await doc(), '```java\nSystem.out.println("hola");\n```');
    await clear();

    // Rendered language headers use the original toolbar icons and preserve code text.
    const languageHeaders=await page.evaluate(async()=>{
      const {core}=await import('/components/code-editor/bundle-entry.js?v=20261130-code-language-headers1');
      const source=['python','java','c','js'].map(lang=>'~~~'+lang+'\nh = 2\n~~~').join('\n\n');
      const box=document.createElement('div');
      box.innerHTML=await core.tools.renderMarkdown(source,{readOnly:true});
      return {labels:[...box.querySelectorAll('.hce-language-head')].map(n=>n.getAttribute('aria-label')),icons:box.querySelectorAll('.hce-language-head svg').length,code:[...box.querySelectorAll('pre > code')].map(n=>n.textContent.trim())};
    });
    assert.deepEqual(languageHeaders,{labels:['Código Python','Código Java','Código C'],icons:3,code:['h = 2','h = 2','h = 2','h = 2']});

    // PNG download is the whole rendered document, not a screenshot of the viewport.
    await clear();
    await editor.focus();
    await page.keyboard.insertText('# Documento PNG\n\n~~~python\nh = 2\n~~~\n\n'+Array.from({length:60},(_,i)=>'Párrafo '+(i+1)).join('\n\n'));
    const [pngDownload]=await Promise.all([page.waitForEvent('download',{timeout:60000}),md('export-png').click()]);
    assert.equal(pngDownload.suggestedFilename(),'notas.png');
    const pngBytes=fs.readFileSync(await pngDownload.path());
    assert.equal(pngBytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(pngBytes.readUInt32BE(16),1408);
    assert.ok(pngBytes.readUInt32BE(20)>1800,'must include content beyond viewport');
    assert.equal(await page.locator('.hce-png-capture').count(),0);
    await clear();

    // Export a standalone HTML document and verify its native disclosure and embedded styles.
    await clear();
    await editor.focus();
    const htmlSource='# Documento HTML\n\nTexto **seleccionable**.\n\n~~~python\nh = 2\n~~~\n\n~~~hashcod-trace\n{"id":"htmltest","icon":"terminal","color":"red","status":"error","language":"python","open":false}\nTrace de prueba\nDetalle\n---code---\nh = 2\n~~~';
    await page.keyboard.insertText(htmlSource);
    const [htmlDownload]=await Promise.all([page.waitForEvent('download',{timeout:60000}),md('export-html').click()]);
    assert.equal(htmlDownload.suggestedFilename(),'notas.html');
    const htmlFile=fs.readFileSync(await htmlDownload.path(),'utf8');
    assert.ok(htmlFile.startsWith('<!doctype html>'));
    assert.ok(htmlFile.includes('.hmt-color-black'));
    const standalone=await ctx.newPage();
    try {
      await standalone.setContent(htmlFile);
      assert.equal(await standalone.locator('h1').textContent(),'Documento HTML');
      assert.equal(await standalone.locator('strong').first().textContent(),'seleccionable');
      assert.equal(await standalone.locator('.hce-language-head svg').count(),2);
      const trace=standalone.locator('details.hce-export-trace');
      assert.equal(await trace.evaluate(el=>el.open),false);
      await trace.locator('summary').click();
      assert.equal(await trace.evaluate(el=>el.open),true);
      assert.ok(await trace.locator('.hmt-body').isVisible());
      assert.equal(await standalone.locator('script').count(),0);
      assert.equal(await standalone.locator('.hce-toolbar,.hce-mdbar').count(),0);
    } finally { await standalone.close(); }
    await clear();

    // JSON exports source and logical blocks, rather than the rendered preview.
    await clear();
    await editor.focus();
    const jsonSource='# Documento JSON\n\n~~~python\nh = 2\n~~~\n\n- [x] Tarea\n\n~~~hashcod-trace\n{"id":"json-test","icon":"terminal","color":"red","language":"python","open":false}\nTrace\nDetalle\n---code---\nh = 2\n~~~';
    await page.keyboard.insertText(jsonSource);
    const [jsonDownload]=await Promise.all([page.waitForEvent('download',{timeout:60000}),md('export-json').click()]);
    assert.equal(jsonDownload.suggestedFilename(),'notas.json');
    const data=JSON.parse(fs.readFileSync(await jsonDownload.path(),'utf8'));
    assert.equal(data.source,jsonSource);
    assert.equal(data.version,1);
    assert.equal(data.format,'markdown');
    assert.equal(data.blocks.find(b=>b.type==='heading').text,'Documento JSON');
    assert.equal(data.blocks.find(b=>b.type==='code').language,'python');
    assert.equal(data.blocks.find(b=>b.type==='code').text,'h = 2');
    assert.equal(data.blocks.find(b=>b.type==='list').items[0].checked,true);
    const jsonTrace=data.blocks.find(b=>b.type==='trace');
    assert.equal(jsonTrace.color,'red');
    assert.equal(jsonTrace.open,false);
    assert.equal(jsonTrace.code,'h = 2');
    await clear();

    // 2) Negrita y resaltado: sobre la selección, se ponen y se quitan; el botón se enciende donde está el formato.
    await editor.focus(); await typeIn('hola mundo');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
    await md('bold').click();
    assert.equal(await doc(), 'hola **mundo**');
    assert.equal(await md('bold').getAttribute('aria-pressed'), 'true');
    await md('bold').click();
    assert.equal(await doc(), 'hola mundo');
    await md('highlight').click();
    assert.equal(await doc(), 'hola ==mundo==');
    assert.equal(await md('highlight').getAttribute('aria-pressed'), 'true');
    // En el editor se ve resaltado (fondo amarillo dentro del código, no solo en la vista previa).
    assert.ok(await page.evaluate(() => [...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line span')]
      .some(s => s.textContent === 'mundo' && /rgba\(250, 204, 21/.test(getComputedStyle(s).backgroundColor))), 'resaltado visible en el editor');
    await page.keyboard.press('Control+Shift+H');
    assert.equal(await doc(), 'hola mundo', 'Ctrl+Shift+H lo quita');
    // Con el cursor solo: Ctrl+B deja «****» con el cursor dentro.
    await page.keyboard.press('End'); await typeIn(' '); await page.keyboard.press('Control+B'); await typeIn('ya');
    assert.equal(await doc(), 'hola mundo **ya**');

    // 3) Títulos desde su menú (con su muestra de tamaño) y listas.
    await md('heading').click(); await pop.waitFor();
    assert.deepEqual(await pop.locator('.hce-md-heading-sample').allTextContents(), ['Párrafo', 'Título 1', 'Título 2', 'Título 3', 'Título 4', 'Título 5', 'Título 6']);
    if (shots) await page.screenshot({ path: path.join(shots, 'md-titulos.png'), clip: { ...(await md('heading').boundingBox()), x: (await md('heading').boundingBox()).x - 10, y: (await md('heading').boundingBox()).y - 10, width: 300, height: 330 } });
    await pop.locator('[data-heading="2"]').click(); await pop.waitFor({ state: 'detached' });
    assert.equal(await doc(), '## hola mundo **ya**');
    assert.equal(await md('heading').textContent(), 'Título 2');
    await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); await typeIn('uno');
    await md('bullet').click();
    assert.match(await doc(), /\n- uno$/);
    await md('ordered').click();
    assert.match(await doc(), /\n1\. uno$/);
    await md('task').click();
    assert.match(await doc(), /\n- \[ \] uno$/);
    assert.equal(await md('task').getAttribute('aria-pressed'), 'true');

    // 4) Controles de escritura: «"» → ñ (Ñ en mayúsculas), Ctrl+Z devuelve lo tecleado; raya, puntos, «», ©, ¿?
    await clear();
    await typeIn('espa"a');
    assert.equal(await doc(), 'españa');
    await clear(); await typeIn('ESPA"A');
    assert.equal(await doc(), 'ESPAÑA');
    await clear(); await typeIn('ni"');
    await page.keyboard.press('Control+Z');
    assert.equal(await doc(), 'ni"', 'Ctrl+Z devuelve la comilla tecleada');
    await clear(); await typeIn('Hola -- adios... <<cita>> (c) 2026 (tm)');
    assert.equal(await doc(), 'Hola — adios… «cita» © 2026 ™');
    await clear(); await typeIn('Bien, y tu? Que tal!');
    assert.equal(await doc(), '¿Bien, y tu? ¡Que tal!');
    // Nunca dentro del código ni de un enlace.
    await clear(); await typeIn('`a"b` y [x](https://e.com "t")');
    assert.equal(await doc(), '`a"b` y [x](https://e.com "t")');
    await clear(); await typeIn('```\nconst s = "hola"');
    assert.match(await doc(), /const s = "hola"/);
    // Se apagan uno por uno desde «Controles» y se recuerdan.
    await md('rules').click(); await pop.waitFor();
    assert.equal(await pop.locator('[role="menuitemcheckbox"]').count(), 6);
    assert.equal(await pop.locator('[data-rule="enye"] kbd').first().textContent(), '"', 'el primero es «"» → ñ');
    if (shots) await page.screenshot({ path: path.join(shots, 'md-controles.png'), clip: { x: (await md('rules').boundingBox()).x - 10, y: (await md('rules').boundingBox()).y - 10, width: 340, height: 500 } });
    await pop.locator('[data-rule="enye"]').click();
    assert.equal(await pop.locator('[data-rule="enye"]').getAttribute('aria-checked'), 'false');
    assert.equal(await md('rules').locator('.hce-md-badge').textContent(), '5');
    await page.keyboard.press('Escape'); await pop.waitFor({ state: 'detached' });
    await clear(); await typeIn('di "si"');
    assert.equal(await doc(), 'di "si"', 'apagado: las comillas se quedan');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hashcodCodeEditorPrefs')).mdRules.enye), false);
    await md('rules').click(); await pop.locator('[data-rule="enye"]').click(); await page.keyboard.press('Escape');

    // 5) Tabla con la cuadrícula, aviso e índice.
    await clear(); await typeIn('# Guía\n\n## Instalar\n\n## Uso\n\n');
    await md('table').click(); await pop.waitFor();
    await pop.locator('.hce-md-grid-row').nth(2).locator('.hce-md-cell').nth(3).hover();
    assert.match(await pop.locator('.hce-md-grid-label').textContent(), /^4 columnas × 3 filas/);
    if (shots) await page.screenshot({ path: path.join(shots, 'md-tabla.png'), clip: { x: (await md('table').boundingBox()).x - 10, y: (await md('table').boundingBox()).y - 10, width: 270, height: 240 } });
    await pop.locator('.hce-md-grid-row').nth(2).locator('.hce-md-cell').nth(3).click();
    const tableLines = (await doc()).split('\n').filter(l => l.startsWith('|'));
    assert.equal(tableLines.length, 5, 'encabezado, separador y 3 filas');
    assert.equal(tableLines[0], '| Columna 1 | Columna 2 | Columna 3 | Columna 4 |');
    await page.keyboard.press('Control+End'); await page.keyboard.press('Enter');
    await md('alert').click(); await pop.locator('[data-alert="WARNING"]').click();
    await typeIn('Haz una copia antes.');
    await page.keyboard.insertText('\n\n'); await typeIn('- [ ] Probar'); // (Enter dentro de la cita la continúa, como en CodeMirror)
    await page.keyboard.press('Control+Home'); await page.keyboard.press('End'); await page.keyboard.press('Enter');
    await md('toc').click();
    const full = await doc();
    assert.match(full, /\*\*Contenido\*\*\n\n- \[Instalar\]\(#instalar\)\n- \[Uso\]\(#uso\)/);
    assert.match(full, /> \[!WARNING\]\n> Haz una copia antes\./);

    // 6) Vista previa: aviso, enlaces del índice que bajan dentro de la vista, casillas que marcan el texto de verdad, <mark>.
    await page.keyboard.press('Control+End'); await page.keyboard.insertText('\n\n'); await typeIn('Muy ==importante== aquí');
    await card.locator('.hce-toolbar [data-tool="preview"]').click();
    const view = card.locator('.hce-md');
    await view.locator('mark', { hasText: 'importante' }).waitFor({ timeout: 15000 });
    assert.equal(await view.locator('.hce-md-alert.is-warning .hce-md-alert-title').textContent(), 'Advertencia');
    assert.equal(await view.locator('a[href="#uso"]').getAttribute('target'), null, 'los del índice no abren otra pestaña');
    assert.equal(await view.locator('h2#hce-md-uso').count(), 1);
    await view.locator('table th', { hasText: 'Columna 4' }).waitFor();
    const task = view.locator('input.hce-md-task');
    assert.equal(await task.isChecked(), false);
    await task.click();
    await view.locator('input.hce-md-task:checked').waitFor();
    await page.waitForFunction(() => /- \[x\] Probar/.test(JSON.parse(localStorage.getItem('hashcodCodeEditor')).files.find(f => f.name === 'notas.md').doc), null, { timeout: 5000 });
    // en su página (/skills-editor) el editor llena la ventana: con una ventana baja la vista previa tiene algo que desplazar
    const tall = page.viewportSize();
    await page.setViewportSize({ width: tall.width, height: 560 });
    await page.waitForFunction(() => { const v = document.querySelector('section.hce .hce-md'); return v.scrollHeight > v.clientHeight + 80; }, null, { timeout: 5000 });
    await view.evaluate(v => { v.scrollTop = 0; });
    await view.locator('a[href="#uso"]').click();
    await page.waitForFunction(() => { const v = document.querySelector('section.hce .hce-md'), h = v.querySelector('#hce-md-uso'); return h.getBoundingClientRect().top - v.getBoundingClientRect().top < 40; }, null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => scrollY), 0, 'el enlace baja dentro de la vista previa, no la página');
    await page.setViewportSize(tall);
    if (shots) await card.screenshot({ path: path.join(shots, 'md-vista-previa.png') });
    await card.locator('.hce-toolbar [data-tool="preview"]').click();

    // 7) En la vista amplia también, con la vista previa al lado aunque haya líneas muy largas; la cabecera YAML («---», como en
    //    las skills) sale como tabla, igual que en GitHub, no como un título gigante.
    await clear();
    await page.keyboard.insertText(`---\nname: route-and-base\ndescription: ${'Una descripción muy larga '.repeat(12)}\n---\n\n# Route and Base\n\n> [!IMPORTANT]\n> Antes de escribir código, enseña el plan.\n${'\nUn párrafo para que la vista previa tenga que desplazarse.\n'.repeat(40)}\n> [!TIP]\n> Final del documento.\n`);
    await card.locator('.hce-toolbar [data-tool="preview"]').click();
    await card.getByRole('button', { name: 'Vista amplia' }).click();
    const wide = page.locator('.hce-wide');
    await wide.locator('.hce-mdbar').waitFor();
    const wmd = wide.locator('.hce-md');
    await wmd.locator('table.hce-md-frontmatter').waitFor({ timeout: 15000 });
    assert.deepEqual(await wmd.locator('table.hce-md-frontmatter th').allTextContents(), ['name', 'description']);
    assert.equal(await wmd.locator('h1').first().textContent(), 'Route and Base', 'la cabecera no se vuelve título');
    const [wb, pb, eb] = [await wide.boundingBox(), await wmd.boundingBox(), await wide.locator('.hce-slot').boundingBox()];
    assert.ok(pb.width > 400 && pb.x + pb.width <= wb.x + wb.width + 1 && Math.abs(pb.width - eb.width) < 4, `la vista previa ocupa su mitad (${Math.round(pb.width)} px)`);
    assert.equal(await wmd.locator('.hce-md-alert').first().evaluate(q => getComputedStyle(q).color), 'rgb(24, 24, 27)', 'el texto del aviso con su color, no gris');
    // La vista previa se desplaza dentro de su mitad y llega completa hasta el final (antes se cortaba abajo).
    const fit = await wmd.evaluate(v => { v.scrollTop = v.scrollHeight; const last = v.lastElementChild.getBoundingClientRect(), box = v.getBoundingClientRect(), main = v.closest('.hce-content').getBoundingClientRect();
      return { scrolls: v.scrollHeight > v.clientHeight, inside: box.bottom <= main.bottom + 1, lastSeen: last.bottom <= box.bottom + 1 }; });
    assert.deepEqual(fit, { scrolls: true, inside: true, lastSeen: true }, 'la vista previa se ve completa hasta abajo');
    // Los números de línea se quedan quietos y tapan el texto al desplazar de lado (no se ve el código detrás).
    const gut = await page.evaluate(() => {
      const root = document.querySelector('.hce-wide .hce-host').shadowRoot, sc = root.querySelector('.cm-scroller'), g = root.querySelector('.cm-gutters');
      sc.scrollLeft = 400;
      // a line in view (the editor follows the preview's scroll, so the first line may be far above)
      const view = sc.getBoundingClientRect(), line = [...root.querySelectorAll('.cm-line')].find(l => { const b = l.getBoundingClientRect(); return b.top >= view.top && b.bottom <= view.bottom; });
      const r = g.getBoundingClientRect(), hit = root.elementFromPoint(r.left + r.width / 2, line.getBoundingClientRect().top + 6);
      return { moved: sc.scrollLeft > 0, stays: Math.abs(g.getBoundingClientRect().left - r.left) < 1, opaque: getComputedStyle(g).backgroundColor !== 'rgba(0, 0, 0, 0)', onTop: Boolean(hit?.closest('.cm-gutters')) };
    });
    assert.deepEqual(gut, { moved: true, stays: true, opaque: true, onTop: true }, 'números fijos y opacos');
    if (shots) await page.screenshot({ path: path.join(shots, 'md-numeros.png') });
    if (shots) await page.screenshot({ path: path.join(shots, 'md-amplia.png') });
    await page.keyboard.press('Escape'); await wide.waitFor({ state: 'detached' });
    await card.locator('.hce-toolbar [data-tool="preview"]').click();
    await card.locator('.hce-tab button', { hasText: 'route.ts' }).click();
    await bar.waitFor({ state: 'detached' });
    await editor.focus(); await page.keyboard.press('Control+End'); await typeIn('\nconst q = "x"');
    assert.match(await doc(), /const q = "x"/, 'fuera de Markdown no cambia nada');

    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    console.log('Barra de Markdown: solo en .md y debajo de las pestañas; negrita/resaltar se ponen y se quitan (resaltado visible en el editor); títulos, listas, tabla en cuadrícula, aviso e índice; controles «"» → ñ/Ñ, raya, …, «», ©, ¿¡ con Ctrl+Z, nunca en código, apagables y recordados; vista previa con <mark>, aviso, índice que baja y casillas que marcan el texto.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
