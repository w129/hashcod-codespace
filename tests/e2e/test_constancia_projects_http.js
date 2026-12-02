'use strict';
// Tokenized projects (mode A) API, HTTPS end to end (local HTTPS server running PHP through php-cgi; the test TSA is
// served the same way): the admin issues two constancias (one file, one batch) to an account; the account creates a
// project, uploads only the files the constancia commits to, publishes, lists, unpublishes and deletes. Refused:
// other accounts, cross-site requests, non-Pro accounts, files that do not match, unsafe paths, revoked constancias.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const https = require('node:https'), tlsMod = require('node:tls');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { proAccountService } = require('./lib/pro-accounts');
const tls = trustedTls();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-projects-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
execFileSync('bash', ['-c', `cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`], { stdio: 'pipe' });
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const sha = s => crypto.createHash('sha512').update(s).digest('hex');
// the platform's per-IP API limiter may answer 429 when this test calls it fast from 127.0.0.1: wait as told and retry
const rawFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => { for (let i = 0; ; i++) { const r = await rawFetch(url, opts); if (r.status !== 429 || i >= 4) return r; await new Promise(d => setTimeout(d, Math.min(15, Math.max(1, Number(r.headers.get('retry-after')) || 5)) * 1000)); } };
const ADMIN_IP = '38.196.115.4';

(async () => {
  const servers = [], cleanups = [];
  try {
    const tsa = await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env: { TSA_DIR: tsaDir }, tls });
    servers.push(tsa);
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
      HASHCOD_TSA_URL: tsa.url + '/', HASHCOD_TSA2_URL: 'off', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
      RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', HASHCOD_PROJECT_MAX_FILE_BYTES: '200', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
    // Hashcod Pro comes from the account's grant on the server (lib/pro-accounts.js): Ana and the other account have one; the free account does not.
    const pro = await proAccountService({ tls, uids: ['11111111-2222-4333-8444-555555555555', '99999999-2222-4333-8444-555555555555'] });
    servers.push(pro.server); Object.assign(env, pro.env);
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    assert(base.startsWith('https://') && tsa.url.startsWith('https://'), 'HTTPS only, including the time-stamp authority');
    const php = (code, args = []) => execFileSync('php', ['-r', code, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", [JSON.stringify(o)]);
    const gate = '__Host-hashcod_admin_ticket=' + php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', [ADMIN_IP]);
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const cookieFor = (uid, email, pro = true) => [
      `hashcod_platform_period_v1=${seal({ kind: 'platform-period-v1', host, state: 'active', subscription: pro ? { tier: 'pro', expiresAt: exp + 800000 } : null, days: 10, expiresAt: exp, proExpiresAt: pro ? exp : 0, token: 't' })}`,
      `hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) })}`,
      `hashcod_auth_v1=${seal({ kind: 'auth-v1', host, uid, email, exp, ca: 0, ep: 0 })}`].join('; ');
    const ANA = cookieFor('11111111-2222-4333-8444-555555555555', 'ana@example.com');
    const OTHER = cookieFor('99999999-2222-4333-8444-555555555555', 'otra@example.com');
    const FREE = cookieFor('77777777-2222-4333-8444-555555555555', 'libre@example.com', false);   // an account without a Pro grant
    const api = (p, { cookie = ANA, origin = base, json, raw, method } = {}) => fetch(base + p, { method: method || (json || raw ? 'POST' : 'GET'),
      headers: { Cookie: cookie, Origin: origin, ...(json ? { 'Content-Type': 'application/json' } : {}), ...(raw !== undefined ? { 'Content-Type': 'application/octet-stream' } : {}) },
      body: json ? JSON.stringify(json) : raw });
    const upload = (number, filePath, bytes, opts = {}) => api(`/api/constancia/mine/projects/file?number=${number}&path=${encodeURIComponent(filePath)}`, { raw: Buffer.from(bytes), ...opts });

    // the admin issues two constancias to Ana: one file, and a batch (a small website)
    const files = { 'index.html': '<!doctype html><h1>Mi obra</h1><script src="js/app.js"></script>', 'js/app.js': 'document.body.dataset.ok = "1";', 'img/logo.svg': '<svg viewBox="0 0 1 1"/>' };
    const sealAs = async body => { const r = await fetch(base + '/api/constancia/seal', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: gate, 'X-L8-Render-CF-IP': ADMIN_IP }, body: JSON.stringify(body) }); const j = await r.json(); assert(j.ok, 'sealed: ' + JSON.stringify(j)); return j.number; };
    const form = { holderType: 'persona_fisica', holderName: 'Ana Creadora', assetType: 'output', version: '1', aiUse: 'generated', visibility: 'public', declaration: true, ownerEmail: 'ana@example.com' };
    const single = await sealAs({ ...form, assetName: 'Poema', digest: sha('un poema') });
    const site = await sealAs({ ...form, assetName: 'Mi web', manifest: Object.entries(files).map(([p, c]) => ({ path: p, sha512: sha(c) })) });

    // create
    let r = await api('/api/constancia/mine/projects', { json: { action: 'create', number: site, slug: 'mi-web' }, origin: 'https://evil.example' });
    assert.equal(r.status, 403, 'cross-site create refused');
    r = await api('/api/constancia/mine/projects', { json: { action: 'create', number: site, slug: 'mi-web' }, cookie: FREE });
    assert.equal(r.status, 403, 'creating needs Hashcod Pro');
    r = await api('/api/constancia/mine/projects', { json: { action: 'create', number: site, slug: 'mi-web' }, cookie: OTHER });
    assert.equal(r.status, 404, 'another account cannot use this constancia');
    r = await api('/api/constancia/mine/projects', { json: { action: 'create', number: site, slug: 'www' } });
    assert(r.status === 422 && (await r.json()).error.includes('reservado'), 'reserved slug refused');
    r = await api('/api/constancia/mine/projects', { json: { action: 'create', number: site, slug: 'mi-web' } });
    let j = await r.json();
    assert(r.status === 201 && j.project.url === 'https://mi-web.p.hashcodcodespace.dev' && j.project.status === 'draft' && j.project.missing.length === 3, 'project created as a draft, three files to upload: ' + JSON.stringify(j));

    // uploads: only the committed bytes, at the committed paths
    r = await api(`/api/constancia/mine/projects/file?number=${site}&path=index.html`, { json: { x: 1 } });
    assert.equal(r.status, 415, 'uploads must be raw bytes');
    r = await upload(site, 'index.html', '<h1>otra cosa</h1>');
    assert(r.status === 422 && (await r.json()).error.includes('no coincide'), 'bytes that do not match are refused');
    r = await upload(site, '../x.html', files['index.html']);
    assert.equal(r.status, 422, 'unsafe paths refused');
    r = await upload(site, 'index.html', files['index.html'], { cookie: OTHER });
    assert.equal(r.status, 404, 'another account cannot upload');
    r = await upload(site, 'index.html', files['index.html'], { origin: 'https://evil.example' });
    assert.equal(r.status, 403, 'cross-site upload refused');
    for (const [p, c] of Object.entries(files)) { r = await upload(site, p, c); assert.equal(r.status, 201, 'uploaded ' + p); j = await r.json(); }
    assert(j.project.missing.length === 0 && j.project.files.length === 3, 'all three files present');
    r = await upload(site, 'index.html', 'x'.repeat(300));
    assert(r.status === 422 && (await r.json()).error.includes('tamaño máximo'), 'per-file size limit');

    // publish, list, unpublish, delete
    r = await api('/api/constancia/mine/projects', { json: { action: 'publish', number: site } });
    assert(r.ok && (await r.json()).project.status === 'published', 'published');
    // served from its own origin https://mi-web.p.<domain>: the Host names the project, the certificate is still checked for 127.0.0.1
    const visit = (slug, p, headers = {}) => new Promise((resolve, reject) => {
      const u = new URL(base);
      const q = https.request({ hostname: u.hostname, port: u.port, path: p, method: headers.method || 'GET', headers: { Host: `${slug}.p.hashcodcodespace.dev`, Cookie: ANA, ...headers },
        checkServerIdentity: (_, cert) => tlsMod.checkServerIdentity(u.hostname, cert) }, res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c).toString() })); });
      q.on('error', reject); q.end();
    });
    let v = await visit('mi-web', '/');
    assert(v.status === 200 && v.body === files['index.html'] && v.headers['content-type'] === 'text/html; charset=utf-8', 'the project is served at / from its origin: ' + v.status);
    assert(/^sandbox allow-scripts/.test(v.headers['content-security-policy']) && !v.headers['content-security-policy'].includes('allow-same-origin'), 'sandboxed, opaque origin');
    assert(v.headers['x-content-type-options'] === 'nosniff' && v.headers['referrer-policy'] === 'no-referrer' && v.headers['hashcod-constancia'] === site && v.headers.link.includes(`https://hashcodcodespace.dev/verify/${site}`), 'isolation headers and the link to the verification');
    assert(!v.headers['set-cookie'], 'no cookie is ever set on a project origin, even when the visitor sends the platform cookies');
    v = await visit('mi-web', '/js/app.js');
    assert(v.status === 200 && v.headers['content-type'] === 'text/javascript; charset=utf-8' && v.body === files['js/app.js'], 'its scripts are served as JavaScript');
    assert.equal((await visit('mi-web', '/js/app.js', { 'If-None-Match': v.headers.etag })).status, 304, 'revalidation by the SHA-512 ETag');
    v = await visit('mi-web', '/api/constancia/mine/projects');
    assert(v.status === 404 && !v.body.includes('"ok"'), 'the platform API does not exist on a project origin, even with the account cookies');
    assert.equal((await visit('nadie', '/')).status, 404, 'unknown projects: own 404');
    // this month's traffic, counted from the real visits above
    j = await (await api('/api/constancia/mine/projects')).json();
    const usage = j.projects.find(x => x.slug === 'mi-web').usage;
    assert(usage.hits >= 1 && usage.bytes >= files['index.html'].length + files['js/app.js'].length && usage.limit === 5000000000 && usage.over === false, 'the owner sees this month\'s visits and traffic: ' + JSON.stringify(usage));
    // in a real browser: the project's script runs, in an opaque origin with no cookies or storage of its own. This sandbox's
    // network refuses made-up host names, so the browser's requests to the project origin are answered with the real
    // server's responses (fetched over HTTPS with that Host), headers included: Chromium enforces our CSP sandbox itself.
    const { chromium } = require('playwright');
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext()).newPage();
      await page.route('https://mi-web.p.hashcodcodespace.dev/**', async route => {
        const res = await visit('mi-web', new URL(route.request().url()).pathname);
        await route.fulfill({ status: res.status, headers: res.headers, body: res.body });
      });
      await page.goto('https://mi-web.p.hashcodcodespace.dev/');
      await page.waitForFunction(() => document.body && document.body.dataset.ok === '1', null, { timeout: 15000 });
      const seen = await page.evaluate(() => { let storage = 'available'; try { localStorage.length; } catch { storage = 'blocked'; } let cookie = 'available'; try { document.cookie; } catch { cookie = 'blocked'; } return { origin: window.origin, storage, cookie }; });
      assert.deepEqual(seen, { origin: 'null', storage: 'blocked', cookie: 'blocked' }, 'the page runs sandboxed: ' + JSON.stringify(seen));
    } finally { await browser.close(); }
    // the public verification shows the hosted project (JSON and page), opening it without a referrer
    j = await (await fetch(`${base}/api/constancia/public/${site}`)).json();
    assert.deepEqual(j.project, { url: 'https://mi-web.p.hashcodcodespace.dev', slug: 'mi-web' }, 'the public JSON names the hosted project');
    let html = await (await fetch(`${base}/verify/${site}`)).text();
    assert(html.includes('<section class="cv-project"') && html.includes('href="https://mi-web.p.hashcodcodespace.dev/" target="_blank" rel="noopener noreferrer">Ver proyecto ↗</a>'), 'the verification page links «Ver proyecto ↗»');
    assert(!/<script(?![^>]*\bsrc=)/.test(html.split('aria-labelledby="cv-project-title"')[1].split('</section>')[0]), 'no inline script in the card (strict CSP)');
    j = await (await api('/api/constancia/mine/projects')).json();
    assert(j.ok && j.projects.length === 1 && j.projects[0].slug === 'mi-web' && j.domain === 'p.hashcodcodespace.dev' && j.limits.perAccount === 3, 'listed with domain and limits');
    assert.equal((await (await api('/api/constancia/mine/projects', { cookie: OTHER })).json()).projects.length, 0, 'another account sees no projects');
    // a single-file constancia: any safe path, only its bytes
    await api('/api/constancia/mine/projects', { json: { action: 'create', number: single, slug: 'poema' } });
    assert.equal((await upload(single, 'poema.txt', 'un poema')).status, 201, 'the single registered file is accepted');
    await new Promise(d => setTimeout(d, 10500));   // stay under the per-IP API burst limit (40 requests / 10 s)
    // revoking the constancia blocks uploads and publishing
    r = await fetch(base + '/api/constancia/revoke', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: gate, 'X-L8-Render-CF-IP': ADMIN_IP }, body: JSON.stringify({ number: single, reason: 'prueba' }) });
    assert(r.ok, 'admin revokes: ' + (await r.clone().text()).slice(0, 120));
    assert.equal((await upload(single, 'poema.txt', 'un poema')).status, 410, 'no uploads to a revoked constancia');
    r = await api('/api/constancia/mine/projects', { json: { action: 'publish', number: single } });
    assert(r.status === 422 && (await r.json()).error.includes('revocada'), 'a revoked constancia cannot be published');
    // reported through /denunciar's API, taken down by the administrator (451), restored as a draft
    // the administrator's report routes answer only on the platform's own host (as tests/e2e/test_nodes_abuse.cjs calls them)
    const adminCall = (method, p, body) => new Promise((resolve, reject) => {
      const u = new URL(base), data = body ? JSON.stringify(body) : null;
      const q = https.request({ hostname: u.hostname, port: u.port, path: p, method, checkServerIdentity: (_, cert) => tlsMod.checkServerIdentity(u.hostname, cert),
        headers: { Host: 'hashcodcodespace.dev', 'X-L8-Render-CF-IP': ADMIN_IP, Cookie: gate, ...(data ? { Origin: 'https://hashcodcodespace.dev', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : { 'Sec-Fetch-Site': 'same-origin' }) } },
        res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => { const text = Buffer.concat(c).toString(); let json = {}; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json }); }); });
      q.on('error', reject); if (data) q.write(data); q.end();
    });
    r = await fetch(base + '/api/nodes/report', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, 'X-Requested-With': 'XMLHttpRequest' },
      body: JSON.stringify({ server: 'https://mi-web.p.hashcodcodespace.dev/', reason: 'phishing', details: 'Pide contraseñas haciéndose pasar por un banco' }) });
    j = await r.json();
    assert(j.ok, 'a project is reported through the public report API: ' + JSON.stringify(j));
    const reportId = j.id;
    cleanups.push(() => php("require 'hashcod-nodes-lib.php'; hnodesDel('report:' . $argv[1]);", [reportId]));
    j = (await adminCall('GET', '/api/admin/node-reports')).json;
    const reported = (j.reports || []).find(x => x.id === reportId);
    assert(reported && reported.project && reported.project.slug === 'mi-web', 'the administrator sees the project report: ' + JSON.stringify(j).slice(0, 600));
    assert((await adminCall('POST', '/api/admin/node-report', { id: reportId, action: 'suspend', note: 'prueba' })).json.ok, 'the administrator takes it down');
    v = await visit('mi-web', '/');
    assert(v.status === 451 && v.body.includes('Retirado por el administrador') && !v.headers['set-cookie'], 'a taken-down project answers 451 with its own page');
    r = await api('/api/constancia/mine/projects', { json: { action: 'publish', number: site } });
    assert(r.status === 422 && (await r.json()).error.includes('retiró'), 'the owner cannot republish it');
    j = await (await api('/api/constancia/mine/projects')).json();
    const mineWeb = () => j.projects.find(x => x.slug === 'mi-web');
    assert(mineWeb().status === 'taken_down' && mineWeb().takedownReason.includes('prueba'), 'the owner sees it taken down, with the reason');
    assert((await adminCall('POST', '/api/admin/node-report', { id: reportId, action: 'restore' })).json.ok, 'the administrator restores it');
    j = await (await api('/api/constancia/mine/projects')).json();
    assert.equal(mineWeb().status, 'draft', 'restored as a draft');
    r = await api('/api/constancia/mine/projects', { json: { action: 'publish', number: site } });
    assert(r.ok, 'the owner can publish it again');
    await new Promise(d => setTimeout(d, 10500));   // stay under the per-IP API burst limit (40 requests / 10 s)
    r = await api('/api/constancia/mine/projects', { json: { action: 'unpublish', number: site } });
    assert.equal((await r.json()).project.status, 'draft', 'unpublished');
    assert.equal((await visit('mi-web', '/')).status, 404, 'an unpublished project is no longer served');
    assert(!(await (await fetch(`${base}/verify/${site}`)).text()).includes('cv-project-title') && !('project' in (await (await fetch(`${base}/api/constancia/public/${site}`)).json())), 'once unpublished, the verification no longer shows it (the «Proyecto alojado» card; the HSC card shares its style)');
    r = await api('/api/constancia/mine/projects', { json: { action: 'delete', number: single } });
    assert((await r.json()).project === null, 'deleted');
    console.log('Constancia projects (HTTPS): create, verified uploads, limits, publish, served from its isolated origin, reported, taken down (451) and restored, list, revoke, unpublish, delete OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { cleanups.forEach(f => { try { f(); } catch {} }); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
