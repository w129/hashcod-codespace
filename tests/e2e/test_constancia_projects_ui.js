'use strict';
// «Publicar proyecto» in Mis constancias, in Chromium over HTTPS (php-cgi gateway, test TSA over HTTPS too): the account
// opens the project panel of its constancia, gets live slug feedback, creates the project, picks files — each is hashed
// in the browser and only the ones the constancia registers are uploaded (a foreign file is refused before sending) —,
// publishes (link to https://<slug>.p.<domain>), unpublishes and deletes with an inline confirmation. Desktop and phone.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { proAccountService } = require('./lib/pro-accounts');
const tls = trustedTls();
const { chromium } = require('playwright');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cst-projects-ui-'));
const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
execFileSync('bash', ['-c', `cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`], { stdio: 'pipe' });
fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
const sha = s => crypto.createHash('sha512').update(s).digest('hex');
const ADMIN_IP = '38.196.115.4';
const shots = process.env.SEAL_SHOT_DIR || os.tmpdir();

(async () => {
  const servers = [];
  let browser, serverId = '', php = null;
  try {
    const tsa = await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env: { TSA_DIR: tsaDir }, tls });
    servers.push(tsa);
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
      HASHCOD_TSA_URL: tsa.url + '/', HASHCOD_TSA2_URL: 'off', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
      RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
      // «Mis servidores» with https addresses (no Cloudflare call is made by these routes), servers in local files
      CLOUDFLARE_API_TOKEN: 'test-token', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_ZONE_ID: 'b'.repeat(32), HASHCOD_STATE_DATABASE_URL: '' };
    // Hashcod Pro comes from the account's grant on the server (lib/pro-accounts.js): Ana has one.
    const pro = await proAccountService({ tls, uids: ['11111111-2222-4333-8444-555555555555'] });
    servers.push(pro.server); Object.assign(env, pro.env);
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    assert(base.startsWith('https://'), 'HTTPS only');
    php = (code, args = []) => execFileSync('php', ['-r', code, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", [JSON.stringify(o)]);
    const gate = '__Host-hashcod_admin_ticket=' + php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', [ADMIN_IP]);

    // the admin issues a batch constancia (a small website) to Ana
    const files = { 'index.html': '<!doctype html><h1>Mi obra</h1><script src="js/app.js"></script>', 'js/app.js': 'document.body.dataset.ok = "1";' };
    const r = await fetch(base + '/api/constancia/seal', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: gate, 'X-L8-Render-CF-IP': ADMIN_IP },
      body: JSON.stringify({ holderType: 'persona_fisica', holderName: 'Ana Creadora', assetName: 'Mi Web Única', assetType: 'output', version: '1', aiUse: 'generated', visibility: 'public', declaration: true,
        ownerEmail: 'ana@example.com', manifest: Object.entries(files).map(([p, c]) => ({ path: p, sha512: sha(c) })) }) });
    const sealed = await r.json();
    assert(sealed.ok, 'sealed: ' + JSON.stringify(sealed));
    const number = sealed.number;
    // the files Ana picks: the two registered ones (in a folder, as a browser gives them) and one that is not
    const local = path.join(tmp, 'mi-web'); fs.mkdirSync(path.join(local, 'js'), { recursive: true });
    for (const [p, c] of Object.entries(files)) fs.writeFileSync(path.join(local, p), c);
    fs.writeFileSync(path.join(local, 'notas.txt'), 'esto no está en la constancia');

    // one public, online server of Ana's in «Mis servidores» (mode B)
    serverId = 'nui' + crypto.randomBytes(4).toString('hex');
    php(`require 'hashcod-nodes-lib.php'; hnodesPut('node:' . $argv[1], ['id' => $argv[1], 'number' => 9701, 'name' => 'Mi backend', 'owner_uid' => '11111111-2222-4333-8444-555555555555', 'owner_email' => 'ana@example.com', 'status' => 'active', 'visibility' => 'public', 'port' => 3000, 'created_at' => time(), 'owner_pro_until' => time() + 86400]); hnodesPut('seen:' . $argv[1], ['at' => time() + 3600]);`, [serverId]);
    browser = await chromium.launch();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height: 900 } });
      await context.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: '11111111-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await context.newPage();
      await page.route('**/api/platform-period', route => route.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.route('**/api/hashcod-shared-*', route => route.fulfill({ json: { ok: true, files: [], state: {}, text: '', updatedAt: 0 } }));
      await page.goto(base + '/#constancias', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(`.hst-mine li:has-text("${number}")`, { timeout: 30000 });

      // open the panel: live slug feedback, suggested from the asset name, preview of the https address
      await page.click('.hst-mine button:has-text("Publicar como proyecto")');
      await page.waitForSelector('.hst-project-create');
      assert.equal(await page.locator('#hst-title').textContent(), `Proyecto de ${number}`);
      const slug = page.locator('.hst-project-slug input');
      assert.equal(await slug.inputValue(), 'mi-web-unica', 'the address is suggested from the asset name (accents and spaces handled)');
      assert.equal(await page.evaluate(() => document.activeElement?.closest('.hst-project-slug') !== null), true, 'focus lands on the address field');
      await slug.fill('www');
      assert((await page.locator('.hst-project-create [role=alert]').innerText()).includes('reservado'), 'reserved names are flagged while typing');
      await slug.fill('Mi Web!');
      assert.equal(await slug.inputValue(), 'miweb', 'only lowercase letters, digits and hyphens can be typed');
      await slug.fill('mi-web');
      assert((await page.locator('#hst-project-url').innerText()).includes('https://mi-web.p.hashcodcodespace.dev'), 'https preview of the address');
      await page.click('.hst-project-create button[type=submit]');
      await page.waitForSelector('.hst-project-head', { timeout: 60000 })
        .catch(async e => { throw new Error('after create: ' + (await page.locator('#d5SealTool').innerText().catch(() => 'no dialog')).slice(0, 500)); });
      assert.equal((await page.locator('.hst-project-committed li').allInnerTexts()).filter(t => t.includes('Falta')).length, 2, 'both registered files are listed as missing');
      assert(await page.locator('button:has-text("Publicar proyecto")').isDisabled(), 'nothing to publish before uploading');

      // pick the folder: hashed here, the foreign file is refused before sending, the two registered files go up
      await page.setInputFiles('.hst-project-drop input[webkitdirectory]', local);
      await page.waitForFunction(() => document.querySelectorAll('.hst-project-queue li.is-done').length === 2 && document.querySelectorAll('.hst-project-queue li.is-mismatch').length === 1, null, { timeout: 90000 })
        .catch(async e => { throw new Error('queue: ' + JSON.stringify(await page.locator('.hst-project-queue li').allInnerTexts()) + ' — ' + e.message.split('\n')[0]); });
      assert((await page.locator('.hst-project-queue li.is-mismatch').innerText()).includes('notas.txt'), 'the file the constancia does not register is not uploaded');
      assert.equal(await page.locator('.hst-project-committed li.is-done').count(), 2, 'both registered files are now uploaded');
      assert((await page.locator('.hst-project-usage').innerText()).includes('Este mes: 0 visitas'), 'the panel shows this month\'s visits and traffic');
      if (width === 390) {
        const overflow = await page.evaluate(() => { const box = document.querySelector('#d5SealTool'); const right = box.getBoundingClientRect().right + 1;
          return [...box.querySelectorAll('*')].filter(n => n.getBoundingClientRect().right > right).slice(0, 5).map(n => n.tagName + '.' + n.getAttribute('class')); });
        assert.deepEqual(overflow, [], 'the project panel fits a phone');
      }
      if (width === 1280) {
        // mode B: link the server; the verification shows it as declared by the owner; unlink
        await page.waitForSelector('.hst-server-pick select');
        await page.selectOption('.hst-server-pick select', serverId);
        await page.click('.hst-server-pick button:has-text("Vincular")');
        await page.waitForSelector('.hst-server-row:has-text("Mi backend")');
        assert((await page.locator('.hst-server-row').innerText()).includes('En línea'), 'linked server shown with its state');
        const pub = await (await fetch(`${base}/api/constancia/public/${number}`)).json();
        assert.deepEqual(pub.server, { url: 'https://s9701.hashcodcodespace.dev', online: true, declared: true }, 'the public JSON names the owner\'s server');
        const html = await (await fetch(`${base}/verify/${number}`)).text();
        assert(html.includes('Servidor del titular') && html.includes('Servidor declarado por el titular') && html.includes('href="https://s9701.hashcodcodespace.dev/" target="_blank" rel="noopener noreferrer">Proyecto en vivo ↗</a>'), 'the verification page shows the declared server with its warning');
        await page.locator('.hst-server').screenshot({ path: path.join(shots, 'seal-project-server-1280.png') });
        await page.click('.hst-server-row button:has-text("Desvincular")');
        await page.waitForSelector('.hst-server-pick select');
        assert(!('server' in (await (await fetch(`${base}/api/constancia/public/${number}`)).json())), 'unlinked: no longer public');
      }
      await page.screenshot({ path: path.join(shots, `seal-project-${width}.png`), fullPage: true });

      // publish → status, link; unpublish; delete with an inline confirmation
      await page.click('button:has-text("Publicar proyecto")');
      await page.waitForSelector('.hst-project-head .hst-badge:has-text("Publicado")', { timeout: 60000 })
        .catch(async e => { throw new Error('after publish: ' + (await page.locator('#d5SealTool .hst-project').innerText().catch(() => 'no panel')).slice(-500)); });
      assert.equal(await page.getAttribute('.hst-project-head a.htk-button', 'href'), 'https://mi-web.p.hashcodcodespace.dev', '«Ver proyecto ↗» opens its https address');
      assert((await page.locator('.hst-project-ok').innerText()).includes('Publicado'), 'confirmation announced');
      await page.click('button:has-text("Retirar publicación")');
      await page.waitForSelector('.hst-project-head .hst-badge:has-text("Borrador")');
      await page.click('button:has-text("Volver a mis constancias")');
      assert.equal(await page.locator('.hst-mine button.hst-project-open').innerText(), 'Proyecto · borrador', 'the list shows the project state');
      await page.click('.hst-mine button.hst-project-open');
      await page.click('button:has-text("Eliminar proyecto")');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Sí, eliminar', 'the confirmation takes the focus');
      await page.click('button:has-text("Sí, eliminar")');
      await page.waitForSelector('.hst-project-create');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.hst-mine button:has-text("Publicar como proyecto")');
      if (width === 390) {
        // a deployment whose shared store is not configured yet: the panel says so and nothing can be created or uploaded
        await page.route('**/api/constancia/mine/projects', async route => {
          if (route.request().method() !== 'GET') return route.continue();
          const res = await route.fetch(); const json = await res.json();
          await route.fulfill({ response: res, json: { ...json, ready: false } });
        });
        await page.keyboard.press('Escape');   // closes Mis constancias; reopening it reloads its data
        await page.waitForSelector('#d5SealTool', { state: 'detached' });
        await page.click('#d5SealTrigger');
        // after a long run the per-IP API limiter may answer 429 once: the list then offers «Reintentar»
        for (let i = 0; i < 4 && !(await page.locator(`.hst-mine li:has-text("${number}")`).count()); i++) {
          await page.locator(`.hst-mine li:has-text("${number}"), .htk-error button:has-text("Reintentar")`).first().waitFor({ timeout: 15000 }).catch(() => {});
          if (await page.locator('.htk-error button:has-text("Reintentar")').count()) { await page.waitForTimeout(11000); await page.click('.htk-error button:has-text("Reintentar")'); }
        }
        await page.waitForSelector(`.hst-mine li:has-text("${number}")`, { timeout: 15000 })
          .catch(async e => { throw new Error('reopened: ' + (await page.locator('#d5SealTool').innerText().catch(() => 'no dialog')).slice(0, 400)); });
        await page.click('.hst-mine button:has-text("Publicar como proyecto")');
        await page.waitForSelector('.hst-project-pending');
        assert((await page.locator('.hst-project-pending').innerText()).includes('se está activando'), 'the panel says publishing is being activated');
        assert(await page.locator('.hst-project-create button[type=submit]').isDisabled(), 'creating waits for the shared store');
      }
      await context.close();
    }
    console.log('Constancia projects UI (HTTPS, Chromium): suggested address with live checks, folder hashed in the browser (foreign file refused before sending), link and unlink a server (mode B, shown on /verify as declared), publish, unpublish, delete; desktop and phone OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (serverId && php) try { php(`require 'hashcod-nodes-lib.php'; hnodesDel('node:' . $argv[1]); hnodesDel('seen:' . $argv[1]);`, [serverId]); } catch {}
    if (browser) await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
