'use strict';
// Accounts by xu.dni only, end to end: the real PHP router (HASHCOD_REQUIRE_LOGIN=1) in front of stand-ins for Supabase Auth (GoTrue + admin API)
// and Supabase Storage, with the REAL ML-DSA-87 (Dilithium-5) + Ed448 engines (scripts/*_access.py), driven in Chromium (1280 and 390 px).
// Covers: no GitHub and no e-mail/password on the screen or on the server; one tap on the icon creates the account (no invitation) and hands over
// a single file named xu.dni; every account gets a different random key; the xu.dni signs in; another account's or a forged file does not;
// the account starts on the free trial with no Pro; sign-up is rate limited; the session cookie is HttpOnly.
// Needs python3 with pqcrypto and cryptography on PATH (as in the image's /opt/l8-py).
const assert = require('node:assert/strict');
const http = require('node:http'), crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const shots = process.env.XU_DNI_SHOT_DIR || os.tmpdir();

// ---- Supabase stand-in: GoTrue (public + admin) and Storage, in memory
const users = new Map(), objects = new Map(); let bucket = false; const seen = { authorize: 0, signup: 0 };
const pub = u => ({ id: u.id, email: u.email, created_at: u.created_at, app_metadata: u.app_metadata, user_metadata: u.user_metadata, banned_until: null });
const stub = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); const chunks = []; for await (const p of req) chunks.push(p); const raw = Buffer.concat(chunks).toString();
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  const service = req.headers.apikey === 'sk_test_fixture' && req.headers.authorization === 'Bearer sk_test_fixture';
  if (url.pathname.startsWith('/storage/v1/')) {
    if (!service) return send(401, { message: 'unauthorized' });
    if (url.pathname === '/storage/v1/bucket/hashcod-pq-accounts') return bucket ? send(200, { id: 'hashcod-pq-accounts' }) : send(404, { message: 'not found' });
    if (url.pathname === '/storage/v1/bucket' && req.method === 'POST') { bucket = true; return send(200, { name: 'hashcod-pq-accounts' }); }
    const m = url.pathname.match(/^\/storage\/v1\/object\/hashcod-pq-accounts\/(.+)$/);
    if (m && req.method === 'GET') return objects.has(m[1]) ? send(200, objects.get(m[1])) : send(404, { message: 'Object not found' });
    if (m && (req.method === 'POST' || req.method === 'PUT')) { objects.set(m[1], raw); return send(200, { Key: m[1] }); }
    return send(404, {});
  }
  if (url.pathname === '/auth/v1/admin/users' && req.method === 'POST') {
    if (!service) return send(401, {});
    const b = JSON.parse(raw);
    const u = { id: crypto.randomUUID(), email: b.email, password: b.password, created_at: new Date().toISOString(), app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: b.user_metadata || {} };
    users.set(u.id, u); return send(200, pub(u));
  }
  const admin = url.pathname.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/);
  if (admin) {
    if (!service) return send(401, {});
    const u = users.get(admin[1]); if (!u) return send(404, {});
    if (req.method === 'PUT') { const b = JSON.parse(raw); if (b.app_metadata) u.app_metadata = b.app_metadata; }
    return send(200, pub(u));
  }
  if (url.pathname === '/auth/v1/authorize') { seen.authorize++; return send(200, {}); }
  if (req.headers.apikey !== 'pk_test_fixture') return send(401, {});
  if (url.pathname === '/auth/v1/settings') return send(200, { external: { github: true, email: true } });   // the project still has them on: the platform must not offer them
  if (url.pathname === '/auth/v1/signup') { seen.signup++; return send(200, {}); }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
    const b = JSON.parse(raw); const u = [...users.values()].find(x => x.email === b.email);
    return u && u.password === b.password ? send(200, { access_token: 'at.' + crypto.randomBytes(8).toString('hex'), refresh_token: 'rt', user: pub(u) }) : send(400, { error_code: 'invalid_credentials' });
  }
  send(404, {});
});
const edge = http.createServer((req, res) => {
  const now = Math.floor(Date.now() / 1000);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: now + 10 * 86400, serverNow: now, token: crypto.randomUUID() + '.' + crypto.randomBytes(32).toString('hex'), reference: crypto.randomUUID(), subscription: { tier: 'free', trial: { active: true, endsAt: now + 29 * 86400 } } }));
});

(async () => {
  await new Promise(r => stub.listen(0, '127.0.0.1', r)); await new Promise(r => edge.listen(0, '127.0.0.1', r));
  const keys = JSON.parse(execFileSync('python3', ['scripts/mldsa87_access.py', 'keygen-json'], { cwd: root, encoding: 'utf8' }));
  const env = { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: crypto.randomBytes(32).toString('hex'), L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    HASHCOD_AUTH_SUPABASE_URL: 'http://127.0.0.1:' + stub.address().port, HASHCOD_AUTH_SUPABASE_KEY: 'pk_test_fixture', HASHCOD_AUTH_SUPABASE_SERVICE_KEY: 'sk_test_fixture',
    HASHCOD_AUTH_REVALIDATE_SECONDS: '1', HASHCOD_SHARED_CLOUD_URL: 'http://127.0.0.1:' + edge.address().port, HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64: keys.public_key_b64, HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64: keys.secret_key_b64,
    SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '', HASHCOD_REQUIRE_LOGIN: '1' };
  const port = 43000 + Math.floor(Math.random() * 2000);
  const app = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore', env });
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
  const target = `http://127.0.0.1:${port}/`, host = `127.0.0.1:${port}`, origin = target.replace(/\/$/, '');   // loopback test server only; production is https
  for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'xu-dni-'));
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const newContext = async (width = 1280, ip = '10.' + [1, 2, 3].map(() => crypto.randomInt(1, 250)).join('.')) => {
      // these tests are about the account screen: the visitor has already gone past the first page (tests/e2e/test_landing_browser.js covers it)
      const context = await browser.newContext({ viewport: { width, height: 860 }, locale: 'es-ES', reducedMotion: 'reduce', acceptDownloads: true, extraHTTPHeaders: { 'X-Forwarded-For': ip } });
      await context.addInitScript(() => { try { sessionStorage.setItem('hashcodLandingDone', '1'); } catch (_) {} });
      await context.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
      await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'free', trial: { active: true, endsAt: exp } } }) }));
      await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
      return context;
    };
    const rentalCode5h = () => execFileSync('php', ['-r', "require 'rental-codes-lib.php'; echo rentalCodesCurrent()['codes']['5h']['code'];"], { cwd: root, encoding: 'utf8', env }).trim();
    const post = (context, data) => context.request.post(target + 'api/platform-auth', { data, headers: { Origin: origin } });
    const signedIn = (page, dni) => page.waitForFunction(d => !document.getElementById('hashcodAuth') && (document.querySelector('.hpa-account')?.textContent || '').includes(d), dni, { timeout: 25000 });

    // Entering the active plan code and tapping the palace icon creates an account and downloads its xu.dni; returns {dni, file, json}
    const create = async (width, name) => {
      const context = await newContext(width);
      const page = await context.newPage(); const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.goto(target);
      const dialog = page.locator('#hashcodAuth'); await dialog.waitFor({ timeout: 25000 });
      // --- the login screen: only «Tu xu.dni»
      assert.equal(await dialog.locator('.hau-social, a[href*="oauth"]').count(), 0, 'no GitHub');
      assert.equal(await dialog.locator('input[type=email], input[type=password], .hau-method-tabs').count(), 0, 'no e-mail, no password');
      assert.equal(await dialog.locator('.hau-keydrop-label').innerText(), 'Tu xu.dni');
      assert.equal(await dialog.locator('.hau-keydrop-zone svg.hau-keydrop-icon path').count(), 12, 'the supplied castle icon in the xu.dni box');
      assert(/Arrastra tu xu\.dni/.test(await dialog.locator('.hau-keydrop-zone').innerText()));
      assert.equal(await dialog.getByRole('button', { name: 'Olvidaste', exact: false }).count(), 0, 'no password recovery link');
      if (width === 1280) await page.screenshot({ path: path.join(shots, 'xu-dni-login-1280.png') });
      // --- create: rental plan code gate + palace icon, no invitation file box
      await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).click();
      const button = dialog.locator('.hau-create-button');
      await button.waitFor();
      assert.equal(await dialog.locator('.hau-keydrop, input[type=file]').count(), 0, 'no invitation box');
      assert.equal(await button.locator('svg.hau-create-icon path').count(), 17, 'the supplied palace icon');
      const [bb, cb] = await Promise.all([button.boundingBox(), dialog.locator('.hau-create').boundingBox()]);
      assert(Math.abs((bb.x + bb.width / 2) - (cb.x + cb.width / 2)) < 2, 'the icon button is centered in its box');
      await dialog.locator('#hau-rental-code').fill(rentalCode5h());
      await page.screenshot({ path: path.join(shots, `xu-dni-create-${width}.png`) });
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), button.click()]);
      assert.equal(download.suggestedFilename(), 'xu.dni', 'the file handed over is named xu.dni');
      const file = path.join(tmp, name + '.dni'); await download.saveAs(file);
      const json = JSON.parse(fs.readFileSync(file, 'utf8'));
      await dialog.getByRole('heading', { name: 'Tu cuenta está creada' }).waitFor();
      const dni = (await dialog.locator('.hau-dni-value').innerText()).trim();
      assert.equal(await dialog.getByRole('button', { name: /clave pública/i }).count(), 0, 'only the xu.dni: no public-key file');
      assert.equal(await dialog.getByRole('button', { name: 'Entrar a Hashcod' }).isDisabled(), true, 'entering waits for «ya guardé»');
      await page.screenshot({ path: path.join(shots, `xu-dni-created-${width}.png`) });
      if (width === 390) assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, 'fits a phone');
      await dialog.getByRole('checkbox').check();
      await dialog.getByRole('button', { name: 'Entrar a Hashcod' }).click();
      await signedIn(page, dni);
      const cookie = (await context.cookies()).find(c => c.name === 'hashcod_auth_v1');
      assert(cookie.httpOnly && cookie.sameSite === 'Strict', 'the session cookie is HttpOnly and SameSite=Strict');
      assert.deepEqual(errors, [], 'no page errors');
      return { dni, file, json, context, page };
    };

    const a = await create(1280, 'a');
    const b = await create(390, 'b');
    // --- the key: Dilithium-5 (ML-DSA-87) + Ed448, random, never repeated
    const key = j => j.hashcod_pq_key || j;
    const text = JSON.stringify(a.json);
    assert(/ML-DSA-87/.test(text) && /private_key/.test(text), 'a private ML-DSA-87 key file: ' + text.slice(0, 200));
    assert.notEqual(a.dni, b.dni, 'two accounts, two DNIs');
    assert.notEqual(JSON.stringify(key(a.json)), JSON.stringify(key(b.json)), 'two accounts, two different keys');
    const secrets = [...text.matchAll(/"([A-Za-z0-9+/=]{2000,})"/g)].map(m => Buffer.from(m[1], 'base64').length);
    assert(secrets.includes(4896), 'the ML-DSA-87 (Dilithium-5) secret key is 4896 bytes: ' + secrets);
    // --- what the server keeps: public keys only; the account is a free-trial one without Pro
    const stored = [...objects.entries()].filter(([k]) => k.startsWith('accounts/'));
    assert.equal(stored.length, 2);
    for (const [, v] of stored) { const r = JSON.parse(v); assert(r.mldsa_public_key_b64 && !/secret/i.test(v), 'only public keys are stored'); assert(!v.includes(text.match(/"([A-Za-z0-9+/=]{2000,})"/)[1].slice(0, 200)), 'the secret never reaches storage'); }
    for (const u of users.values()) assert.equal(u.app_metadata.hashcod_pro, undefined, 'no Pro until the administrator assigns it');
    const session = await (await a.context.request.get(target + 'api/platform-auth?action=session')).json();
    assert.deepEqual([session.signedIn, session.guest.active], [true, false]);
    const sealed = JSON.parse(Buffer.from((await a.context.cookies()).find(c => c.name === 'hashcod_auth_v1').value.split('.')[0], 'base64url').toString());
    assert(sealed.ca > 0 && Math.abs(sealed.ca - Date.now() / 1000) < 600, 'the free trial counts from the account\'s creation');

    // --- signing in with the xu.dni (a fresh browser), and what must not work
    const login = async (file, expectError) => {
      const context = await newContext(1280); const page = await context.newPage();
      await page.goto(target);
      const dialog = page.locator('#hashcodAuth'); await dialog.waitFor({ timeout: 25000 });
      await dialog.locator('.hau-keydrop input[type=file]').setInputFiles(file);
      await dialog.getByRole('button', { name: 'Entrar', exact: true }).click();
      if (expectError) { await dialog.locator('.hau-error', { hasText: expectError }).waitFor({ timeout: 20000 }); assert.equal((await (await context.request.get(target + 'api/platform-auth?action=session')).json()).signedIn, false); }
      return { context, page };
    };
    const again = await login(a.file); await signedIn(again.page, a.dni);
    await again.page.screenshot({ path: path.join(shots, 'xu-dni-signed-in-1280.png') });
    // b's secret keys inside a file that claims a's DNI: possession of a's keys is what counts
    const forged = JSON.parse(JSON.stringify(b.json)); forged.hashcod_pq_key.dni = a.json.hashcod_pq_key.dni;
    assert.notEqual(b.json.hashcod_pq_key.dni, forged.hashcod_pq_key.dni);
    const forgedFile = path.join(tmp, 'forged.dni'); fs.writeFileSync(forgedFile, JSON.stringify(forged));
    await (await login(forgedFile, /no se reconoce ese xu\.dni/i)).context.close();
    const junk = path.join(tmp, 'junk.dni'); fs.writeFileSync(junk, '{"hola":1}');
    await (await login(junk, /no es un xu\.dni válido/i)).context.close();

    // --- the server: GitHub and e-mail sign-up are closed doors
    const c = await newContext();
    const oauth = await c.request.get(target + 'api/platform-auth?action=oauth&provider=github', { maxRedirects: 0 });
    assert.equal(oauth.status(), 200); assert.equal(oauth.headers().location, undefined, 'no redirect to GitHub'); assert.equal(seen.authorize, 0);
    assert.equal((await c.request.get(target + 'api/platform-auth?action=callback&code=abcdefgh', { maxRedirects: 0 })).status(), 200);
    assert.equal((await (await c.request.get(target + 'api/platform-auth?action=session')).json()).signedIn, false, 'the callback opens no session');
    const mail = await post(c, { action: 'signup', email: 'nueva@example.com', password: 'correcta123' });
    assert.equal(mail.status(), 410); assert.equal(seen.signup, 0, 'GoTrue sign-up is never called');
    const sess = await (await c.request.get(target + 'api/platform-auth?action=session')).json();
    assert.deepEqual([sess.providers.github, sess.providers.email], [false, false], 'no providers offered although the project has them on');
    // --- sign-up cannot be done in bulk: 4 per 10 minutes per visitor
    const bulk = await newContext(1280, '10.250.250.' + crypto.randomInt(1, 250)); const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await post(bulk, { action: 'pq-signup', rentalPlan: '5h', rentalCode: rentalCode5h() })).status());
    assert.deepEqual(codes, [200, 200, 200, 200, 429], 'the fifth account in a row is refused: ' + codes);
    assert.equal((await context_request_cross(bulk, target)).status(), 403, 'another site cannot create accounts');
    console.log('xu.dni accounts (Chromium, real ML-DSA-87 + Ed448): no GitHub/e-mail on screen or server; rental code + palace icon creates the account and downloads xu.dni; keys differ per account (4896-byte Dilithium-5 secret), only public keys stored; free trial, no Pro; xu.dni signs in; forged and junk files refused; sign-up rate limited and same-origin; 1280 and 390 px');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); app.kill(); stub.close(); edge.close(); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
function context_request_cross(context, target) { return context.request.post(target + 'api/platform-auth', { data: { action: 'pq-signup', rentalPlan: '5h', rentalCode: 'AAAA-BBBB' }, headers: { Origin: 'https://evil.example' } }); }
