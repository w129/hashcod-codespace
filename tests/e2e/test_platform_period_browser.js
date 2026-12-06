const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
// the price list the server sends with the summary: the real starting catalog (platform-raas-lib.php), and the same list after an
// administrator changed several prices (Negocio › Precios RaaS) — the checkout must show whatever the server says, never a hard-coded figure
const CATALOG = JSON.parse(execFileSync('php', ['-r', "putenv('REDIS_URL'); putenv('L8_SHARED_STATE_URL'); require 'platform-raas-lib.php'; echo json_encode(raasSummarize([])['prices'], JSON_PRESERVE_ZERO_FRACTION);"], { cwd: root, encoding: 'utf8' }));
const CHANGED = { ...CATALOG, '3-2': { ...CATALOG['3-2'], price: 4.5 }, 'psot-cert': { ...CATALOG['psot-cert'], price: 55 }, 'm-jupyter': { ...CATALOG['m-jupyter'], price: 0.55 } };
async function run() {
  let period, posts = [], failGet = false, raasSummary;
  const EMPTY_RAAS = { ok: true, month: '2027-01', rate: 0.67, items: [], totalClicks: 0, totalUsd: 0, prices: CHANGED };
  const USED_RAAS = { ok: true, month: '2027-01', rate: 0.67, prices: CATALOG, totalClicks: 3, totalUsd: 2.17, items: [{ key: '1-1', label: 'Cuaderno de IA', count: 2, price: 0.79, usd: 1.58 }, { key: 'm-sherlock', label: 'Sherlock', count: 1, price: 0.59, usd: 0.59 }] };
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/api/platform-period') {
      if (failGet && req.method === 'GET') { res.statusCode = 503; res.setHeader('Content-Type', 'application/json'); res.end('{"ok":false,"error":"down"}'); return; }
      if (req.method === 'POST') {
        let raw = ''; for await (const part of req) raw += part;
        const body = JSON.parse(raw); posts.push(body); if (body.entry === 'pro') {
          assert.deepEqual(Object.keys(body).sort(), ['code','entry']);
          if (body.code !== '654321') { res.statusCode=403; res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ok:false,error:'Código incorrecto, caducado o ya utilizado.'})); return; }
        } else assert.deepEqual(body, { entry: 'free' });
        period = { ok: true, reference:'11111111-1111-4111-8111-111111111111',subscription:body.entry==='pro'?{tier:'pro',expiresAt:Math.floor(Date.now()/1000)+2592000}:{tier:'free'}, state: 'active', days: 10, expiresAt: Math.floor(Date.now()/1000) + 864000, serverNow: Math.floor(Date.now()/1000) };
      }
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(period)); return;
    }
    // RaaS (the only plan): the current-month usage summary, same shape as /api/platform-raas (platform-raas-lib.php).
    if (pathname === '/api/platform-raas') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(raasSummary)); return; }
    if (pathname.startsWith('/api/')) { res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true,"files":[]}'); return; }
    if (pathname === '/') {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; object-src 'none'; frame-src 'none'; connect-src 'self'");
      res.end('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body><main><div id="d5CenterEmptyStateMount"></div></main><footer></footer><script src="/components/center-empty-state.bundle.js"></script></body></html>'); return;
    }
    const file = path.resolve(root, '.' + pathname);
    if (!pathname.startsWith('/components/') || !file.startsWith(root + path.sep) || !fs.existsSync(file) || !['.js', '.css'].includes(path.extname(file))) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8'); fs.createReadStream(file).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const width of [1280, 390, 320]) {
      raasSummary = width === 1280 ? USED_RAAS : EMPTY_RAAS;   // escritorio: con consumo; teléfono: sin consumo (activación)
      period = { ok: true, state: 'choose', reference:'11111111-1111-4111-8111-111111111111',subscription:{tier:'free'}, serverNow: Math.floor(Date.now()/1000) }; posts = [];
      const context = await browser.newContext({ viewport: { width, height: 820 }, reducedMotion: 'reduce' });
      await context.route(/^https:\/\/wa\.me\//, route => route.fulfill({ status: 200, contentType: 'text/plain', body: 'WhatsApp link fixture; no message sent.' }));
      await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.body.dataset.hashcodPolicyConsent = '1'; }));
      const page = await context.newPage(), errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto('http://127.0.0.1:' + server.address().port);
      const checkout = page.locator('#hashcodEntryCheckout'); await checkout.waitFor();
      assert(await page.locator('main').evaluate(n => n.inert));
      assert.equal(await page.locator('#hpa-days,#hpa-code').count(), 0);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Volver');
      const pay = checkout.locator('.hco-pay');
      assert.equal(await pay.getAttribute('aria-disabled'), 'true'); assert.equal(await pay.getAttribute('href'), null);
      await page.locator('#hco-cedula').fill('00112345673');   // dígito verificador correcto (la DGII no responde en este servidor de prueba)
      assert.equal(await page.locator('#hco-cedula').inputValue(), '001-1234567-3');
      const message = async () => new URL(await pay.getAttribute('href')).searchParams.get('text');
      // RaaS es el único plan (2026-12-02): ni Mensual US$20 ni Anual US$192, ni descuentos de socios.
      assert.equal(await checkout.locator('.hco-billing').count(), 0, 'no plan switch any more');
      assert.match(await checkout.locator('.hco-plan-only').textContent(), /Único plan: RaaS, sin cuota fija/);
      assert.doesNotMatch(await checkout.locator('.hco-checkout').textContent(), /US\$20\.00|US\$192|Mensual|Anual · |por mes|Ya me suscribí/);
      assert.equal(await checkout.locator('input[type="checkbox"], #hco-plan-elevenlabs').count(), 0, 'no partner discount controls');
      assert.doesNotMatch(await message(), /Mensual|Anual|Suscripción|Descuento|PSOT|Jupyter MFA/);
      assert.match(await message(), /Plan: RaaS \(pago por uso\)\nMes: 2027-01/);
      if (raasSummary.totalClicks) {
        assert.match(await message(), /^Hola, quiero pagar mi consumo de Hashcod RaaS/);
        assert.match(await message(), /Cuaderno de IA: 2 × US\$0\.79 = US\$1\.58\nSherlock: 1 × US\$0\.59 = US\$0\.59\nTotal de acciones: 3\nTotal: US\$2\.17/);
        assert.equal(await pay.textContent(), 'Pagar US$2.17 por WhatsApp');
        assert.deepEqual(await checkout.locator('.hco-totals > div strong').allTextContents(), ['Cuaderno de IA', 'Sherlock', 'Incluido en Premium+', 'Total a pagar este mes', 'US$2.17']);
      } else {
        assert.match(await message(), /^Hola, quiero activar Premium\+ con RaaS \(pago por uso\)\./);
        assert.match(await message(), /Total de acciones: 0\nTotal: US\$0\.00/);
        assert.equal(await pay.textContent(), 'Activar RaaS por WhatsApp', 'with no usage yet the order is a free activation');
        assert.match(await checkout.locator('.hco-totals').textContent(), /Activar Premium\+ con RaaS no cuesta nada/);
      }
      assert.match(await checkout.locator('.hco-totals').textContent(), /Incluido en Premium\+La primera tokenización, sin cargo aparte/);
      // the range and the own-price extras are the server's current prices: the starting ones, or the ones an administrator set
      const changed = raasSummary.prices === CHANGED;
      assert.equal(await checkout.locator('[data-testid="raas-range"]').textContent(), changed ? 'US$0.10–US$4.50 por uso, según la herramienta' : 'US$0.10–US$1.99 por uso, según la herramienta');
      assert.match(await checkout.locator('.hco-benefits').textContent(), changed ? /de US\$0\.10 \(Instalador APK\) a US\$4\.50 \(Hashcod Craft\)\. Cada uso se cobra al precio que tenía/ : /de US\$0\.10 \(Instalador APK\) a US\$1\.99 \(Hashcod Craft\)/);
      assert.doesNotMatch(await checkout.locator('.hco-summary').textContent(), /100\.00|US\$0\.80\)|Jupyter MFA está en todas las cuentas a US/);
      // RaaS with their own price (2026-12-02), added to the month's total only when they happen: PSOT certificate and Jupyter MFA
      assert.doesNotMatch(await checkout.locator('.hco-totals').textContent(), /PSOT|Jupyter/);
      const extras = await checkout.locator('.hco-extra').evaluateAll(els => els.map(e => [e.querySelector('strong').textContent, e.querySelector('.hco-extra-price').firstChild.textContent]));
      assert.deepEqual(extras, [['Certificado PSOT', changed ? 'US$55' : 'US$67'], ['Jupyter MFA', changed ? 'US$0.55' : 'US$0.50']]);
      assert.match(await checkout.locator('.hco-extras').textContent(), /Con precio propio en RaaS[\s\S]*cada certificado PSOT al emitirse a tu cuenta y cada entrada a Jupyter MFA/);
      assert.equal((await checkout.locator('.hco-extra[data-extra="psot"] .hco-extra-price small').textContent()).trim(), 'por certificado emitido a tu cuenta');
      assert.equal((await checkout.locator('.hco-extra[data-extra="jupyter"] .hco-extra-price small').textContent()).trim(), 'por 3 horas');
      for (const k of ['psot', 'jupyter']) assert.equal(await checkout.locator(`.hco-extra[data-extra="${k}"] .hco-extra-icon svg`).count(), 1, 'icon of ' + k);
      assert.equal(await checkout.locator('.hco-extra[data-extra="jupyter"] svg path[fill="#F37726"]').count(), 2, 'the Jupyter logo');
      if (process.env.CHECKOUT_SHOT) { await checkout.locator(process.env.CHECKOUT_SHOT_AT || '.hco-totals').evaluate(el => el.scrollIntoView({ block: 'start' })); await page.screenshot({ path: process.env.CHECKOUT_SHOT.replace(/\.png$/, `-${width}.png`) }); }
      assert.doesNotMatch(await checkout.locator('.hco-summary').textContent(), /US\$2,000|RD\$500/);
      assert.equal(new URL(await pay.getAttribute('href')).pathname, '/18294721257');
      // Affiliate referral links stay at the top (they never change the price): open in a new tab.
      const railway = checkout.locator('.hco-railway[href^="https://railway.com"]'), monday = checkout.locator('.hco-railway[href^="https://try.monday.com"]'), elevenlabs = checkout.locator('.hco-railway[href^="https://try.elevenlabs.io"]');
      assert.equal(await railway.getAttribute('href'), 'https://railway.com?referralCode=SvfQ6F');
      assert.equal(await railway.getAttribute('target'), '_blank'); assert.match(await railway.getAttribute('rel'), /noopener/);
      assert.equal(await monday.getAttribute('href'), 'https://try.monday.com/fjk6p10uhecr');
      assert.equal(await elevenlabs.getAttribute('href'), 'https://try.elevenlabs.io/cfilfob3rwnw');
      await checkout.getByRole('group', { name: 'Comprobante fiscal' }).getByRole('button', { name: 'Sí', exact: true }).click();
      assert.match(await message(), /Comprobante fiscal: Sí/);
      assert.equal(await checkout.locator('.hco-price-note').count(), 0);
      // Hashcod Pro is assigned per account by the administrator (#384): the checkout has no payment-code field any more.
      assert.equal(await page.locator('#hco-otp').count(), 0);
      assert.equal(await checkout.count(), 1);
      await checkout.getByRole('button', { name: 'Otro país', exact: true }).click();
      assert.doesNotMatch(await message(), /Cédula:/); assert.match(await message(), /País de facturación: Otro país/);
      assert.equal(await pay.getAttribute('rel'), 'noopener noreferrer');
      const [popup] = await Promise.all([context.waitForEvent('page'), pay.click()]);
      await popup.waitForURL('https://wa.me/**');
      assert.match(popup.url(), /^https:\/\/wa\.me\/18294721257\?text=/); await popup.close();
      assert.equal(posts.length, 0, 'Opening WhatsApp must not submit payment');
      assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length), 0, 'Checkout must not store the cedula');
      assert(await checkout.evaluate(n => n.scrollWidth <= n.clientWidth), 'Checkout must fit phone width');
      const summary = await checkout.locator('.hco-summary').boundingBox(), form = await checkout.locator('.hco-form').boundingBox();
      if (width >= 1000) assert(form.x >= summary.x + summary.width - 1, 'Desktop must have two columns');
      else assert(form.y >= summary.y + summary.height - 1, 'Phone columns must stack');
      await checkout.locator('.hco-business').scrollIntoViewIfNeeded();
      assert(await checkout.locator('.hco-business').isVisible(), 'Full form including business footer must be reachable');
      if (process.env.HASHCOD_CHECKOUT_SCREENSHOT_DIR) {
        fs.mkdirSync(process.env.HASHCOD_CHECKOUT_SCREENSHOT_DIR, { recursive: true });
        await checkout.screenshot({ path: path.join(process.env.HASHCOD_CHECKOUT_SCREENSHOT_DIR, `checkout-${width}.png`) });
      }
      await checkout.getByRole('button', { name: 'Entrar Gratis', exact: true }).click();
      await checkout.waitFor({ state: 'detached' });
      assert.equal(posts.length, 1); assert.deepEqual(posts[0], { entry: 'free' }); assert(!(await page.locator('main').evaluate(n => n.inert)));
      await page.reload(); await page.locator('.hpa-panel').waitFor();
      await checkout.waitFor({ state: 'detached' });
      // A failed background refresh must not put an error on the screen of someone already inside (it retries by itself).
      failGet = true; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await page.waitForTimeout(600);
      assert.equal(await page.locator('.hpa-error').count(), 0, 'no connection error for a user already inside'); failGet = false;
      await page.getByRole('button', { name: 'Ver planes de Premium+' }).click(); await checkout.waitFor();
      assert.equal(await page.locator('#hco-cedula').inputValue(), '');
      await page.keyboard.press('Escape'); await checkout.waitFor({ state: 'detached' }); assert.equal(posts.length, 1);
      assert.equal(await page.getByRole('button',{name:'Área privada de solicitudes'}).count()+await page.getByRole('button',{name:'Administrar pagos'}).count(),0,'The payment and request tools live only in the administrator page');
      assert.deepEqual(errors, []); await context.close();
      console.log(`Checkout ${width}px: RaaS as the only plan (usage or free activation), country/fiscal, safe WhatsApp, free entry/reload/Escape and input privacy OK`);
    }
  } finally { await browser?.close(); await new Promise(r => server.close(r)); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });

