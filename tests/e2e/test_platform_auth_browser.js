'use strict';
// Hashcod accounts end to end: the real PHP router (HASHCOD_REQUIRE_LOGIN=1) in front of a stand-in for Supabase Auth (GoTrue), driven in Chromium.
// Covers: the account screen blocks visitors (also the server: guarded endpoints answer 403), sign-up, login, wrong password, e-mail confirmation mode,
// GitHub (PKCE: the verifier PHP keeps is what the exchange proves), logout, the HttpOnly cookie, same-origin checks, rate limit, and the flag off (desktop).
const assert = require('node:assert/strict');
const http = require('node:http'), crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const secret = crypto.randomBytes(32).toString('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const b64u = b => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ---- the Supabase Auth stand-in
const gotrue = { providers: [], challenges: new Map(), exchanges: [], browserHits: [], confirmMode: false, signups: 0 };
const user = email => ({ id: crypto.randomUUID(), email });
const session = email => ({ access_token: 'at.' + crypto.randomBytes(8).toString('hex'), refresh_token: 'rt', user: user(email) });
const stub = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x'); let raw = ''; for await (const p of req) raw += p;
  const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname !== '/auth/v1/authorize' && req.headers.apikey !== 'pk_test_fixture') return send(401, { error_code: 'no_authorization' });   // authorize is what the browser itself opens
  const body = raw ? JSON.parse(raw) : {};
  if (url.pathname === '/auth/v1/settings') return send(200, { external: { github: true, google: true, email: true } });
  if (url.pathname === '/auth/v1/signup') {
    gotrue.signups++;
    if (body.email === 'dup@example.com') return send(422, { error_code: 'user_already_exists', msg: 'User already registered' });
    return send(200, gotrue.confirmMode ? user(body.email) : session(body.email));
  }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
    return body.email === 'ana@example.com' && body.password === 'correcta123' ? send(200, session(body.email)) : send(400, { error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
  }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
    gotrue.exchanges.push(body);
    const challenge = gotrue.challenges.get(body.auth_code);
    return challenge && b64u(crypto.createHash('sha256').update(String(body.code_verifier)).digest()) === challenge ? send(200, session('gabi@github.example')) : send(400, { error_code: 'bad_code_verifier' });
  }
  if (url.pathname === '/auth/v1/authorize') {   // what GitHub would do: send the browser back with a one-time code
    gotrue.browserHits.push(url.pathname);
    gotrue.providers.push(url.searchParams.get('provider')); assert.equal(url.searchParams.get('code_challenge_method'), 's256');
    const code = 'code' + crypto.randomBytes(6).toString('hex'); gotrue.challenges.set(code, url.searchParams.get('code_challenge'));
    res.writeHead(302, { Location: url.searchParams.get('redirect_to') + '&code=' + code }); return res.end();
  }
  send(404, {});
});

(async () => {
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const stubUrl = 'http://127.0.0.1:' + stub.address().port;
  const env = { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: secret, HASHCOD_AUTH_SUPABASE_URL: stubUrl, HASHCOD_AUTH_SUPABASE_KEY: 'pk_test_fixture', SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', SUPABASE_SECRET_KEY: '' };   // accounts on their own variables: the rest of the platform stays off Supabase, as in production
  const start = (port, extra) => spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...env, ...extra } });
  const port = 41000 + Math.floor(Math.random() * 2000), offPort = port + 2000;
  const app = start(port, { HASHCOD_REQUIRE_LOGIN: '1' }), off = start(offPort, {});
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
  const target = `http://127.0.0.1:${port}/`, host = `127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok && (await fetch(`http://127.0.0.1:${offPort}/robots.txt`)).ok) break; } catch {} await sleep(150); }
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const newContext = async (width = 1280) => {
      // A different client address per run (and per context): the rate limiter keeps its counters on disk between runs, and the router trusts X-Forwarded-For from loopback.
      const ip = '10.' + [1, 2, 3].map(() => crypto.randomInt(1, 250)).join('.');
      const context = await browser.newContext({ viewport: { width, height: 820 }, locale: 'es-ES', reducedMotion: 'reduce', extraHTTPHeaders: { 'X-Forwarded-For': ip } });
      await context.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
      ]);
      await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'free' } }) }));
      await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
      return context;
    };
    const status = async (context, p) => (await context.request.get(target + p, { headers: { 'Accept-Encoding': 'identity' }, maxRedirects: 0, timeout: 20000 }).catch(e => ({ status: () => 'err ' + e.message }))).status();
    const shots = process.env.HASHCOD_AUTH_SHOTS;

    // --- 1. a visitor without an account: the screen is there, and the server agrees
    const context = await newContext();
    const errors = [], hosts = new Set(); context.on('request', r => hosts.add(new URL(r.url()).host));
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(target);
    const dialog = page.locator('#hashcodAuth'); await dialog.waitFor({ timeout: 20000 });
    assert(await page.locator('main').evaluate(n => n.inert), 'the platform is inert behind the account screen');
    assert.equal(await page.locator('#hashcodEntryCheckout').count(), 0, 'no plan screen before the account');
    assert.equal(await dialog.locator('.hau-social[data-provider="github"]').isVisible(), true, 'GitHub is offered (the project has it on)');
    assert.equal(await dialog.locator('.hau-social').count(), 1, 'only GitHub: Google is on in the stand-in but is not offered');
    assert.equal(await status(context, 'apps/wordcraft/assets/wordcraft_bg-rel0713.wasm'), 403, 'server: an active period without an account does not open the editor');
    const sess = await (await context.request.get(target + 'api/platform-auth?action=session')).json();
    assert.deepEqual([sess.required, sess.signedIn, sess.providers.github, 'google' in sess.providers], [true, false, true, false]);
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

    // --- 3. login: the session is an HttpOnly cookie, the page reloads inside, the server opens up
    await pw.fill('correcta123'); await dialog.getByRole('button', { name: 'Entrar', exact: true }).click();
    await page.waitForFunction(() => !document.getElementById('hashcodAuth') && !!document.querySelector('.hpa-account'), null, { timeout: 20000 });
    assert.match(await page.locator('.hpa-account').textContent(), /ana@example\.com/);
    const cookie = (await context.cookies()).find(c => c.name === 'hashcod_auth_v1');
    assert(cookie && cookie.httpOnly && cookie.sameSite === 'Strict', 'signed HttpOnly SameSite=Strict cookie');
    assert(!(await page.evaluate(() => document.cookie)).includes('hashcod_auth_v1'), 'page scripts cannot read the session');
    assert.equal(await status(context, 'apps/wordcraft/assets/wordcraft_bg-rel0713.wasm'), 200, 'server: an account + active period opens the editor');
    assert(!(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).includes('ana@example.com'), 'nothing about the account in web storage');

    // --- 4. logout brings the screen back
    await page.getByRole('button', { name: 'Cerrar sesión' }).click();
    await dialog.waitFor();
    assert.equal(await status(context, 'apps/wordcraft/assets/wordcraft_bg-rel0713.wasm'), 403, 'server: closed again after logout');

    // --- 5. sign-up: mismatch, duplicate (no hint about who has an account), e-mail confirmation mode, then a project without confirmation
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
    await page.waitForFunction(() => !document.getElementById('hashcodAuth') && /nuevo@example\.com/.test(document.querySelector('.hpa-account')?.textContent || ''), null, { timeout: 20000 });
    await page.getByRole('button', { name: 'Cerrar sesión' }).click(); await dialog.waitFor();

    // --- 6. GitHub with PKCE
    await dialog.locator('.hau-social[data-provider="github"]').click();
    await page.waitForFunction(() => !document.getElementById('hashcodAuth') && /gabi@github\.example/.test(document.querySelector('.hpa-account')?.textContent || ''), null, { timeout: 20000 });
    assert.deepEqual(gotrue.providers, ['github']); assert.equal(gotrue.exchanges.length, 1, 'one code exchange'); assert.equal(gotrue.browserHits.length, 1);
    assert.equal(new URL(page.url()).search, '', 'back on the platform with a clean URL');
    await page.getByRole('button', { name: 'Cerrar sesión' }).click(); await dialog.waitFor();
    // a callback that did not start here (no PKCE cookie) is refused and says so
    await context.clearCookies({ name: 'hashcod_auth_pkce_v1' });
    await page.goto(target + 'api/platform-auth?action=callback&code=codeforjado1234'); await page.waitForURL(/auth=failed/);
    await page.locator('#hashcodAuth .hau-error').filter({ hasText: 'No se pudo iniciar sesión' }).waitFor();
    // a provider that is not on the list never reaches Supabase
    assert.equal((await context.request.get(target + 'api/platform-auth?action=oauth&provider=twitter', { maxRedirects: 0 })).status(), 400);
    assert.equal((await context.request.get(target + 'api/platform-auth?action=oauth&provider=google', { maxRedirects: 0 })).status(), 400, 'Google is not offered');
    assert.equal((await context.request.get(target + 'api/platform-auth?action=oauth', { maxRedirects: 0 })).status(), 400);
    assert.equal(gotrue.exchanges.length, 1, 'no exchange without the verifier');

    // --- 7. same-origin only, rate limit, third parties
    const login = origin => context.request.post(target + 'api/platform-auth', { data: { action: 'login', email: 'ana@example.com', password: 'correcta123' }, headers: { Origin: origin } });
    assert.equal((await login(target.replace(/\/$/, ''))).status(), 200, 'the same request from our own origin works (control)');
    assert.equal((await login('https://evil.example')).status(), 403, 'a foreign Origin is refused');
    assert.equal((await context.request.post(target + 'api/platform-auth', { data: { action: 'login', email: 'ana@example.com', password: 'correcta123' } })).status(), 403, 'no Origin and no same-origin fetch metadata: refused');
    assert.equal(gotrue.browserHits.length, 1);
    const direct = [...hosts].filter(h => h !== host);
    assert.deepEqual(direct, [new URL(stubUrl).host], 'the browser only ever visited the platform and (for Google) the identity provider');
    let limited = 0; for (let i = 0; i < 20; i++) { const r = await context.request.post(target + 'api/platform-auth', { data: { action: 'login', email: 'x' }, headers: { Origin: target.replace(/\/$/, '') } }); if (r.status() === 429) limited++; }
    assert(limited > 0, 'login attempts are rate limited');

    // --- 8. phone width, and the flag off (the desktop edition / a project not asking for accounts)
    const phone = await newContext(390); const pp = await phone.newPage(); await pp.goto(target.replace('127.0.0.1', '127.0.0.1') + '?p=1');
    await pp.locator('#hashcodAuth').waitFor({ timeout: 20000 });
    if (shots) await pp.screenshot({ path: path.join(shots, 'auth-390.png') });
    const widths = await pp.locator('.hau').evaluate(n => [n.scrollWidth, n.clientWidth, document.querySelector('.hau-backdrop').scrollWidth, document.querySelector('.hau-backdrop').clientWidth]);
    assert(widths[0] <= widths[1] && widths[2] <= widths[3], 'no horizontal scroll at 390px: ' + widths);
    await phone.close();
    const offSession = await (await fetch(`http://127.0.0.1:${offPort}/api/platform-auth?action=session`)).json();
    assert.deepEqual([offSession.required, offSession.signedIn], [false, false], 'flag off: no account needed');
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
    console.log('OK platform auth browser');
  } finally { await browser?.close(); app.kill(); off.kill(); stub.close(); }
})().catch(e => { console.error(e); process.exit(1); });
