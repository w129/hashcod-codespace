'use strict';
// Terminal de Files (docs/FILES_CLI.md), todo real salvo la nube de Files: router.php por HTTPS (php-cgi), PostgreSQL real para los
// vínculos y los tokens (shared-kv), el paquete servido por la plataforma e instalado de verdad con `npx -y <url>`, y el componente
// en la página. La Edge Function de Files apunta a una dirección donde no hay nada (HASHCOD_SHARED_CLOUD_URL), así que esta prueba
// nunca toca producción: lo que depende de ella responde su error real («Files no responde»).
//   HASHCOD_STATE_DATABASE_URL=postgresql://hc@127.0.0.1:54329/hcstate node tests/e2e/test_files_cli.js
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), zlib = require('node:zlib');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');

const A = crypto.randomUUID(), B = crypto.randomUUID();
const db = process.env.HASHCOD_STATE_DATABASE_URL || 'postgresql://hc@127.0.0.1:54329/hcstate';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'files-cli-'));
  let app, browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: db,
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const php = code => execFileSync('php', ['-r', code], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const seal = o => php(`require 'mldsa-access.php'; echo mldsaSeal(json_decode(${JSON.stringify(JSON.stringify(o))}, true));`);
    const exp = Math.floor(Date.now() / 1000) + 86400, periodToken = crypto.randomUUID() + '.' + 'x'.repeat(43);
    const period = seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, token: periodToken });
    const cookie = uid => `hashcod_auth_v1=${seal({ kind: 'auth-v1', host, uid, email: 'HC4K-' + uid.slice(0, 4) + '-2026', exp, ca: 0, ep: 0 })}; hashcod_platform_period_v1=${period}`;
    const web = (method, body, uid) => fetch(base + '/api/files-cli' + (method === 'GET' ? '?action=status' : ''), { method,
      headers: { Origin: base, 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(uid ? { Cookie: cookie(uid) } : {}) },
      body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, data: await r.json() }));
    const term = (token, method, action, body) => fetch(base + '/api/files-cli' + (method === 'GET' ? '?action=' + action : ''), { method,
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify({ action, ...body }) : undefined })
      .then(async r => ({ status: r.status, data: await r.json() }));

    // 1) Plataforma: sin sesión nada; con sesión, el paquete y los tokens (máximo 5, revocables).
    assert.equal((await web('GET', null, null)).status, 401);
    let status = (await web('GET', null, A)).data;
    assert.equal(status.ok, true); assert.equal(status.package.name, 'hashcod-files'); assert.equal(status.package.run, `npx -y ${base}/npm/hashcod-files.tgz`);
    assert.deepEqual(status.tokens, []);
    const created = (await web('POST', { action: 'token.create', label: 'Prueba' }, A)).data;
    assert.match(created.token, /^hcf_[A-Za-z0-9_-]{32}$/); assert.equal(created.login, `npx -y ${base}/npm/hashcod-files.tgz login ${created.token}`);
    for (let i = 0; i < 4; i++) assert.equal((await web('POST', { action: 'token.create' }, A)).data.ok, true);
    assert.equal((await web('POST', { action: 'token.create' }, A)).status, 409, 'como mucho 5 tokens por cuenta');
    status = (await web('GET', null, A)).data; assert.equal(status.tokens.length, 5); assert(!JSON.stringify(status).includes(created.token), 'el token no se vuelve a mostrar');
    for (const t of status.tokens.filter(t => t.id !== created.id)) assert.equal((await web('POST', { action: 'token.revoke', id: t.id }, A)).data.ok, true);
    assert.equal((await web('POST', { action: 'token.revoke', id: created.id }, B)).status, 404, 'otra cuenta no revoca tus tokens');

    // 2) Vínculos reales en PostgreSQL: lo subido por A es de A; B no lo ve.
    php(`require 'hashcod-files-cli-lib.php'; hfcliRecordUpload('${A}', '${periodToken}', 'file_A_000000000001'); hfcliRecordUpload('${B}', '${crypto.randomUUID()}.y', 'file_B_000000000002');`);
    assert.equal(php(`require 'hashcod-files-cli-lib.php'; echo json_encode(hfcliOwnedIds('${A}'));`), '["file_A_000000000001"]');
    assert.equal(php(`require 'hashcod-files-cli-lib.php'; echo json_encode(hfcliOwnedIds('${B}'));`), '["file_B_000000000002"]');

    // 3) Terminal con el token: la cuenta, sus vínculos y ningún archivo ajeno.
    const who = (await term(created.token, 'GET', 'whoami')).data;
    assert.equal(who.ok, true); assert.equal(who.linked, 1); assert.equal(who.token.label, 'Prueba');
    assert.equal((await term(created.token, 'POST', 'download', { id: 'file_B_000000000002', code: 'cualquiera' })).status, 404, 'un archivo de otra cuenta no se descarga');
    assert.equal((await term('hcf_' + 'A'.repeat(32), 'GET', 'whoami')).status, 401, 'un token inventado no sirve');
    const files = await term(created.token, 'GET', 'files');
    assert.equal(files.status, 503); assert.match(files.data.error, /Files no responde/);

    // 4) El paquete real: servido por la plataforma, instalado y ejecutado con npx desde su URL.
    const tgz = Buffer.from(await (await fetch(base + '/npm/hashcod-files.tgz')).arrayBuffer());
    const tar = zlib.gunzipSync(tgz).toString('latin1');
    for (const name of ['package/package.json', 'package/bin/hashcod-files.js', 'package/origin.json', 'package/README.md', 'package/LICENSE']) assert(tar.includes(name), name);
    assert(tar.includes(JSON.stringify({ origin: base })), 'el paquete sabe a qué plataforma hablar');
    const home = path.join(tmp, 'home'); fs.mkdirSync(home);
    // Las autoridades del sistema más la del certificado de prueba (npm reemplaza la lista con cafile).
    const bundle = path.join(tmp, 'ca.pem');
    fs.writeFileSync(bundle, [process.env.SSL_CERT_FILE && process.env.SSL_CERT_FILE !== tls.certPath ? process.env.SSL_CERT_FILE : '', '/root/.ccr/ca-bundle.crt', '/etc/ssl/certs/ca-certificates.crt', tls.certPath]
      .filter(f => f && fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8')).join('\n'));
    // Asíncrono: el servidor HTTPS de la plataforma vive en este mismo proceso y tiene que poder responder a npm.
    const npx = (...args) => new Promise(resolve => {
      const child = spawn('npx', ['-y', `${base}/npm/hashcod-files.tgz`, ...args], { env: { ...process.env, HOME: home, USERPROFILE: home, npm_config_cafile: bundle,
        NODE_EXTRA_CA_CERTS: tls.certPath, npm_config_cache: path.join(tmp, 'npm-cache'), npm_config_update_notifier: 'false', npm_config_fund: 'false', npm_config_audit: 'false' } });
      let stdout = '', stderr = ''; child.stdout.on('data', c => stdout += c); child.stderr.on('data', c => stderr += c);
      const timer = setTimeout(() => child.kill('SIGTERM'), 180000);
      child.on('close', status => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
    });
    let run = await npx('--help');
    assert.equal(run.status, 0, run.stderr); assert.match(run.stdout, /hashcod-files 1\.0\.0 — tus archivos de Hashcod Codespace/);
    run = await npx('login', created.token);
    assert.equal(run.status, 0, run.stderr); assert.match(run.stdout, /Sesión guardada para HC4K/);
    const saved = path.join(home, '.hashcod', 'files.json');
    assert.equal(JSON.parse(fs.readFileSync(saved, 'utf8')).token, created.token);
    assert.equal(fs.statSync(saved).mode & 0o777, 0o600, 'el token solo lo lee tu usuario');
    run = await npx('whoami', '--json'); assert.equal(run.status, 0, run.stderr); assert.equal(JSON.parse(run.stdout).linked, 1);
    run = await npx('ls'); assert.equal(run.status, 1); assert.match(run.stderr, /Files no responde/);
    run = await npx('get', 'file_B_000000000002', '--code', 'x'); assert.equal(run.status, 1);
    run = await npx('ls', '--origin', 'http://inseguro.test'); assert.equal(run.status, 2); assert.match(run.stderr, /https:\/\//);
    // Revocar en la plataforma deja el token muerto también en el terminal.
    assert.equal((await web('POST', { action: 'token.revoke', id: created.id }, A)).data.ok, true);
    run = await npx('whoami'); assert.equal(run.status, 3); assert.match(run.stderr, /Token no válido o revocado/);

    // 5) La página: el componente entre Files y «Ver planes de Hashcod Pro»; crea un token y muestra el comando una vez.
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1360, height: 900 } });
    const consent = seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) });
    await ctx.addCookies(cookie(A).split('; ').map(pair => { const [name, value] = pair.split(/=(.*)/s); return { name, value, url: base, httpOnly: true, sameSite: 'Strict' }; })
      .concat([{ name: 'hashcod_policy_consent_v1', value: consent, url: base, httpOnly: true, sameSite: 'Strict' }]));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const badge = page.getByRole('button', { name: /hashcod-files/ }); await badge.waitFor({ timeout: 30000 });
    const order = await page.evaluate(() => { const t = document.querySelector('.hft'), p = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Ver planes de Hashcod Pro')); return t && p ? t.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING : 0; });
    assert(order, 'el componente va antes de «Ver planes de Hashcod Pro»');
    const gaps = await page.evaluate(() => { const files = document.querySelector('#d5FilesExplorer').getBoundingClientRect(), hft = document.querySelector('.hft').getBoundingClientRect(), plans = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Ver planes de Hashcod Pro')).getBoundingClientRect(); return { files: Math.round(hft.top - files.bottom), plans: Math.round(plans.top - hft.bottom) }; });
    assert(gaps.files >= 28, 'separado de Files: ' + gaps.files); assert(gaps.plans >= 20, 'separado del botón de planes: ' + gaps.plans);
    await badge.click();
    await page.getByRole('button', { name: 'Crear token' }).click();
    const login = await page.locator('.hft-fresh code').textContent();
    assert.match(login, new RegExp(`^npx -y ${base.replace(/[.:/]/g, '\\$&')}/npm/hashcod-files\\.tgz login hcf_[A-Za-z0-9_-]{32}$`));
    assert.equal((await term(login.split(' ').pop(), 'GET', 'whoami')).data.ok, true, 'el token de la página funciona en el terminal');
    await page.locator('.hft').scrollIntoViewIfNeeded();
    if (process.env.FILES_CLI_SHOTS) { fs.mkdirSync(process.env.FILES_CLI_SHOTS, { recursive: true }); await page.waitForTimeout(400); await page.locator('.hashcod-workspace-recommendation').screenshot({ path: path.join(process.env.FILES_CLI_SHOTS, 'terminal-files.png') }); }
    await page.getByRole('button', { name: 'Ya lo guardé' }).click();
    assert.equal(await page.locator('.hft-tokens li').count(), 1);
    assert.deepEqual(errors, []);
    console.log('Terminal de Files: tokens por cuenta (5 máx., revocables), vínculos en PostgreSQL por cuenta, el terminal no ve ni descarga archivos ajenos, paquete servido por la plataforma e instalado con npx (login, whoami, https obligatorio, token revocado), componente entre Files y «Ver planes».');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
