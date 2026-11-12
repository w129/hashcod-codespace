'use strict';
// Vim Motion Studio in the Hashcod JupyterLab (/jupyter/): a REAL JupyterLite build served by the platform over HTTPS, driven in
// Chromium with real key presses. Checks: Launcher card and top-bar button (owner's icon, right after Go Dev Studio's), status bar
// mode indicator, on/off at once, modes (i Esc v V Ctrl+V R), motions with counts, operators (dd yy p x dw cw ciw di( u Ctrl+R .),
// search (/ ? n N), :s with the preview for many matches, macros (qa q @a @@) and the guard against self-calling macros,
// registers, Ex commands (:w :set relativenumber :GoTest), leader mappings, persistence after a reload, notebooks (Escape levels)
// and that listeners do not pile up when files are opened and closed.
// Needs JUPYTER_BUILD_DIR (or `jupyter lite` on PATH); Go Dev Studio's engines are copied in when GODEV_DIST exists.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { chromium } = require('playwright');
const shots = process.env.VIM_SHOT_DIR || os.tmpdir();
const step = s => process.env.VIM_DEBUG && console.log('·', s);

(async () => {
  const tls = trustedTls();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vim-ui-'));
  let build = process.env.JUPYTER_BUILD_DIR;
  if (!build) { build = path.join(tmp, 'lite'); execFileSync(process.env.JUPYTER_BIN || 'jupyter', ['lite', 'build', '--output-dir', build], { cwd: path.join(root, 'jupyter-lite'), stdio: 'ignore' }); }
  const godev = process.env.GODEV_DIST || path.join(root, 'jupyter-lite/extensions/go-dev-studio/engine/dist');
  if (fs.existsSync(path.join(godev, 'godev.json')) && !fs.existsSync(path.join(build, 'godev'))) fs.cpSync(godev, path.join(build, 'godev'), { recursive: true });
  const servers = []; let browser, page;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '', HASHCOD_JUPYTER_DIR: build, HASHCOD_JUPYTER_OPEN: '1' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 } });
    page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const t0 = Date.now();
    await page.goto(app.url + '/jupyter/lab/index.html', { waitUntil: 'domcontentloaded' });

    const status = page.locator('.vms-status');
    const dialog = page.locator('.jp-Dialog');
    const view = () => page.locator('.jp-FileEditor:visible .cm-content');
    const state = () => view().evaluate(el => { const v = el.cmView.view; const h = v.state.selection.main.head; const l = v.state.doc.lineAt(h); return { doc: v.state.doc.toString(), line: l.number, col: h - l.from }; });
    const keys = async s => { for (const k of s.match(/<[^>]+>|[\s\S]/g)) { if (k.length > 1) await page.keyboard.press(k.slice(1, -1)); else await page.keyboard.type(k); } };
    const mode = async want => { await page.waitForFunction(w => document.querySelector('.vms-status')?.dataset.mode === w, want, { timeout: 10000 }).catch(async () => { throw new Error(`mode ${want} expected, status is «${await status.innerText()}», vim editors: ${await page.locator(".cm-vimMode").count()}, tracked: ${await status.getAttribute("data-editors")}`); }); };

    step('Launcher card, top-bar button and status bar');
    const section = page.locator('.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("Go Dev Studio"))');
    await section.waitFor({ timeout: 120000 });
    const startup = Date.now() - t0;
    assert.equal(await section.locator('.jp-LauncherCard:has-text("Vim Motion Studio") [data-icon="vim-studio:icon"]').count() >= 1, true, 'Launcher card with the icon');
    const topVim = await page.locator('#vim-studio-topbar .vms-topbar__btn').boundingBox();
    const topGo = await page.locator('#godev-topbar').boundingBox();
    assert(topVim && topGo && topVim.x >= topGo.x + topGo.width - 2 && Math.abs(topVim.y - topGo.y) < 20, 'top-bar button right after Go Dev Studio: ' + JSON.stringify([topGo, topVim]));
    assert.equal(await status.getAttribute('data-mode'), 'DISABLED', 'off by default');
    await page.locator('#vim-studio-topbar').screenshot({ path: path.join(shots, 'vim-topbar.png') });
    await page.locator('.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("Go Dev Studio"))').screenshot({ path: path.join(shots, 'vim-launcher.png') });

    step('panel from the Launcher; turn Vim on');
    await section.locator('.jp-LauncherCard:has-text("Vim Motion Studio")').click();
    const panel = page.locator('#vim-studio-config');
    await panel.waitFor();
    await panel.locator('label.vms-switch:has-text("Activar Vim") input').check();
    await page.waitForFunction(() => document.querySelector('.vms-status')?.dataset.mode !== 'DISABLED');

    step('open a file: modes');
    await page.locator('.jp-DirListing-item:has-text("plantilla.yaml")').dblclick();
    await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').waitFor();
    await view().click();
    await page.keyboard.press('Escape');
    await mode('NORMAL');
    await keys('ggdG');
    await keys('i'); await mode('INSERT');
    await page.keyboard.insertText('uno dos tres\ncuatro (cinco seis) siete\nocho nueve\ndiez');
    await page.keyboard.press('Escape'); await mode('NORMAL');
    await keys('v'); await mode('VISUAL'); await page.keyboard.press('Escape'); await mode('NORMAL');
    await keys('V'); await mode('VISUAL LINE'); await page.keyboard.press('Escape'); await mode('NORMAL');
    await page.keyboard.press('Control+v'); await mode('VISUAL BLOCK'); await page.keyboard.press('Escape'); await mode('NORMAL');
    await keys('R'); await mode('REPLACE'); await page.keyboard.press('Escape'); await mode('NORMAL');
    await page.locator('#jp-main-statusbar').screenshot({ path: path.join(shots, 'vim-status.png') });

    step('motions (navigation does not change the text)');
    const before = (await state()).doc;
    await keys('gg0'); assert.deepEqual([(await state()).line, (await state()).col], [1, 0]);
    await keys('w'); assert.equal((await state()).col, 4, 'w');
    await keys('e'); assert.equal((await state()).col, 6, 'e');
    await keys('b'); assert.equal((await state()).col, 4, 'b');
    await keys('$'); assert.equal((await state()).col, 11, '$');
    await keys('0'); assert.equal((await state()).col, 0, '0');
    await keys('G'); assert.equal((await state()).line, 4, 'G');
    await keys('gg'); assert.equal((await state()).line, 1, 'gg');
    await keys('2j'); assert.equal((await state()).line, 3, '2j');
    await keys('k'); assert.equal((await state()).line, 2, 'k');
    await keys('3G'); assert.equal((await state()).line, 3, '3G');
    await keys('2Gf('); assert.deepEqual([(await state()).line, (await state()).col], [2, 7], 'f(');
    await keys('%'); assert.equal((await state()).col, 18, '% to the matching )');
    await keys('l'); assert.equal((await state()).col, 19, 'l');
    await keys('h'); assert.equal((await state()).col, 18, 'h');
    await keys('gg3w'); assert.deepEqual([(await state()).line, (await state()).col], [2, 0], '3w crosses lines');
    assert.equal((await state()).doc, before, 'motions do not edit');

    step('operators, undo/redo, repeat');
    await keys('ggdd'); assert.equal((await state()).doc.split('\n')[0], 'cuatro (cinco seis) siete', 'dd');
    await keys('u'); assert.equal((await state()).doc, before, 'u');
    await page.keyboard.press('Control+r'); assert.equal((await state()).doc.split('\n')[0], 'cuatro (cinco seis) siete', 'Ctrl+R');
    await keys('u'); assert.equal((await state()).doc, before);
    await keys('ggyyp'); assert.deepEqual((await state()).doc.split('\n').slice(0, 2), ['uno dos tres', 'uno dos tres'], 'yy p');
    await keys('u');
    await keys('ggx'); assert.equal((await state()).doc.split('\n')[0], 'no dos tres', 'x');
    await keys('u0dw'); assert.equal((await state()).doc.split('\n')[0], 'dos tres', 'dw');
    await keys('u0cwUNO'); await page.keyboard.press('Escape'); assert.equal((await state()).doc.split('\n')[0], 'UNO dos tres', 'cw');
    await keys('wciwDOS'); await page.keyboard.press('Escape'); assert.equal((await state()).doc.split('\n')[0], 'UNO DOS tres', 'ciw');
    await keys('w.'); assert.equal((await state()).doc.split('\n')[0], 'UNO DOS DOS', '. repeats ciw');
    await keys('2Gfcdi('); assert.equal((await state()).doc.split('\n')[1], 'cuatro () siete', 'di(');
    await keys('uuuu'); assert.equal((await state()).doc, before, 'undo history intact');

    step('search');
    await keys('gg/nueve'); await page.keyboard.press('Enter');
    assert.deepEqual([(await state()).line, (await state()).col], [3, 5], '/pattern');
    await keys('gg/o '); await page.keyboard.press('Enter');
    const first = await state(); await keys('n'); const second = await state();
    assert(second.line > first.line || second.col > first.col, 'n'); await keys('N'); assert.deepEqual(await state(), first, 'N');
    await keys('G?uno'); await page.keyboard.press('Enter'); assert.equal((await state()).line, 1, '?pattern');

    step(':s small (no preview) and large (preview, confirm)');
    await keys(':%s/o/0/g'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.cm-vim-panel input'));
    assert(!(await state()).doc.includes('o'), ':%s replaced');
    assert.equal(await dialog.count(), 0, 'few matches: no preview');
    await keys('u');
    await keys('ggdGi'); await page.keyboard.insertText(Array.from({ length: 30 }, (_, i) => `valor ${i} = viejo`).join('\n')); await page.keyboard.press('Escape');
    await keys(':%s/viejo/nuevo/g'); await page.keyboard.press('Enter');
    await dialog.waitFor({ timeout: 10000 });
    assert.match(await dialog.innerText(), /30 coincidencias/);
    await page.locator('.jp-Dialog').screenshot({ path: path.join(shots, 'vim-substitute.png') });
    await dialog.locator('.jp-Dialog-button:has-text("Reemplazar 30")').click();
    await page.waitForFunction(() => !document.querySelector('.jp-Dialog'));
    assert.equal(((await state()).doc.match(/nuevo/g) || []).length, 30, 'confirmed: all replaced');
    await keys('u'); assert.equal(((await state()).doc.match(/viejo/g) || []).length, 30, 'and undone in one step');

    step('macros and registers');
    await keys('gg'); await keys('qa'); await page.waitForFunction(() => /grabando @a/.test(document.querySelector('.vms-status')?.textContent || ''));
    await keys('A;'); await page.keyboard.press('Escape'); await keys('j0q');
    await keys('@a'); await keys('@@');
    assert.deepEqual((await state()).doc.split('\n').slice(0, 4), ['valor 0 = viejo;', 'valor 1 = viejo;', 'valor 2 = viejo;', 'valor 3 = viejo'], 'qa … q, @a, @@');
    await keys('qbx@bq'); await keys('@b');
    await page.locator('.Toastify__toast').filter({ hasText: /Macro: la macro se llama a sí misma/ }).first().waitFor({ timeout: 15000 });
    assert.equal((await state()).doc.split('\n')[3], '', 'the guard stopped the self-calling macro (the line it was deleting is empty, the page is alive)');
    await keys('gg"cyy');
    await panel.locator('button:has-text("Actualizar")').last().click().catch(() => undefined);
    await page.locator('.lm-TabBar-tab:has-text("Vim Motion Studio")').click();
    await panel.locator('.vms-card:has-text("Registros y macros") button:has-text("Actualizar")').click();
    assert.match(await panel.locator('.vms-card:has-text("Registros y macros")').innerText(), /"c[\s\S]*valor 0/, 'register "c shown');
    assert.match(await panel.locator('.vms-card:has-text("Registros y macros")').innerText(), /"a\s*macro\s*Aj0 · texto insertado: ;/, 'macro register "a shown: keys and the text it types');

    step('Ex commands: :w, :set relativenumber, :GoTest');
    await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').click();
    await view().click(); await page.keyboard.press('Escape');
    await keys(':w'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.lm-TabBar-tab.jp-mod-dirty'), null, { timeout: 15000 });
    await keys('5G:set relativenumber'); await page.keyboard.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('.jp-FileEditor:not(.lm-mod-hidden) .cm-lineNumbers .cm-gutterElement')].some(e => e.textContent === '1') && [...document.querySelectorAll('.jp-FileEditor:not(.lm-mod-hidden) .cm-lineNumbers .cm-gutterElement')].some(e => e.textContent === '5'), null, { timeout: 10000 });
    const gut = await page.locator('.jp-FileEditor:visible .cm-lineNumbers .cm-gutterElement').allInnerTexts();
    assert(gut.filter(t => t === '1').length >= 2, 'relative numbers: 1 above and below the cursor line: ' + gut.slice(0, 10));
    await keys(':set norelativenumber'); await page.keyboard.press('Enter');
    await keys(':GoTest'); await page.keyboard.press('Enter');
    await page.locator('#godev-testlab').waitFor({ timeout: 30000 });

    step('leader mapping and gt');
    await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').click();
    await view().click(); await page.keyboard.press('Escape');
    await keys(' p');
    await page.locator('.lm-CommandPalette:visible, #command-palette:visible').first().waitFor({ timeout: 10000 });
    await page.keyboard.press('Escape');

    step('turn off at once from the status bar: plain editing again');
    await status.click();
    await mode('DISABLED');
    await view().click();
    await page.keyboard.press('End');
    await page.keyboard.type('xyz');
    assert.match((await state()).doc, /xyz/, 'without Vim, keys type text');
    await keys('<Control+z>');
    await status.click();
    await page.waitForFunction(() => document.querySelector('.vms-status')?.dataset.mode !== 'DISABLED');

    step('persistence: the setting survives a reload');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.vms-status').waitFor({ timeout: 120000 });
    await page.waitForFunction(() => document.querySelector('.vms-status')?.dataset.mode !== 'DISABLED', null, { timeout: 30000 });

    step('notebook: Vim inside the cell, Escape levels, notebook shortcuts intact');
    await page.locator('.jp-DirListing-item:has-text("Bienvenido.ipynb")').dblclick();
    const nb = page.locator('.jp-NotebookPanel:visible');
    await nb.locator('.jp-Cell').first().waitFor({ timeout: 60000 });
    await nb.locator('.jp-Cell').first().click();
    await page.keyboard.press('Enter'); // edit mode
    await page.waitForFunction(() => document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Notebook.jp-mod-editMode .cm-vimMode'), null, { timeout: 10000 });
    await keys('i'); await mode('INSERT');
    await page.keyboard.press('Escape'); await mode('NORMAL');
    assert.equal(await nb.locator('.jp-Notebook.jp-mod-editMode').count(), 1, 'first Escape leaves INSERT, stays in the cell');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Notebook.jp-mod-commandMode'), null, { timeout: 10000 });
    const cells = await nb.locator('.jp-Cell').count();
    await page.keyboard.press('b');
    await page.waitForFunction(n => document.querySelectorAll('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell').length === n + 1, cells, { timeout: 10000 });

    step('listeners do not pile up');
    const count0 = Number(await status.getAttribute('data-editors'));
    for (let i = 0; i < 4; i++) {
      await page.locator('.jp-DirListing-item:has-text("plantilla.yaml")').dblclick();
      await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').waitFor();
      await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml") .lm-TabBar-tabCloseIcon').click();
      await page.locator('.lm-TabBar-tab:has-text("plantilla.yaml")').waitFor({ state: 'detached' });
    }
    await page.waitForTimeout(300);
    const count1 = Number(await status.getAttribute('data-editors'));
    assert(count1 <= count0, `editors tracked ${count0} → ${count1}`);

    await page.locator('.lm-TabBar-tab:has-text("Vim Motion Studio")').click().catch(() => undefined);
    if (!(await panel.isVisible())) await page.locator('#vim-studio-topbar button').click();
    await panel.screenshot({ path: path.join(shots, 'vim-panel.png') });
    assert.deepEqual(errors, [], 'no uncaught page errors');
    console.log(`OK Vim Motion Studio: modes, motions, operators, search, :s preview, macros + guard, registers, Ex, leader, on/off, persistence, notebooks, no listener leak (JupyterLab ready in ${startup} ms)`);
  } catch (e) {
    if (page) await page.screenshot({ path: path.join(shots, 'vim-failure.png') }).catch(() => undefined);
    throw e;
  } finally {
    await browser?.close();
    for (const s of servers) s.close?.();
  }
})().catch(e => { console.error(e); process.exit(1); });
