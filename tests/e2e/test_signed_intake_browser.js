'use strict';
// Entrega firmada v2 (docs/SIGNED_INTAKE.md) de punta a punta por HTTPS real: router.php + php-cgi con los motores de verdad
// (ML-DSA-87 / Dilithium-5 en el servidor; ML-KEM-1024 + AES-256-GCM en el navegador), en Chromium (1280 y 390 px, claro y oscuro).
// Buzón cerrado → el administrador crea su llave en el panel (se descarga; el servidor solo guarda la pública) → ventana con los dos
// logos y las 8 caras → empresa → 2 archivos → el navegador cifra: lo que sale por la red no lleva nada en claro → recibo cuya firma
// se verifica APARTE con pqcrypto → Python descifra con el archivo de la llave → en el panel, una llave ajena no abre nada y la buena
// descifra datos y archivos en el navegador (mismos bytes) → «Continuar (Crear desde 0)» vuelve al inicio de sesión.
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

    // ——— utilidades del administrador ———
    const ticket = execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket("38.196.115.4");'], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
    const H = { cookie: `__Host-hashcod_admin_ticket=${ticket}`, 'x-l8-render-cf-ip': '38.196.115.4', 'sec-fetch-site': 'same-origin', host: 'hashcodcodespace.dev' };
    const port = new URL(base).port;
    const req = (route, headers, method = 'GET', body) => new Promise((ok, no) => {
      const r = https.request({ host: '127.0.0.1', port, path: route, method, headers, ca: tls.cert, servername: 'localhost' }, res => { const b = []; res.on('data', c => b.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(b) })); });
      r.on('error', no); if (body) r.write(body); r.end();
    });
    const openAdmin = async (width, height) => {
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
        if (r.headers['content-length']) headers['content-length'] = r.headers['content-length'];
        await route.fulfill({ status: r.status, headers, body: r.body });
      });
      await page.goto(base + '/hashcod-admin#entregas-firmadas');
      const view = page.locator('[data-intake-admin="view"]'); await view.waitFor({ timeout: 20000 });
      return { ctx, page, view, problems };
    };
    // ¿aparece esta aguja en algún archivo guardado por el buzón?
    const inStore = needle => { const walk = d => fs.readdirSync(d, { withFileTypes: true }).some(e => e.isDirectory() ? walk(path.join(d, e.name)) : fs.readFileSync(path.join(d, e.name)).includes(needle)); return fs.existsSync(env.HASHCOD_INTAKE_DIR) && walk(env.HASHCOD_INTAKE_DIR); };
    const py = (code, ...args) => execFileSync('python3', ['-I', '-c', code, ...args], { encoding: 'utf8' });

    // ——— 1. buzón cerrado: el botón, la ventana con sus 8 caras y el aviso ———
    const s1 = await openLogin(1280);
    const button = s1.dialog.locator('[data-intake="open"]');
    await button.waitFor();
    assert.equal(await button.getAttribute('aria-label'), 'Enviar archivos firmados al administrador');
    await button.click();
    const win1 = s1.page.locator('[data-intake="window"]');
    await win1.locator('[data-intake="closed"]').waitFor();
    assert.equal(await win1.locator('[data-intake="send"]').isDisabled(), true, 'sin llave del administrador no se puede enviar');
    assert.equal(await win1.locator('[data-intake="face"]').count(), 8, 'las ocho caras Notionists');
    await shot(s1.page, 'window-closed-1280');
    assert.deepEqual(s1.errors, []);
    await s1.context.close();
    console.log('OK paso 1 (buzón cerrado)');

    // ——— 2. el administrador crea su llave en el panel ———
    const a1 = await openAdmin(1440, 900);
    const keyCard = a1.view.locator('[data-intake-admin="key"]');
    await keyCard.waitFor();
    assert.equal(await keyCard.getAttribute('data-state'), 'none');
    await shot(a1.page, 'admin-nokey-1440');
    const [keyDl] = await Promise.all([a1.page.waitForEvent('download'), keyCard.locator('[data-intake-admin="key-create"]').click()]);
    const keyFile = path.join(tmp, 'llave.json'); await keyDl.saveAs(keyFile);
    const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
    assert.equal(key.kind, 'hashcod-intake-key'); assert.equal(key.algorithm, 'ML-KEM-1024');
    assert.equal(Buffer.from(key.publicKey, 'base64').length, 1568); assert.equal(Buffer.from(key.secretKey, 'base64').length, 3168);
    assert.equal(crypto.createHash('sha3-256').update(Buffer.from(key.publicKey, 'base64')).digest('hex'), key.fingerprint);
    await keyCard.locator('[data-intake-admin="key-fp"]').waitFor();
    assert.equal(await keyCard.getAttribute('data-state'), 'held');
    const pub = JSON.parse((await req('/api/intake', {})).body);
    assert.equal(pub.open, true); assert.equal(pub.encryption.publicKey, key.publicKey); assert.equal(pub.encryption.fingerprint, key.fingerprint);
    // la llave privada no llegó al servidor: ni entera ni un trozo
    assert(!inStore(key.secretKey.slice(100, 160)) && !inStore(Buffer.from(key.secretKey, 'base64').subarray(200, 264)), 'la llave privada no está en el servidor');
    await shot(a1.page, 'admin-key-1440');
    assert.deepEqual(a1.problems, [], 'sin errores en el panel: ' + a1.problems.join(' / '));
    await a1.ctx.close();
    console.log('OK paso 2 (llave creada en el navegador)', key.fingerprint.slice(0, 16));

    // ——— 3. la ventana, abierta, en móvil y oscuro ———
    for (const [w, scheme] of [[1280, 'light'], [390, 'light'], [1280, 'dark'], [390, 'dark']]) {
      const s = await openLogin(w, scheme);
      await s.dialog.locator('[data-intake="open"]').click();
      const win = s.page.locator('[data-intake="window"]');
      await win.locator('[data-intake="admin-key"]').waitFor();
      assert.equal(await win.locator('img[src$="hashcod-codespace-logo.png"]').count(), 1, 'logo de la plataforma');
      assert.equal(await win.locator('img[src$="opencriptg-mark.png"]').count(), 1, 'logo de OpencriptG');
      assert.equal((await win.locator('[data-intake="continue"]').innerText()).trim(), 'Volver al inicio');
      assert.ok(await win.locator('[data-intake="send"]').evaluate(button => {
        const rect = button.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return button.form && button.contains(hit);
      }), `el botón de envío está disponible sin desplazar la ventana en ${w}`);
      await s.page.waitForTimeout(300);
      await shot(s.page, `window-${w}-${scheme}`);
      assert.equal(await s.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, `cabe en ${w}`);
      if (w === 390) { await s.page.locator('[data-intake="type-empresa"]').click(); await shot(s.page, `window-${w}-${scheme}-full`, { fullPage: true }); }
      assert.deepEqual(s.errors, []);
      await s.context.close();
    }
    console.log('OK paso 3');

    // ——— 4. enviar de verdad: el navegador cifra; por la red no va nada en claro ———
    const pdf = crypto.randomBytes(300 * 1024), note = Buffer.from('Nota para el administrador: contrato de prueba.\n');
    const sha = b => crypto.createHash('sha512').update(b).digest('hex');
    const s4 = await openLogin(1280);
    let wire = null;
    s4.page.on('request', r => { if (r.url().endsWith('/api/intake') && r.method() === 'POST') wire = r.postDataBuffer(); });
    await s4.dialog.locator('[data-intake="open"]').click();
    const w4 = s4.page.locator('[data-intake="window"]'); await w4.locator('[data-intake="admin-key"]').waitFor();
    await w4.locator('[data-intake="send"]').click();
    await w4.locator('[data-intake="error"]').waitFor();
    assert.ok(await w4.locator('[aria-invalid="true"]').count() >= 3, 'el formulario vacío marca los campos');
    await w4.locator('[data-intake="face"]').nth(3).check();   // «Gafas»
    await w4.locator('[data-intake="type-empresa"]').click();
    await w4.getByLabel('Razón social').fill('Acme Dominicana SRL');
    await w4.getByLabel('RNC').fill('1-01-23456-7');
    await w4.getByLabel('Nombre de quien envía').fill('María Pérez');
    await w4.getByLabel('Teléfono').fill('+1 809 555 1234');
    await w4.getByLabel('Cédula').fill('40212345678');
    assert.equal(await w4.getByLabel('Cédula').inputValue(), '402-1234567-8', 'la cédula se formatea sola');
    await w4.getByLabel(/Mensaje/).fill('Adjunto el contrato.');
    const [chooser] = await Promise.all([s4.page.waitForEvent('filechooser'), w4.getByRole('button', { name: 'Arrastra tus archivos aquí o elige' }).click()]);
    await chooser.setFiles([{ name: 'Contrato.pdf', mimeType: 'application/pdf', buffer: pdf }, { name: 'nota.txt', mimeType: 'text/plain', buffer: note }]);
    assert.equal(await w4.locator('[data-intake="file"]').count(), 2);
    const attached = w4.getByRole('list', { name: 'Archivos para enviar' });
    assert.ok(await attached.evaluate(list => list.clientHeight >= list.scrollHeight), 'el formulario deja ver todas las filas de archivos adjuntos');
    assert.equal(await attached.getByText('2 archivos adjuntos', { exact: true }).count(), 1);
    await shot(s4.page, 'filled-1280');
    await w4.locator('[data-intake="send"]').click();
    await w4.locator('[data-intake="receipt"]').waitFor({ timeout: 30000 });
    const id = (await w4.locator('[data-intake="receipt-id"]').innerText()).trim();
    assert.match(id, /^D5-[A-Z2-7]{12}$/);
    assert.equal(await w4.locator('[data-intake="receipt-match"]').getAttribute('data-ok'), 'true', 'lo guardado es idéntico a lo cifrado');
    assert(wire && wire.length > pdf.length, 'se capturó el envío');
    for (const v of ['María', 'Pérez', 'Acme', '40212345678', '402-1234567-8', '809 555 1234', 'Adjunto el contrato', 'Contrato.pdf', 'nota.txt', 'empresa'])
      assert(!wire.includes(Buffer.from(v)), `por la red no va «${v}» en claro`);
    assert(!wire.includes(note.subarray(0, 24)) && !wire.includes(pdf.subarray(5000, 5064)), 'por la red no van los archivos en claro');
    for (const v of ['María', 'Acme Dominicana', '402-1234567-8']) assert(!inStore(Buffer.from(v)), `el servidor no guarda «${v}»`);
    assert(!inStore(note.subarray(0, 24)) && !inStore(pdf.subarray(5000, 5064)), 'el servidor no guarda los archivos en claro');
    await shot(s4.page, 'receipt-1280');
    const [dl] = await Promise.all([s4.page.waitForEvent('download'), w4.locator('[data-intake="download-receipt"]').click()]);
    const receiptFile = path.join(tmp, 'recibo.json'); await dl.saveAs(receiptFile);
    const receipt = JSON.parse(fs.readFileSync(receiptFile, 'utf8'));
    assert.equal(receipt.id, id);
    assert.deepEqual(receipt.yourFiles.files.map(f => f.sha512), [sha(pdf), sha(note)], 'la copia del remitente lleva la huella de sus originales');
    // la firma se comprueba APARTE: otro proceso, pqcrypto, solo la clave pública y el mensaje del recibo
    const ext = JSON.parse(py([
      'import base64, json, sys', 'from pqcrypto.sign import ml_dsa_87 as m', 'r = json.load(open(sys.argv[1]))',
      'm.verify(base64.b64decode(r["publicKey"]), r["signedMessage"].encode(), base64.b64decode(r["signature"]))',
      'man = json.loads(r["signedMessage"].split("\\n", 1)[1])', 'print(json.dumps({"id": man["id"], "v": man["v"], "files": [f["ctSha512"] for f in man["files"]], "to": man["encryption"]["recipientKeySha3"], "holder": man.get("holderType")}))'].join('\n'), receiptFile));
    assert.equal(ext.id, id); assert.equal(ext.v, 2); assert.equal(ext.to, key.fingerprint); assert.equal(ext.holder, null, 'el manifiesto no dice si es persona o empresa');
    assert.deepEqual(ext.files, receipt.yourFiles.files.map(f => f.ctSha512), 'la firma cubre exactamente lo que cifró el navegador');

    // ——— 5. «Continuar (Crear desde 0)» vuelve al inicio de sesión con el foco en el botón ———
    await w4.locator('[data-intake="continue"]').click();
    await w4.waitFor({ state: 'detached' });
    await s4.page.waitForFunction(() => document.activeElement?.dataset?.intake === 'open', null, { timeout: 3000 }).catch(async () => assert.fail('el foco vuelve al botón: ' + await s4.page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 160))));
    assert.equal(await s4.dialog.locator('.hau-keydrop-label').innerText(), 'Tu xu.dni', 'de vuelta en «Iniciar sesión»');
    await s4.page.keyboard.press('Enter');
    await s4.page.locator('[data-intake="window"]').waitFor();
    await s4.page.keyboard.press('Escape');
    await s4.page.locator('[data-intake="window"]').waitFor({ state: 'detached' });
    assert.deepEqual(s4.errors, []);
    await s4.context.close();
    console.log('OK paso 4-5', id);

    // ——— 6. la API del administrador entrega solo lo cifrado; Python lo abre con el archivo de la llave ———
    assert.equal((await req('/api/admin/intake', {})).status, 403, 'sin ser admin no hay lista');
    const list = JSON.parse((await req('/api/admin/intake', H)).body);
    assert.equal(list.items.length, 1); assert.equal(list.items[0].id, id); assert.equal(list.items[0].avatar, 'gafas');
    assert.equal(list.adminKey.fingerprint, key.fingerprint); assert.equal(list.serverKemKey, false, 'el servidor no tiene llave privada ML-KEM');
    const opened = JSON.parse((await req('/api/admin/intake/open?id=' + id, H)).body);
    assert.equal(opened.verify.ok, true); assert.equal(typeof opened.personal, 'string', 'abrir entrega lo cifrado');
    const f1 = await req(`/api/admin/intake/file?id=${id}&n=1`, H);
    assert.equal(f1.status, 200); assert(!f1.body.includes(note.subarray(0, 24)), 'el archivo sale cifrado');
    fs.writeFileSync(path.join(tmp, 'open.json'), JSON.stringify({ key, opened, file1: f1.body.toString('base64') }));
    const dec = JSON.parse(py([
      'import base64, json, sys', 'from pqcrypto.kem import ml_kem_1024 as kem', 'from cryptography.hazmat.primitives.ciphers.aead import AESGCM',
      'from cryptography.hazmat.primitives.kdf.hkdf import HKDF', 'from cryptography.hazmat.primitives import hashes',
      'd = json.load(open(sys.argv[1])); o = d["opened"]; m = o["manifest"]; eid = m["eid"]; u = base64.b64decode',
      'ss = kem.decaps(u(d["key"]["secretKey"]), u(o["kemCiphertext"]))',
      'k = AESGCM(HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=("hashcod-intake-v2|aes-256-gcm|" + eid).encode()).derive(ss))',
      'p = json.loads(k.decrypt(u(m["personal"]["nonce"]), u(o["personal"]), (eid + "|personal").encode()))',
      'f = k.decrypt(u(m["files"][1]["nonce"]), u(d["file1"]), (eid + "|file|1").encode())',
      'print(json.dumps({"p": p, "f": base64.b64encode(f).decode()}))'].join('\n'), path.join(tmp, 'open.json')));
    assert.equal(dec.p.name, 'María Pérez'); assert.equal(dec.p.company, 'Acme Dominicana SRL'); assert.equal(dec.p.holderType, 'empresa'); assert.equal(dec.p.cedula, '402-1234567-8');
    assert.deepEqual(dec.p.files.map(f => [f.name, f.size, f.sha512]), [['Contrato.pdf', pdf.length, sha(pdf)], ['nota.txt', note.length, sha(note)]]);
    assert(Buffer.from(dec.f, 'base64').equals(note), 'Python descifra lo que cifró el navegador');
    console.log('OK paso 6');

    // ——— 7. un segundo envío (persona) desde otra ventana ———
    const s7 = await openLogin(390);
    await s7.dialog.locator('[data-intake="open"]').click();
    const w7 = s7.page.locator('[data-intake="window"]'); await w7.locator('[data-intake="admin-key"]').waitFor();
    await w7.getByLabel('Nombre completo').fill('Juan Rosario');
    await w7.getByLabel('Teléfono').fill('809 555 0000');
    await w7.getByLabel('Cédula').fill('40212345678');
    await w7.locator('[data-intake="picker"]').setInputFiles([{ name: 'hola.txt', mimeType: 'text/plain', buffer: Buffer.from('hola admin') }]);
    await w7.locator('[data-intake="send"]').click();
    await w7.locator('[data-intake="receipt"]').waitFor({ timeout: 30000 });
    const id2 = (await w7.locator('[data-intake="receipt-id"]').innerText()).trim();
    await shot(s7.page, 'receipt-390', { fullPage: true });
    assert.deepEqual(s7.errors, []);
    await s7.context.close();

    // ——— 8. el panel: sin llave no se lee; una llave ajena no abre; la buena descifra y baja los mismos bytes ———
    const otherKey = path.join(tmp, 'otra.json');
    fs.writeFileSync(otherKey, py(['import base64, hashlib, json', 'from pqcrypto.kem import ml_kem_1024 as kem', 'pk, sk = kem.keygen(); b = lambda x: base64.b64encode(x).decode()',
      'print(json.dumps({"kind": "hashcod-intake-key", "v": 1, "algorithm": "ML-KEM-1024", "publicKey": b(pk), "secretKey": b(sk), "fingerprint": hashlib.sha3_256(pk).hexdigest(), "createdAt": "2026-12-05T00:00:00Z"}))'].join('\n')));
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const { ctx, page, view, problems } = await openAdmin(width, height);
      const rows = view.locator('[data-intake-admin="row"]'); await rows.first().waitFor();
      assert.equal(await rows.count(), 2);
      assert.equal(await rows.filter({ hasText: id2 }).getByText('Nuevo').count(), 1, 'el envío sin abrir dice «Nuevo»');
      assert.equal(await view.locator('[data-intake-admin="key"]').getAttribute('data-state'), 'locked', 'la llave no queda guardada entre visitas');
      await rows.filter({ hasText: id }).click();
      const detail = view.locator('[data-intake-admin="detail"]'); await detail.waitFor();
      await detail.locator('[data-intake-admin="verify"]').filter({ hasText: 'Firma válida' }).waitFor();
      await detail.locator('[data-intake-admin="locked"]').waitFor();
      const comparator = detail.locator('[data-intake-admin="compare"]');
      await comparator.getByText('Carga la llave de esta entrega para comparar un archivo.').waitFor();
      assert.equal(await comparator.locator('[data-intake-admin="compare-pick"]').count(), 0);
      assert(!(await view.innerText()).includes('María'), 'sin llave no se ve nada personal');
      if (width === 1440) {
        await shot(page, 'admin-locked-1440');
        await view.locator('[data-intake-admin="key-picker"]').setInputFiles(otherKey);
        await view.locator('[data-intake-admin="key"][data-state="mismatch"]').waitFor();
        await detail.getByText('Este envío se cifró para otra llave').waitFor();
        assert(!(await view.innerText()).includes('María'), 'una llave ajena no abre nada');
        await shot(page, 'admin-mismatch-1440');
      }
      await view.locator('[data-intake-admin="key-picker"]').setInputFiles(keyFile);
      await view.locator('[data-intake-admin="key"][data-state="held"]').waitFor();
      await detail.locator('[data-intake-admin="personal"]').waitFor();
      const text = await detail.innerText();
      for (const v of ['Acme Dominicana SRL', '101234567', 'María Pérez', '+1 809 555 1234', '402-1234567-8', 'Adjunto el contrato.', 'Contrato.pdf', 'nota.txt']) assert(text.includes(v), `el detalle muestra ${v}`);
      assert.equal(await rows.filter({ hasText: 'Acme Dominicana SRL' }).count(), 1, 'la fila toma el nombre ya descifrado');
      const reference = comparator.locator('[data-intake-admin="compare-reference"]');
      const picker = comparator.locator('[data-intake-admin="compare-picker"]');
      const comparison = comparator.locator('[data-intake-admin="compare-result"]');
      await reference.selectOption('1');
      const [compareChooser] = await Promise.all([page.waitForEvent('filechooser'), comparator.locator('[data-intake-admin="compare-pick"]').click()]);
      const [request] = await Promise.all([
        page.waitForRequest(r => new URL(r.url()).pathname === '/api/admin/intake/file'),
        compareChooser.setFiles({ name: 'copia-renombrada.txt', mimeType: 'text/plain', buffer: note }),
      ]);
      assert.equal(request.method(), 'GET');
      assert.equal(request.postData(), null, 'la copia elegida no sale del navegador');
      await comparison.locator('strong').filter({ hasText: 'Coincide con el original' }).waitFor();
      const edited = Buffer.from(note); edited[0] ^= 1;
      await picker.setInputFiles({ name: 'nota.txt', mimeType: 'text/plain', buffer: edited });
      await comparison.locator('strong').filter({ hasText: 'El contenido es diferente' }).waitFor();
      await reference.selectOption('0');
      assert.equal(await comparison.count(), 0, 'cambiar el archivo de referencia limpia la comparación');
      const files = detail.locator('[data-intake-admin="file"]');
      for (const [n, name, bytes] of [[1, 'nota.txt', note], ...(width === 1440 ? [[0, 'Contrato.pdf', pdf]] : [])]) {
        const [got] = await Promise.all([page.waitForEvent('download'), files.nth(n).locator('[data-intake-admin="file-get"]').click()]);
        assert.equal(got.suggestedFilename(), name);
        const out = path.join(tmp, `bajado-${width}-${n}`); await got.saveAs(out);
        assert(fs.readFileSync(out).equals(bytes), `el panel descifra ${name} con los mismos bytes`);
      }
      await shot(page, `admin-detail-${width}`, { fullPage: width < 600 });
      if (width < 600) assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'el panel cabe en el móvil');
      if (width === 390) {   // borrar el segundo envío desde el panel
        await rows.filter({ hasText: id2 }).click();
        await detail.locator('[data-intake-admin="personal"]').waitFor();
        assert((await detail.innerText()).includes('Juan Rosario'));
        await detail.locator('[data-intake-admin="delete"]').click();
        await detail.locator('[data-intake-admin="confirm-delete"]').click();
        await rows.filter({ hasText: 'Juan Rosario' }).waitFor({ state: 'detached' });
        assert.equal(JSON.parse((await req('/api/admin/intake', H)).body).items.length, 1, 'borrado en el servidor');
      }
      assert.deepEqual(problems, [], 'sin errores en el panel: ' + problems.join(' / '));
      await ctx.close();
    }
    console.log('OK paso 8');
  } finally {
    if (browser) await browser.close();
    app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
