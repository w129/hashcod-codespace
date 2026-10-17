'use strict';
// Hashcod accounts end to end: the real PHP router (HASHCOD_REQUIRE_LOGIN=1) in front of stand-ins for Supabase Auth (GoTrue, with its admin API) and for the
// platform's edge function, driven in Chromium. Covers: the account screen blocks visitors (also the server), the always-visible sign-out button, sign-up,
// login, wrong password, e-mail confirmation mode, GitHub (PKCE), the recovery signature (ML-DSA-87: unique per account, shown once, rotated when used),
// revoked sessions (recovery, banned account), the free month counted from the account's creation, HttpOnly, origin, rate limit, 390 px, and the flag off.
const assert = require('node:assert/strict');
const http = require('node:http'), crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const secret = crypto.randomBytes(32).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64u = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const day = 86400;

// ---- the Supabase Auth stand-in (public API with the publishable key, admin API with the service key)
const gotrue = { providers: [], challenges: new Map(), exchanges: [], browserHits: [], confirmMode: false, adminCalls: 0 };
const users = new Map();
const addUser = (email, password, ageDays = 0, meta = { provider: 'email', providers: ['email'] }) => {
  const u = { id: crypto.randomUUID(), email, password, created_at: new Date(Date.now() - ageDays * day * 1000).toISOString(), app_metadata: { ...meta }, banned_until: null };
  users.set(u.id, u); return u;
};
const byEmail = e => [...users.values()].find(u => u.email === e);
const pub = u => ({ id: u.id, email: u.email, created_at: u.created_at, app_metadata: u.app_metadata, banned_until: u.banned_until });
const session = u => ({ access_token: 'at.' + crypto.randomBytes(8).toString('hex'), refresh_token: 'rt', user: pub(u) });
addUser('ana@example.com', 'correcta123', 3);       // a three-day-old account
addUser('vieja@example.com', 'correcta123', 45);    // older than the free month
addUser('legacy@example.com', 'correcta123', 10);   // an older password account that never kept a recovery signature
addUser('forzada@example.com', 'correcta123', 10);  // the same, but already signed in when the platform starts asking for it
const stub = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); let raw = ''; for await (const p of req) raw += p;
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const admin = url.pathname.match(/^\/auth\/v1\/admin\/users\/([0-9a-f-]{36})$/);
  if (admin) {
    gotrue.adminCalls++;
    if (req.headers.apikey !== 'sk_test_fixture' || req.headers.authorization !== 'Bearer sk_test_fixture') return send(401, { error_code: 'no_authorization' });
    const u = users.get(admin[1]); if (!u) return send(404, { error_code: 'user_not_found' });
    if (req.method === 'PUT') { const b = JSON.parse(raw); if (b.password) u.password = b.password; if (b.app_metadata) Object.assign(u.app_metadata, b.app_metadata); }
    return send(200, pub(u));
  }
  if (url.pathname !== '/auth/v1/authorize' && req.headers.apikey !== 'pk_test_fixture') return send(401, { error_code: 'no_authorization' });   // authorize is what the browser itself opens
  const body = raw ? JSON.parse(raw) : {};
  if (url.pathname === '/auth/v1/settings') return send(200, { external: { github: true, google: true, email: true } });
  if (url.pathname === '/auth/v1/signup') {
    if (body.email === 'dup@example.com') return send(422, { error_code: 'user_already_exists', msg: 'User already registered' });
    const u = addUser(body.email, body.password);
    return send(200, gotrue.confirmMode ? pub(u) : session(u));
  }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
    const u = byEmail(body.email);
    return u && u.password === body.password ? send(200, session(u)) : send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
  }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
    gotrue.exchanges.push(body);
    const challenge = gotrue.challenges.get(body.auth_code);
    return challenge && b64u(crypto.createHash('sha256').update(String(body.code_verifier)).digest()) === challenge
      ? send(200, session(byEmail('gabi@github.example') || addUser('gabi@github.example', null, 1, { provider: 'github', providers: ['github'] }))) : send(400, { error_code: 'bad_code_verifier' });
  }
  if (url.pathname === '/auth/v1/authorize') {   // what GitHub would do: send the browser back with a one-time code
    gotrue.browserHits.push(url.pathname);
    gotrue.providers.push(url.searchParams.get('provider')); assert.equal(url.searchParams.get('code_challenge_method'), 's256');
    const code = 'code' + crypto.randomBytes(6).toString('hex'); gotrue.challenges.set(code, url.searchParams.get('code_challenge'));
    res.writeHead(302, { Location: url.searchParams.get('redirect_to') + '&code=' + code }); return res.end();
  }
  send(404, {});
});
// ---- the platform's edge function: an anonymous session that says it has a trial (the account's own month must override it)
const edge = http.createServer((req, res) => {
  const now = Math.floor(Date.now() / 1000);
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: now + 10 * day, serverNow: now, token: crypto.randomUUID() + '.' + crypto.randomBytes(32).toString('hex'),
    reference: crypto.randomUUID(), subscription: { tier: 'free', trial: { active: true, endsAt: now + 29 * day } } }));
});

(async () => {
  await new Promise(r => stub.listen(0, '127.0.0.1', r)); await new Promise(r => edge.listen(0, '127.0.0.1', r));
  const stubUrl = 'http://127.0.0.1:' + stub.address().port;
  const keys = JSON.parse(execFileSync('python3', ['scripts/mldsa87_access.py', 'keygen-json'], { cwd: root, encoding: 'utf8' }));
  const env = { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: secret, HASHCOD_AUTH_SUPABASE_URL: stubUrl, HASHCOD_AUTH_SUPABASE_KEY: 'pk_test_fixture', HASHCOD_AUTH_SUPABASE_SERVICE_KEY: 'sk_test_fixture',
    HASHCOD_AUTH_REVALIDATE_SECONDS: '1', HASHCOD_SHARED_CLOUD_URL: 'http://127.0.0.1:' + edge.address().port, HASHCOD_ACTION_MLDSA87_PUBLIC_KEY_B64: keys.public_key_b64, HASHCOD_ACTION_MLDSA87_SECRET_KEY_B64: keys.secret_key_b64,
    SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '' };   // accounts on their own variables: the rest of the platform stays off Supabase, as in production
  const start = (port, extra) => spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...env, ...extra } });
  const port = 41000 + Math.floor(Math.random() * 2000), offPort = port + 2000;
  const app = start(port, { HASHCOD_REQUIRE_LOGIN: '1' }), off = start(offPort, {});
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
  const target = `http://127.0.0.1:${port}/`, host = `127.0.0.1:${port}`, origin = target.replace(/\/$/, '');
  for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok && (await fetch(`http://127.0.0.1:${offPort}/robots.txt`)).ok) break; } catch {} await sleep(150); }
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const newContext = async (width = 1280, withPeriod = true) => {
      // A different client address per run (and per context): the rate limiter keeps its counters on disk between runs, and the router trusts X-Forwarded-For from loopback.
      const ip = '10.' + [1, 2, 3].map(() => crypto.randomInt(1, 250)).join('.');
      const context = await browser.newContext({ viewport: { width, height: 820 }, locale: 'es-ES', reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': ip } });
      await context.addCookies([
        ...(withPeriod ? [{ name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' }] : []),
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
      ]);
      await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'free' } }) }));
      await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
      return context;
    };
    const WASM = 'apps/wordcraft/assets/wordcraft_bg-rel0713.wasm';
    const status = async (context, p) => (await context.request.get(target + p, { headers: { 'Accept-Encoding': 'identity' }, maxRedirects: 0, timeout: 20000 }).catch(e => ({ status: () => 'err ' + e.message }))).status();
    const post = (context, p, data) => context.request.post(target + p, { data, headers: { Origin: origin } });
    const cookieOf = async (context, name) => JSON.parse(Buffer.from(((await context.cookies()).find(c => c.name === name)).value.split('.')[0], 'base64url').toString());
    const shots = process.env.HASHCOD_AUTH_SHOTS;
    const signedIn = (page, mail) => page.waitForFunction(m => !document.getElementById('hashcodAuth') && new RegExp(m).test(document.querySelector('.hpa-account')?.textContent || ''), mail.replace('.', '\\.'), { timeout: 20000 });
    // the recovery signature is shown once, after creating the account or at the first login; keep it, tick "saved" and go in
    const takeCode = async (page, dialog, mail) => {
      const box = dialog.locator('#hau-code'); await box.waitFor({ timeout: 15000 });
      const expectedUser = byEmail(mail);
      const code = await box.inputValue();
      assert(code.startsWith('HC-REC1.' + expectedUser.id + '.'), 'the code belongs to the account: ' + code.slice(0, 60));
      assert.equal(Buffer.from(code.split('.')[2], 'base64').length, 4627, 'an ML-DSA-87 signature (4627 bytes)');
      assert(!JSON.stringify(expectedUser.app_metadata).includes(code.split('.')[2]), 'the platform keeps a hash of the signature, never the signature');
      assert.equal(expectedUser.app_metadata.hashcod_recovery, undefined, 'nothing is kept until the person confirms they saved it');
      assert.equal((await (await page.context().request.get(target + 'api/platform-auth?action=session')).json()).signedIn, false, 'and there is no session yet');
      if (shots && !fs.existsSync(path.join(shots, 'recovery-1280.png'))) await page.screenshot({ path: path.join(shots, 'recovery-1280.png') });
      return code;
    };
    const goIn = async (dialog) => { await dialog.getByRole('button', { name: /Entrar a Hashcod/ }).waitFor(); await dialog.getByRole('checkbox').check(); await dialog.getByRole('button', { name: /Entrar a Hashcod/ }).click(); };

    // --- 1. a visitor without an account: the screen is there, and the server agrees
    const context = await newContext();
    const errors = [], hosts = new Set(); context.on('request', r => hosts.add(new URL(r.url()).host));
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(target);
    const dialog = page.locator('#hashcodAuth'); await dialog.waitFor({ timeout: 20000 });
    assert(await page.locator('main').evaluate(n => n.inert), 'the platform is inert behind the account screen');
    assert.equal(await page.locator('#hashcodEntryCheckout').count(), 0, 'no plan screen before the account');
    assert.equal(await page.locator('.hac').count(), 0, 'no sign-out button without an account');
    assert.equal(await dialog.locator('.hau-social[data-provider="github"]').isVisible(), true, 'GitHub is offered (the project has it on)');
    assert.equal(await dialog.locator('.hau-social').count(), 1, 'only GitHub: Google is on in the stand-in but is not offered');
    assert.equal(await status(context, WASM), 403, 'server: an active period without an account does not open the editor');
    const sess = await (await context.request.get(target + 'api/platform-auth?action=session')).json();
    assert.deepEqual([sess.required, sess.signedIn, sess.providers.github, 'google' in sess.providers, sess.recovery], [true, false, true, false, true]);
    assert.equal(await dialog.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).count(), 1, 'recovery is offered');
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, 'auth-1280.png') }); }

    // --- 2. client-side checks, wrong password, and what the server answers
    const email = dialog.locator('#hau-email'), pw = dialog.locator('#hau-password');
    const error = dialog.locator('.hau-error');
    await dialog.getByRole('button', { name: 'Entrar', exact: true }).click();
    await error.filter({ hasText: 'correo válido' }).waitFor();
    await email.fill('ana@example.com'); await pw.fill('corta');
    await dialog.getByRole('button', { name: 'Entrar', exact: true }).click(); await error.filter({ hasText: 'entre 8 y 72' }).waitFor();
    await pw.fill('incorrecta1'); await dialog.getByRole('button', { name: 'Entrar', exact: true }).click();
    await error.filter({ hasText: 'Correo o contraseña incorrectos.' }).waitFor();
    assert.doesNotMatch(await error.textContent(), /Invalid login|credentials/i, 'the upstream text never reaches the page');

    // --- 3. login: first login of an account without a recovery signature shows it once; the session is an HttpOnly cookie
    await pw.fill('correcta123'); await dialog.getByRole('button', { name: 'Entrar', exact: true }).click();
    const anaCode = await takeCode(page, dialog, 'ana@example.com');
    assert.equal(await page.locator('.hac').count(), 0, 'not signed in until the signature is kept');
    await goIn(dialog); await signedIn(page, 'ana@example.com');
    assert.equal(byEmail('ana@example.com').app_metadata.hashcod_recovery.v, 1, 'confirmed: the account keeps the hash');
    const anaLogins = byEmail('ana@example.com').app_metadata.hashcod_logins;
    assert.equal(anaLogins.n, 1, 'the sign-in is counted for the administrator\'s Sesiones view'); assert.equal(anaLogins.t.length, 1); assert.equal(anaLogins.t[0][1], 'e'); assert(Math.abs(anaLogins.t[0][0] - Date.now() / 1000) < 120, 'with its time');
    const cookie = (await context.cookies()).find(c => c.name === 'hashcod_auth_v1');
    assert(cookie && cookie.httpOnly && cookie.sameSite === 'Strict', 'signed HttpOnly SameSite=Strict cookie');
    assert(!(await page.evaluate(() => document.cookie)).includes('hashcod_auth_v1'), 'page scripts cannot read the session');
    assert.equal(await status(context, WASM), 200, 'server: an account + active period opens the editor');
    assert(!(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes('ana@example.com'), 'nothing about the account in web storage');
    const hac = page.locator('.hac'); await hac.waitFor();
    const box = await hac.boundingBox(); assert(box.x >= 0 && box.y > 0 && box.y + box.height <= 820, 'the sign-out button is on screen');
    assert.match(await hac.getAttribute('aria-label'), /ana@example\.com/);
    if (shots) await page.screenshot({ path: path.join(shots, 'signed-in-1280.png') });

    // --- 4. the always-visible button signs out
    await hac.click(); await dialog.waitFor();
    assert.equal(await status(context, WASM), 403, 'server: closed again after logout');
    assert.equal(await page.locator('.hac').count(), 0);
    assert.equal(byEmail('ana@example.com').app_metadata.hashcod_recovery.v, 1, 'the recovery record is in the account (hash only)');
    assert.equal(await (await post(context, 'api/platform-auth', { action: 'login', email: 'ana@example.com', password: 'correcta123' })).json().then(j => j.recoveryCode), undefined, 'an account that already has one is not given another');
    await post(context, 'api/platform-auth', { action: 'logout' });   // that API login signed this browser in again

    // --- 5. sign-up: mismatch, duplicate (no hint about who has an account), e-mail confirmation mode, then a project without confirmation
    await page.reload(); await dialog.waitFor();
    await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).first().click();
    const again = dialog.locator('#hau-again'); await again.waitFor();
    await email.fill('nuevo@example.com'); await pw.fill('claveSegura9'); await again.fill('otraClave99');
    await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).last().click(); await error.filter({ hasText: 'no coinciden' }).waitFor();
    await email.fill('dup@example.com'); await again.fill('claveSegura9'); await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).last().click();
    await error.filter({ hasText: 'No se pudo crear la cuenta' }).waitFor(); assert.doesNotMatch(await error.textContent(), /already registered/i);
    gotrue.confirmMode = true; await email.fill('confirmar@example.com'); await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).last().click();
    await dialog.locator('.hau-status').filter({ hasText: 'correo para confirmar' }).waitFor();
    assert.equal(await dialog.getByRole('heading', { name: 'Inicia sesión' }).count(), 1, 'after asking to confirm, it goes back to login');
    gotrue.confirmMode = false;
    await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).first().click();
    await email.fill('nuevo@example.com'); await pw.fill('claveSegura9'); await again.fill('claveSegura9');
    await dialog.getByRole('button', { name: 'Crear cuenta', exact: true }).last().click();
    const nuevoCode = await takeCode(page, dialog, 'nuevo@example.com');
    assert.notEqual(nuevoCode, anaCode, 'a different signature for every account'); assert.notEqual(nuevoCode.split('.')[2], anaCode.split('.')[2]);
    await goIn(dialog); await signedIn(page, 'nuevo@example.com');

    // --- 6. recovery from another browser with the signature: wrong code, right code, rotation, the old password and the old code are dead, the old session ends
    const other = await newContext(); const op = await other.newPage(); await op.goto(target);
    const od = op.locator('#hashcodAuth'); await od.waitFor({ timeout: 20000 });
    await od.getByRole('button', { name: '¿Olvidaste tu contraseña?' }).click();
    const rcode = od.locator('#hau-recovery'), oerr = od.locator('.hau-error');
    const flipped = nuevoCode.slice(0, 200) + (nuevoCode[200] === 'A' ? 'B' : 'A') + nuevoCode.slice(201);
    await rcode.fill(flipped); await od.locator('#hau-password').fill('nuevaClave77'); await od.locator('#hau-again').fill('nuevaClave77');
    await od.getByRole('button', { name: 'Cambiar contraseña' }).click(); await oerr.filter({ hasText: 'no es válida o ya se usó' }).waitFor();
    await rcode.fill(HC(byEmail('nuevo@example.com').id, 'x')); await od.getByRole('button', { name: 'Cambiar contraseña' }).click(); await oerr.filter({ hasText: 'completa' }).waitFor();
    const junk = await post(context, 'api/platform-auth', { action: 'recover', code: HC(byEmail('nuevo@example.com').id, 'x'.repeat(6172)), password: 'nuevaClave77' });
    assert.equal(junk.status(), 400, 'a malformed signature is refused by the server too');
    function HC(id, sig) { return 'HC-REC1.' + id + '.' + sig; }
    await rcode.fill(nuevoCode); await od.locator('#hau-again').fill('otra-distinta1'); await od.getByRole('button', { name: 'Cambiar contraseña' }).click(); await oerr.filter({ hasText: 'no coinciden' }).waitFor();
    assert.equal(byEmail('nuevo@example.com').password, 'claveSegura9', 'nothing changed yet');
    await od.locator('#hau-again').fill('nuevaClave77'); await od.getByRole('button', { name: 'Cambiar contraseña' }).click();
    const oldHash = byEmail('nuevo@example.com').app_metadata.hashcod_recovery.sig_sha256;
    const nuevoCode2 = await od.locator('#hau-code').inputValue();
    assert.equal(byEmail('nuevo@example.com').app_metadata.hashcod_recovery.sig_sha256, oldHash, 'until the new signature is confirmed the old one still counts');
    assert(nuevoCode2.startsWith('HC-REC1.' + byEmail('nuevo@example.com').id + '.') && nuevoCode2 !== nuevoCode, 'the used signature is replaced by a new one');
    assert.equal(byEmail('nuevo@example.com').password, 'nuevaClave77', 'the password changed through the admin API');
    assert(byEmail('nuevo@example.com').app_metadata.hashcod_epoch > 0, 'older sessions are marked as ended');
    await od.getByRole('checkbox').check(); await od.getByRole('button', { name: 'Ir a iniciar sesión' }).click();
    await od.locator('#hau-email').waitFor(); assert.notEqual(byEmail('nuevo@example.com').app_metadata.hashcod_recovery.sig_sha256, oldHash, 'confirmed: the new signature replaced the old one');
    await od.locator('#hau-email').fill('nuevo@example.com'); await od.locator('#hau-password').fill('claveSegura9'); await od.getByRole('button', { name: 'Entrar', exact: true }).click();
    await od.locator('.hau-error').filter({ hasText: 'Correo o contraseña incorrectos.' }).waitFor();
    await od.locator('#hau-password').fill('nuevaClave77'); await od.getByRole('button', { name: 'Entrar', exact: true }).click(); await signedIn(op, 'nuevo@example.com');
    // the first browser still had a session from before the recovery: it ends (the platform re-checks the account every second here, every ten minutes by default)
    await sleep(2200);
    assert.equal(await status(context, WASM), 403, 'server: the session from before the recovery is revoked');
    await page.reload(); await dialog.waitFor();
    assert.equal(await status(other, WASM), 200, 'the new session works');
    const reuse = await post(other, 'api/platform-auth', { action: 'recover', code: nuevoCode, password: 'otraClave888' });
    assert.equal(reuse.status(), 400); assert.match((await reuse.json()).error, /no es válida o ya se usó/, 'the used signature is dead');
    assert.equal(byEmail('nuevo@example.com').password, 'nuevaClave77');
    if (shots) { await op.reload(); await op.screenshot({ path: path.join(shots, 'signed-in-other.png') }); }
    await other.close();

    // --- 6b. an older password account: it sees its signature at login, and closing the tab before keeping it loses nothing
    const lg = await newContext(); const lp = await lg.newPage(); await lp.goto(target);
    const ld = lp.locator('#hashcodAuth'); await ld.waitFor({ timeout: 20000 });
    await ld.locator('#hau-email').fill('legacy@example.com'); await ld.locator('#hau-password').fill('correcta123'); await ld.getByRole('button', { name: 'Entrar', exact: true }).click();
    const legacyFirst = await takeCode(lp, ld, 'legacy@example.com');
    await lp.reload(); await ld.waitFor();   // closed before confirming
    assert.equal(byEmail('legacy@example.com').app_metadata.hashcod_recovery, undefined, 'nothing was kept');
    await ld.locator('#hau-email').fill('legacy@example.com'); await ld.locator('#hau-password').fill('correcta123'); await ld.getByRole('button', { name: 'Entrar', exact: true }).click();
    const legacySecond = await takeCode(lp, ld, 'legacy@example.com'); assert.notEqual(legacySecond, legacyFirst, 'a new signature each time until one is kept');
    await goIn(ld); await signedIn(lp, 'legacy@example.com');
    assert.equal(byEmail('legacy@example.com').app_metadata.hashcod_recovery.v, 1);
    const stolen = await post(lg, 'api/platform-auth', { action: 'confirm-recovery' }); assert.equal(stolen.status(), 400, 'the confirmation cannot be replayed once used');
    await lg.close();
    // a session that was open before the platform asked for signatures ends and asks for the login again
    const forced = byEmail('forzada@example.com');
    const fc = await newContext(1280, true);
    await fc.addCookies([{ name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: forced.id, email: forced.email, exp: Math.floor(Date.now() / 1000) + 3600, ca: Math.floor(Date.parse(forced.created_at) / 1000), ep: 0 }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    assert.equal(await status(fc, WASM), 403, 'an account without a signature is signed out and must log in again');
    const fs2 = await (await fc.request.get(target + 'api/platform-auth?action=session')).json(); assert.equal(fs2.signedIn, false);
    const fpage = await fc.newPage(); await fpage.goto(target); const fd = fpage.locator('#hashcodAuth'); await fd.waitFor({ timeout: 20000 });
    await fd.locator('#hau-email').fill('forzada@example.com'); await fd.locator('#hau-password').fill('correcta123'); await fd.getByRole('button', { name: 'Entrar', exact: true }).click();
    await takeCode(fpage, fd, 'forzada@example.com'); await goIn(fd); await signedIn(fpage, 'forzada@example.com');
    assert.equal(await status(fc, WASM), 200, 'with its signature kept, it is back in');
    await sleep(1500); assert.equal(await status(fc, WASM), 200, 'and stays in after the next re-check');
    await fc.close();

    // --- 7. GitHub with PKCE (an account without password: no recovery signature)
    await dialog.locator('.hau-social[data-provider="github"]').click();
    await page.waitForFunction(() => !document.getElementById('hashcodAuth') && /gabi@github\.example/.test(document.querySelector('.hpa-account')?.textContent || ''), null, { timeout: 20000 });
    assert.deepEqual(gotrue.providers, ['github']); assert.equal(gotrue.exchanges.length, 1, 'one code exchange'); assert.equal(gotrue.browserHits.length, 1);
    assert.equal(byEmail('gabi@github.example').app_metadata.hashcod_recovery, undefined, 'GitHub accounts have no password to recover');
    assert.deepEqual([byEmail('gabi@github.example').app_metadata.hashcod_logins.n, byEmail('gabi@github.example').app_metadata.hashcod_logins.t[0][1]], [1, 'g'], 'a GitHub sign-in is counted with its method');
    assert.equal(new URL(page.url()).search, '', 'back on the platform with a clean URL');
    await page.locator('.hac').click(); await dialog.waitFor();
    // a callback that did not start here (no PKCE cookie) is refused and says so
    await context.clearCookies({ name: 'hashcod_auth_pkce_v1' });
    await page.goto(target + 'api/platform-auth?action=callback&code=codeforjado1234'); await page.waitForURL(/auth=failed/);
    await page.locator('#hashcodAuth .hau-error').filter({ hasText: 'No se pudo iniciar sesión' }).waitFor();
    assert.equal((await context.request.get(target + 'api/platform-auth?action=oauth&provider=twitter', { maxRedirects: 0 })).status(), 400);
    assert.equal((await context.request.get(target + 'api/platform-auth?action=oauth&provider=google', { maxRedirects: 0 })).status(), 400, 'Google is not offered');
    assert.equal((await context.request.get(target + 'api/platform-auth?action=oauth', { maxRedirects: 0 })).status(), 400);
    assert.equal(gotrue.exchanges.length, 1, 'no exchange without the verifier');

    // --- 8. the free month belongs to the account (counted from its creation), whatever the anonymous session says
    const c1 = await newContext(1280, false);
    assert.equal((await post(c1, 'api/platform-auth', { action: 'login', email: 'ana@example.com', password: 'correcta123' })).status(), 200);
    const free1 = await (await post(c1, 'api/platform-period', { entry: 'free' })).json();
    assert.equal(free1.subscription.trial.active, true); assert.deepEqual(Object.keys(free1.subscription.trial), ['active'], 'the browser is never told a date');
    const ends1 = (await cookieOf(c1, 'hashcod_platform_period_v1')).trialEndsAt;
    const ana = byEmail('ana@example.com'), created = Math.floor(Date.parse(ana.created_at) / 1000);
    assert.equal(ends1, created + 30 * day, 'ana: 30 days from her account, not the 29 the anonymous session claims');
    assert.equal(await status(c1, WASM), 200);
    const c2 = await newContext(1280, false);
    const vieja = await post(c2, 'api/platform-auth', { action: 'login', email: 'vieja@example.com', password: 'correcta123' });
    assert.equal(vieja.status(), 200); const viejaJson = await vieja.json(); assert(viejaJson.recoveryCode && viejaJson.signedIn === false && viejaJson.pending, 'first login of the old account: its signature, no session yet');
    assert.equal((await post(c2, 'api/platform-period', { entry: 'free' })).status(), 401, 'no session until the signature is confirmed');
    assert.equal((await (await post(c2, 'api/platform-auth', { action: 'confirm-recovery' })).json()).signedIn, true);
    const free2 = await (await post(c2, 'api/platform-period', { entry: 'free' })).json();
    assert.equal(free2.subscription.trial.active, false, 'an account older than the month has no free month left, even if the anonymous session had one');
    assert((await cookieOf(c2, 'hashcod_platform_period_v1')).trialEndsAt < Date.now() / 1000);
    // a banned account stops being valid on the next re-check
    ana.banned_until = new Date(Date.now() + day * 1000).toISOString(); await sleep(2200);
    assert.equal(await status(c1, WASM), 403, 'server: a banned account is out');
    ana.banned_until = null; await c1.close(); await c2.close();

    // --- 9. same-origin only, rate limit, third parties
    const login = o => context.request.post(target + 'api/platform-auth', { data: { action: 'login', email: 'ana@example.com', password: 'correcta123' }, headers: { Origin: o } });
    assert.equal((await login(origin)).status(), 200, 'the same request from our own origin works (control)');
    assert.equal((await login('https://evil.example')).status(), 403, 'a foreign Origin is refused');
    assert.equal((await context.request.post(target + 'api/platform-auth', { data: { action: 'login', email: 'ana@example.com', password: 'correcta123' } })).status(), 403, 'no Origin and no same-origin fetch metadata: refused');
    const direct = [...hosts].filter(h => h !== host);
    assert.deepEqual(direct, [new URL(stubUrl).host], 'the browser only ever visited the platform and (for GitHub) the identity provider');
    let limited = 0; for (let i = 0; i < 20; i++) { const r = await context.request.post(target + 'api/platform-auth', { data: { action: 'login', email: 'x' }, headers: { Origin: origin } }); if (r.status() === 429) limited++; }
    assert(limited > 0, 'login attempts are rate limited');

    // --- 10. phone width, and the flag off (the desktop edition / a project not asking for accounts)
    const phone = await newContext(390); const pp = await phone.newPage(); await pp.goto(target + '?p=1');
    await pp.locator('#hashcodAuth').waitFor({ timeout: 20000 });
    if (shots) await pp.screenshot({ path: path.join(shots, 'auth-390.png') });
    const widths = await pp.locator('.hau').evaluate(n => [n.scrollWidth, n.clientWidth, document.querySelector('.hau-backdrop').scrollWidth, document.querySelector('.hau-backdrop').clientWidth]);
    assert(widths[0] <= widths[1] && widths[2] <= widths[3], 'no horizontal scroll at 390px: ' + widths);
    // The administrator's key door: hidden unless the server offers it (authorized network + key configured), then a tab to the right of "Crear cuenta"
    assert.equal(await pp.locator('.hau-tab-key').count(), 0, 'key tab hidden while the server does not offer key entry');
    const vp = await (await newContext(390)).newPage();
    await vp.route('**/api/admin-device/status', route => route.fulfill({ json: { ok: true, ipAllowed: true, authenticated: false, keyEntry: true } }));
    // the engine is NOT preloaded: the tab fetches the REAL admin-device.js itself, as on the bare account screen
    const adminJs = fs.readFileSync(path.join(__dirname, '../../components/admin-device.js'), 'utf8');
    await vp.route('**/components/admin-device.js*', route => route.fulfill({ contentType: 'application/javascript', body: adminJs }));
    await vp.route('**/api/admin-device/key-challenge', route => route.fulfill({ json: { ok: true, message: 'HASHCOD-ADMIN-V1|38.196.115.4|' + '0'.repeat(32) + '|1900000000', token: 't', expiresIn: 120 } }));
    await vp.goto(target + '?p=1'); await vp.locator('#hashcodAuth').waitFor({ timeout: 20000 });
    const keyTab = vp.locator('.hau-tab-key'); await keyTab.waitFor();
    const [tabBox, signupBox] = await Promise.all([keyTab.boundingBox(), vp.locator('.hau-tabs button', { hasText: 'Crear cuenta' }).boundingBox()]);
    assert(tabBox.x >= signupBox.x + signupBox.width - 1 && Math.abs(tabBox.y - signupBox.y) < 4, 'key tab is to the right of Crear cuenta');
    // The AI tab: always offered, to the right of Admin; it sends a request (the administrator approves) and shows id + secret and the status
    assert.equal(await pp.locator('.hau-tab-ai').count(), 1, 'the AI tab is offered to everyone');
    const aiTab = vp.locator('.hau-tab-ai'), aiBox = await aiTab.boundingBox();
    assert(aiBox.x >= tabBox.x + tabBox.width - 1 && Math.abs(aiBox.y - tabBox.y) < 4, 'the AI tab is to the right of Admin');
    const aiSent = [];
    await vp.route('**/api/ai-access/request', route => { aiSent.push(JSON.parse(route.request().postData())); route.fulfill({ json: { ok: true, id: 'a'.repeat(16), secret: 'b'.repeat(48), status: 'pending' } }); });
    await vp.route('**/api/ai-access/status', route => route.fulfill({ json: { ok: true, status: 'approved', email: 'ia@example.com', note: '' } }));
    await aiTab.click();
    await vp.locator('[data-hashcod-ai-access]').waitFor();
    assert.equal(await vp.locator('.hau-ai-steps li').count(), 3, 'the panel lists the steps for an agent');
    assert.equal(await vp.locator('[data-hashcod-ai-access] a[href="/api/ai-access"]').count(), 1, 'and links the machine-readable guide');
    await vp.locator('[data-ai-field="agent"]').fill('Agente de prueba'); await vp.locator('[data-ai-field="email"]').fill('ia@example.com');
    await vp.locator('[data-ai-field="task"]').fill('Escribir un informe'); await vp.locator('[data-ai-field="plan"]').selectOption('yearly');
    await vp.getByRole('button', { name: 'Solicitar acceso' }).click();
    await vp.locator('[data-ai-result="secret"]').waitFor();
    assert.deepEqual(aiSent[0], { agent: 'Agente de prueba', email: 'ia@example.com', plan: 'yearly', reference: '', contact: '', task: 'Escribir un informe' }, 'the request carries exactly the form fields');
    assert.equal(await vp.locator('[data-ai-result="secret"]').textContent(), 'b'.repeat(48));
    await vp.getByRole('button', { name: 'Consultar estado' }).click();
    await vp.locator('[data-ai-result="status"][data-status="approved"]').waitFor();
    if (shots) await vp.screenshot({ path: path.join(shots, 'auth-ia-390.png') });
    const aw = await vp.locator('.hau').evaluate(n => [n.scrollWidth, n.clientWidth]); assert(aw[0] <= aw[1], 'no horizontal scroll in the AI panel: ' + aw);
    await vp.locator('.hau-tabs button', { hasText: 'Iniciar sesión' }).click(); await vp.locator('#hau-email').waitFor();
    await keyTab.click();
    // the challenge window must be VISIBLE on top of the full-screen account screen (it was hidden behind it once)
    const challengeBox = vp.locator('#hashcodAdminChallenge'); await challengeBox.waitFor({ state: 'visible' });
    await vp.waitForFunction(() => document.querySelector('#hashcodAdminChallenge').value.startsWith('HASHCOD-ADMIN-V1|'));
    assert.equal(await vp.evaluate(() => { const r = document.querySelector('#hashcodAdminChallenge').getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!top && !!top.closest('#hashcodAdminKey'); }), true, 'the admin window is on top of the account screen');
    assert.equal(await vp.locator('#hashcodAdminSignature').isVisible(), true, 'the signature field is visible');
    await vp.waitForTimeout(900);
    if (shots) await vp.screenshot({ path: path.join(shots, 'admin-dialog-390.png') });
    const vw = await vp.locator('.hau').evaluate(n => [n.scrollWidth, n.clientWidth]); assert(vw[0] <= vw[1], 'no horizontal scroll with the key tab: ' + vw);
    // WhatsApp to DIKTATCART sits to the right of the submit button, in login and in sign-up
    for (const mode of ['login', 'signup']) {
      if (mode === 'signup') await pp.locator('.hau-tabs button', { hasText: 'Crear cuenta' }).click();
      const wa = pp.locator('.hau-wa'); await wa.waitFor();
      assert.match(await wa.getAttribute('href'), /^https:\/\/wa\.me\/18294721257\?text=/, 'WhatsApp link goes to DIKTATCART (' + mode + ')');
      assert.equal(await wa.getAttribute('target'), '_blank'); assert.match(await wa.getAttribute('rel'), /noopener/);
      const [s, w] = await Promise.all([pp.locator('.hau-submit').boundingBox(), wa.boundingBox()]);
      assert(w.x >= s.x + s.width - 1 && Math.abs(w.y - s.y) < 4, 'WhatsApp button is to the right of the submit button (' + mode + ')');
    }
    await phone.close();
    const offSession = await (await fetch(`http://127.0.0.1:${offPort}/api/platform-auth?action=session`)).json();
    assert.deepEqual([offSession.required, offSession.signedIn], [false, false], 'flag off: no account needed');
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
    console.log('OK platform auth browser');
  } finally { await browser?.close(); app.kill(); off.kill(); stub.close(); edge.close(); }
})().catch(e => { console.error(e); process.exit(1); });
