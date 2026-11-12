'use strict';
// Go Dev Studio in the Hashcod JupyterLab (/jupyter/): a REAL JupyterLite build with the extension and its WebAssembly engines,
// served by the platform over HTTPS (php-cgi gateway, jupyter-app.php), driven in Chromium. Checks every tool does its job:
// the eight Launcher cards and the eight top-bar buttons right of Help (with the owner's icons), Go File Creator writes a valid
// project, Smart Completion completes from go/types and adds the import, Code Inspector reports go vet findings and applies the
// gofmt fix, Smart Refactor renames with preview and backup, Go Test Lab runs tests and subtests, Go Debugger stops at a breakpoint
// and shows variables, Go Module Manager reads go.mod, Database Explorer runs SQL on SQLite (read-only enforced) and PostgreSQL.
// Needs: JUPYTER_BUILD_DIR (or `jupyter lite` on PATH) and GODEV_DIST (or jupyter-lite/extensions/go-dev-studio/engine/dist,
// built by scripts/build-engine.sh).
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { chromium } = require('playwright');
const shots = process.env.GODEV_SHOT_DIR || os.tmpdir();
const step = (s) => process.env.GODEV_DEBUG && console.log('·', s);

(async () => {
  const tls = trustedTls();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'godev-ui-'));
  let build = process.env.JUPYTER_BUILD_DIR;
  if (!build) { build = path.join(tmp, 'lite'); execFileSync(process.env.JUPYTER_BIN || 'jupyter', ['lite', 'build', '--output-dir', build], { cwd: path.join(root, 'jupyter-lite'), stdio: 'ignore' }); }
  const dist = process.env.GODEV_DIST || path.join(root, 'jupyter-lite/extensions/go-dev-studio/engine/dist');
  assert(fs.existsSync(path.join(dist, 'godev.json')), 'engines built (scripts/build-engine.sh): ' + dist);
  if (!fs.existsSync(path.join(build, 'godev'))) fs.cpSync(dist, path.join(build, 'godev'), { recursive: true });
  const servers = []; let browser; let page;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '', HASHCOD_JUPYTER_DIR: build, HASHCOD_JUPYTER_OPEN: '1' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url;
    // the page's CSP lets the module manager reach the Go proxy and checksum database, nothing else new
    const r = await fetch(base + '/jupyter/lab/index.html');
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /connect-src [^;]*https:\/\/proxy\.golang\.org https:\/\/sum\.golang\.org/);
    assert.equal((await fetch(base + '/jupyter/godev/godev.json')).headers.get('cache-control'), 'no-cache', 'the engine manifest is always revalidated');

    browser = await chromium.launch({ args: ['--ignore-certificate-errors'], ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } } : {}) });
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
    page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => { if (process.env.GODEV_DEBUG && m.type() === 'error') console.log('console', m.text().slice(0, 300)); });
    await page.goto(base + '/jupyter/lab/index.html', { waitUntil: 'domcontentloaded' });

    step('launcher and top bar');
    const section = page.locator('.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("Go Dev Studio"))');
    await section.waitFor({ timeout: 120000 });
    const labels = (await section.locator('.jp-LauncherCard-label').allInnerTexts()).map(s => s.trim());
    assert.deepEqual(labels, ['Go File Creator', 'Smart Completion', 'Code Inspector', 'Smart Refactor', 'Go Test Lab', 'Go Debugger', 'Go Module Manager', 'Database Explorer', 'Vim Motion Studio'], 'eight tools plus Vim Motion Studio, which joins the section');
    for (const id of ['go-file-creator', 'smart-completion', 'code-inspector', 'smart-refactor', 'go-test-lab', 'go-debugger', 'go-module-manager', 'database-explorer'])
      assert(await section.locator(`[data-icon="godev:${id}"]`).count() >= 1, 'card icon ' + id);
    const top = page.locator('#godev-topbar .godev-topbar__btn');
    assert.equal(await top.count(), 8, 'eight top-bar buttons');
    const help = await page.locator('.lm-MenuBar-itemLabel:text-is("Help")').boundingBox();
    const first = await top.first().boundingBox();
    assert(first.x > help.x + help.width - 1 && Math.abs((first.y + first.height / 2) - (help.y + help.height / 2)) < 12, `buttons right of Help, same row: help=${JSON.stringify(help)} first=${JSON.stringify(first)}`);
    await page.locator('#godev-topbar').screenshot({ path: path.join(shots, 'godev-topbar.png') });
    await section.screenshot({ path: path.join(shots, 'godev-launcher.png') });
    await page.screenshot({ path: path.join(shots, 'godev-lab.png') });

    if (process.env.GODEV_ONLY_SHELL) { console.log('OK shell'); return; }
    const tool = id => page.locator(`#godev-topbar [data-command="godev:${id}"]`).click();
    const dialog = page.locator('.jp-Dialog');
    const dialogButton = async label => { await dialog.locator(`.jp-Dialog-button:has-text("${label}")`).click(); await dialog.waitFor({ state: 'detached' }); };
    // the editor of one file, by the id of its tab (several editors can be visible side by side)
    const editorFor = async name => {
      const id = await page.locator(`.lm-TabBar-tab:has-text("${name}")`).first().getAttribute('data-id');
      return page.locator(`[id="${id}"] .cm-content`);
    };
    const setEditor = async (name, src) => {
      await page.locator(`.lm-TabBar-tab:has-text("${name}")`).first().click();
      const ed = await editorFor(name);
      await ed.click();
      await page.keyboard.press('Control+A');
      await page.keyboard.press('Delete');
      await page.keyboard.insertText(src);
    };
    const editorText = async () => page.locator('.jp-FileEditor:visible .cm-content').evaluate(el => el.cmView ? el.cmView.view.state.doc.toString() : [...el.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n'));
    const listing = async () => (await page.locator('.jp-DirListing-itemText').allInnerTexts()).map(s => s.trim());

    step('no Go file open: the tools explain it instead of failing');
    await page.locator('.jp-DirListing-item:has-text("plantilla.yaml")').dblclick();
    await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').waitFor({ timeout: 30000 });
    await tool('refactor');
    const refNoGo = page.locator('#godev-refactor');
    await refNoGo.locator('button:has-text("Renombrar")').click();
    await refNoGo.locator('.godev-empty:has-text("El archivo activo es plantilla.yaml")').waitFor({ timeout: 30000 });
    assert.equal(await refNoGo.locator('button:has-text("Crear un archivo Go")').count(), 1, 'offers to create one');
    assert.equal(await page.locator('.jp-toast-error, .Toastify__toast--error').count(), 0, 'no red error');
    await refNoGo.screenshot({ path: path.join(shots, 'godev-nogo.png') });
    await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml") .lm-TabBar-tabCloseIcon').click();
    await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').waitFor({ state: 'detached' });

    step('Go File Creator: a whole project');
    await tool('file-creator');
    await dialog.waitFor({ timeout: 60000 });
    await dialog.locator('select').selectOption('project');
    const fields = dialog.locator('input.godev-input');
    await fields.nth(0).fill('');
    await dialog.locator('.godev-field:has-text("Nombre del archivo o proyecto") input').fill('tienda');
    await dialog.locator('.godev-field:has-text("Paquete") input').fill('saludo');
    await dialog.locator('.godev-field:has-text("Ruta del módulo") input').fill('example.com/tienda');
    await dialogButton('Crear');
    await page.locator('.lm-TabBar-tab:has-text("main.go")').waitFor({ timeout: 60000 });
    await page.locator('.jp-DirListing-item:has-text("tienda")').dblclick();
    await page.waitForFunction(() => [...document.querySelectorAll('.jp-DirListing-itemText')].some(e => e.textContent.trim() === 'go.mod'), null, { timeout: 30000 });
    assert.deepEqual((await listing()).sort(), ['README.md', 'go.mod', 'internal', 'main.go'], 'project files');
    assert.match(await editorText(), /saludo\.Saludar\("mundo"\)/, 'main.go opened in the editor');

    step('Code Inspector: go vet findings and the gofmt fix');
    const bad = 'package main\n\nimport (\n\t"fmt"\n\n\t"example.com/tienda/internal/saludo"\n)\n\nfunc main() {\n\tn := 65\n\tfmt.Printf("%d\\n", "tres")\n\tfmt.Println(saludo.Saludar("mundo"),   string(n))\n}\n';
    await setEditor('main.go', bad);
    await tool('inspector');
    const insp = page.locator('#godev-inspector');
    await insp.locator('.godev-finding').first().waitFor({ timeout: 120000 });
    await page.waitForFunction(() => document.querySelectorAll('#godev-inspector .godev-finding').length >= 3, null, { timeout: 60000 });
    const findings = await insp.locator('.godev-finding').allInnerTexts();
    assert(findings.some(f => /Printf format %d has arg "tres" of wrong type string/.test(f) && /printf/.test(f)), 'printf finding: ' + findings.join(' | '));
    assert(findings.some(f => /conversion from int to string/.test(f)), 'stringintconv finding');
    assert(findings.some(f => /gofmt/.test(f)), 'gofmt finding');
    assert(findings.some(f => /main\.go:11:/.test(f)), 'with file:line:column');
    await insp.screenshot({ path: path.join(shots, 'godev-inspector.png') });
    await insp.locator('.godev-finding:has-text("gofmt") button:has-text("Formatear con gofmt")').click();
    await dialog.locator('.godev-diff').waitFor();
    await dialogButton('Aplicar');
    await page.waitForFunction(() => ![...document.querySelectorAll('#godev-inspector .godev-finding')].some(e => e.textContent.includes('gofmt')), null, { timeout: 60000 });
    await page.locator('.lm-TabBar-tab:has-text("main.go")').first().click();
    assert.match(await editorText(), /fmt\.Println\(saludo\.Saludar\("mundo"\), string\(n\)\)/, 'gofmt applied to the editor');
    const view = () => page.locator('.jp-FileEditor:visible .cm-content');
    const setCursor = async idx => view().evaluate((el, i) => { const v = el.cmView.view; v.dispatch({ selection: { anchor: i } }); v.focus(); }, idx);
    const select = async (from, to) => view().evaluate((el, r) => { const v = el.cmView.view; v.dispatch({ selection: { anchor: r[0], head: r[1] } }); v.focus(); }, [from, to]);

    step('Smart Completion: go/types candidates in the editor, import added');
    const good = 'package main\n\nimport (\n\t"fmt"\n\n\t"example.com/tienda/internal/saludo"\n)\n\nfunc main() {\n\tcantidad := 3\n\tfmt.Println(saludo.Saludar("mundo"), cantidad)\n\tfmt.Println(strconv.Ito)\n}\n';
    await setEditor('main.go', good);
    await setCursor(good.indexOf('strconv.Ito') + 'strconv.Ito'.length);
    await page.keyboard.press('Tab');
    const item = page.locator('.jp-Completer-item:has-text("Itoa")').first();
    await item.waitFor({ timeout: 60000 });
    await page.screenshot({ path: path.join(shots, 'godev-completion.png') });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => { const v = document.querySelector('.jp-FileEditor .cm-content').cmView.view.state.doc.toString(); return v.includes('"strconv"'); }, null, { timeout: 15000 });
    let txt = await editorText();
    assert.match(txt, /strconv\.Itoa\(i\)/, 'completed with its parameter name: ' + txt);
    assert.match(txt, /\t"strconv"\n/, 'and the import was added');
    await tool('completion');
    const comp = page.locator('#godev-completion');
    await page.locator('.lm-TabBar-tab:has-text("main.go")').first().click();
    await setCursor(txt.indexOf('Saludar("') + 'Saludar("'.length);
    await tool('completion'); // the editor may share a tab area with the panel: bring the panel back to the front
    await comp.locator('.godev-signature').waitFor({ timeout: 60000 });
    assert.match(await comp.locator('.godev-signature').innerText(), /Saludar\(nombre string\) string/, 'signature with parameter names');
    assert.match(await comp.innerText(), /Saludar devuelve un saludo/, 'with its documentation');

    step('Smart Refactor: rename with preview and backup');
    const fixed = txt.replace('strconv.Itoa(i)', 'strconv.Itoa(cantidad)');
    await setEditor('main.go', fixed);
    await page.keyboard.press('Control+S');
    await setCursor(fixed.indexOf('cantidad :=') + 2);
    await tool('refactor');
    const ref = page.locator('#godev-refactor');
    await ref.locator('button:has-text("Renombrar")').click();
    await dialog.locator('input').fill('total');
    await dialogButton('Ver cambio');
    await ref.locator('.godev-diff').waitFor({ timeout: 60000 });
    assert.match(await ref.innerText(), /cantidad → total: 3 referencias/, 'only the variable\'s three references');
    await ref.screenshot({ path: path.join(shots, 'godev-refactor.png') });
    await ref.locator('button:has-text("Aplicar")').click();
    await ref.locator('.godev-card:has-text("Copias recuperables") li').first().waitFor({ timeout: 30000 });
    await page.locator('.lm-TabBar-tab:has-text("main.go")').first().click();
    txt = await editorText();
    assert(txt.includes('total := 3') && txt.includes('strconv.Itoa(total)') && !txt.includes('cantidad'), 'renamed: ' + txt);

    step('Go Test Lab: tests and subtests with the testing package');
    await tool('test-lab');
    const lab = page.locator('#godev-testlab');
    await lab.locator('.godev-field:has-text("Paquete") input').fill('tienda/internal/saludo');
    await lab.locator('button:has-text("Buscar pruebas")').click();
    await lab.locator('li:has-text("TestSaludar")').waitFor({ timeout: 120000 });
    await lab.locator('button:has-text("Ejecutar todas")').click();
    await lab.locator('.godev-results .godev-summary').waitFor({ timeout: 120000 });
    assert.match(await lab.locator('.godev-results').innerText(), /1 aprobada\b[\s\S]*0 fallidas/, 'TestSaludar passes');
    assert.match(await lab.locator('.godev-console').innerText(), /--- PASS: TestSaludar/);
    assert.match(await lab.innerText(), /Cobertura[\s\S]*No disponible/, 'coverage honestly unavailable');
    await lab.screenshot({ path: path.join(shots, 'godev-testlab.png') });

    step('Go Debugger: breakpoint, variables, continue');
    await tool('debugger');
    const dbg = page.locator('#godev-debugger');
    await dbg.locator('.godev-field:has-text("Programa") input').fill('tienda');
    await dbg.locator('.godev-field:has-text("Programa") input').dispatchEvent('change');
    const lines = txt.split('\n');
    const bpLine = lines.findIndex(l => l.includes('fmt.Println(saludo.Saludar')) + 1;
    await dbg.locator(`.godev-source__line:nth-child(${bpLine}) .godev-source__gutter`).click();
    await dbg.locator('button:has-text("Iniciar")').click();
    await dbg.locator('.godev-source__line.is-current').waitFor({ timeout: 120000 });
    assert.equal(await dbg.locator('.godev-source__line.is-current .godev-source__gutter').innerText(), String(bpLine), 'stopped at the breakpoint');
    await dbg.locator('.godev-card:has(h3:text-is("Variables")) li:has-text("total")').waitFor({ timeout: 30000 });
    assert.match(await dbg.locator('.godev-card:has(h3:text-is("Variables"))').innerText(), /total\s+int\s+3/, 'variable total = 3');
    await dbg.screenshot({ path: path.join(shots, 'godev-debugger.png') });
    await dbg.locator('button:has-text("Continuar")').click();
    await page.waitForFunction(() => /Hola, mundo 3/.test(document.querySelector('#godev-debugger .godev-console')?.textContent || ''), null, { timeout: 60000 });

    step('Go Module Manager: reads go.mod');
    await tool('modules');
    const mods = page.locator('#godev-modules');
    await mods.locator('.godev-field:has-text("Módulo en") input').fill('tienda');
    await mods.locator('.godev-field:has-text("Módulo en") input').dispatchEvent('change');
    await mods.locator('.godev-kv').waitFor({ timeout: 60000 });
    assert.match(await mods.innerText(), /example\.com\/tienda[\s\S]*1\.24/, 'module path and Go version');
    assert.match(await mods.innerText(), /No requiere ningún módulo/);

    step('Database Explorer: SQLite with read-only enforced, PostgreSQL');
    await tool('database');
    const db = page.locator('#godev-database');
    await db.locator('button:has-text("Nueva conexión")').click();
    await dialog.locator('input.godev-input').fill('tienda/datos.sqlite');
    await dialog.locator('input[type=checkbox]').check();
    await dialogButton('Conectar');
    await db.locator('.godev-db__tree:has-text("La base está vacía")').waitFor({ timeout: 120000 });
    await db.locator('label:has-text("Permitir escritura") input').check();
    await dialogButton('Permitir');
    await db.locator('textarea').fill("CREATE TABLE productos (id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, precio REAL); INSERT INTO productos (nombre, precio) VALUES ('Libro', 12.5), ('Lápiz', 0.8);");
    await db.locator('button:has-text("Ejecutar")').click();
    await dialogButton('Ejecutar');
    await db.locator('button:has-text("Guardar en tienda/datos.sqlite")').click();
    await dialogButton('Guardar');
    await db.locator('label:has-text("Permitir escritura") input').uncheck();
    await db.locator('textarea').fill('SELECT nombre, precio FROM productos ORDER BY precio DESC');
    await db.locator('button:has-text("Ejecutar")').click();
    await db.locator('.godev-table--data').waitFor({ timeout: 60000 });
    assert.match(await db.locator('.godev-table--data').innerText(), /Libro\s+12\.5[\s\S]*Lápiz\s+0\.8/, 'query results');
    await db.screenshot({ path: path.join(shots, 'godev-database.png') });
    await db.locator('textarea').fill("DELETE FROM productos");
    await db.locator('button:has-text("Ejecutar")').click();
    await db.locator('.godev-error:has-text("solo lectura")').waitFor({ timeout: 30000 });
    await db.locator('button:has-text("Exportar CSV")').click();
    await page.locator('.jp-Dialog input').fill('tienda/productos.csv');
    await dialogButton('Exportar');
    await page.waitForFunction(() => [...document.querySelectorAll('.jp-DirListing-itemText')].some(e => e.textContent.trim() === 'productos.csv'), null, { timeout: 30000 });
    await db.locator('button:has-text("Nueva conexión")').click();
    await dialog.locator('select').selectOption('pglite');
    await dialog.locator('input.godev-input').fill('tienda');
    await dialogButton('Conectar');
    await page.waitForFunction(() => /PostgreSQL 1\d/.test(document.querySelector('#godev-database .godev-panel__status')?.textContent || ''), null, { timeout: 120000 });
    await db.locator('textarea').fill('SELECT 6 * 7 AS respuesta');
    await db.locator('button:has-text("Ejecutar")').click();
    await page.waitForFunction(() => /respuesta[\s\S]*42/.test(document.querySelector('#godev-database .godev-table--data')?.textContent || ''), null, { timeout: 60000 });
    if (process.env.GODEV_NET === '1') {
      step('Go Module Manager (network): tidy, verified download, then the inspector resolves the module');
      await tool('file-creator');
      await dialog.waitFor();
      await dialog.locator('.godev-field:has-text("Carpeta") input').fill('tienda');
      await dialog.locator('select').selectOption('file');
      await dialog.locator('.godev-field:has-text("Nombre del archivo o proyecto") input').fill('id');
      await dialog.locator('.godev-field:has-text("Paquete") input').fill('main');
      await dialogButton('Crear');
      await page.locator('.lm-TabBar-tab:has-text("id.go")').waitFor({ timeout: 30000 });
      await setEditor('id.go', 'package main\n\nimport "github.com/google/uuid"\n\nfunc nuevoID() string { return uuid.NewString() }\n');
      await page.keyboard.press('Control+S');
      await tool('modules');
      await mods.locator('button:has-text("go mod tidy")').click();
      await dialog.waitFor({ timeout: 180000 });
      assert.match(await dialog.innerText(), /github\.com\/google\/uuid/);
      await dialogButton('Escribir go.mod y go.sum');
      await mods.locator('td:has-text("github.com/google/uuid")').waitFor({ timeout: 60000 });
      await mods.locator('button:has-text("go mod download")').click();
      await mods.locator('li:has-text("github.com/google/uuid") .godev-badge:has-text("verificado")').waitFor({ timeout: 180000 });
      await page.locator('.lm-TabBar-tab:has-text("id.go")').first().click();
      await tool('inspector');
      await page.waitForFunction(() => /0 errores/.test(document.querySelector('#godev-inspector .godev-summary')?.textContent || '') && !/Módulos sin descargar/.test(document.querySelector('#godev-inspector')?.textContent || ''), null, { timeout: 120000 });
      await tool('modules');
      await mods.screenshot({ path: path.join(shots, 'godev-modules.png') });
    }
    step('dark theme: the panels follow JupyterLab\'s tokens');
    await page.locator('.lm-MenuBar-itemLabel:text-is("Settings")').click();
    await page.locator('.lm-Menu-itemLabel:text-is("Theme")').hover();
    await page.locator('.lm-Menu-itemLabel:text-is("JupyterLab Dark")').click();
    await page.waitForFunction(() => document.body.dataset.jpThemeLight === 'false', null, { timeout: 30000 });
    await tool('inspector');
    const bg = await page.locator('#godev-inspector').evaluate(el => getComputedStyle(el).backgroundColor);
    const fg = await page.locator('#godev-inspector .godev-panel__title').evaluate(el => getComputedStyle(el).color);
    const lum = c => { const [r, g, b] = c.match(/\d+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const ratio = (Math.max(lum(bg), lum(fg)) + 0.05) / (Math.min(lum(bg), lum(fg)) + 0.05);
    assert(lum(bg) < 0.1 && ratio >= 7, `dark panel with readable title: bg ${bg}, fg ${fg}, contrast ${ratio.toFixed(1)}`);
    await page.screenshot({ path: path.join(shots, 'godev-dark.png') });
    assert.deepEqual(errors, [], 'no uncaught page errors');
    console.log('OK Go Dev Studio flows' + (process.env.GODEV_NET === '1' ? ' (with network)' : ''));
  } catch (e) {
    if (page) await page.screenshot({ path: path.join(shots, 'godev-failure.png') }).catch(() => undefined);
    throw e;
  } finally {
    await browser?.close();
    for (const s of servers) s.close?.();
  }
})().catch(e => { console.error(e); process.exit(1); });
