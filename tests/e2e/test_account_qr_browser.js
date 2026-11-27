'use strict';
// QR de cuenta (docs/ACCOUNT_QR.md) por HTTPS real: router.php + php-cgi y un Supabase simulado (también HTTPS) que dice qué
// cuenta tiene Hashcod Pro. API: emitir (solo con sesión), abrir el escaneo (sin sesión), validar (sesión de la misma cuenta),
// token alterado o de otra ventana, mismo origen. Navegador: la tarjeta bajo el panel del puntero y la página /validar en blanco
// (iniciar sesión, otra cuenta, cuenta de prueba, usuario válido), escritorio y móvil.
//   node tests/e2e/test_account_qr_browser.js        (ACCOUNT_QR_SHOTS=<carpeta> guarda capturas)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const https = require('node:https');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');

const PRO = '11111111-2222-4333-8444-555555555555', TRIAL = '66666666-7777-4888-8999-aaaaaaaaaaaa';
const proUntil = Math.floor(Date.now() / 1000) + 40 * 86400;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'account-qr-'));
  const servers = []; let browser;
  try {
    // Supabase simulado: GET /auth/v1/admin/users/<uid> → la cuenta, con hashcod_pro solo para PRO.
    const supabase = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
      const m = req.url.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/);
      res.setHeader('Content-Type', 'application/json');
      if (!m || req.headers.apikey !== 'test-service-key') { res.statusCode = 404; return res.end('{}'); }
      res.end(JSON.stringify({ id: m[1], app_metadata: m[1] === PRO ? { hashcod_pro: { until: proUntil, plan: 'monthly' } } : {} }));
    });
    await new Promise(r => supabase.listen(0, '127.0.0.1', r)); servers.push({ close: () => supabase.close() });
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '',
      SUPABASE_URL: `https://127.0.0.1:${supabase.address().port}`, HASHCOD_AUTH_SUPABASE_SERVICE_KEY: 'test-service-key', HASHCOD_AUTH_SUPABASE_KEY: 'anon' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const auth = (uid, dni) => seal({ kind: 'auth-v1', host, uid, email: dni, exp, ca: 0, ep: 0 });
    const proCookie = 'hashcod_auth_v1=' + auth(PRO, 'HC7K-Q4MP-2026'), trialCookie = 'hashcod_auth_v1=' + auth(TRIAL, 'HC9Z-TR1A-2026');
    const call = (method, body, cookie, extra = {}) => fetch(base + '/api/account-qr' + (method === 'GET' ? '?action=issue' : ''), { method,
      headers: { Origin: base, 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...extra },
      body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, data: await r.json() }));

    // ——— API ———
    assert.equal((await call('GET', null, null)).status, 401, 'sin sesión no hay QR');
    assert.equal((await call('GET', null, proCookie, { 'X-Requested-With': '' })).status, 403, 'solo desde la misma página');
    const issued = (await call('GET', null, proCookie)).data;
    assert.equal(issued.ok, true); assert.match(issued.code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert(issued.url.startsWith(base + '/validar#'), issued.url); assert.equal(issued.step, 120);
    assert(issued.expiresAt - issued.serverNow <= 120 && issued.expiresAt > issued.serverNow);
    assert(!issued.url.includes(PRO) && !issued.token.includes('HC7K'), 'el QR no deja ver de quién es');
    const opened = (await call('POST', { action: 'open', token: issued.token })).data;
    assert.equal(opened.ok, true); assert.equal(opened.code, issued.code);
    const tampered = issued.token.slice(0, 30) + (issued.token[30] === 'A' ? 'B' : 'A') + issued.token.slice(31);
    assert.equal((await call('POST', { action: 'open', token: tampered })).status, 400, 'un token alterado no abre');
    assert.equal((await call('POST', { action: 'verify', ticket: issued.token })).status, 400, 'un token de escaneo no sirve de ticket');
    assert.equal((await call('POST', { action: 'verify', ticket: opened.ticket })).data.reason, 'signin_required');
    assert.equal((await call('POST', { action: 'verify', ticket: opened.ticket }, trialCookie)).data.reason, 'other_account');
    const valid = (await call('POST', { action: 'verify', ticket: opened.ticket }, proCookie)).data;
    assert.equal(valid.valid, true); assert.equal(valid.type, 'pro'); assert.equal(valid.proUntil, proUntil); assert.equal(valid.code, issued.code);
    assert.equal(valid.dni, 'HC7••••••••026');
    const trialIssued = (await call('GET', null, trialCookie)).data;
    const trialTicket = (await call('POST', { action: 'open', token: trialIssued.token })).data.ticket;
    const trial = (await call('POST', { action: 'verify', ticket: trialTicket }, trialCookie)).data;
    assert.equal(trial.valid, false); assert.equal(trial.type, 'trial');

    // ——— Navegador ———
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const shots = process.env.ACCOUNT_QR_SHOTS; if (shots) fs.mkdirSync(shots, { recursive: true });
    const context = async (cookie, viewport = { width: 1280, height: 860 }) => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport });
      if (cookie) { const [name, value] = cookie.split(/=(.*)/s); await ctx.addCookies([{ name, value, url: base, httpOnly: true, sameSite: 'Strict' }]); }
      return ctx;
    };
    const errorsOf = page => { const errors = []; page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Refused/.test(m.text())) errors.push(m.text()); }); return errors; };

    // 1) /validar sin sesión: pide el xu.dni y muestra el código del QR; un archivo que no es un xu.dni se rechaza.
    const scanUrl = (await call('GET', null, proCookie)).data.url;
    let ctx = await context(null), page = await ctx.newPage(); let errors = errorsOf(page);
    await page.goto(scanUrl);
    await page.getByRole('heading', { name: 'Inicia sesión para validar' }).waitFor();
    assert.equal(new URL(page.url()).hash, '', 'el token se borra de la barra de direcciones');
    assert.match(await page.locator('.aqv-code-value').textContent(), /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)');
    const maskOk = await page.evaluate(() => getComputedStyle(document.querySelector('.aqv-icon--login')).maskImage || getComputedStyle(document.querySelector('.aqv-icon--login')).webkitMaskImage);
    assert.match(maskOk, /icons8\/ios-filled\/svg\/identidad\/login-rounded-right\.svg/);
    const iconResponse = await page.request.get(base + '/assets/icons/icons8/ios-filled/svg/identidad/verified-account.svg');
    assert.equal(iconResponse.status(), 200, 'los iconos Icons8 del repositorio se sirven');
    await page.locator('#aqvFile').setInputFiles({ name: 'xu.dni', mimeType: 'application/json', buffer: Buffer.from('no es json') });
    await page.getByText('Ese archivo no es un xu.dni.').waitFor();
    if (shots) await page.screenshot({ path: path.join(shots, 'validar-login.png') });

    // 2) Con la sesión de la misma cuenta (como tras subir el xu.dni) y sin volver a escanear: ventana blanca «Usuario válido».
    const [, proValue] = proCookie.split(/=(.*)/s);
    await ctx.addCookies([{ name: 'hashcod_auth_v1', value: proValue, url: base, httpOnly: true, sameSite: 'Strict' }]);
    await page.reload();
    await page.getByRole('heading', { name: 'Usuario válido' }).waitFor();
    await page.getByText('Cuenta registrada en Hashcod Codespace. No es una cuenta de prueba.').waitFor();
    assert.equal(await page.evaluate(() => document.body.dataset.state), 'valid');
    assert.match(await page.locator('.aqv-facts').innerText(), /Hashcod Pro hasta el/);
    assert.match(await page.locator('.aqv-facts').innerText(), /HC7••••••••026 · xu\.dni/);
    if (shots) { await page.waitForTimeout(900); await page.screenshot({ path: path.join(shots, 'validar-valido.png') }); }
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (shots) await page.screenshot({ path: path.join(shots, 'validar-valido-movil.png') });
    assert.deepEqual(errors, []); await ctx.close();

    // 3) QR de una cuenta, sesión de otra: no se valida. 4) Cuenta de prueba: no es «usuario válido».
    ctx = await context(trialCookie); page = await ctx.newPage(); errors = errorsOf(page);
    await page.goto((await call('GET', null, proCookie)).data.url);
    await page.getByRole('heading', { name: 'Este QR es de otra cuenta' }).waitFor();
    await page.goto((await call('GET', null, trialCookie)).data.url);
    await page.getByRole('heading', { name: 'Cuenta de prueba' }).waitFor();
    assert.equal(await page.evaluate(() => document.body.dataset.state), 'trial');
    if (shots) await page.screenshot({ path: path.join(shots, 'validar-prueba.png') });
    // 5) Un token alterado y la página sin token.
    await page.goto(base + '/validar#' + tampered);
    await page.getByRole('heading', { name: 'QR no válido' }).waitFor();
    await page.evaluate(() => sessionStorage.clear()); await page.goto(base + '/validar');
    await page.getByRole('heading', { name: 'Escanea un QR de cuenta' }).waitFor();
    assert.deepEqual(errors, []); await ctx.close();

    // 6) La tarjeta del QR en la plataforma, bajo el panel del puntero: QR, código y cuenta atrás; se amplía para escanearla.
    ctx = await context(proCookie); page = await ctx.newPage(); errors = [];
    await ctx.addCookies([{ name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' }]);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: proUntil }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const card = page.locator('#hashcodKeyMouse #hashcodAccountQrMount .aqc');
    await card.locator('.aqc-code').waitFor({ state: 'attached', timeout: 30000 });
    assert.match(await card.locator('.aqc-code').textContent(), /^[0-9A-Z]{4}-[0-9A-Z]{4}$/);
    assert.equal(await card.locator('.aqc-qr svg').count(), 1, 'QR dibujado con uqr');
    assert.match(await card.locator('.aqc-timer small').textContent(), /^[0-2]:\d\d$/);
    await page.evaluate(() => { const pad = document.getElementById('hashcodKeyMouse'); pad.hidden = false; });
    await card.locator('.aqc-qr').click();
    const dialog = page.getByRole('dialog', { name: 'QR de tu cuenta' }); await dialog.waitFor();
    if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(shots, 'qr-ampliado.png') }); }
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    if (shots) await page.locator('#hashcodKeyMouse').screenshot({ path: path.join(shots, 'qr-tarjeta.png') });
    assert.deepEqual(errors, []);
    console.log('QR de cuenta: token cifrado que cambia cada 2 minutos, código visible, emitir/abrir/validar con la misma cuenta, otra cuenta, cuenta de prueba, token alterado, página /validar en blanco con iconos Icons8 y la tarjeta bajo el panel del puntero.');
  } finally { await browser?.close(); for (const s of servers) s.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
