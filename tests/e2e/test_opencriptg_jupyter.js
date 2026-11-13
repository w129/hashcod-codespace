'use strict';
// OpencriptG in the Hashcod JupyterLab (/jupyter/): a card in the Launcher's «Other» section with the owner's icon opens the
// generator of the OCG inventory (/opencryptg/data: catalog + engines). Checks: card and icon, inventory loaded, codes generated in
// the browser (several types, quantity), search, saving to a file of the file browser. Needs JUPYTER_BUILD_DIR.
const assert = require('node:assert/strict');
const path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { chromium } = require('playwright');
(async () => {
  const build = process.env.JUPYTER_BUILD_DIR; assert(build, 'JUPYTER_BUILD_DIR');
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, tls: trustedTls(), env: { HASHCOD_SEAL_DB: path.join(os.tmpdir(), 'ocg.sqlite'), RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '', HASHCOD_JUPYTER_DIR: build, HASHCOD_JUPYTER_OPEN: '1' } });
  const browser = await chromium.launch({ args: ['--ignore-certificate-errors'] });
  try {
    const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 860 } })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(app.url + '/jupyter/lab/index.html');
    const card = page.locator('.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("Other")) .jp-LauncherCard:has-text("OpencriptG")');
    await card.waitFor({ timeout: 120000 });
    assert.equal(await card.locator('svg [id^="ocg-"]').count() > 0, true, "owner's icon on the card");
    await card.click();
    const p = page.locator('#hashcod-opencriptg');
    await p.locator('.ocg-msg.ok:has-text("Inventario OCG listo")').waitFor({ timeout: 30000 });
    const stats = await p.locator('.ocg-stats').textContent();
    const types = Number(stats.match(/([\d.]+) tipos/)[1].replace(/\./g, ''));
    assert(types >= 100, 'inventory loaded: ' + stats);
    await p.getByRole('button', { name: 'Generar' }).click();
    await p.locator('.ocg-msg.ok:has-text("generado")').waitFor();
    const one = await p.locator('.ocg-out').inputValue(); assert(one.length >= 8, 'a code: ' + one);
    await p.getByLabel('Buscar tipo').fill('uuid');
    await p.getByLabel('Cantidad').fill('5');
    await p.getByRole('button', { name: 'Generar' }).click();
    await p.locator('.ocg-msg.ok:has-text("5 código")').waitFor();
    const five = (await p.locator('.ocg-out').inputValue()).split('\n');
    assert.equal(five.length, 5); assert.equal(new Set(five).size, 5, 'all different');
    await p.getByRole('button', { name: 'Guardar en archivo' }).click();
    await p.locator('.ocg-msg.ok:has-text("Guardado en opencriptg-")').waitFor();
    await page.locator('.jp-DirListing-item:has-text("opencriptg-")').first().waitFor();
    await p.screenshot({ path: path.join(process.env.OCG_SHOT_DIR || os.tmpdir(), 'opencriptg-jupyter.png') });
    assert.deepEqual(errors, []);
    console.log(`OK OpencriptG in Jupyter: card in Other with the owner's icon, ${types} types, single and batch generation (unique), save to file`);
  } finally { await browser.close(); await app.close?.(); }
})().catch(e => { console.error(e); process.exit(1); });
