'use strict';
// Constancias in Chromium against the real PHP router:
//  1. Admin dashboard (Negocio > Constancias): no signature; destination account, local hashing, sealing, PDF preview, list, reassign, revoke.
//  2. Platform account: free "Mis constancias" with only its approved constancias (preview + downloads); nothing to fabricate.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();   // HTTPS only, also in tests (php-cgi behind a local HTTPS server)
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-ui-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
const sh = cmd => execFileSync('bash', ['-c', cmd], { stdio: 'pipe' });
sh(`cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`);
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const tsaPort = 31000 + Math.floor(Math.random() * 4000), appPort = 36000 + Math.floor(Math.random() * 4000);
const env = { ...process.env, HASHCOD_ADDONS_OPEN: '1', TSA_DIR: tsaDir, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
  HASHCOD_TSA_URL: `https://127.0.0.1:${tsaPort}/`, HASHCOD_TSA2_URL: 'off', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'), RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
  APP_ENV: 'test', HASHCOD_WEBHOOK_ALLOW_TEST_LOOPBACK: '1', HASHCOD_OTS_CALENDARS: 'off', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
const servers = [];
const target = `https://127.0.0.1:${appPort}/`;
const sealCookie = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();

const ADMIN_IP = '38.196.115.4';
const adminTicket = execFileSync('php', ['-r', 'require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP], { cwd: root, env, encoding: 'utf8' }).trim();
const shots = process.env.SEAL_SHOT_DIR || os.tmpdir();
const retry = async (attempt, done) => { for (let i = 0; i < 4 && !(await done()); i++) { if (i) await new Promise(r => setTimeout(r, 6000)); await attempt(); } };

(async () => {
  servers.push(await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env, tls, port: tsaPort }),
    await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, port: appPort }));
  const browser = await chromium.launch({ headless: true });
  // every page trusts the throwaway test certificate
  const newContext = browser.newContext.bind(browser), newPage = browser.newPage.bind(browser);
  browser.newContext = (o = {}) => newContext({ ignoreHTTPSErrors: true, ...o }); browser.newPage = (o = {}) => newPage({ ignoreHTTPSErrors: true, ...o });
  try {
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await new Promise(r => setTimeout(r, 150)); }

    // ---------- 1. admin dashboard: sealing and fabrication, destined to an account
    const admin = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    // The admin ticket is a __Host- cookie from the admin network: added to every request of this page (http test server).
    await admin.route(u => u.href.startsWith(target), async route => {
      const url = route.request().url();
      if (url === target + 'admin-test') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es"><head><meta charset="utf-8"><link rel="stylesheet" href="/components/admin-dashboard.bundle.css"></head><body><div id="hashcodAdminRoot"></div><script src="/components/admin-dashboard.bundle.js"></script></body></html>' });
      if (url.includes('/api/admin/accounts')) return route.fulfill({ json: { ok: true, accounts: [{ email: 'cliente@acme.example' }, { email: 'otra@example.com' }] } });
      // The dashboard's own /api/admin/* routes insist on the production host name; the constancia routes below use the real admin credential.
      if (url.includes('/api/admin/')) return route.fulfill({ json: { ok: true } });
      const headers = { ...route.request().headers(), 'x-l8-render-cf-ip': ADMIN_IP };
      headers.cookie = [headers.cookie, `__Host-hashcod_admin_ticket=${adminTicket}`].filter(Boolean).join('; ');
      return route.fulfill({ response: await route.fetch({ headers }) });   // continue() would not replace the Cookie header
    });
    await admin.goto(target + 'admin-test#constancias');
    admin.on('pageerror', e => console.error('admin page error:', e.message));
    await admin.waitForSelector('#d5SealTool form.hst-body', { timeout: 30000 }).catch(async e => { console.error((await admin.locator('body').innerText()).slice(0, 800)); throw e; });
    assert.equal(await admin.locator('.hst-signature, .hst-gate').count(), 0, 'no signature screen: the admin goes straight to sealing');
    assert.equal(await admin.locator('.htk-backdrop').count(), 0, 'inline in the dashboard, not a modal');
    // required fields (destination account included)
    await admin.click('button[type=submit]');
    await admin.waitForTimeout(300); const flagged = await admin.locator('.hst-body em').allTextContents();
    assert(flagged.some(t => t.includes('cuenta destinataria')) && flagged.length >= 5, 'missing required fields are flagged: ' + JSON.stringify(flagged));
    await admin.locator('.hst-field:has-text("Correo de la cuenta") input').fill('cliente@acme.example');
    await admin.fill('input[maxlength="200"] >> nth=0', 'Acme SRL');
    await admin.fill('input[maxlength="20"]', '1-31-12345-6');
    await admin.locator('.hst-field:has-text("Nombre del activo") input').fill('Modelo X');
    await admin.locator('.hst-field:has-text("Versión") input').fill('1.0.0');
    await admin.setInputFiles('.hst-drop input', [{ name: 'a.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('aaa') }, { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('contenido visible del activo') }]);
    await admin.waitForSelector('.hst-root:has-text("Raíz Merkle")');
    const shown = await admin.locator('.hst-root code').textContent();
    await admin.click('.hst-check [data-slot=checkbox]');
    // AI provenance appears only when AI was used; the prompt is hashed in the browser and only its SHA-512 is sent
    assert.equal(await admin.locator('.hst-ai').count(), 0, 'no AI provenance fields while "Ninguno" is selected');
    await admin.locator('.hst-field:has-text("Uso de IA") select').selectOption('generated');
    await admin.locator('.hst-ai .hst-field:has-text("Modelo o herramienta") input').fill('Generador de prueba 2');
    await admin.locator('.hst-ai .hst-field:has-text("Aporte humano") input').fill('Selección y edición');
    const PROMPT = 'Un faro al atardecer,\nestilo acuarela';
    let sealBody = null;
    admin.on('request', req => { if (req.url().endsWith('/api/constancia/seal')) sealBody = req.postData(); });
    await admin.locator('.hst-ai > .hst-field textarea').fill(PROMPT);
    // batch: provenance for one file of the lot (the other stays without its own)
    await admin.click('.hst-ai__files summary');
    await admin.fill('[aria-label="Modelo o herramienta de nota.txt"]', 'Redactor IA');
    await admin.fill('[aria-label="Prompt de nota.txt"]', 'Escribe una nota corta');
    await admin.waitForSelector('.hst-ai__files summary:has-text("1 de 2 con datos")');
    await admin.waitForSelector(`.hst-ai small:has-text("${crypto.createHash('sha512').update(PROMPT).digest('hex').slice(0, 32)}")`);
    await admin.screenshot({ path: path.join(shots, 'seal-admin-form.png'), fullPage: true });
    await admin.click('button[type=submit]');
    await admin.waitForSelector('.hst-result', { timeout: 60000 });
    const notice = await admin.locator('.htk-notice').innerText();
    const number = await admin.locator('.htk-notice b').first().textContent();
    assert(/^HC-\d{4}-000001$/.test(number) && notice.includes('cliente@acme.example'), 'issued and destined to the account: ' + notice);
    assert.equal(await admin.locator('.hst-result dd.hst-mono').first().textContent(), shown, 'the server root equals the one computed in the browser');
    await admin.waitForSelector('.hst-sheet canvas', { timeout: 30000 });
    assert(sealBody && !sealBody.includes('nota corta') && sealBody.includes(crypto.createHash('sha512').update('Escribe una nota corta').digest('hex')), 'per-file prompts also leave the browser only as fingerprints');
    assert(sealBody && !sealBody.includes('faro al atardecer') && sealBody.includes(crypto.createHash('sha512').update(PROMPT).digest('hex')), 'only the prompt fingerprint leaves the browser');
    // public verification page: the signed provenance and the in-browser prompt check
    const aiPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await aiPage.goto(`${target}verify/${number}`);
    assert((await aiPage.locator('#cv-ai').innerText()).includes('Generador de prueba 2'), 'verify page shows the declared model');
    await aiPage.fill('#cv-prompt-text', 'otro prompt');
    await aiPage.waitForSelector('#cv-prompt-result.bad');
    await aiPage.fill('#cv-prompt-text', PROMPT);
    await aiPage.waitForSelector('#cv-prompt-result.ok');
    assert.equal(await aiPage.locator('.cv-ai-file').count(), 1, 'one file of the batch carries its own provenance');
    await aiPage.fill('#cv-prompt-text', 'Escribe una nota corta');
    await aiPage.waitForSelector('#cv-prompt-result.ok:has-text("nota.txt")');
    await aiPage.setInputFiles('#cv-file', { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('contenido visible del activo') });
    await aiPage.waitForSelector('.cv-ai-file.match[data-path="nota.txt"]');
    // portable provenance download and the offline verification steps
    const [download] = await Promise.all([aiPage.waitForEvent('download'), aiPage.click('a.cv-download:not(.cv-download--ghost)')]);
    assert.match(download.suggestedFilename(), /^HC-\d{4}-\d{6}\.credential\.jsonld$/);
    const ldText = fs.readFileSync(await download.path(), 'utf8');
    assert(JSON.parse(ldText).proof && ldText.includes('Generador de prueba 2'), 'the downloaded JSON-LD carries the proof and the AI provenance');
    // «Muéstralo en tu web»: preview, copy, and the badge really loads when embedded on ANOTHER origin
    await aiPage.click('.cv-embed summary');
    await aiPage.waitForFunction(() => { const img = document.querySelector('.cv-embed-preview img'); return img && img.complete && img.naturalWidth > 100; });
    const snippet = await aiPage.locator('#cv-embed-code').inputValue();
    assert(snippet.includes(`/verify/${number}`) && snippet.includes(`/badge/${number}.svg`), 'the snippet links the verification and the badge');
    const foreign = await browser.newPage();
    // a real page on another origin (localhost vs 127.0.0.1, both loopback so Chromium's local-network rules allow it)
    await foreign.goto(target.replace('127.0.0.1', 'localhost') + 'robots.txt');
    await foreign.evaluate(src => { const img = document.createElement('img'); img.id = 'b'; img.src = src; document.body.appendChild(img); }, `${target}badge/${number}.svg`);
    await foreign.waitForFunction(() => { const img = document.getElementById('b'); return img.complete && img.naturalWidth > 100; }, null, { timeout: 10000 });
    await foreign.close();
    await aiPage.screenshot({ path: path.join(shots, 'seal-verify-embed.png'), fullPage: true });
    await aiPage.click('.cv-offline:not(.cv-embed) summary');
    await aiPage.locator('.cv-offline:not(.cv-embed) ol li').nth(5).waitFor();
    if (process.env.SEAL_SHOT_DIR) await aiPage.screenshot({ path: path.join(shots, 'seal-verify-offline.png'), fullPage: true });
    assert.equal(await aiPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal scroll at phone width');
    await aiPage.screenshot({ path: path.join(shots, 'seal-verify-ai.png'), fullPage: true });
    await aiPage.close();

    // public batch check (/verificar-lote): files hashed in the browser, results table and CSV, phone and desktop
    for (const width of [390, 1280]) {
      const lot = await browser.newPage({ viewport: { width, height: 900 }, acceptDownloads: true });
      const posted = [];
      lot.on('request', req => { if (req.url().endsWith('/api/constancia/public/verify-batch')) posted.push(req.postData()); });
      await lot.goto(`${target}verificar-lote`);
      await lot.setInputFiles('#cvb-files', [{ name: `nota ${number}.txt`, mimeType: 'text/plain', buffer: Buffer.from('contenido visible del activo') },
        { name: 'otro.txt', mimeType: 'text/plain', buffer: Buffer.from('no es el activo') }]);
      await lot.waitForFunction(() => document.querySelectorAll('.cvb-hash').length === 2 && [...document.querySelectorAll('.cvb-hash')].every(n => !/calculando/.test(n.textContent)));
      assert.equal(await lot.locator('.cvb-file input').first().inputValue(), number, 'the number is taken from the file name');
      await lot.locator('.cvb-file input').nth(1).fill(number);
      await lot.fill('#cvb-numbers', 'HC-2026-999999');
      await lot.click('#cvb-run');
      await lot.waitForSelector('.cvb-table tbody tr:nth-child(3)');
      assert(!posted.join('').includes('contenido visible'), 'file contents never leave the browser');
      const verdicts = await lot.locator('.cvb-table tbody tr').evaluateAll(rows => rows.map(r => r.textContent));
      assert(/Válida/.test(verdicts[0]) && /Coincide/.test(verdicts[0]), 'the registered file is valid and matches: ' + verdicts[0]);
      assert(/Archivo distinto/.test(verdicts[1]) && /NO coincide/.test(verdicts[1]), 'another file does not match');
      assert(/No encontrada/.test(verdicts[2]), 'an unknown number is reported');
      assert.match(await lot.locator('#cvb-status').textContent(), /1 de 3 correctas/);
      assert.equal(await lot.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no horizontal scroll at ${width}px`);
      const [csvFile] = await Promise.all([lot.waitForEvent('download'), lot.click('#cvb-csv')]);
      const csvText = fs.readFileSync(await csvFile.path(), 'utf8');
      assert(csvFile.suggestedFilename() === 'verificacion-constancias.csv' && csvText.split('\r\n').length === 4 && csvText.includes(number) && csvText.includes('NO coincide'), 'CSV export');
      await lot.screenshot({ path: path.join(shots, `seal-batch-${width}.png`), fullPage: true });
      await lot.close();
    }
    // list: account shown, reassign and back
    await admin.click('[role=tab]:has-text("Emitidas")');
    await admin.waitForSelector('.hst-list li .hst-owner:has-text("cliente@acme.example")');
    await admin.click('.hst-list button:has-text("Cambiar cuenta")');
    await admin.fill('.hst-assign input', 'no-es-correo');
    await admin.click('.hst-assign button[type=submit]');
    await admin.waitForSelector('.hst-assign em');
    await admin.fill('.hst-assign input', 'otra@example.com');
    await admin.click('.hst-assign button[type=submit]');
    await admin.waitForSelector('.hst-owner:has-text("otra@example.com")');
    await admin.click('.hst-list button:has-text("Cambiar cuenta")');
    await admin.fill('.hst-assign input', 'cliente@acme.example');
    await admin.click('.hst-assign button[type=submit]');
    await admin.waitForSelector('.hst-owner:has-text("cliente@acme.example")');
    await admin.screenshot({ path: path.join(shots, 'seal-admin-list.png'), fullPage: true });

    // Integraciones: signed webhooks registered by the admin; the secret is shown once; a test ping is delivered
    const received = [];
    const receiver = require('node:https').createServer({ key: tls.key, cert: tls.cert }, (req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { received.push({ headers: req.headers, body: b }); res.end('ok'); }); });
    await new Promise(r => receiver.listen(0, '127.0.0.1', r));
    await admin.click('[role=tab]:has-text("Integraciones")');
    await admin.waitForSelector('.hst-integrations > .hst-empty');
    // API key for an integrator: shown once, listed by prefix with its quota
    await admin.fill('.hst-apikeys input[maxlength="80"]', 'Banco Ejemplo');
    await admin.fill('.hst-apikeys input[type=number]', '120');
    await admin.click('.hst-apikeys button[type=submit]');
    const apiKeyShown = await admin.locator('.hst-apikeys [data-apikey]').textContent();
    assert.match(apiKeyShown, /^hck_[a-f0-9]{48}$/, 'the API key is shown once');
    await admin.waitForSelector(`.hst-keytable td:has-text("${apiKeyShown.slice(0, 12)}")`);
    assert((await admin.locator('.hst-keytable').innerText()).includes('120/min'), 'listed with its quota');
    const keyedRes = await fetch(target + 'api/constancia/public/verify-batch', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKeyShown }, body: JSON.stringify({ items: [number] }) });
    assert(keyedRes.ok && keyedRes.headers.get('x-ratelimit-limit') === '120', 'the key works with its own quota');
    await admin.fill('.hst-integrations input[type=url]', 'https://192.168.1.10/hook');
    await admin.click('.hst-integrations > form button[type=submit]');
    await admin.waitForSelector('.hst-integrations [role=alert]:has-text("no una IP")');
    await admin.fill('.hst-integrations input[type=url]', `https://127.0.0.1:${receiver.address().port}/hook`);
    await admin.click('.hst-integrations > form button[type=submit]');
    const whSecret = await admin.locator('.hst-integrations > .hst-secret code').textContent();
    assert.match(whSecret, /^whsec_[a-f0-9]{48}$/, 'the secret is shown once after creating');
    await admin.waitForSelector('.hst-hooks li');
    await admin.click('.hst-hooks button:has-text("Enviar prueba")');
    await admin.waitForSelector('.hst-integrations [role=status]:has-text("Prueba entregada")');
    await admin.waitForSelector('.hst-deliveries .hst-badge--delivered');
    const ping = received.at(-1);
    assert(ping && ping.headers['x-hashcod-event'] === 'ping' && ping.headers['x-hashcod-signature'] === 'sha256=' + crypto.createHmac('sha256', whSecret).update(ping.headers['x-hashcod-timestamp'] + '.' + ping.body).digest('hex'), 'the receiver verifies the signature with the shown secret');
    await admin.screenshot({ path: path.join(shots, 'seal-admin-integrations.png'), fullPage: true });
    receiver.close();

    // Resumen: tiles, monthly and daily charts with hover tooltip and table view, phone and desktop
    await admin.click('[role=tab]:has-text("Resumen")');
    await admin.waitForSelector('.hss-tiles');
    const tiles = await admin.locator('.hss-tile').allTextContents();
    assert(tiles.some(t => /Constancias emitidas\s*1/.test(t)) && tiles.some(t => /Con procedencia de IA\s*100 %/.test(t)), 'tiles: one constancia, 100 % with AI provenance: ' + tiles.join(' | '));
    assert(tiles.some(t => /Verificaciones públicas\s*[1-9]/.test(t)), 'public verifications were counted');
    const monthBars = admin.locator('#hss-months-t').locator('xpath=ancestor::figure').locator('rect[role=button]');
    assert.equal(await monthBars.count(), 12, 'twelve months');
    await monthBars.last().hover();
    await admin.waitForSelector('.hss-tip:has-text("1")');
    await admin.click('#hss-days-t >> xpath=ancestor::figure >> .hss-toggle[aria-pressed]');
    await admin.waitForSelector('.hss-table td');
    assert((await admin.locator('.hss-section').innerText()).includes('Aún no hay solicitudes'), 'the request queue section starts with a calm empty state');
    // CSV export (built in the browser): Excel in Spanish — «;», UTF-8 BOM, CRLF, UTC date in the file name
    const csvOf = async label => { const [dl] = await Promise.all([admin.waitForEvent('download'), admin.click(`button[aria-label="Exportar CSV: ${label}"]`)]);
      assert.equal(await dl.failure(), null); return { name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), 'utf8') }; };
    const monthsCsv = await csvOf('Constancias emitidas por mes');
    const monthLines = monthsCsv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert(/^hashcod-constancias-por-mes-\d{4}-\d{2}-\d{2}\.csv$/.test(monthsCsv.name) && monthsCsv.text.startsWith('\uFEFF'), 'file name with the UTC date, BOM for Excel: ' + monthsCsv.name);
    assert(monthLines[0] === 'Mes (UTC);Constancias emitidas' && monthLines.length === 13 && /^\d{4}-\d{2};1$/.test(monthLines[12]), 'twelve months, this month has one: ' + monthLines.slice(-2).join(' | '));
    const daysCsv = await csvOf('Verificaciones públicas por día (30 días)');
    const dayLines = daysCsv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert(dayLines[0].startsWith('Día (UTC);Total;Página /verify') && dayLines.length === 31 && dayLines.slice(1).every(l => /^\d{4}-\d{2}-\d{2};\d+(;\d+)+$/.test(l)), 'thirty days with the total and one column per kind');
    await admin.screenshot({ path: path.join(shots, 'seal-admin-summary.png'), fullPage: true });
    await admin.setViewportSize({ width: 390, height: 844 });
    await admin.waitForTimeout(300);
    const overflow = await admin.evaluate(() => { const box = document.querySelector('.hss'), right = box.getBoundingClientRect().right + 1;
      return [...box.querySelectorAll('*')].filter(n => n.getBoundingClientRect().right > right).slice(0, 5).map(n => n.tagName + '.' + n.getAttribute('class') + ':' + Math.round(n.getBoundingClientRect().right) + '>' + Math.round(right)); });
    assert.deepEqual(overflow, [], 'the summary fits a phone');
    await admin.screenshot({ path: path.join(shots, 'seal-admin-summary-390.png'), fullPage: true });
    await admin.setViewportSize({ width: 1440, height: 900 });
    await admin.click('[role=tab]:has-text("Emitidas")');
    await admin.waitForSelector('.hst-list li');

    // ---------- 2. the account: free, only its approved constancias
    for (const [width, email, uid, sees] of [[1280, 'cliente@acme.example', '11111111-2222-4333-8444-555555555555', true], [390, 'nadie@example.com', '22222222-2222-4333-8444-555555555555', false]]) {
      const context = await browser.newContext({ viewport: { width, height: 860 } });
      await context.addCookies([
        { name: 'hashcod_platform_period_v1', value: sealCookie({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: sealCookie({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: sealCookie({ kind: 'auth-v1', host, uid, email, exp, ca: 0, ep: 0 }), url: target, httpOnly: true, sameSite: 'Strict' }]);
      const page = await context.newPage();
      await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
      await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
      // the phone account arrives through the deep link the public /constancias page uses (https://<dominio>/#constancias)
      await page.goto(sees ? target : target + '#constancias', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5SealTrigger', { timeout: 20000 });
      if (sees) await page.click('#d5SealTrigger');
      await page.waitForSelector('#d5SealTool');
      if (!sees) assert.equal(await page.evaluate(() => window.location.hash), '', '#constancias opens Mis constancias and is removed from the address');
      await retry(async () => { if (await page.locator('.htk-error button:has-text("Reintentar")').count()) await page.click('.htk-error button:has-text("Reintentar")'); await page.locator('.hst-mine, .hst-empty').first().waitFor({ timeout: 5000 }).catch(() => {}); },
        async () => (await page.locator('.hst-mine, .hst-empty').count()) > 0);
      assert.equal(await page.locator('#d5SealTool form, #d5SealTool .hst-signature, #d5SealTool input[type=file]').count(), 0, 'accounts get no signature screen and nothing to fabricate');
      assert.equal(await page.locator('#hst-title').textContent(), 'Mis constancias');
      if (sees) {
        await page.waitForSelector(`.hst-mine li:has-text("${number}")`);
        assert.equal(await page.locator('.hst-mine > li').count(), 1);
        assert((await page.locator('.hst-mine-note').innerText()).includes('Todo viaja en el PDF'), 'Mis constancias says what the PDF carries');
        assert(!(await page.locator('#d5SealTool').innerText()).includes('1-31-12345-6'), 'never the cédula/RNC');
        assert.equal(await page.locator(`.hst-mine a[href="/api/constancia/mine/file/${number}.pdf"]`).count(), 1, 'PDF download of its own constancia');
        await page.click('.hst-mine button:has-text("Ver")');
        await page.waitForSelector('.hst-sheet canvas', { timeout: 30000 });
        await page.screenshot({ path: path.join(shots, `seal-account-pdf-${width}.png`) });
        await page.click('button:has-text("Volver a mis constancias")');
        await page.waitForSelector('.hst-mine');
        // the creator's own shortcuts: signed JSON-LD, verification link, badge snippet, AI provenance
        await page.waitForTimeout(11000);   // the steps above use most of the per-IP API burst (40 requests / 10 s)
        await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: target.replace(/\/$/, '') });
        const [ld] = await Promise.all([page.waitForEvent('download'), page.click('.hst-mine a:has-text("JSON-LD")')]);
        if (await ld.failure()) {   // diagnose a cancelled download: what does the same URL answer?
          const href = await page.getAttribute('.hst-mine a:has-text("JSON-LD")', 'href');
          console.error('JSON-LD download failed:', await ld.failure(), href, await page.evaluate(async u => { const r = await fetch(u); return r.status + ' ' + [...r.headers].map(h => h.join(': ')).join(' | ') + ' ' + (await r.text()).slice(0, 200); }, href));
        }
        const ldDoc = JSON.parse(fs.readFileSync(await ld.path(), 'utf8'));
        assert(ld.suggestedFilename() === `${number}.credential.jsonld` && ldDoc.proof && ldDoc.credentialSubject.constancia === number, 'the owner downloads the signed JSON-LD');
        await page.click('.hst-share-btn:has-text("Copiar enlace")');
        await page.waitForSelector('.hst-share-btn:has-text("Enlace copiado")');
        assert.match(await page.evaluate(() => navigator.clipboard.readText()), new RegExp(`/verify/${number}$`), 'verification link copied');
        await page.click('.hst-share-btn:has-text("Copiar insignia")');
        await page.waitForSelector('.hst-share-btn:has-text("Código copiado")');
        assert.match(await page.evaluate(() => navigator.clipboard.readText()), new RegExp(`badge/${number}\\.svg`), 'badge snippet copied');
        await page.waitForFunction(() => { const img = document.querySelector('.hst-share-badge'); return img && img.complete && img.naturalWidth > 100; });
        await page.click('.hst-provenance summary');
        assert((await page.locator('.hst-provenance').innerText()).includes('Generador de prueba 2'), 'the declared AI provenance is shown');
        await page.screenshot({ path: path.join(shots, `seal-account-shortcuts-${width}.png`), fullPage: true });
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => { const s = document.querySelector('#d5SealTool'); return s.scrollWidth <= s.clientWidth + 1; }), true, 'shortcuts fit a phone');
        await page.screenshot({ path: path.join(shots, 'seal-account-shortcuts-390.png'), fullPage: true });
        await page.setViewportSize({ width, height: 860 });
        // self-service: the creator requests a new constancia; the file is hashed in the browser and never uploaded
        let requestBody = null;
        page.on('request', req => { if (req.url().endsWith('/api/constancia/mine/requests') && req.method() === 'POST') requestBody = req.postData(); });
        await page.click('button:has-text("Solicitar una constancia")');
        await page.waitForSelector('#hst-title:has-text("Solicitar una constancia")');
        await page.setInputFiles('.hst-self .hst-drop input', { name: 'retrato-ia.png', mimeType: 'image/png', buffer: Buffer.from('pixeles del retrato generado') });
        await page.waitForSelector('.hst-self .hst-root code');
        assert.equal(await page.locator('.hst-self .hst-field:has-text("Nombre de la obra") input').inputValue(), 'retrato-ia', 'the work name is taken from the file');
        await page.fill('.hst-self .hst-field:has-text("Nombre o razón social") input', 'Ana Creadora');
        await page.fill('.hst-self .hst-field:has-text("Modelo o herramienta") input', 'Generador Y');
        await page.check('.hst-self .hst-check input');
        await page.screenshot({ path: path.join(shots, `seal-self-request-${width}.png`), fullPage: true });
        await page.click('.hst-self button[type=submit]');
        await page.waitForSelector('.hst-myreq li:has-text("retrato-ia")');
        assert(requestBody && !requestBody.includes('pixeles') && requestBody.includes(crypto.createHash('sha512').update('pixeles del retrato generado').digest('hex')), 'only the file hash is sent');
        assert((await page.locator('.hst-myreq li').first().innerText()).includes('Pendiente'), 'the request is listed as pending');
        // a batch request: limit notice, batch summary and preview, provenance per file (only hashes travel)
        requestBody = null;
        await page.click('button:has-text("Solicitar una constancia")');
        await page.waitForSelector('#hst-title:has-text("Solicitar una constancia")');
        await page.setInputFiles('.hst-self .hst-drop input', Array.from({ length: 201 }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from('n' + i) })));
        await page.waitForSelector('.hst-self .htk-notice:has-text("se añadieron 200 de 201")');
        assert((await page.locator('.hst-batch').innerText()).includes('Lote de 200 archivos'), 'the batch summary shows the limit reached');
        await page.click('.hst-batch button:has-text("Vaciar lote")');
        const batchFiles = [{ name: 'uno.png', mimeType: 'image/png', buffer: Buffer.from('imagen uno') }, { name: 'dos.png', mimeType: 'image/png', buffer: Buffer.from('imagen dos') }, { name: 'tres.txt', mimeType: 'text/plain', buffer: Buffer.from('texto tres de la serie') }];
        await page.setInputFiles('.hst-self .hst-drop input', batchFiles);
        await page.waitForSelector('.hst-batch:has-text("Lote de 3 archivos")');
        assert.equal(await page.locator('.hst-self .hst-previews .hst-preview').count(), 3, 'the batch is previewed locally');
        assert((await page.locator('.hst-self .hst-root').innerText()).includes('Raíz Merkle'), 'a batch commits to a Merkle root');
        await page.fill('.hst-self .hst-field:has-text("Nombre de la obra") input', 'serie-ia');
        await page.fill('.hst-self .hst-field:has-text("Nombre o razón social") input', 'Ana Creadora');
        await page.fill('.hst-self .hst-ai__files input[aria-label="Modelo o herramienta de dos.png"]', 'Generador Z');
        await page.fill('.hst-self .hst-ai__files textarea[aria-label="Prompt de dos.png"]', 'un gato astronauta');
        await page.fill('.hst-self .hst-ai__files input[aria-label="Aporte humano en tres.txt"]', 'Texto escrito a mano');
        assert((await page.locator('.hst-self .hst-ai__files summary').innerText()).includes('2 de 3 con datos'), 'the per-file counter');
        await page.check('.hst-self .hst-check input');
        await page.screenshot({ path: path.join(shots, `seal-self-request-batch-${width}.png`), fullPage: true });
        await page.click('.hst-self button[type=submit]');
        await page.waitForSelector('.hst-myreq li:has-text("serie-ia")');
        const sentBatch = JSON.parse(requestBody);
        const promptHash = crypto.createHash('sha512').update('un gato astronauta').digest('hex');
        assert(sentBatch.manifest.length === 3 && !requestBody.includes('imagen uno') && !requestBody.includes('un gato astronauta'), 'only the hashes of the files and of the prompt are sent');
        assert.deepEqual(sentBatch.aiProvenanceFiles.map(f => f.path), ['dos.png', 'tres.txt'], 'provenance only for the files with something declared');
        assert.equal(sentBatch.aiProvenanceFiles[0].promptSha512, promptHash);
        assert((await page.locator('.hst-myreq li:has-text("serie-ia")').innerText()).includes('3 archivos'), 'the request shows the batch size');
      } else {
        await page.waitForSelector('.hst-empty:has-text("Aún no tienes constancias aprobadas")');
      }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      await page.screenshot({ path: path.join(shots, `seal-account-${width}.png`) });
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#d5SealTool').count(), 0, 'Escape closes the tool');
      await context.close();
    }

    // ---------- 3. revoke in the admin: the account no longer lists it (only approved ones)
    admin.on('dialog', d => d.accept('prueba e2e'));
    await retry(async () => { if (await admin.locator('.hst-list button:has-text("Revocar")').count()) await admin.click('.hst-list button:has-text("Revocar")'); await admin.locator('.hst-badge--revocada').waitFor({ timeout: 4000 }).catch(() => {}); },
      async () => (await admin.locator('.hst-badge--revocada').count()) > 0);
    await admin.waitForSelector('.hst-badge--revocada', { timeout: 5000 });
    const owner = 'hashcod_auth_v1=' + sealCookie({ kind: 'auth-v1', host, uid: '11111111-2222-4333-8444-555555555555', email: 'cliente@acme.example', exp, ca: 0, ep: 0 });
    let mine;
    for (let i = 0; i < 4; i++) { const r = await fetch(target + 'api/constancia/mine', { headers: { Cookie: owner } }); if (r.status !== 429) { mine = await r.json(); break; } await new Promise(d => setTimeout(d, 6000)); }
    assert.equal(mine.items.length, 0, 'a revoked constancia is no longer shown to the account');
    const verify = await (await fetch(target + 'verify/' + number)).text();
    assert(verify.includes('REVOCADA'), 'the public page shows the revocation');

    // ---------- 4. the admin issues the account's self-service request from the queue (over its hash, no file)
    await admin.click('[role=tab]:has-text("Solicitudes")');
    await admin.waitForSelector('.hst-queue li:has-text("retrato-ia")');
    await admin.click('.hst-queue li:has-text("retrato-ia") button:has-text("Emitir")');
    await admin.waitForSelector('.hst-root--remote');
    assert.equal(await admin.locator('.hst-field:has-text("Nombre del activo") input').inputValue(), 'retrato-ia');
    assert.equal(await admin.locator('.hst-field:has-text("Correo de la cuenta") input').inputValue(), 'cliente@acme.example');
    assert.equal(await admin.locator('.hst-ai .hst-field:has-text("Modelo o herramienta") input').inputValue(), 'Generador Y');
    await admin.click('.hst-check [data-slot=checkbox]');
    await admin.click('button[type=submit]:has-text("Emitir constancia")');
    await admin.waitForSelector('[data-link="ok"]:has-text("marcada como emitida")', { timeout: 60000 });
    await admin.screenshot({ path: path.join(shots, 'seal-admin-from-request.png'), fullPage: true });
    // the batch request: the admin sees the provenance per file the account sent, and it is signed into the constancia
    await admin.click('[role=tab]:has-text("Solicitudes")');
    await admin.waitForSelector('.hst-queue li:has-text("serie-ia")');
    await admin.click('.hst-queue li:has-text("serie-ia") button:has-text("Emitir")');
    await admin.waitForSelector('.hst-remote-ai');
    const remoteAi = await admin.locator('.hst-remote-ai').innerText();
    assert(remoteAi.includes('2 de 3') && remoteAi.includes('Generador Z') && remoteAi.includes('Texto escrito a mano'), 'the admin sees the per-file provenance before issuing');
    await new Promise(d => setTimeout(d, 10500));   // the per-IP API burst limit (40 requests / 10 s): the admin steps above use most of it
    await admin.click('.hst-check [data-slot=checkbox]');
    await admin.click('button[type=submit]:has-text("Emitir constancia")');
    await admin.waitForSelector('[data-link="ok"]:has-text("marcada como emitida")', { timeout: 60000 })
      .catch(async e => { console.error('admin sees:', (await admin.locator('#d5SealTool').innerText()).slice(0, 1500)); throw e; });
    const reqs = await (await fetch(target + 'api/constancia/mine/requests', { headers: { Cookie: owner } })).json();
    assert(reqs.requests.some(r => r.assetName === 'retrato-ia' && r.status === 'issued' && /^HC-\d{4}-\d{6}$/.test(r.number)), 'the account sees its request issued with the constancia number');
    const batchNumber = reqs.requests.find(r => r.assetName === 'serie-ia' && r.status === 'issued').number;
    let batchPublic;   // the per-IP API limit may answer 429 after the admin steps above: wait as told and retry
    for (let i = 0; i < 5; i++) { const res = await fetch(`${target}api/constancia/public/${batchNumber}`); if (res.status !== 429) { batchPublic = await res.json(); break; } await new Promise(d => setTimeout(d, Math.min(15, Number(res.headers.get('retry-after')) || 5) * 1000)); }
    const dos = (batchPublic.aiProvenanceFiles || []).find(f => f.path === 'dos.png');
    assert(dos && dos.generator === 'Generador Z' && dos.promptDigest?.value === crypto.createHash('sha512').update('un gato astronauta').digest('hex'), 'the per-file prompt digest survives the request → issue hand-off');
    // Resumen › Solicitudes de las cuentas: both requests issued this month, none pending, weekly chart with tooltip
    await admin.click('[role=tab]:has-text("Resumen")');
    await admin.waitForSelector('.hss-section .hss-tiles');
    const qtiles = await admin.locator('.hss-section .hss-tile').allTextContents();
    assert(qtiles.some(t => /Pendientes\s*0/.test(t)) && qtiles.some(t => /Este mes\s*2\s*emitidas · 0 rechazadas/.test(t)) && qtiles.some(t => /Tiempo medio hasta emitir\s*(< 1 min|\d)/.test(t)), 'queue tiles: ' + qtiles.join(' | '));
    const weekBars = admin.locator('#hss-weeks-t').locator('xpath=ancestor::figure').locator('rect[role=button]');
    assert.equal(await weekBars.count(), 8, 'eight weeks');
    await weekBars.last().hover();
    await admin.waitForSelector('.hss-tip:has-text("Semana del")');
    assert((await admin.locator('.hss-tip').innerText()).includes('2'), 'this week: two requests received');
    await admin.locator('.hss-section').screenshot({ path: path.join(shots, 'seal-admin-summary-requests.png') });
    const weeksCsv = await csvOf('Solicitudes recibidas por semana (8 semanas)');
    const weekLines = weeksCsv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    assert(weekLines[0] === 'Semana (lunes, UTC);Solicitudes recibidas' && weekLines.length === 9 && weekLines[8].endsWith(';2'), 'eight weeks, this one with the two requests');
    // «Novedades»: on the phone the account opens Mis constancias, sees both requests issued, marks them as seen
    {
      const nctx = await browser.newContext({ viewport: { width: 390, height: 860 } });
      await nctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: sealCookie({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: sealCookie({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: sealCookie({ kind: 'auth-v1', host, uid: '11111111-2222-4333-8444-555555555555', email: 'cliente@acme.example', exp, ca: 0, ep: 0 }), url: target, httpOnly: true, sameSite: 'Strict' }]);
      const np = await nctx.newPage();
      const pageErrors = []; np.on('pageerror', e => pageErrors.push(e.message));
      await np.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
      await np.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
      await np.goto(target + '#constancias', { waitUntil: 'domcontentloaded' });
      await np.waitForSelector('.hst-updates', { timeout: 20000 });
      await np.waitForSelector('#d5SealTrigger .hashcod-seal-dot');
      assert.match(await np.getAttribute('#d5SealTrigger', 'aria-label'), /2 novedades/, 'the seal button shows a dot and says how many updates');
      assert.equal(await np.locator('.hst-update--issued').count(), 2, 'both issued requests are listed as news');
      const news = await np.locator('.hst-updates').innerText();
      assert(news.includes('serie-ia') && news.includes('retrato-ia') && news.includes(`Emitida como ${batchNumber}`) && news.includes('2 constancias emitidas'), 'the news say what was issued, with the numbers');
      assert.equal(await np.locator(`.hst-update a[href="/verify/${batchNumber}"]`).count(), 1, 'each issued item links its verification');
      assert.equal(await np.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'no horizontal overflow on the phone');
      await np.locator('.hst-updates').scrollIntoViewIfNeeded();
      await np.locator('.hst-updates').screenshot({ path: path.join(shots, 'seal-account-novedades-card-390.png') });
      assert((await np.locator('.hst-updates').boundingBox()).height > 120, 'the card has its full height (it must not shrink in the scrolling column)');
      await np.screenshot({ path: path.join(shots, 'seal-account-novedades-390.png'), fullPage: true });
      await np.click('.hst-updates button:has-text("Marcar como visto")');
      await np.locator('.hst-updates').waitFor({ state: 'detached' });
      assert.equal(await np.locator('#d5SealTrigger .hashcod-seal-dot').count(), 0, 'marking as seen clears the dot at once');
      await np.reload({ waitUntil: 'domcontentloaded' });
      await np.waitForSelector('#d5SealTrigger', { timeout: 20000 }); await np.click('#d5SealTrigger');
      await np.waitForSelector('.hst-myreq li:has-text("serie-ia")');
      assert.equal(await np.locator('.hst-updates').count(), 0, 'once seen, the news do not come back');
      assert.equal(await np.locator('#d5SealTrigger .hashcod-seal-dot').count(), 0, 'nor the dot after a reload');
      assert.deepEqual(pageErrors, []);
      await nctx.close();
    }
    // public transparency page on a phone
    const tp = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await tp.goto(target + 'transparencia');
    await tp.waitForSelector('.cvt-tiles');
    assert((await tp.locator('.cv-state').innerText()).includes('íntegra'), 'the chain is shown as intact');
    assert.equal(await tp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'transparency fits a phone');
    await tp.screenshot({ path: path.join(shots, 'transparencia-390.png'), fullPage: true });
    await tp.close();
    await new Promise(d => setTimeout(d, 10500));   // stay under the per-IP API burst limit (40 requests / 10 s)
    // «Credencial de contenido» on /verify: phone in dark mode and desktop in light mode
    for (const [width, scheme] of [[390, 'dark'], [1280, 'light']]) {
      const cp = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme, acceptDownloads: true });
      const pageErrors = []; cp.on('pageerror', e => pageErrors.push(e.message));
      await cp.goto(`${target}verify/${number}`);
      await cp.locator('#cv-cc').waitFor();
      assert.equal(await cp.locator('#cv-cc .cv-cc-rows li').count(), 4, 'origin, action, tool and content');
      assert.match(await cp.locator('#cv-cc .cv-cc-chip').innerText(), /^(Creado por una persona|Asistido por IA|Generado por IA)$/, 'the source type in Spanish');
      assert((await cp.locator('#cv-cc').innerText()).includes('Generador de prueba 2'), 'the signed tool is shown');
      assert.equal(await cp.locator('#cv-cc a[href^="http://"]').count(), 0, 'https links only');
      assert((await cp.locator('#cv-cc .cv-cc-pdf').innerText()).includes('También va dentro del PDF'), 'the card says the manifest is inside the PDF');
      const colors = await cp.evaluate(() => { const cc = getComputedStyle(document.querySelector('#cv-cc')), body = getComputedStyle(document.body); return { cc: cc.backgroundColor, body: body.backgroundColor, ink: body.color }; });
      if (scheme === 'dark') assert(colors.body === 'rgb(18, 18, 17)' && colors.cc === 'rgb(28, 28, 26)' && colors.ink === 'rgb(236, 235, 230)', 'dark tokens apply: ' + JSON.stringify(colors));
      else assert(colors.body === 'rgb(246, 246, 243)' && colors.cc === 'rgb(255, 255, 255)', 'light tokens apply: ' + JSON.stringify(colors));
      const [dl] = await Promise.all([cp.waitForEvent('download'), cp.click('#cv-cc a.cv-download')]);
      assert.equal(dl.suggestedFilename(), `${number}.content-credential.json`);
      assert.equal(await dl.failure(), null, 'the manifest download completes');
      assert(JSON.parse(fs.readFileSync(await dl.path(), 'utf8')).type.includes('HashcodContentCredential'), 'the manifest downloads from the card');
      assert.equal(await cp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no horizontal scroll at ${width}px`);
      assert.deepEqual(pageErrors, []);
      await cp.locator('#cv-cc').screenshot({ path: path.join(shots, `verify-content-credential-${width}-${scheme}.png`) });
      if (scheme === 'dark') await cp.screenshot({ path: path.join(shots, `verify-${width}-dark.png`), fullPage: true });
      await cp.close();
    }
    // /verificar-manifiesto: the constancia revoked above, dropped as its PDF (manifest extracted in the browser) and its original file;
    // then a vigente one (issued from the self-service request) dropped as .json; then a forged manifest and other JSON
    await new Promise(d => setTimeout(d, 10500));   // stay under the per-IP API burst limit (40 requests / 10 s)
    const pdfRes = await fetch(`${target}api/constancia/file/${number}.pdf`, { headers: { Cookie: `__Host-hashcod_admin_ticket=${adminTicket}`, 'X-L8-Render-CF-IP': ADMIN_IP } });
    const constanciaPdf = Buffer.from(await pdfRes.arrayBuffer());
    assert(pdfRes.ok && constanciaPdf.subarray(0, 5).toString() === '%PDF-', 'the admin downloads the constancia PDF');
    const manifestJson = JSON.parse(Buffer.from(await (await fetch(`${target}api/constancia/public/${number}.content-credential.json`)).arrayBuffer()).toString('utf8'));
    const issuedNumber = reqs.requests.find(r => r.assetName === 'retrato-ia').number;
    const issuedRes = await fetch(`${target}api/constancia/public/${issuedNumber}.content-credential.json`);
    assert(issuedRes.ok, 'the constancia issued from the request has a public content credential');
    const issuedManifest = Buffer.from(await issuedRes.arrayBuffer());
    const status = mp => mp.locator('#cvm-status').innerText();
    const waitStatus = async (mp, text) => { await mp.waitForFunction(t => document.getElementById('cvm-status').textContent.includes(t), text, { timeout: 20000 }).catch(async e => { console.error('manifest status:', await status(mp)); throw e; }); };
    for (const [width, scheme] of [[390, 'dark'], [1280, 'light']]) {
      const mp = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme });
      const pageErrors = []; mp.on('pageerror', e => pageErrors.push(e.message));
      await mp.goto(target + 'verificar-manifiesto');
      await mp.locator('.cvm-empty').waitFor();
      if (width === 1280) {   // bounded in-browser scan: an oversized file is refused before reading it
        const huge = path.join(os.tmpdir(), `enorme-${process.pid}.pdf`); fs.writeFileSync(huge, Buffer.alloc(61 * 1024 * 1024, 32));   // Playwright passes >50 MB by path
        await mp.setInputFiles('#cvm-file', huge); fs.rmSync(huge, { force: true });
        await waitStatus(mp, 'demasiado grande');
        await mp.reload(); await mp.locator('.cvm-empty').waitFor();
      }
      if (scheme === 'dark') await mp.screenshot({ path: path.join(shots, `manifiesto-${width}-${scheme}-vacio.png`), fullPage: true });
      // revoked constancia, from its PDF
      await mp.setInputFiles('#cvm-file', { name: `${number}.pdf`, mimeType: 'application/pdf', buffer: constanciaPdf });
      await waitStatus(mp, 'la constancia está REVOCADA');
      const card = await mp.locator('#cvm-card').innerText();
      assert(card.includes('Generador de prueba 2') && card.includes(number) && (await mp.locator('#cvm-result').innerText()).includes('Leída del PDF'), 'the manifest is read from the PDF and explained');
      assert.equal(await mp.locator('#cvm-result .cv-checks li.ok').count(), 2, 'signature and issuer pass');
      assert.equal(await mp.locator('#cvm-result .cv-checks li.bad').count(), 1, 'the revoked state is flagged');
      await mp.setInputFiles('#cvm-orig', { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('contenido visible del activo') });
      await waitStatus(mp, 'y el archivo coincide, pero la constancia está REVOCADA');
      assert.equal(await mp.locator('#cvm-result .cv-checks li.ok').count(), 3, 'the original file matches its SHA-512 in the manifest');
      await mp.setInputFiles('#cvm-orig', { name: 'otro.txt', mimeType: 'text/plain', buffer: Buffer.from('otro contenido') });
      await waitStatus(mp, 'NO es el de esta credencial');
      // vigente constancia, from its .json (the wrong original file chosen above is cleared by reloading)
      await mp.reload(); await mp.locator('.cvm-empty').waitFor();
      await mp.setInputFiles('#cvm-file', { name: `${issuedNumber}.content-credential.json`, mimeType: 'application/json', buffer: issuedManifest });
      await waitStatus(mp, 'Credencial de contenido válida');
      assert((await mp.locator('#cvm-status').getAttribute('class')).includes('ok') && (await mp.locator('#cvm-card').innerText()).includes(issuedNumber), 'a vigente constancia is valid');
      assert.equal(await mp.locator('#cvm-result .cv-checks li.ok').count(), 3, 'signature, issuer and vigente state pass; the original file stays optional');
      if (width === 390) await mp.screenshot({ path: path.join(shots, `manifiesto-${width}-${scheme}.png`), fullPage: true });
      const forged = JSON.parse(JSON.stringify(manifestJson)); forged.credentialSubject.actions[0].softwareAgent = 'Otro modelo';
      await mp.setInputFiles('#cvm-file', { name: 'falso.content-credential.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(forged)) });
      await waitStatus(mp, 'NO es válida');
      await mp.setInputFiles('#cvm-file', { name: 'otro.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
      await waitStatus(mp, 'no es una credencial de contenido');
      assert.equal(await mp.locator('.cvm-empty').count(), 1, 'an unusable file brings back the empty state with the error above');
      if (width === 390) await mp.screenshot({ path: path.join(shots, `manifiesto-${width}-${scheme}-error.png`), fullPage: true });
      assert.equal(await mp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no horizontal scroll at ${width}px`);
      assert.deepEqual(pageErrors, []);
      await mp.close();
    }
    // public landing /constancias: phone in dark mode and desktop in light mode, every tool link works
    for (const [width, scheme] of [[390, 'dark'], [1280, 'light']]) {
      const lp = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: scheme });
      const pageErrors = []; lp.on('pageerror', e => pageErrors.push(e.message));
      const res = await lp.goto(target + 'constancias');
      assert(res.ok() && /default-src 'none'/.test(res.headers()['content-security-policy']), 'landing: strict CSP');
      await lp.locator('.cvh-tools').waitFor();
      assert.equal(await lp.locator('.cvh-steps li').count(), 4, 'four steps');
      const hrefs = await lp.$$eval('.cvh-tools a, .cvh-cta a', as => as.map(a => a.getAttribute('href')));
      for (const h of ['/#constancias', '/verificar-manifiesto', '/verificar-lote', '/transparencia', '/integraciones', '/integraciones#sdk', '/.well-known/did.json']) assert(hrefs.includes(h), 'landing links ' + h);
      if (width === 1280) for (const h of hrefs.filter(h => !h.startsWith('/#'))) assert.equal((await fetch(target + h.slice(1).replace(/#.*$/, ''))).status, 200, h + ' answers 200');
      assert.equal(await lp.locator('a[href^="http://"]').count(), 0, 'https links only');
      assert.equal(await lp.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no horizontal scroll at ${width}px`);
      assert.deepEqual(pageErrors, []);
      await lp.screenshot({ path: path.join(shots, `constancias-${width}-${scheme}.png`), fullPage: true });
      await lp.close();
    }
    console.log('Seal tool: OK (admin seals and destines; account sees only its approved constancias)');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
