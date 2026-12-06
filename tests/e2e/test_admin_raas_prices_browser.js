'use strict';
// Negocio > Precios RaaS in the admin (2026-12-03), in Chromium, at 1280 and 390 px. The page is the real admin bundle; the API answers come
// from the real library (platform-raas-lib.php: raasPriceAdminView / raasSetPrice, file storage): every GET and POST the page makes runs PHP.
// Checks: every tool is listed with its price, the range of per-use prices, editing shows «Guardar» only when the value changes, a bad price
// is refused in the page, a saved price is the library's new price (badge «Cambiado», history, range), «Restablecer» goes back to the
// starting price, Escape undoes an edit, the groups filter and the search. The admin's hardware-key proof itself is covered over HTTP by
// test_admin_dual_http.js. RAAS_PRICES_SHOT=<file.png> saves screenshots (-<width>.png).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs');
const root = path.resolve(__dirname, '../..');
const pricesFile = path.join(root, 'data_storage/platform-raas/prices.json');
const before = fs.existsSync(pricesFile) ? fs.readFileSync(pricesFile) : null;
const lib = JSON.stringify(path.join(root, 'platform-raas-lib.php'));
// the real library, as the API runs it (adminRaasPricesApi): the view, or one change and then the view
const php = (input = null) => JSON.parse(execFileSync('php', ['-r', `putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); putenv('HASHCOD_STATE_DATABASE_URL'); require ${lib};
  $in = json_decode((string)stream_get_contents(STDIN), true);
  if (is_array($in)) { try { $set = raasSetPrice($in['key'], $in['usd'] === null ? null : (float)$in['usd'], 'e2e'); echo json_encode(['ok' => true, 'price' => $set['price']] + raasPriceAdminView()); }
    catch (InvalidArgumentException $e) { echo json_encode(['ok' => false, 'error' => $e->getMessage()]); } }
  else echo json_encode(['ok' => true] + raasPriceAdminView());`], { cwd: root, encoding: 'utf8', input: input ? JSON.stringify(input) : '' }));

(async () => {
  fs.rmSync(pricesFile, { force: true });
  const browser = await chromium.launch();
  const shot = process.env.RAAS_PRICES_SHOT;
  try {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'es-ES' });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(String(e)));
      const posts = [];
      // the key state the server reports (admin-passkey-lib.php grant; the real cookie is tested in test_admin_dual_http.js)
      const until = Math.floor(Date.now() / 1000) + 86400; let granted = false;
      const lock = () => ({ keyRequired: !granted, grantedUntil: granted ? until : null });
      const origin = 'https://admin.test';
      await context.route(origin + '/**', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
        if (url.pathname.startsWith('/components/')) return route.fulfill({ path: path.join(root, url.pathname) });
        if (url.pathname === '/api/admin/raas-prices') {
          if (req.method() === 'GET') return route.fulfill({ json: { ...php(), ...lock() } });
          const body = req.postDataJSON(); posts.push(body);
          const out = php(body); if (out.ok) { granted = true; Object.assign(out, lock()); }
          return route.fulfill({ status: out.ok ? 200 : 400, json: out });
        }
        return route.fulfill({ json: { ok: false } });
      });
      await page.goto(origin + '/#precios-raas');
      await page.getByRole('heading', { name: 'Precios RaaS' }).waitFor();
      const rows = page.locator('[data-testid="price-row"]');
      await rows.first().waitFor();
      const view = php();
      assert.equal(await rows.count(), view.tools.length, 'every tool is listed');
      assert.equal(await page.locator('[data-testid="price-range"]').textContent(), 'US$0.10–US$1.99', 'range of the per-use prices');
      const craft = page.locator('[data-testid="price-row"][data-key="3-2"]');
      const input = craft.locator('[data-testid="price-input"]');
      assert.equal(await input.inputValue(), '1.99');
      assert.equal(await input.getAttribute('aria-labelledby') !== null, true, 'the field is named by its tool');
      assert.equal(await craft.locator('[data-testid="price-save"]').count(), 0, 'no «Guardar» until the value changes');
      assert.match(await page.locator('[data-testid="price-key"]').textContent(), /Tu llave se pide una sola vez\. Al guardar el primer precio/, 'says the key is asked once');

      // a bad price never leaves the page
      await input.fill('250');
      await craft.locator('[data-testid="price-save"]').click();
      await craft.getByRole('alert').waitFor();
      assert.match(await craft.getByRole('alert').textContent(), /entre US\$0\.00 y US\$100\.00/);
      assert.equal(posts.length, 0, 'refused in the page');
      // Escape undoes the edit
      await input.press('Escape');
      assert.equal(await input.inputValue(), '1.99');

      // save US$2.50
      await input.fill('2,5');
      await craft.locator('[data-testid="price-save"]').click();
      await craft.getByText('Ahora US$2.50 por uso.').waitFor();
      assert.deepEqual(posts.at(-1), { key: '3-2', usd: 2.5 });
      assert.equal(php().tools.find(t => t.key === '3-2').price, 2.5, 'the library has the new price');
      assert.equal(await craft.getAttribute('data-changed'), 'true', 'badge «Cambiado»');
      await page.locator('[data-testid="price-key"][data-state="granted"]').waitFor();
      assert.match(await page.locator('[data-testid="price-key"]').textContent(), /^Llave confirmada\. Cambias precios sin volver a confirmarla hasta el .+ o hasta que cierres la sesión del admin\.$/);
      assert.match(await craft.locator('.hrp-name small').textContent(), /de partida US\$1\.99 · cambiado el/);
      assert.equal(await input.inputValue(), '2.50');
      assert.equal(await page.locator('[data-testid="price-range"]').textContent(), 'US$0.10–US$2.50', 'the range follows the new price');
      assert.match(await page.locator('[data-testid="price-log"] li').first().textContent(), /Hashcod Craft.*US\$1\.99.*US\$2\.50/);
      if (shot) await page.screenshot({ path: shot.replace(/\.png$/, `-${width}.png`), fullPage: true });

      // back to the starting price
      await craft.locator('[data-testid="price-reset"]').click();
      await craft.getByText('De vuelta a US$1.99.').waitFor();
      assert.deepEqual(posts.at(-1), { key: '3-2', usd: null });
      assert.equal(php().tools.find(t => t.key === '3-2').changed, false);
      assert.equal(await craft.getAttribute('data-changed'), null);
      assert.equal(await page.locator('[data-testid="price-log"] li').count(), 2, 'both changes in the history');

      // groups and search
      await page.getByRole('button', { name: /^Cobros del servidor/ }).click();
      assert.deepEqual(await rows.evaluateAll(n => n.map(x => x.dataset.key)), ['m-jupyter', 'psot-cert'], 'what the server charges');
      assert.match(await page.locator('[data-key="m-jupyter"] .hrp-name small').textContent(), /por 3 horas/);
      assert.equal(await page.locator('[data-key="m-jupyter"] [data-testid="price-input"]').inputValue(), '0.50');
      await page.getByRole('button', { name: /^Todas/ }).click();
      await page.getByPlaceholder('Buscar herramienta').fill('pdf');
      assert.deepEqual((await rows.evaluateAll(n => n.map(x => x.dataset.key))).sort(), ['m-pdf', 'm-pdfcraft'], 'search by name');

      if (width === 390) assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'no sideways scroll at 390 px');
      assert.deepEqual(errors, [], 'no page errors');
      await context.close();
      fs.rmSync(pricesFile, { force: true });
    }
    console.log('admin RaaS prices: real library behind the page, edit/save/refuse/reset/undo, history, range, groups, search, 1280/390 px OK');
  } finally {
    await browser.close();
    if (before) fs.writeFileSync(pricesFile, before); else fs.rmSync(pricesFile, { force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
