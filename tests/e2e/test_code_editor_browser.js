'use strict';
// Editor de código debajo de la bitácora (docs/CODE_EDITOR.md), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP) y
// Chromium. CodeMirror se carga aparte al aparecer; resaltado por lenguaje (trozo descargado al abrir el archivo); líneas resaltadas;
// escribir/deshacer; buscar; ajustar líneas; copiar; descargar; archivo nuevo y renombrar; abrir del equipo; cerrar y deshacer;
// vista amplia con el mismo historial; guardado al recargar; móvil.
//   node tests/e2e/test_code_editor_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-'));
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
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base });
    await ctx.addCookies(Object.entries({
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-EDIT-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    // El núcleo no se pide hasta que el editor aparece en pantalla.
    const coreRequests = [];
    page.on('request', r => { if (r.url().includes('/components/code-editor/')) coreRequests.push(r.url()); });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const card = page.locator('section.hce');
    await card.waitFor({ timeout: 30000 });
    const block = card.locator('.hce-block');
    await card.scrollIntoViewIfNeeded();
    await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    assert.ok(coreRequests.some(u => u.includes('bundle-entry.js')), 'el núcleo se cargó al aparecer');
    const cm = card.locator('.cm-content');

    // 1) El ejemplo del CodeBlock: route.ts, líneas 6–10 resaltadas y TypeScript coloreado.
    assert.equal(await card.locator('.hce-name').textContent(), 'app/api/chat/route.ts');
    assert.equal(await card.locator('.cm-line.hce-hl').count(), 5);
    await page.waitForFunction(() => [...(document.querySelector('section.hce .hce-host')?.shadowRoot?.querySelectorAll('.cm-line span') || [])].some(s => s.textContent === 'import' && getComputedStyle(s).color === 'rgb(207, 34, 46)'), null, { timeout: 15000 });
    assert.match(await card.locator('.hce-lang-btn').textContent(), /TypeScript/);
    if (shots) { await page.waitForTimeout(400); await card.screenshot({ path: path.join(shots, 'editor-tarjeta.png') }); }

    // 2) Escribir, deshacer, varias líneas; clic en un número resalta la línea.
    await cm.click(); await page.keyboard.press('Control+End');
    await page.keyboard.type('\n// probado en Hashcod');
    assert.match(await cm.textContent(), /probado en Hashcod/);
    assert.match(await card.locator('.hce-status').textContent(), /Ln 14, Col 22/);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => !/probado en Hashcod/.test(document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-content').textContent));
    await card.locator('.cm-lineNumbers .cm-gutterElement', { hasText: /^2$/ }).click();
    assert.equal(await card.locator('.cm-line.hce-hl').count(), 6, 'la línea 2 queda resaltada');

    // 3) Buscar (Ctrl+F) en español; ajustar líneas.
    await cm.click(); await page.keyboard.press('Control+f');
    const find = card.locator('.cm-search input[name="search"]');
    await find.waitFor();
    assert.equal(await find.getAttribute('placeholder'), 'Buscar');
    await find.pressSequentially('messages');
    await page.waitForFunction(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-searchMatch').length >= 2, null, { timeout: 5000 });
    await page.keyboard.press('Escape');
    await card.getByRole('button', { name: 'Ajustar líneas', exact: true }).click();
    assert.equal(await card.locator('.cm-content.cm-lineWrapping').count(), 1);
    await card.getByRole('button', { name: 'Ajustar líneas', exact: true }).click();

    // 4) Copiar y descargar: el texto exacto del editor.
    await card.getByRole('button', { name: 'Copiar', exact: true }).click();
    await card.getByRole('button', { name: 'Copiado', exact: true }).waitFor();
    const clip = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(clip, /^import \{ streamText \} from "ai"/); assert.match(clip, /toUIMessageStreamResponse\(\)\n\}$/);
    await card.getByRole('button', {name:'Paleta de comandos',exact:true}).click();
    await page.getByRole('combobox',{name:'Buscar comando'}).fill('Descargar el archivo');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('option',{name:'Descargar el archivo',exact:true}).click()]);
    assert.equal(dl.suggestedFilename(), 'route.ts');
    assert.equal(fs.readFileSync(await dl.path(), 'utf8'), clip);

    // Renombrar la pestaña activa in situ: conserva carpeta y documento; Escape cancela.
    const originalTab = card.getByRole('tab', {name:'route.ts', exact:true});
    await originalTab.click();
    const tabName = card.getByRole('textbox', {name:'Renombrar pestaña'});
    await tabName.fill('route-renamed.ts');
    await tabName.press('Enter');
    assert.equal(await card.locator('.hce-name').textContent(), 'app/api/chat/route-renamed.ts');
    assert.match(await cm.textContent(), /import \{ streamText \} from "ai"/);
    await card.getByRole('tab',{name:'route-renamed.ts',exact:true}).click();
    await tabName.fill('cancelado.ts');
    await tabName.press('Escape');
    assert.equal(await card.locator('.hce-name').textContent(), 'app/api/chat/route-renamed.ts');
    await card.getByRole('tab',{name:'route-renamed.ts',exact:true}).click();
    await tabName.fill('route.ts');
    await tabName.press('Enter');
    assert.equal(await card.locator('.hce-name').textContent(), 'app/api/chat/route.ts');

    // Trace es parte del .md: inserción, edición, icono/color, plegado y exportación.
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    await card.locator('.hce-name-input').fill('trace.md');
    await card.locator('.hce-name-input').press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    assert.equal(await card.locator('.hce-mdbar').getByRole('button',{name:'Carpeta de sincronización',exact:true}).count(),1);
    assert.equal(await card.locator('.hce-mdbar').getByRole('button',{name:'Descargar',exact:true}).count(),0);
    await page.waitForFunction(() => !!document.querySelector('section.hce .hce-host')?.shadowRoot?.querySelector('.cm-content'));
    assert.equal(await card.locator('.hce-tabs').getByRole('button', {name:/Insertar (bloque )?Trace/}).count(), 0);
    const insertTrace = card.locator('.hce-mdbar').getByRole('button', {name:'Insertar bloque Trace',exact:true});
    assert.equal(await insertTrace.count(), 1);
    for(let i=0;i<8;i++){
      await insertTrace.click();
      if((await cm.textContent()).includes('hashcod-trace')) break;
      await page.waitForTimeout(300);
    }
    assert.match(await cm.textContent(),/hashcod-trace/);
    await card.getByRole('button',{name:'Vista previa de Markdown',exact:true}).click();
    const traceRow=card.locator('.hmt-row');
    await traceRow.waitFor({timeout:15000});
    await traceRow.getByRole('button',{name:'Editar contenido Trace'}).focus();
    await traceRow.getByRole('button',{name:'Editar contenido Trace'}).click();
    const editTrace=page.getByRole('dialog',{name:'Editar bloque Trace'});
    await editTrace.getByLabel('Título (Markdown)').fill('**Revisión**');
    await editTrace.getByLabel('Texto (Markdown)').fill('Descripción');
    await editTrace.getByLabel('Código',{exact:true}).fill('-const a = 1;\n+const a = 2;');
    await editTrace.getByLabel('Mostrar diferencias (+ / −)').check();
    await editTrace.getByRole('button',{name:'Aplicar'}).click();
    await traceRow.locator('.hmt-line.is-added').waitFor();
    assert.equal(await traceRow.locator('.hmt-line.is-removed').textContent(),'-const a = 1;');
    await traceRow.getByRole('button',{name:'Cambiar icono y color'}).click();
    const traceIcon=page.getByRole('dialog',{name:'Cambiar icono y color'});
    await traceIcon.getByRole('button',{name:'Terminal',exact:true}).click();
    await traceIcon.getByRole('button',{name:'Rojo',exact:true}).click();
    await traceIcon.getByRole('button',{name:'Aplicar'}).click();
    await traceRow.locator('xpath=self::*[contains(@class,"hmt-color-red")]').waitFor();
    await traceRow.getByRole('button',{name:'Contraer bloque Trace'}).click();
    await traceRow.getByRole('button',{name:'Expandir bloque Trace'}).waitFor();
    await page.waitForFunction(()=>{
      const d=JSON.parse(localStorage.getItem('hashcodCodeEditor')||'{}');
      const doc=d.files?.find(f=>f.name==='trace.md')?.doc||'';
      return doc.includes('"icon":"terminal"')&&doc.includes('"color":"red"')&&doc.includes('**Revisión**')&&doc.includes('+const a = 2;');
    });
    await card.getByRole('button',{name:'Vista previa de Markdown',exact:true}).click();
    await card.getByRole('button',{name:'Cerrar trace.md',exact:true}).click();
    assert.match(await cm.textContent(), /import \{ streamText \} from "ai"/);

    // 5) Archivo nuevo, renombrado a Python: su gramática se descarga aparte y colorea.
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const rename = card.locator('.hce-name-input');
    await rename.fill('hola.py'); await rename.press('Enter');
    await cm.click(); await page.keyboard.type('def saludo(nombre):\n    return f"Hola {nombre}"');
    await page.waitForFunction(() => [...(document.querySelector('section.hce .hce-host')?.shadowRoot?.querySelectorAll('.cm-line span') || [])].some(s => s.textContent === 'def' && getComputedStyle(s).color === 'rgb(207, 34, 46)'), null, { timeout: 15000 });
    assert.match(await card.locator('.hce-lang-btn').textContent(), /Python/);
    assert.ok(coreRequests.filter(u => /chunk-/.test(u)).length >= 2, 'la gramática de Python llegó en su propio trozo');

    // 5b) Tocar el lenguaje abajo sube la barra con todos los lenguajes de Hashcod Command y sus iconos; buscar y elegir con el
    //     teclado cambia la extensión y el resaltado; con el ratón también; Escape la cierra.
    const langBtn = card.locator('.hce-lang-btn');
    await langBtn.click();
    const picker = page.locator('.hce-picker');
    await picker.waitFor();
    const [pb, lb] = [await picker.boundingBox(), await langBtn.boundingBox()];
    assert.ok(pb.y + pb.height <= lb.y + 1, 'la barra sube por encima del lenguaje: ' + JSON.stringify({ pb, lb }));
    assert.equal(await picker.locator('[role="option"]').count(), 61, 'los 58 lenguajes de Hashcod Command, más YAML, XML y Texto');
    assert.deepEqual(await picker.locator('.hce-picker-group').allTextContents(), ['Bloques principales', 'Más lenguajes', 'Lenguajes modernos', 'Otros']);
    assert.equal(await picker.locator('#hce-lang-python svg.hce-lang-svg--python-icon').count(), 1, 'Python con su icono SVG de los bloques');
    assert.match(await picker.locator('#hce-lang-rust img').getAttribute('src'), /^https:\/\/img\.icons8\.com\//, 'Rust con su PNG de Icons8');
    assert.equal(await picker.locator('#hce-lang-zig .hce-lang-badge').textContent(), 'Zi', 'Zig con su insignia de dos letras');
    assert.equal(await picker.locator('#hce-lang-python').getAttribute('aria-selected'), 'true', 'el actual marcado');
    await page.waitForFunction(() => [...document.querySelectorAll('.hce-picker img')].slice(0, 6).every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
    if (shots) await page.screenshot({ path: path.join(shots, 'editor-lenguajes-todos.png'), clip: { x: 0, y: Math.max(0, pb.y - 10), width: 700, height: Math.min(900 - Math.max(0, pb.y - 10), pb.height + 120) } });
    await page.keyboard.type('rus');
    assert.deepEqual(await picker.locator('[role="option"] .hce-picker-label').allTextContents(), ['Rust']);
    if (shots) await page.screenshot({ path: path.join(shots, 'editor-lenguajes.png'), clip: { x: 0, y: Math.max(0, pb.y - 10), width: 700, height: Math.min(900 - Math.max(0, pb.y - 10), pb.height + 120) } });
    await page.keyboard.press('Enter');
    await picker.waitFor({ state: 'detached' });
    assert.equal(await card.locator('.hce-name').textContent(), 'hola.rs');
    assert.match(await langBtn.textContent(), /Rust/);
    await langBtn.click(); await picker.waitFor();
    await picker.locator('#hce-lang-ruby').click();
    assert.equal(await card.locator('.hce-name').textContent(), 'hola.rb');
    await langBtn.click(); await picker.waitFor();
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'detached' });
    assert.equal(await card.locator('.hce-name').textContent(), 'hola.rb', 'Escape no cambia nada');
    await langBtn.click(); await page.keyboard.type('python'); await page.keyboard.press('Enter');
    assert.equal(await card.locator('.hce-name').textContent(), 'hola.py');

    // 6) Abrir un archivo del equipo (Go); cerrarlo y deshacer.
    const goFile = path.join(tmp, 'main.go');
    fs.writeFileSync(goFile, 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("hola")\n}\n');
    await card.locator('input[type="file"]').setInputFiles(goFile);
    await card.locator('.hce-tab[data-active] button', { hasText: 'main.go' }).waitFor();
    assert.match(await cm.textContent(), /fmt\.Println/);
    assert.match(await card.locator('.hce-lang-btn').textContent(), /^Go$/);
    await card.getByRole('button', { name: 'Cerrar main.go' }).click();
    await page.locator('.hce-toast', { hasText: 'Cerraste «main.go»' }).waitFor();
    await page.locator('.hce-toast').getByRole('button', { name: 'Deshacer' }).click();
    await card.locator('.hce-tab[data-active] button', { hasText: 'main.go' }).waitFor();
    assert.equal(await card.locator('.hce-tab').count(), 3);

    // 6b) Cambiar de pestaña no mezcla los archivos: cada uno conserva su texto.
    await card.locator('.hce-tab button', { hasText: 'route.ts' }).click();
    assert.match(await cm.textContent(), /streamText/);
    await card.locator('.hce-tab button', { hasText: 'hola.py' }).click();
    assert.match(await cm.textContent(), /def saludo/); assert.doesNotMatch(await cm.textContent(), /streamText/);
    await card.locator('.hce-saved.is-saved').waitFor();
    const stored = await page.evaluate(() => { const d = JSON.parse(localStorage.getItem('hashcodCodeEditor')); return Object.fromEntries(d.files.map(f => [f.name, f.doc.slice(0, 20)])); });
    assert.match(stored['app/api/chat/route.ts'] || '', /^import \{ streamText/); assert.match(stored['main.go'] || '', /^package main/);

    // 7) Vista amplia: el mismo editor (con su historial); Escape vuelve.
    await card.locator('.hce-tab button', { hasText: 'hola.py' }).click();
    await card.getByRole('button', { name: 'Vista amplia', exact: true }).click();
    const wide = page.locator('.hce-wide');
    await wide.locator('.cm-editor').waitFor();
    assert.equal(await card.locator('.cm-editor').count(), 0, 'el editor se movió, no se duplicó');
    const wb = await wide.boundingBox();
    assert.ok(wb.width > 900 && wb.height > 600, 'vista amplia de verdad: ' + JSON.stringify(wb));
    await wide.locator('.cm-content').click(); await page.keyboard.press('Control+End'); await page.keyboard.type('\nprint(saludo("Ana"))');
    if (shots) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, 'editor-amplio.png') }); }
    await page.keyboard.press('Control+f');
    await wide.locator('.cm-search').waitFor();
    await page.keyboard.press('Escape');
    await wide.locator('.cm-search').waitFor({ state: 'detached' });
    assert.equal(await wide.count(), 1, 'el primer Escape cierra la búsqueda, no la vista amplia');
    await page.keyboard.press('Escape');
    await wide.waitFor({ state: 'detached' });
    await card.locator('.cm-editor').waitFor();
    assert.match(await cm.textContent(), /print\(saludo\("Ana"\)\)/);
    await cm.click(); await page.keyboard.press('Control+z');
    await page.waitForFunction(() => !/print\(saludo/.test(document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-content').textContent));

    // 8) Al recargar sigue todo: pestañas, contenido, líneas resaltadas.
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await card.scrollIntoViewIfNeeded();
    await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    assert.deepEqual(await card.locator('.hce-tab > button[role="tab"]').allTextContents(), ['route.ts', 'hola.py', 'main.go']);
    await card.locator('.hce-tab button', { hasText: 'route.ts' }).click();
    assert.equal(await card.locator('.cm-line.hce-hl').count(), 6);

    // 8b) Como en producción al entrar por el candado: el documento trae nonces que no coinciden con la cabecera CSP. Los scripts
    //     cargan igual ('self'), pero un <style> con ese nonce quedaría bloqueado. El editor tiene que verse bien igual.
    const stale = await ctx.newPage();
    stale.on('pageerror', e => errors.push(e.message));
    await stale.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await stale.route(u => new URL(u).pathname === '/', async route => {
      const res = await route.fetch();
      const html = (await res.text()).replace(/nonce="[^"]*"/g, 'nonce="nonce-de-otra-respuesta"');
      await route.fulfill({ response: res, body: html });
    });
    const staleCsp = [];
    stale.on('console', m => { if (/Content Security Policy/i.test(m.text())) staleCsp.push(m.text()); });
    await stale.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const sCard = stale.locator('section.hce');
    await sCard.waitFor({ timeout: 30000 }); await sCard.scrollIntoViewIfNeeded();
    await sCard.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    const layout = await stale.evaluate(() => {
      const r = document.querySelector('section.hce .hce-host').shadowRoot;
      const ed = r.querySelector('.cm-editor'), g = r.querySelector('.cm-gutters'), c = r.querySelector('.cm-content');
      const kw = [...r.querySelectorAll('.cm-line span')].find(s => s.textContent === 'import');
      return { editor: getComputedStyle(ed).display, gutters: getComputedStyle(g).display, gutterRight: g.getBoundingClientRect().right, contentLeft: c.getBoundingClientRect().left,
        keyword: kw && getComputedStyle(kw).color };
    });
    assert.equal(layout.editor, 'flex', 'estilos de CodeMirror aplicados: ' + JSON.stringify(layout));
    assert.equal(layout.gutters, 'flex');
    assert.ok(layout.contentLeft >= layout.gutterRight - 1, 'números a la izquierda del código, no encima');
    await stale.waitForFunction(() => [...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line span')].some(s => s.textContent === 'import' && getComputedStyle(s).color === 'rgb(207, 34, 46)'), null, { timeout: 15000 });
    assert.ok(staleCsp.some(t => /style|nonce/i.test(t)) || staleCsp.length === 0, 'solo avisos esperables');
    await stale.close();

    // 9) Móvil: dentro de la pantalla, sin desplazamiento horizontal de la página.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(500);
    await card.scrollIntoViewIfNeeded();
    const bb = await block.boundingBox();
    assert.ok(bb.x >= 0 && bb.x + bb.width <= 390, 'el editor cabe en el móvil: ' + JSON.stringify(bb));
    if (shots) await card.screenshot({ path: path.join(shots, 'editor-movil.png') });

    assert.deepEqual(csp, [], 'sin bloqueos de la CSP en la página normal');
    assert.deepEqual(errors, []);
    console.log('Editor de código: núcleo cargado al aparecer con la CSP real, TypeScript/Python/Go coloreados (gramática aparte), líneas resaltadas, escribir/deshacer, buscar en español, ajustar líneas, copiar y descargar exactos, archivo nuevo y renombrar, abrir del equipo, cerrar y deshacer, vista amplia con el mismo historial, guardado al recargar y móvil.');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
