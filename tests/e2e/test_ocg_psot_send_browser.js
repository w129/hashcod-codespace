'use strict';
// OpencriptG › Constancia PSOT › «Enviar», real de punta a punta y en Chromium: el servidor Go de OpencriptG (construido aquí, en modo
// web, detrás de /admin/opencriptg/ como lo pone Caddy), la plataforma (router.php por HTTPS, con su sello de tiempo RFC 3161 y su
// calendario OTS locales) y el servicio de cuentas local con una cuenta destinataria.
//  - se emite una constancia de verdad desde el formulario de la herramienta;
//  - con la constancia lista, «Enviar» propone como resultado actual SU PDF (HC-….pdf) y ya elige la cuenta a la que se asignó;
//  - «Enviar al buzón» lo deja en el buzón de esa cuenta: los bytes guardados son exactamente los del PDF de la constancia;
//  - antes de emitir, «Enviar» no propone ningún PDF.
//   node tests/e2e/test_ocg_psot_send_browser.js        (OCG_PSOT_SHOTS=<dir> guarda capturas)
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const https = require('node:https');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { proAccountService } = require('./lib/pro-accounts');
const tls = trustedTls();
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..'), ocgDir = path.join(root, 'opencriptg-web');
const shots = process.env.OCG_PSOT_SHOTS;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const step = m => { if (process.env.OCG_PSOT_DEBUG) console.log('· ' + m); };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ocg-psot-'));
  const servers = []; let ocg, browser;
  const owner = crypto.randomUUID(), ownerEmail = `psot-${owner.slice(0, 8)}@accounts.hashcod.internal`;
  try {
    // ── el servidor de OpencriptG, con un archivo de acceso inicial de prueba (como lock_test.go) ──
    const boot = `module.exports =\n  value: "${crypto.randomBytes(24).toString('base64')}"\n  derivativeValue: "ZGVyaXY="\n  exprHash: "${crypto.randomBytes(8).toString('hex')}"\n`;
    const field = k => boot.match(new RegExp(`^\\s*${k}:\\s*"([^"]*)"`, 'm'))[1];
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = execFileSync('go', ['run', path.join(root, 'tests/fixtures/ocg-argon2id/main.go'), `OCG-ACCESS/1|${field('exprHash')}|${field('value')}|${field('derivativeValue')}`, salt], { cwd: ocgDir, encoding: 'utf8' });
    step('argon2id listo');
    const bin = path.join(tmp, 'opencriptg-server');
    execFileSync('go', ['build', '-trimpath', '-ldflags', `-X main.bootSaltHex=${salt} -X main.bootHashHex=${hash}`, '-o', bin, './cmd/desktop'], { cwd: ocgDir, stdio: 'inherit' });

    // ── la plataforma: TSA y calendario OTS locales, servicio de cuentas con la cuenta destinataria, router ──
    step('binario construido');
    const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
    execFileSync('bash', ['-c', `cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`]);
    fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
    const appPort = 30000 + crypto.randomInt(5000), ocgPort = appPort + 5001;
    const env = { HASHCOD_ADDONS_OPEN: '1', TSA_DIR: tsaDir, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
      HASHCOD_TSA2_URL: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'), RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), REDIS_URL: '', HASHCOD_STATE_DATABASE_URL: '' };
    const otsState = path.join(tmp, 'ots'); fs.mkdirSync(otsState);
    const ots = await httpsPhp({ script: path.join(root, 'tests/fixtures/ots-calendar.php'), cwd: path.join(root, 'tests/fixtures'), env: { ...env, OTS_STATE: otsState }, tls }); servers.push(ots);
    const tsa = await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env, tls }); servers.push(tsa);
    const pro = await proAccountService({ tls, uids: [owner], emails: { [owner]: ownerEmail } }); servers.push(pro.server);
    Object.assign(env, pro.env, { HASHCOD_TSA_URL: tsa.url + '/', HASHCOD_OTS_CALENDARS: ots.url });
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, port: appPort,
      proxy: { '/admin/opencriptg/': { url: `http://127.0.0.1:${ocgPort}`, strip: true } } }); servers.push(app);
    const base = app.url;
    // el navegador entra por el nombre de producción (resuelto a este puerto): el candado admin exige ese Host y ese Origin
    const site = 'https://hashcodcodespace.dev';
    step('plataforma lista');
    const ws = path.join(tmp, 'ocg-ws'); fs.mkdirSync(ws);
    ocg = spawn(bin, ['-no-browser', '-port', String(ocgPort), '-workspace', ws], { env: { ...process.env, HOME: tmp, OCG_WEB_BASE: '/admin/opencriptg', OCG_WEB_ORIGIN: site, OCG_DOWNLOADS_DIR: path.join(ws, 'descargas') }, stdio: ['ignore', 'pipe', 'pipe'] });
    let ocgLog = ''; ocg.stdout.on('data', d => ocgLog += d); ocg.stderr.on('data', d => ocgLog += d);
    for (let i = 0; ; i++) { try { if ((await fetch(base + '/admin/opencriptg/')).status < 500) break; } catch {} if (i > 100) throw new Error('OpencriptG no arrancó: ' + ocgLog); await sleep(150); }

    step('OpencriptG arriba');
    // ── el administrador: su ticket desde la red del panel ──
    const ADMIN_IP = '38.196.115.4';
    const ticket = execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1, acceptDownloads: true });
    await ctx.setExtraHTTPHeaders({ 'X-L8-Render-CF-IP': ADMIN_IP });
    // todo lo de https://hashcodcodespace.dev va a la plataforma local con su Host y su Origin tal cual (como lo recibe detrás de Caddy);
    // cualquier otra petición se corta: la prueba nunca sale de este equipo
    // (Chromium no expone las Sec-Fetch-* de una petición interceptada; aquí todas son del mismo origen, así que va «same-origin»)
    await ctx.route('**/*', async route => {
      const req = route.request(), u = new URL(req.url());
      if (u.origin !== site) return route.abort();
      const body = req.postDataBuffer(), sent = await req.allHeaders();
      const res = await new Promise((ok, ko) => {
        const r = https.request({ host: '127.0.0.1', port: appPort, path: u.pathname + u.search, method: req.method(), rejectUnauthorized: false,
          headers: { 'sec-fetch-site': 'same-origin', ...sent, host: 'hashcodcodespace.dev', ...(body ? { 'content-length': String(body.length) } : {}) } }, res => {
          const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => ok({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        r.on('error', ko); if (body) r.write(body); r.end();
      });
      const headers = {};
      for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(k === 'set-cookie' ? '\n' : ', ') : String(v);
      await route.fulfill({ status: res.status, headers, body: res.body });
    });
    await ctx.addCookies([{ name: '__Host-hashcod_admin_ticket', value: ticket, url: site + '/', secure: true, httpOnly: true, sameSite: 'Strict' }]);
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));

    // entrar a OpencriptG: el archivo inicial y después el code propio (como la pantalla de acceso)
    await page.goto(site + '/admin/opencriptg/', { waitUntil: 'domcontentloaded' });
    try { await page.waitForFunction(() => typeof api === 'function'); }
    catch (e) { console.error('no carga:', page.url(), (await page.content()).slice(0, 400)); throw e; }
    step('página cargada');
    const code = 'Psot-' + crypto.randomBytes(12).toString('hex');
    const stage = await page.evaluate(async ([t, c]) => { await api('/api/lock/unlock', 'POST', { text: t }); await api('/api/lock/create', 'POST', { value: c, mode: 'downloads' }); return (await api('/api/lock/status')).stage; }, [boot, code]);
    assert.equal(stage, 'open', 'OpencriptG abierto');
    await page.goto(site + '/admin/opencriptg/?tool=psot', { waitUntil: 'domcontentloaded' });
    // la portada va siempre antes del laboratorio; al entrar, ?tool=psot abre la constancia
    await page.evaluate(() => localStorage.setItem('ocg.tour.v1', '1')); // sin el tour de bienvenida encima
    await page.getByRole('button', { name: /Log in to the software/ }).click({ timeout: 30000 });
    const dlg = page.locator('.ps-dialog');
    try { await dlg.waitFor({ timeout: 30000 }); }
    catch (e) { if (shots) await page.screenshot({ path: path.join(shots, 'psot-no-abre.png') }); throw e; }

    step('PSOT abierto');
    // antes de emitir: «Enviar» no propone un PDF
    await dlg.locator('button.ob-btn').click();
    const ob = page.locator('.ob-dialog, [role="dialog"]:has(.ob-body)').last();
    await ob.locator('.ob-body').waitFor();
    assert.equal(await ob.locator('.ob-current').count(), 0, 'sin constancia, no hay resultado actual');
    await page.keyboard.press('Escape');
    await ob.waitFor({ state: 'detached' });

    step('enviar vacío OK');
    // emitir una constancia de verdad
    await dlg.getByLabel('Correo de la cuenta').fill(ownerEmail);
    await dlg.getByLabel('Nombre o razón social').fill('Acme SRL');
    await dlg.locator('.ps-drop input[type="file"]').setInputFiles({ name: 'contrato.txt', mimeType: 'text/plain', buffer: Buffer.from('Contrato de prueba ' + crypto.randomUUID()) });
    await dlg.locator('.ps-file').first().waitFor();
    await dlg.getByLabel('Nombre del activo').fill('Contrato de servicios');
    await dlg.locator('.ps-decl input[type="checkbox"]').check();
    await dlg.getByRole('button', { name: /Emitir/ }).last().click();
    const done = dlg.locator('.ps-result');
    await done.waitFor({ timeout: 60000 });
    const number = (await done.locator('strong').first().textContent()).match(/HC-\d{4}-\d+/)[0];
    assert.match(await done.textContent(), new RegExp(`Asignada a ${ownerEmail.replace(/[.]/g, '\\.')}`));
    const pdf = await page.evaluate(async n => { const r = await fetch(`/api/constancia/file/${n}.pdf`, { credentials: 'same-origin' }); const u = new Uint8Array(await r.arrayBuffer()); let bin = ''; for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode(...u.subarray(i, i + 0x8000)); return { status: r.status, b64: btoa(bin) }; }, number);
    assert.equal(pdf.status, 200);
    const pdfBytes = Buffer.from(pdf.b64, 'base64');
    assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-');

    step('emitida');
    // «Enviar»: el PDF de la constancia como resultado actual, la cuenta ya elegida
    await dlg.locator('button.ob-btn').click();
    await ob.locator('.ob-current').waitFor();
    assert.equal(await ob.locator('.ob-current strong').textContent(), `${number}.pdf`);
    assert.equal(await ob.locator('.ob-current small').textContent(), `Constancia ${number}`);
    try { await ob.locator('.ob-row.on').waitFor({ timeout: 15000 }); }
    catch (e) {
      if (shots) await page.screenshot({ path: path.join(shots, 'psot-sin-cuenta.png') });
      console.error('cuentas:', await page.evaluate(async () => (await fetch('/api/admin/accounts', { credentials: 'same-origin' })).text()));
      throw e;
    }
    assert.match(await ob.locator('.ob-row.on').textContent(), new RegExp(ownerEmail.replace(/[.]/g, '\\.')), 'la cuenta de la constancia, ya elegida');
    if (shots) await page.screenshot({ path: path.join(shots, 'psot-enviar.png') });
    await ob.getByRole('button', { name: 'Enviar al buzón' }).click();
    await ob.locator('.ob-done-act').waitFor({ timeout: 30000 });
    if (shots) await page.screenshot({ path: path.join(shots, 'psot-enviado.png') });

    // en el buzón de la cuenta: exactamente el PDF de la constancia
    const got = JSON.parse(execFileSync('php', ['-r', `require 'inbox-lib.php'; $u = $argv[1]; $out = [];
      foreach (inboxLoad($u) as $it) { $c = inboxGetContent($u, $it); $out[] = ['name' => $it['name'], 'title' => $it['title'] ?? '', 'tool' => $it['tool'] ?? '', 'ref' => $it['ref'] ?? '', 'sha' => $c === null ? null : hash('sha256', $c), 'size' => $c === null ? 0 : strlen($c)]; }
      echo json_encode($out);`, owner], { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8' }));
    assert.equal(got.length, 1, 'un archivo en el buzón');
    assert.deepEqual(got[0], { name: `${number}.pdf`, title: `Constancia ${number}`, tool: got[0].tool, ref: number, sha: crypto.createHash('sha256').update(pdfBytes).digest('hex'), size: pdfBytes.length });
    assert.deepEqual(errors, [], 'sin errores en la página');
    console.log(`OpencriptG › PSOT › Enviar: constancia ${number} emitida, su PDF propuesto con la cuenta ya elegida y entregado idéntico al buzón OK`);
  } finally {
    if (browser) await browser.close();
    if (ocg) ocg.kill();
    for (const s of servers) { try { await s.close(); } catch {} }
    fs.rmSync(path.join(root, 'data_storage', 'inbox', owner), { recursive: true, force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
