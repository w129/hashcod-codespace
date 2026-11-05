'use strict';
// /integraciones: public developer guide. Strict CSP, issuer domain filled in, copy buttons, phone and desktop
// layout, and the published PHP webhook example really verifies signatures (run as a live receiver).
// Everything is served over HTTPS (local TLS front with a throwaway certificate): the SDK installs from https:// URLs.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsFront } = require('./lib/https-front');
const tls = trustedTls();   // re-runs this test once with the local test CA trusted (Node, Python, npm, pip)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cvd-'));
const appPort = 33000 + Math.floor(Math.random() * 3000), hookPort = appPort + 3001;
const env = { ...process.env, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40) };
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { env, cwd: root, stdio: 'ignore' });
let target = '', hookUrl = '';
// npm and pip honour HTTPS_PROXY; the local test servers are reached directly
// npm and pip must run asynchronously: the HTTPS front lives in this process and a *Sync call would freeze it
const run = require('node:util').promisify(require('node:child_process').execFile);
const local = { ...process.env, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const decode = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');

(async () => {
  const browser = await chromium.launch({ headless: true });
  let hook; const fronts = [];
  try {
    fronts.push(await httpsFront(appPort, tls), await httpsFront(hookPort, tls));
    [target, hookUrl] = fronts.map(f => f.url);
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + '/robots.txt')).ok) break; } catch {} await sleep(150); }
    const r = await fetch(target + '/integraciones');
    const html = await r.text();
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-security-policy'), /default-src 'none'/, 'strict CSP');
    for (const text of ['verify-batch', '.jsonld', 'X-Hashcod-Signature', 'Node.js', 'Python', 'PHP', 'hcod verify', 'https://hashcodcodespace.dev/api/constancia/public/verify-batch'])
      assert(html.includes(text), 'guide mentions ' + text);
    assert(!html.includes('{BASE}'), 'the issuer domain is filled in everywhere');
    assert(html.includes('npm install https://hashcodcodespace.dev/sdk/hashcod-constancia-1.0.1.tgz') && html.includes('pip install https://hashcodcodespace.dev/sdk/hashcod_constancia-1.0.1-py3-none-any.whl'), 'the SDK installs from the issuer domain');
    // the SDK downloads the guide links to exist, are deterministic and install as is
    assert(target.startsWith('https://'), 'the test talks HTTPS only');
    const tgz = Buffer.from(await (await fetch(target + '/sdk/hashcod-constancia-1.0.1.tgz')).arrayBuffer());
    assert(tgz.equals(Buffer.from(await (await fetch(target + '/sdk/hashcod-constancia-1.0.1.tgz')).arrayBuffer())), 'npm tarball is byte-identical on every download');
    // npm installs the SDK straight from its https:// URL, trusting only the local test CA
    fs.mkdirSync(path.join(tmp, 'npm-app')); fs.writeFileSync(path.join(tmp, 'npm-app/package.json'), '{"name":"app","version":"1.0.0","private":true}');
    await run('npm', ['install', '--no-audit', '--no-fund', '--cafile', tls.certPath, `${target}/sdk/hashcod-constancia-1.0.1.tgz`], { cwd: path.join(tmp, 'npm-app'), timeout: 60000, env: local });
    assert.equal(typeof require(path.join(tmp, 'npm-app/node_modules/hashcod-constancia')).verifyConstancia, 'function', 'npm install from the https:// URL works');
    fs.writeFileSync(path.join(tmp, 'sdk.tgz'), tgz); fs.mkdirSync(path.join(tmp, 'npm'));
    require('node:child_process').execFileSync('tar', ['xzf', path.join(tmp, 'sdk.tgz'), '-C', path.join(tmp, 'npm')]);
    assert.equal(typeof require(path.join(tmp, 'npm/package')).verifyCredential, 'function', 'the npm package loads');
    const whl = await fetch(target + '/sdk/hashcod_constancia-1.0.1-py3-none-any.whl');
    assert(whl.ok && whl.headers.get('content-type') === 'application/zip');
    fs.writeFileSync(path.join(tmp, 'hashcod_constancia-1.0.1-py3-none-any.whl'), Buffer.from(await whl.arrayBuffer()));
    // pip installs the wheel straight from its https:// URL as well
    await run('python3', ['-m', 'pip', 'install', '-q', '--no-index', '--no-deps', '--disable-pip-version-check', '--cert', tls.certPath, '--target', path.join(tmp, 'py'), `${target}/sdk/hashcod_constancia-1.0.1-py3-none-any.whl`], { timeout: 60000, env: local });
    assert.equal(require('node:child_process').execFileSync('python3', ['-I', '-c', 'import sys; sys.path.insert(0, sys.argv[1]); import hashcod_constancia as h; print(h.__version__)', path.join(tmp, 'py')], { encoding: 'utf8' }).trim(), '1.0.1', 'pip installs the wheel (RECORD hashes verified)');
    assert.equal((await fetch(target + '/sdk/otra-cosa.tgz')).status, 404, 'only the published SDK files are served');
    const caddy = fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8'), staticBlock = caddy.slice(caddy.indexOf('@static {'), caddy.indexOf('handle @static'));
    assert.match(staticBlock, /not path \/badge\/\* \/sdk\/\*/, 'Caddy hands /badge/*.svg and /sdk/*.js to PHP instead of looking for files');

    // the published PHP receiver, extracted from the page and run as is
    const php = decode(html.match(/<pre data-lang="php"><code>([\s\S]*?)<\/code><\/pre>/)[1]);
    fs.writeFileSync(path.join(tmp, 'receiver.php'), php);
    const secret = 'whsec_' + crypto.randomBytes(24).toString('hex');
    hook = spawn('php', ['-S', `127.0.0.1:${hookPort}`, path.join(tmp, 'receiver.php')], { env: { ...process.env, HASHCOD_WEBHOOK_SECRET: secret }, stdio: 'ignore' });
    await sleep(600);
    const send = (body, ts, sig) => fetch(`${hookUrl}/`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hashcod-Timestamp': String(ts), 'X-Hashcod-Signature': sig }, body });
    const body = JSON.stringify({ id: 'd1', event: 'constancia.issued', data: { number: 'HC-2026-000001', nota: 'título' } }), now = Math.floor(Date.now() / 1000);
    const sign = (ts, b) => 'sha256=' + crypto.createHmac('sha256', secret).update(ts + '.' + b).digest('hex');
    assert.equal((await send(body, now, sign(now, body))).status, 204, 'a correctly signed webhook is accepted');
    assert.equal((await send(body + ' ', now, sign(now, body))).status, 401, 'a modified body is rejected');
    assert.equal((await send(body, now - 900, sign(now - 900, body))).status, 401, 'an old timestamp is rejected');

    for (const width of [390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, ignoreHTTPSErrors: true });   // local test certificate
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: target });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto(target + '/integraciones');
      await page.locator('#webhooks').waitFor();
      assert.equal(await page.locator('.cvd-code').count(), 11, 'eleven copyable examples');
      await page.locator('.cvd-copy').first().click();
      await page.locator('.cvd-copy.ok').first().waitFor();
      assert.match(await page.evaluate(() => navigator.clipboard.readText()), /verify-batch/, 'the copy button copies the example');
      await page.click('.cvd-nav a[href="#webhooks"]');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no page-level horizontal scroll at ${width}px`);
      assert.deepEqual(errors, []);
      if (process.env.DOCS_SHOT_DIR) await page.screenshot({ path: path.join(process.env.DOCS_SHOT_DIR, `integraciones-${width}.png`), fullPage: true });
      await context.close();
    }
    // linked from the batch page
    assert((await (await fetch(target + '/verificar-lote')).text()).includes('href="/integraciones"'), '/verificar-lote links the guide');
    console.log('Integrations guide: CSP, domain, copy buttons, phone and desktop, live PHP receiver OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); fronts.forEach(f => f.close()); app.kill(); hook?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
