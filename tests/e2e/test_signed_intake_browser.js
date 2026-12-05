'use strict';
// Entrega firmada (docs/SIGNED_INTAKE.md) de punta a punta por HTTPS real: router.php + php-cgi con los motores de verdad
// (ML-KEM-1024 + AES-256-GCM y ML-DSA-87 / Dilithium-5, scripts/*_access.py), en Chromium (1280 y 390 px, claro y oscuro).
// Pantalla de inicio de sesión → botón «Entrega firmada» → ventana con los dos logos → cara Notionists → empresa → campos →
// 2 archivos → enviar → recibo D5-… cuya firma se verifica APARTE con pqcrypto → el administrador ve los datos descifrados y
// baja los mismos bytes → «Continuar (Crear desde 0)» vuelve al inicio de sesión con el foco en el botón.
//   NODE_PATH=$(npm root -g) node tests/e2e/test_signed_intake_browser.js   (INTAKE_SHOTS=<carpeta> guarda capturas)
const assert = require('node:assert/strict');
const https = require('node:https');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.INTAKE_SHOTS || '';
const shot = (page, name, opts = {}) => shots ? page.screenshot({ path: path.join(shots, `intake-${name}.png`), ...opts }) : null;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'intake-e2e-'));
  const keys = JSON.parse(execFileSync('python3', ['scripts/mldsa87_access.py', 'keygen-json'], { cwd: root, encoding: 'utf8' }));
  const env = { L8_ACCESS_GATE_COOKIE_SECRET: crypto.randomBytes(32).toString('hex'), L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    HASHCOD_INTAKE_DIR: path.join(tmp, 'intake'), HASHCOD_STATE_DATABASE_URL: 'off', HASHCOD_REQUIRE_LOGIN: '1',
    HASHCOD_AUTH_SUPABASE_URL: 'https://127.0.0.1:9', HASHCOD_AUTH_SUPABASE_KEY: 'pk_test_fixture', HASHCOD_AUTH_SUPABASE_SERVICE_KEY: 'sk_test_fixture',
    HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64: keys.public_key_b64, HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64: keys.secret_key_b64,
    SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '', CF_TURNSTILE_SITE_KEY: '', CF_TURNSTILE_SECRET_KEY: '',
    RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', REDIS_URL: '', HASHCOD_PEAK_OFF: '1' };
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
  const base = app.url, host = base.replace('https://', '');
  const php = code => execFileSync('php', ['-r', code], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  // una dirección pública nueva por contexto: el límite de envíos por hora se guarda en disco entre corridas
  const publicIp = () => `198.51.${crypto.randomInt(1, 250)}.${crypto.randomInt(1, 250)}`;
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const newContext = async (width, colorScheme = 'light') => {
      const ip = publicIp();
      const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 860 }, locale: 'es-ES', colorScheme, reducedMotion: 'reduce',
        ignoreHTTPSErrors: true, acceptDownloads: true, extraHTTPHeaders: { 'X-Forwarded-For': ip } });
      await context.addInitScript(() => { try { sessionStorage.setItem('hashcodLandingDone', '1'); } catch (_) {} });
      await context.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict', secure: true },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict', secure: true }]);
      await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'free' } }) }));
      await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
      return context;
    };
    const openLogin = async (width, scheme) => {
      const context = await newContext(width, scheme);
      const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto(base + '/');
      const dialog = page.locator('#hashcodAuth'); await dialog.waitFor({ timeout: 25000 });
      return { context, page, dialog, errors };
    };

    // ——— 1. el botón, junto a sus vecinos de la fila ———
    const s1 = await openLogin(1280);
    const button = s1.dialog.locator('[data-intake="open"]');
    await button.waitFor();
    assert.equal(await button.getAttribute('aria-label'), 'Enviar archivos firmados al administrador');
    const row = s1.dialog.locator('.hau-actions');
    if (shots) await row.screenshot({ path: path.join(shots, 'intake-row.png') });
    await shot(s1.page, 'login-1280');
    console.log('row', await row.evaluate(r => [...r.children].map(c => c.className + ':' + Math.round(c.getBoundingClientRect().width) + 'x' + Math.round(c.getBoundingClientRect().height)).join(' | ')));
    assert.deepEqual(s1.errors, []);

    // ——— 2. la ventana ———
    await button.click();
    const win = s1.page.locator('[data-intake="window"]');
    await win.waitFor();
    assert.equal(await win.getAttribute('role'), 'dialog');
    assert.equal(await win.locator('img[src$="hashcod-codespace-logo.png"]').count(), 1, 'logo de la plataforma');
    assert.equal(await win.locator('img[src$="opencriptg-mark.png"]').count(), 1, 'logo de OpencriptG');
    assert.equal(await win.locator('[data-intake="face"]').count(), 2, 'las dos caras Notionists');
    assert.match(await win.locator('[data-intake="continue"]').innerText(), /Continuar[\s\S]*Crear desde 0/);
    await s1.page.waitForTimeout(300);
    await shot(s1.page, 'window-1280');
    assert.deepEqual(s1.errors, []);
    await s1.context.close();
    for (const [w, scheme] of [[390, 'light'], [1280, 'dark'], [390, 'dark']]) {
      const s = await openLogin(w, scheme);
      await s.dialog.locator('[data-intake="open"]').click();
      await s.page.locator('[data-intake="window"]').waitFor();
      await s.page.waitForTimeout(300);
      await shot(s.page, `window-${w}-${scheme}`);
      assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `cabe en ${w}`);
      if (w === 390) { await s.page.locator('[data-intake="type-empresa"]').click(); await shot(s.page, `window-${w}-${scheme}-full`, { fullPage: true }); }
      assert.deepEqual(s.errors, []);
      await s.context.close();
    }
    console.log('OK paso 2');

    // ——— 3. enviar de verdad: validación, empresa, dos archivos, recibo ———
    const pdf = crypto.randomBytes(300 * 1024), note = Buffer.from('Nota para el administrador: contrato de prueba.\n');
    const s3 = await openLogin(1280);
    await s3.dialog.locator('[data-intake="open"]').click();
    const w3 = s3.page.locator('[data-intake="window"]'); await w3.waitFor();
    await w3.locator('[data-intake="send"]').click();
    await w3.locator('[data-intake="error"]').waitFor();
    assert.ok(await w3.locator('[aria-invalid="true"]').count() >= 3, 'el formulario vacío marca los campos');
    await w3.locator('[data-intake="face"]').nth(1).check();
    await w3.locator('[data-intake="type-empresa"]').click();
    await w3.getByLabel('Razón social').fill('Acme Dominicana SRL');
    await w3.getByLabel('RNC').fill('1-01-23456-7');
    await w3.getByLabel('Nombre de quien envía').fill('María Pérez');
    await w3.getByLabel('Teléfono').fill('+1 809 555 1234');
    await w3.getByLabel('Cédula').fill('40212345678');
    assert.equal(await w3.getByLabel('Cédula').inputValue(), '402-1234567-8', 'la cédula se formatea sola');
    await w3.getByLabel(/Mensaje/).fill('Adjunto el contrato.');
    await w3.locator('[data-intake="picker"]').setInputFiles([{ name: 'Contrato.pdf', mimeType: 'application/pdf', buffer: pdf }, { name: 'nota.txt', mimeType: 'text/plain', buffer: note }]);
    assert.equal(await w3.locator('[data-intake="file"]').count(), 2);
    await shot(s3.page, 'filled-1280');
    await w3.locator('[data-intake="send"]').click();
    const receiptBox = w3.locator('[data-intake="receipt"]'); await receiptBox.waitFor({ timeout: 30000 });
    const id = (await w3.locator('[data-intake="receipt-id"]').innerText()).trim();
    assert.match(id, /^D5-[A-Z2-7]{12}$/);
    await shot(s3.page, 'receipt-1280');
    const [dl] = await Promise.all([s3.page.waitForEvent('download'), w3.locator('[data-intake="download-receipt"]').click()]);
    const receiptFile = path.join(tmp, 'recibo.json'); await dl.saveAs(receiptFile);
    const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
    assert.equal(receipt.id, id);
    assert(!JSON.stringify(receipt).includes('María') && !JSON.stringify(receipt).includes('40212345678'), 'el recibo no lleva datos personales');
    // la firma se comprueba APARTE: otro proceso, pqcrypto, solo la clave pública y el mensaje del recibo
    const ext = JSON.parse(execFileSync('python3', ['-I', '-c', [
      'import base64, json, sys', 'from pqcrypto.sign import ml_dsa_87 as m', 'r = json.load(open(sys.argv[1]))',
      'm.verify(base64.b64decode(r["publicKey"]), r["signedMessage"].encode(), base64.b64decode(r["signature"]))',
      'man = json.loads(r["signedMessage"].split("\\n", 1)[1])', 'print(json.dumps({"id": man["id"], "files": [f["sha512"] for f in man["files"]], "holder": man["holderType"]}))'].join('\n'), receiptFile], { encoding: 'utf8' }));
    assert.equal(ext.id, id); assert.equal(ext.holder, 'empresa');
    assert.deepEqual(ext.files, [crypto.createHash('sha512').update(pdf).digest('hex'), crypto.createHash('sha512').update(note).digest('hex')], 'la firma cubre las huellas de los archivos subidos');

    // ——— 4. «Continuar (Crear desde 0)» vuelve al inicio de sesión con el foco en el botón ———
    await w3.locator('[data-intake="continue"]').click();
    await w3.waitFor({ state: 'detached' });
    await s3.page.waitForFunction(() => document.activeElement?.dataset?.intake === 'open', null, { timeout: 3000 }).catch(async () => assert.fail('el foco vuelve al botón: ' + await s3.page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 160))));
    assert.equal(await s3.dialog.locator('.hau-keydrop-label').innerText(), 'Tu xu.dni', 'de vuelta en «Iniciar sesión»');
    await s3.page.keyboard.press('Enter');
    await s3.page.locator('[data-intake="window"]').waitFor();
    await s3.page.keyboard.press('Escape');
    await s3.page.locator('[data-intake="window"]').waitFor({ state: 'detached' });
    assert.deepEqual(s3.errors, []);
    await s3.context.close();
    console.log('OK paso 3-4', id);

    // ——— 5. el administrador: lista sin datos, abrir (verifica y descifra), bajar los mismos bytes ———
    const ticket = execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket("38.196.115.4");'], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
    const H = { cookie: `__Host-hashcod_admin_ticket=${ticket}`, 'x-l8-render-cf-ip': '38.196.115.4', 'sec-fetch-site': 'same-origin', host: 'hashcodcodespace.dev' };
    const port = new URL(base).port;
    const req = (route, headers, method = 'GET', body) => new Promise((ok, no) => {
      const r = https.request({ host: '127.0.0.1', port, path: route, method, headers, ca: tls.cert, servername: 'localhost' }, res => { const b = []; res.on('data', c => b.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(b) })); });
      r.on('error', no); if (body) r.write(body); r.end();
    });
    assert.equal((await req('/api/admin/intake', {})).status, 403, 'sin ser admin no hay lista');
    const list = JSON.parse((await req('/api/admin/intake', H)).body);
    assert.equal(list.items.length, 1); assert.equal(list.items[0].id, id); assert.equal(list.items[0].seen, false);
    assert(!JSON.stringify(list).includes('María'), 'la lista no lleva datos personales');
    const opened = JSON.parse((await req('/api/admin/intake/open?id=' + id, H)).body);
    assert.equal(opened.verify.ok, true, 'firma y cifrado cuadran');
    assert.equal(opened.personal.name, 'María Pérez'); assert.equal(opened.personal.company, 'Acme Dominicana SRL'); assert.equal(opened.personal.cedula, '402-1234567-8');
    assert.equal(opened.manifest.avatar, 'mujer');
    const f0 = await req(`/api/admin/intake/file?id=${id}&n=0`, H), f1 = await req(`/api/admin/intake/file?id=${id}&n=1`, H);
    assert(f0.body.equals(pdf) && f1.body.equals(note), 'el administrador baja los mismos bytes');
    assert.match(f0.headers['content-disposition'], /Contrato\.pdf/);
    console.log('OK paso 5');

    // ——— 6. el panel: Negocio › Entregas firmadas (D5) ———
    const fd = new FormData();
    fd.append('data', JSON.stringify({ holderType: 'persona', avatar: 'original', name: 'Juan Rosario', phone: '809 555 0000', cedula: '40212345678' }));
    fd.append('files[]', new Blob(['hola admin']), 'hola.txt');
    const second = await (await fetch(base + '/api/intake', { method: 'POST', body: fd, headers: { 'X-Forwarded-For': publicIp() } })).json();
    assert.equal(second.ok, true, JSON.stringify(second));
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const ctx = await browser.newContext({ viewport: { width, height }, locale: 'es-ES', reducedMotion: 'reduce', ignoreHTTPSErrors: true, acceptDownloads: true });
      const page = await ctx.newPage(); const problems = [];
      page.on('pageerror', e => problems.push(e.message));
      // /api/admin/user-stats (cabecera del panel) necesita Supabase, que esta prueba no levanta: su 503 no es de esta vista
      const foreign = u => /\/api\/admin\/user-stats/.test(u);
      page.on('console', m => { if (m.type() === 'error' && !(foreign(m.location()?.url || '') && /503/.test(m.text()))) problems.push(m.text()); });
      page.on('response', r => { if (r.status() >= 500 && !foreign(r.url())) problems.push(r.status() + ' ' + new URL(r.url()).pathname); });
      // el panel exige el ticket __Host- y el Host de producción: el documento y /api/admin/* pasan por el servidor con ellos
      await page.route('**/hashcod-admin', async route => {
        const r = await req('/hashcod-admin', H);
        await route.fulfill({ status: r.status, headers: { 'content-type': r.headers['content-type'], 'content-security-policy': r.headers['content-security-policy'] || '' }, body: r.body });
      });
      await page.route('**/api/admin/**', async route => {
        const rq = route.request(), u = new URL(rq.url()), body = rq.postData();
        const r = await req(u.pathname + u.search, { ...H, ...(body ? { 'content-type': 'application/json', origin: 'https://hashcodcodespace.dev', 'content-length': Buffer.byteLength(body) } : {}) }, rq.method(), body);
        const headers = { 'content-type': r.headers['content-type'] || 'application/json' };
        for (const h of ['content-disposition', 'content-length']) if (r.headers[h]) headers[h] = r.headers[h];
        await route.fulfill({ status: r.status, headers, body: r.body });
      });
      await page.goto(base + '/hashcod-admin#entregas-firmadas');
      const view = page.locator('[data-intake-admin="view"]'); await view.waitFor({ timeout: 20000 });
      const rows = view.locator('[data-intake-admin="row"]'); await rows.first().waitFor();
      assert.equal(await rows.count(), 2);
      assert.equal(await rows.filter({ hasText: second.receipt.id }).getByText('Nuevo').count(), 1, 'el envío sin abrir dice «Nuevo»');
      assert(!(await view.innerText()).includes('Juan Rosario'), 'la lista no muestra datos personales');
      if (width === 1440) await shot(page, 'admin-list-1440');
      await rows.filter({ hasText: id }).click();
      const detail = view.locator('[data-intake-admin="detail"]'); await detail.waitFor();
      await detail.locator('[data-intake-admin="verify"]').filter({ hasText: 'Firma válida' }).waitFor();
      const text = await detail.innerText();
      for (const v of ['Acme Dominicana SRL', '101234567', 'María Pérez', '+1 809 555 1234', '402-1234567-8', 'Adjunto el contrato.', 'Contrato.pdf', 'nota.txt']) assert(text.includes(v), `el detalle muestra ${v}`);
      // el enlace «Bajar»: Playwright cancela las descargas que pasan por route.fulfill, así que la página pide ese mismo enlace
      const link = detail.locator('[data-intake-admin="file"]').nth(1).getByRole('link', { name: /Bajar/ });
      assert.equal(await link.getAttribute('download'), 'nota.txt');
      const got = await page.evaluate(async href => { const r = await fetch(href, { credentials: 'same-origin' }); return { status: r.status, cd: r.headers.get('content-disposition'), b64: btoa(String.fromCharCode(...new Uint8Array(await r.arrayBuffer()))) }; }, await link.getAttribute('href'));
      assert.equal(got.status, 200); assert.match(got.cd, /attachment;.*nota\.txt/);
      assert(Buffer.from(got.b64, 'base64').equals(note), 'el panel baja los mismos bytes');
      await shot(page, `admin-detail-${width}`, { fullPage: width < 600 });
      if (width < 600) assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'el panel cabe en el móvil');
      if (width === 390) {   // borrar el segundo envío desde el panel
        await rows.filter({ hasText: second.receipt.id }).click();
        await detail.locator('[data-intake-admin="verify"]').filter({ hasText: 'Firma válida' }).waitFor();
        await detail.locator('[data-intake-admin="delete"]').click();
        await detail.locator('[data-intake-admin="confirm-delete"]').click();
        await rows.filter({ hasText: second.receipt.id }).waitFor({ state: 'detached' });
        assert.equal(JSON.parse((await req('/api/admin/intake', H)).body).items.length, 1, 'borrado en el servidor');
      }
      assert.deepEqual(problems, [], 'sin errores en el panel: ' + problems.join(' / '));
      await ctx.close();
    }
    console.log('OK paso 6');
  } finally {
    if (browser) await browser.close();
    app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
