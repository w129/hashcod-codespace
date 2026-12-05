'use strict';
// «Constancia PSOT» en la barra de Markdown del MCSI (docs/CODE_EDITOR.md), real de punta a punta: router.php por HTTPS (php-cgi, con
// su CSP), una TSA RFC 3161 local y Chromium. Comprueba:
//   · el botón (M↓ + PSOT) está justo a la derecha de «Exportar como skill (ZIP)», con su nombre accesible;
//   · sin sesión de administrador la ventana lo explica y no muestra el formulario (el servidor tampoco deja emitir);
//   · con la sesión real del administrador (ticket de la red autorizada): los pasos de OpencriptG › PSOT, el documento abierto como
//     activo (su SHA-512, calculado en el navegador), códigos QR, texto y Code 128 con vista previa, errores de campos, y la emisión
//     por /api/constancia/seal: número, PDF de 3 páginas con «Códigos del certificado», credencial firmada con la huella del documento
//     y los códigos tal cual, y la constancia en «Emitidas»;
//   · ni errores de página ni de CSP, ni peticiones fuera de la plataforma.
//   node tests/e2e/test_code_editor_psot_browser.js   (antes: npm run build en first-screen-branched-menu-build)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-psot-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
execFileSync('bash', ['-c', `cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`], { stdio: 'pipe' });
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const tsaPort = 31000 + Math.floor(Math.random() * 4000), appPort = 36000 + Math.floor(Math.random() * 4000);
const env = { ...process.env, TSA_DIR: tsaDir, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
  HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'), HASHCOD_TSA_URL: `https://127.0.0.1:${tsaPort}/`, HASHCOD_TSA2_URL: 'off', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'),
  RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1',
  HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
const ADMIN_IP = '38.196.115.4';

(async () => {
  const servers = [];
  let browser;
  try {
    assert.ok(fs.existsSync(path.join(root, 'components/skills-editor.bundle.js')), 'falta el bundle: npm run build en first-screen-branched-menu-build');
    servers.push(await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env, tls, port: tsaPort }),
      await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, port: appPort }));
    const base = `https://127.0.0.1:${appPort}`, host = `127.0.0.1:${appPort}`;
    const php = code => execFileSync('php', ['-r', code], { cwd: root, encoding: 'utf8', env }).trim();
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
    const ticket = php(`require "admin-device.php"; echo adminIssueTicket("${ADMIN_IP}");`);
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});

    // Una página del MCSI con la cuenta iniciada; admin=true añade el ticket del administrador desde su red (como en el panel).
    const open = async (admin, width = 1440) => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true, viewport: { width, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
      await ctx.addCookies(Object.entries({
        hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
        hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-PSOT-2026', exp, ca: 0, ep: 0 }),
        hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
      }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
      const page = await ctx.newPage(), problems = { errors: [], csp: [], external: [] };
      page.on('pageerror', e => problems.errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) problems.csp.push(m.text()); });
      page.on('request', r => { if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) problems.external.push(r.url()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
      // la lista de cuentas del panel insiste en el nombre del host de producción: aquí se simula; la constancia usa la credencial real
      await page.route('**/api/admin/accounts', r => r.fulfill({ json: admin ? { ok: true, accounts: [{ email: 'cliente@acme.example' }, { email: 'otra@example.com' }] } : { ok: false } }));
      if (admin) await page.route(u => u.href.startsWith(base + '/api/constancia/'), async route => {
        const headers = { ...route.request().headers(), 'x-l8-render-cf-ip': ADMIN_IP };
        headers.cookie = [headers.cookie, `__Host-hashcod_admin_ticket=${ticket}`].filter(Boolean).join('; ');
        return route.fulfill({ response: await route.fetch({ headers }) });
      });
      await page.goto(base + '/skills-editor', { waitUntil: 'domcontentloaded' });
      const card = page.locator('section.hce');
      await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
      await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
      const name = card.locator('.hce-name-input'); await name.fill('instalar.md'); await name.press('Enter');
      await card.locator('.hce-mdbar').waitFor();
      return { ctx, page, card, problems };
    };
    const DOC = '---\nName: Instalación de la Herramienta\ndescription: Instala la herramienta de Hashcod paso a paso.\n---\n\n# Instalación\n\n1. Abre la **terminal**: ñandú ✓\n';

    // 1) Sin sesión de administrador: el botón está, la ventana explica y no hay formulario.
    {
      const { ctx, page, card, problems } = await open(false);
      const btn = card.locator('.hce-md-btn[data-md="psot"]');
      assert.equal(await btn.getAttribute('aria-label'), 'Emitir constancia PSOT');
      assert.equal(await card.locator('.hce-md-btn[data-md="export-skill"] + .hce-md-btn').getAttribute('data-md'), 'psot', 'justo a la derecha del ZIP');
      assert.equal(await btn.locator('svg path').count(), 1, 'icono vectorial de un solo trazado');
      if (shots) { // el icono junto a sus vecinos, como se ve en la barra
        await btn.scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
        const a = await card.locator('.hce-md-btn[data-md="export-json"]').boundingBox(), b = await card.locator('.hce-md-btn[data-md="repo-card"]').boundingBox();
        await page.screenshot({ path: path.join(shots, 'psot-bar.png'), clip: { x: a.x - 6, y: a.y - 6, width: b.x + b.width - a.x + 12, height: a.height + 12 } });
      }
      await btn.click();
      const win = page.locator('[data-psot="window"]');
      await win.locator('[data-psot="denied"]').waitFor({ timeout: 15000 });
      assert.match(await win.locator('[data-psot="status"]').textContent(), /Sin sesión de administrador/);
      assert.equal(await win.locator('[data-psot="issue"]').count(), 0, 'sin formulario ni botón de emitir');
      if (shots) await win.screenshot({ path: path.join(shots, 'psot-denied.png') });
      await page.keyboard.press('Escape');
      await win.waitFor({ state: 'detached' });
      await page.waitForTimeout(100);
      assert.equal(await btn.evaluate(b => b === document.activeElement || b.getRootNode().activeElement === b), true, 'Esc devuelve el foco al botón');
      assert.deepEqual(problems, { errors: [], csp: [], external: [] });
      await ctx.close();
    }

    // 2) Con la sesión del administrador: emitir de verdad.
    {
      const { ctx, page, card, problems } = await open(true);
      await card.locator('.cm-content').focus();
      await page.keyboard.insertText(DOC);
      const digest = crypto.createHash('sha512').update(Buffer.from(DOC, 'utf8')).digest('hex');
      await card.locator('.hce-md-btn[data-md="psot"]').click();
      const win = page.locator('[data-psot="window"]');
      await win.locator('[data-psot="status"]', { hasText: 'Administrador' }).waitFor({ timeout: 20000 });
      const field = label => win.locator('.hps-field', { has: page.locator(`span:text-is("${label}")`) }).locator('input, select, textarea').first();
      assert.equal(await field('Nombre del activo').inputValue(), 'Instalación de la Herramienta', 'el nombre sale de la cabecera');
      assert.equal(await field('Descripción').inputValue(), 'Instala la herramienta de Hashcod paso a paso.');
      assert.equal(await field('Tipo de activo').inputValue(), 'skill');
      assert.equal(await win.locator('.hps-asset code').getAttribute('title'), digest, 'SHA-512 del documento, calculado en el navegador');
      assert.equal(await page.evaluate(() => document.activeElement?.closest('.hps-field')?.textContent?.startsWith('Correo de la cuenta')), true, 'el foco empieza en la cuenta');

      // campos obligatorios: se marcan y no se envía nada
      let seals = 0; page.on('request', r => { if (r.url().endsWith('/api/constancia/seal')) seals++; });
      await win.locator('[data-psot="issue"]').click();
      await win.locator('.hps-foot-err', { hasText: 'Revisa los campos marcados' }).waitFor();
      const flagged = await win.locator('.hps-field em, .hps-ferr').allTextContents();
      assert.ok(flagged.some(t => t.includes('cuenta destinataria')) && flagged.some(t => t.includes('razón social')) && flagged.some(t => t.includes('declaración')), JSON.stringify(flagged));
      assert.equal(seals, 0, 'nada llega al servidor con campos vacíos');

      await field('Correo de la cuenta').fill('cliente@acme.example');
      await field('Nombre o razón social').fill('Acme SRL');
      await field('Versión').fill('2.0.1');
      // códigos: QR, texto y Code 128; uno inválido se marca, se corrige, y el orden se cambia con «Subir»
      await win.locator('[data-psot-add="qr"]').click();
      await win.locator('[data-psot-code="qr"] textarea').fill('https://hashcodcodespace.dev/skills/instalar');
      await win.locator('[data-psot-code="qr"] input').fill('Repositorio');
      await win.locator('[data-psot-add="barcode"]').click();
      await win.locator('[data-psot-code="barcode"] input.hps-mono').fill('LOTE-ñ');
      await win.locator('[data-psot-code="barcode"] em', { hasText: 'Code 128' }).waitFor();
      await win.locator('[data-psot-code="barcode"] input.hps-mono').fill('OCG-2026-000123');
      // «Del catálogo»: el Catálogo de OpencriptG llega en un trozo aparte solo al abrirlo; buscar, generar con su motor, y el valor,
      // la etiqueta y la procedencia quedan en el código
      const bar = win.locator('[data-psot-code="barcode"]');
      assert.equal(await page.evaluate(() => Array.isArray(window.OCG_CATALOG)), false, 'el catálogo no se descarga con el editor');
      await bar.locator('[data-psot="from-catalog"]').click();
      const picker = bar.locator('[data-psot="catalog"]');
      await picker.locator('.hps-pick-row').first().waitFor();
      assert.equal(await page.evaluate(() => window.OCG_CATALOG.length), 18);
      assert.match(await picker.locator('.hps-pick-search small').textContent(), /^10[.,\s\u00a0\u202f]?100 tipos · 18 categorías$/);
      assert.equal(await picker.locator('.hps-pick-row').count(), 12);
      await picker.locator('input').fill('zzz-no-existe');
      await picker.getByText('Sin resultados para «zzz-no-existe»').waitFor();
      await picker.locator('input').press('Escape');
      await picker.waitFor({ state: 'detached' });
      assert.equal(await win.isVisible(), true, 'Escape cierra solo el catálogo');
      assert.equal(await bar.locator('input.hps-mono').inputValue(), 'OCG-2026-000123', 'cerrar sin elegir no toca el valor');
      await bar.locator('[data-psot="from-catalog"]').click();
      await picker.locator('input').fill('uuid v4');
      if (shots) await win.screenshot({ path: path.join(shots, 'psot-catalog.png') });
      await picker.locator('.hps-pick-row', { has: page.locator('strong', { hasText: /^UUID v4$/ }) }).click();
      await picker.waitFor({ state: 'detached' });
      const uuid = await bar.locator('input.hps-mono').inputValue();
      assert.match(uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, `UUID v4 generado: ${uuid}`);
      assert.equal(await bar.locator('input:not(.hps-mono)').inputValue(), 'UUID v4', 'la etiqueta vacía toma el nombre del tipo');
      assert.equal((await bar.locator('[data-psot="source"]').textContent()).trim(), 'Catálogo OpencriptG · UUID v4 · RFC 4122');
      assert.equal(await page.evaluate(() => document.activeElement?.closest?.('[data-psot-code]')?.dataset.psotCode ?? document.querySelector('.hps')?.getRootNode().activeElement?.closest('[data-psot-code]')?.dataset.psotCode), 'barcode', 'el foco vuelve al valor');
      await win.locator('[data-psot-add="text"]').click();
      await win.locator('[data-psot-code="text"] textarea').fill(`sha512: ${digest.slice(0, 32)}\nversión: 2.0.1`);
      await win.locator('[data-psot-code="text"] button[aria-label="Subir el código 3"]').click();
      assert.deepEqual(await win.locator('.hps-code').evaluateAll(els => els.map(e => e.dataset.psotCode)), ['qr', 'text', 'barcode']);
      // vista previa: QR dibujado, Code 128 con sus barras, el texto tal cual
      await win.locator('.hps-sheet .hps-art-qr svg path').waitFor();
      assert.ok(await win.locator('.hps-sheet .hps-art-bar rect').count() > 20, 'barras del Code 128');
      assert.match(await win.locator('.hps-sheet .hps-art-text').textContent(), /^sha512: /);
      assert.match(await win.locator('.hps-sheet .hps-sheet-src').first().textContent(), /Catálogo OpencriptG · UUID v4/, 'la vista previa muestra la procedencia');
      await win.locator('.hps-decl input').check();
      const sheet = await win.locator('.hps-sheet').boundingBox(), view = await win.boundingBox();
      assert.ok(sheet.y >= view.y && sheet.y < view.y + 200, `la vista previa sigue a la vista al bajar por el formulario: ${JSON.stringify(sheet)}`);
      assert.equal(await win.locator('.hps-foot-err').count(), 0, 'el aviso del pie se va al corregir');
      if (shots) await win.screenshot({ path: path.join(shots, 'psot-form.png') });

      let body = null; page.on('request', r => { if (r.url().endsWith('/api/constancia/seal')) body = r.postDataJSON(); });
      await win.locator('[data-psot="issue"]').click();
      const result = win.locator('[data-psot="result"]');
      await result.waitFor({ timeout: 120000 }).catch(async e => { console.error(await win.locator('.hps-foot').textContent().catch(() => '')); throw e; });
      const number = (await result.locator('strong').first().textContent()).match(/HC-\d{4}-\d{6}/)[0];
      assert.equal(body.digest, digest);
      assert.equal('laboratory' in body, false, 'sin bloque del laboratorio: no sale de OpencriptG');
      assert.deepEqual(body.codes.map(c => c.kind), ['qr', 'text', 'barcode']);
      assert.deepEqual(body.codes[2], { kind: 'barcode', label: 'UUID v4', value: uuid, source: { origin: 'catalogo', type: 'UUID v4', std: 'RFC 4122' } });
      assert.deepEqual(body.codes[0].source, { origin: 'manual' });
      assert.match(await result.textContent(), /Asignada a cliente@acme\.example .* 3 códigos en la página 3/);
      await page.locator('.hce-toast', { hasText: `Constancia ${number} emitida` }).waitFor();
      if (shots) await win.screenshot({ path: path.join(shots, 'psot-result.png') });

      // el PDF real: 3 páginas, la tercera con los códigos
      const pdf = await page.evaluate(async n => { const r = await fetch(`/api/constancia/file/${n}.pdf`, { credentials: 'same-origin' }); const blob = await r.blob(); const url = await new Promise(ok => { const f = new FileReader(); f.onload = () => ok(f.result); f.readAsDataURL(blob); }); return { status: r.status, b64: String(url).split(',')[1] }; }, number);
      assert.equal(pdf.status, 200);
      const pdfFile = path.join(tmp, `${number}.pdf`); fs.writeFileSync(pdfFile, Buffer.from(pdf.b64, 'base64'));
      const info = JSON.parse(execFileSync('python3', ['-I', '-c', 'import sys,json,pypdf; r=pypdf.PdfReader(sys.argv[1]); print(json.dumps({"pages": len(r.pages), "p3": r.pages[2].extract_text() if len(r.pages) > 2 else ""}))', pdfFile], { encoding: 'utf8' }));
      assert.equal(info.pages, 3, 'PDF de 3 páginas');
      assert.match(info.p3, /Códigos del certificado/);
      assert.match(info.p3, /Repositorio/);
      assert.match(info.p3, /UUID v4/, 'el código del catálogo sale en la página 3 con su etiqueta');

      // la credencial firmada: la huella del documento y los códigos tal cual
      const cred = await page.evaluate(async n => (await fetch(`/api/constancia/public/${n}.jsonld`)).json(), number);
      const subject = cred.credentialSubject;
      assert.equal(JSON.stringify(subject).includes(digest), true, 'la credencial lleva el SHA-512 del documento');
      assert.deepEqual(subject.codes.map(c => [c.kind, c.label ?? '', c.value, c.source?.origin]), [
        ['qr', 'Repositorio', 'https://hashcodcodespace.dev/skills/instalar', 'manual'],
        ['text', '', `sha512: ${digest.slice(0, 32)}\nversión: 2.0.1`, 'manual'],
        ['barcode', 'UUID v4', uuid, 'catalogo']]);
      assert.deepEqual(subject.codes[2].source, { origin: 'catalogo', type: 'UUID v4', std: 'RFC 4122' }, 'la procedencia queda firmada');
      assert.equal(subject.laboratory, undefined);
      const pub = await page.evaluate(async n => (await fetch(`/api/constancia/public/${n}`)).json(), number);
      assert.equal(pub.ok, true); assert.equal(pub.verify?.ok, true, 'la firma verifica');

      // «Emitidas» la lista
      await win.getByRole('tab', { name: 'Emitidas' }).click();
      await win.locator('.hps-issued li', { hasText: number }).waitFor();
      assert.match(await win.locator('.hps-issued li', { hasText: number }).textContent(), /Instalación de la Herramienta · Acme SRL → cliente@acme\.example/);
      await page.keyboard.press('Escape');
      await win.waitFor({ state: 'detached' });
      assert.deepEqual(problems, { errors: [], csp: [], external: [] });
      await ctx.close();
    }

    // 3) Pantalla pequeña y modo oscuro: una columna, sin desbordar.
    {
      const { ctx, page, card, problems } = await open(true, 390);
      await card.locator('.cm-content').focus(); await page.keyboard.insertText(DOC);
      await page.evaluate(() => document.querySelector('section.hce')?.scrollIntoView());
      const btn = card.locator('.hce-md-btn[data-md="psot"]');
      await btn.scrollIntoViewIfNeeded(); await btn.click();
      const win = page.locator('[data-psot="window"]');
      await win.locator('[data-psot="status"]', { hasText: 'Administrador' }).waitFor({ timeout: 20000 });
      const box = await win.boundingBox();
      assert.ok(box.width <= 390 && box.x >= 0, `cabe en 390 px: ${JSON.stringify(box)}`);
      assert.equal(await win.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true, 'sin desbordar a lo ancho');
      await win.locator('.hps-field', { has: page.locator('span:text-is("Correo de la cuenta")') }).locator('input').focus();
      assert.equal(await win.locator('.hps-main').evaluate(el => el.scrollLeft === 0 && getComputedStyle(el).overflowX === "clip"), true, 'el formulario no se sale por la derecha');
      const email = await win.locator('.hps-field', { has: page.locator('span:text-is("Correo de la cuenta")') }).locator('input').boundingBox();
      assert.ok(email.x >= 8 && email.x + email.width <= 390 - 8, `el campo deja margen a los lados: ${JSON.stringify(email)}`);
      if (shots) await win.screenshot({ path: path.join(shots, 'psot-mobile.png') });
      assert.deepEqual(problems, { errors: [], csp: [], external: [] });
      await ctx.close();
    }
    console.log('ok: constancia PSOT desde el MCSI (denegada sin admin; emitida con admin: PDF de 3 páginas, credencial con huella y códigos)');
  } finally { await browser?.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
