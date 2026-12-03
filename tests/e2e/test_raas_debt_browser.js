'use strict';
// Política RaaS (docs/RAAS_DEBT.md), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP), el diario firmado de verdad
// (entradas con HMAC de pjSign) y el reloj de la deuda fijado en el 5 de febrero de 2027 (HASHCOD_RAAS_DEBT_CLOCK). Tres cuentas:
//  - al día (sin cargos): descarga normal;
//  - con deuda (uso de enero de 2027, vence el 15 de febrero): aviso arriba, que se pliega a una píldora; el servidor niega las
//    descargas (403 debt_download_blocked) pero deja ver; la página frena las descargas que genera el navegador y lo dice;
//  - bloqueada (uso de diciembre de 2026, venció el 15 de enero): las API responden 403 account_blocked salvo las de la sesión, el
//    saldo, el diario y las políticas; las páginas vuelven a la plataforma; pantalla de bloqueo que no se cierra y deja el resto inerte.
//    Un cargo de noviembre de 2026 (antes de la política) y uno alterado no cuentan.
//  - un pago registrado (raasDebtAddPayment, lo mismo que hace el panel) desbloquea al momento.
//  - /privacy muestra las políticas; 390 px sin desbordes. RAAS_DEBT_SHOTS=<dir> guarda capturas.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.RAAS_DEBT_SHOTS;

const T = (y, m, d, h = 12) => Math.floor(Date.UTC(y, m - 1, d, h) / 1000);
const CLOCK = T(2027, 2, 5);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'raas-debt-e2e-'));
  const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true',
    L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
    HASHCOD_STATE_DATABASE_URL: '', HASHCOD_SEAL_DATABASE_URL: '', HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud',
    HASHCOD_RAAS_DEBT_CLOCK: String(CLOCK) };
  const php = (code, ...args) => execFileSync('php', ['-r', code, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
  const base = app.url, host = base.replace('https://', '');
  const acct = { clear: crypto.randomUUID(), due: crypto.randomUUID(), blocked: crypto.randomUUID() };
  const sha = s => crypto.createHash('sha256').update(s).digest('hex');
  const own = Object.values(acct).flatMap(uid => [path.join(root, 'data_storage/platform-journal', sha('u:' + uid) + '.jsonl'), path.join(root, 'data_storage/raas-debt', sha('u:' + uid) + '.json')]);
  const dirs = ['platform-raas', 'platform-journal', 'platform-visits', 'raas-debt'].map(d => path.join(root, 'data_storage', d));
  const ls = () => dirs.flatMap(d => fs.existsSync(d) ? fs.readdirSync(d).map(f => path.join(d, f)) : []);
  const existing = new Set(ls());

  // diario firmado de verdad: [t, usd] por cuenta; el último de «blocked» se altera después de firmarlo (no debe contar)
  const seed = (uid, rows, tamperLast = false) => php(`require 'platform-journal-lib.php';
    [$owner, $rows, $tamper] = [$argv[1], json_decode($argv[2], true), $argv[3] === '1']; $prev = str_repeat('0', 64); $out = '';
    foreach ($rows as $i => [$t, $usd]) { $e = ['seq' => $i + 1, 't' => $t, 'kind' => 'raas', 'label' => 'Uso RaaS (e2e)', 'usd' => $usd, 'prev' => $prev];
      $e['hash'] = pjSign($e, $prev); $prev = $e['hash']; if ($tamper && $i === count($rows) - 1) $e['usd'] = 900.0;
      $out .= json_encode($e, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . "\\n"; }
    file_put_contents(pjFile($owner), $out); echo count($rows);`, 'u:' + uid, JSON.stringify(rows), tamperLast ? '1' : '0');
  const forget = uid => php("require 'cache.php'; require 'raas-debt-lib.php'; raasDebtForget($argv[1]);", uid);

  const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o));
  const now = Math.floor(Date.now() / 1000), exp = now + 86400;
  const cookiesFor = uid => Object.entries({
    hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-DEBT-' + uid.slice(0, 4), exp, ca: 0, ep: 0 }),
    hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, proExpiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) }),
    hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
  }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' }));

  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const shot = async (page, name) => { if (shots) await page.screenshot({ path: path.join(shots, name) }); };
  const context = async (uid, viewport = { width: 1280, height: 860 }) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, deviceScaleFactor: shots ? 2 : 1, locale: 'es-ES', acceptDownloads: true });
    await ctx.addCookies(cookiesFor(uid));
    return ctx;
  };
  const open = async ctx => {
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp, trial: { active: true } }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    return { page, errors, csp };
  };
  const api = (ctx, p) => ctx.request.get(base + p, { headers: { 'X-Requested-With': 'XMLHttpRequest', Origin: base, Referer: base + '/', 'Sec-Fetch-Site': 'same-origin' }, maxRedirects: 0 });
  const json = async r => { try { return await r.json(); } catch { return null; } };
  const FORM = '/api/forms-library/A01';

  try {
    assert.equal(seed(acct.due, [[T(2026, 11, 20), 50], [T(2027, 1, 10), 1.9], [T(2027, 1, 22), 1.5], [T(2027, 2, 3), 0.4]]), '4');
    assert.equal(seed(acct.blocked, [[T(2026, 12, 2), 30], [T(2026, 12, 10), 7.25], [T(2027, 1, 20), 0.6], [T(2027, 1, 21), 1]], true), '4');

    // ---- 1. el saldo que lee la plataforma
    const ctxClear = await context(acct.clear), ctxDue = await context(acct.due), ctxBlocked = await context(acct.blocked);
    const rClear = await api(ctxClear, '/api/raas-debt'); const dClear = await json(rClear);
    if (dClear?.state !== 'clear') console.error('raas-debt (al día):', rClear.status(), (await rClear.text()).slice(0, 400));
    assert.equal(dClear?.state, 'clear', 'cuenta sin cargos: al día');
    const rDue = await api(ctxDue, '/api/raas-debt'); const dDue = await json(rDue);
    assert.equal(rDue.status(), 200);
    assert.equal(dDue.state, 'due', 'uso de enero, antes del 15 de febrero: con deuda');
    assert.equal(dDue.balanceUsd, 3.4, 'el cargo de noviembre (antes de la política) no cuenta');
    assert.equal(dDue.debtMonth, '2027-01');
    assert.equal(dDue.dueAt, T(2027, 2, 16, 3) + 59 * 60 + 59, 'vence el 15 de febrero, 11:59:59 p. m. de RD');
    assert.equal(dDue.openUsd, 0.4, 'febrero sigue abierto');
    assert.match(dDue.ref, /^HC-[0-9A-F]{8}$/i);
    assert.match(dDue.payUrl, /^https:\/\/wa\.me\/18294721257\?text=/);
    assert.ok(!decodeURIComponent(dDue.payUrl).includes('@'), 'el enlace de pago no lleva el correo');
    const dBlocked = await json(await api(ctxBlocked, '/api/raas-debt'));
    assert.equal(dBlocked.state, 'blocked', 'diciembre vencido el 15 de enero: bloqueada');
    assert.equal(dBlocked.balanceUsd, 7.85, 'diciembre (7.25) + enero (0.60); el cargo alterado (US$1 → US$900) y el anterior a la política no cuentan');
    assert.equal(dBlocked.debtMonth, '2026-12');
    assert.equal(dBlocked.retentionEndsAt - dBlocked.dueAt, 90 * 86400, 'retención de 90 días');

    // ---- 2. descargas en el servidor
    const fClear = await api(ctxClear, FORM + '?download=1');
    assert.equal(fClear.status(), 200, 'al día: descarga');
    assert.match(fClear.headers()['content-disposition'] || '', /attachment/);
    const fDue = await api(ctxDue, FORM + '?download=1'); const jDue = await json(fDue);
    assert.equal(fDue.status(), 403);
    assert.equal(jDue.code, 'debt_download_blocked', 'con deuda no se descarga nada');
    assert.equal(jDue.debt.balanceUsd, 3.4);
    assert.ok(!(await fDue.body()).includes('%PDF'), 'nada del archivo sale en la respuesta negada');
    assert.equal((await api(ctxDue, FORM)).status(), 200, 'con deuda se puede ver (sin descargar)');

    // ---- 3. cuenta bloqueada en el servidor
    const fBlocked = await api(ctxBlocked, FORM + '?download=1');
    assert.equal(fBlocked.status(), 403);
    assert.equal((await json(fBlocked)).code, 'account_blocked');
    for (const p of ['/api/toolbook', '/api/inbox', '/hashcod-file-vault.php']) {
      const r = await api(ctxBlocked, p);
      assert.equal(r.status(), 403, `${p} negado a la cuenta bloqueada`);
      assert.equal((await json(r))?.code, 'account_blocked', p);
    }
    const jup = await api(ctxBlocked, '/jupyter/');
    assert.equal(jup.status(), 303, 'las páginas vuelven a la plataforma');
    assert.equal(jup.headers().location, '/');
    for (const p of ['/api/raas-debt', '/api/platform-journal', '/privacy']) {
      const r = await api(ctxBlocked, p);
      assert.notEqual((await json(r))?.code, 'account_blocked', `${p} sigue abierto para ver el saldo, el diario y las políticas`);
      assert.ok(r.status() < 400, `${p} responde (${r.status()})`);
    }
    assert.notEqual((await json(await api(ctxDue, '/api/toolbook')))?.code, 'account_blocked', 'con deuda (sin vencer) la cuenta sigue funcionando');

    // ---- 4. con deuda en el navegador: aviso, píldora y descargas del navegador frenadas
    let s = await open(ctxDue);
    const banner = s.page.locator('[data-testid="debt-banner"]');
    await banner.waitFor({ timeout: 30000 });
    assert.match(await banner.textContent(), /US\$3\.40/);
    assert.match(await banner.textContent(), /no puedes descargar nada/i);
    assert.match(await banner.textContent(), /enero de 2027/);
    assert.match(await banner.textContent(), /15 de febrero/);
    assert.equal(await banner.locator('a', { hasText: 'Pagar por WhatsApp' }).getAttribute('href'), dDue.payUrl);
    await shot(s.page, 'raas-debt-aviso.png');
    let downloads = 0;
    s.page.on('download', () => { downloads++; });
    await s.page.evaluate(() => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['exportado'], { type: 'text/plain' })); a.download = 'exportado.txt';
      document.body.appendChild(a); a.click(); a.remove();
    });
    await s.page.locator('[data-testid="debt-download-toast"]').waitFor({ timeout: 5000 });
    assert.match(await s.page.locator('[data-testid="debt-download-toast"]').textContent(), /No puedes descargar nada/);
    await s.page.evaluate(() => { const a = document.createElement('a'); a.href = 'data:text/plain,hola'; a.textContent = 'x'; a.setAttribute('download', 'h.txt'); document.body.appendChild(a); });
    await s.page.locator('a[download="h.txt"]').click({ force: true });
    // la descarga negada por el servidor también avisa (fetch de la plataforma)
    await s.page.evaluate(f => fetch(f + '?download=1'), FORM);
    await s.page.waitForTimeout(800);
    assert.equal(downloads, 0, 'ninguna descarga salió del navegador');
    await shot(s.page, 'raas-debt-descarga-frenada.png');
    await s.page.getByRole('button', { name: 'Plegar el aviso' }).click();
    const pill = s.page.locator('[data-testid="debt-pill"]');
    await pill.waitFor();
    assert.match(await pill.textContent(), /US\$3\.40 pendiente/);
    await s.page.reload({ waitUntil: 'domcontentloaded' });
    await pill.waitFor({ timeout: 30000 });
    assert.equal(await banner.count(), 0, 'plegado se queda plegado en la sesión');
    await pill.click();
    await banner.waitFor();
    assert.deepEqual(s.errors, []); assert.deepEqual(s.csp, []);
    await s.page.close();

    // ---- 5. bloqueada en el navegador
    s = await open(ctxBlocked);
    const dialog = s.page.locator('[data-testid="debt-blocked"]');
    await dialog.waitFor({ timeout: 30000 });
    assert.equal(await dialog.getAttribute('role'), 'alertdialog');
    assert.equal(await s.page.locator('[data-testid="debt-amount"]').textContent(), 'US$7.85');
    const text = await dialog.textContent();
    assert.match(text, /Tu cuenta está bloqueada/);
    assert.match(text, /retenidos/);
    assert.match(text, /15 de enero/, 'dice cuándo venció');
    assert.match(text, new RegExp(dBlocked.ref));
    assert.equal(await dialog.locator('a', { hasText: 'Leer la Política RaaS' }).getAttribute('href'), '/privacy#politica-raas');
    assert.ok(await s.page.evaluate(() => document.activeElement?.textContent?.includes('Pagar')), 'el foco va a «Pagar»');
    const notInert = await s.page.evaluate(() => [...document.body.children].filter(n => !n.querySelector('[data-testid="debt-blocked"]') && n.tagName !== 'SCRIPT' && !n.hasAttribute('inert')).map(n => n.tagName + '#' + n.id + '.' + n.className));
    assert.deepEqual(notInert, [], 'el resto de la página queda inerte');
    const lateInert = await s.page.evaluate(() => { const d = document.createElement('div'); d.id = 'llega-despues'; document.body.appendChild(d); return new Promise(r => setTimeout(() => r(d.hasAttribute('inert')), 50)); });
    assert.ok(lateInert, 'lo que se abre después también queda detrás del bloqueo');
    assert.ok(await s.page.evaluate(() => { const c = document.querySelector('.hwm-status'); return !c || getComputedStyle(c).visibility === 'hidden'; }), 'el control flotante de IA se aparta del bloqueo');
    await s.page.keyboard.press('Escape');
    assert.ok(await dialog.isVisible(), 'Escape no cierra el bloqueo');
    await shot(s.page, 'raas-debt-bloqueada.png');
    assert.deepEqual(s.errors, []); assert.deepEqual(s.csp, []);

    // ---- 6. el pago desbloquea al momento
    const selfPay = await ctxBlocked.request.post(base + '/api/admin/raas-payment', { headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json' }, data: { id: acct.blocked, action: 'add', usd: 7.85, kind: 'pago', note: 'yo mismo' } });
    assert.ok([401, 403].includes(selfPay.status()), `una cuenta no puede registrarse un pago (${selfPay.status()})`);
    assert.equal((await json(await api(ctxBlocked, '/api/raas-debt'))).state, 'blocked', 'sigue bloqueada');
    php(`require 'cache.php'; require 'raas-debt-lib.php'; raasDebtAddPayment($argv[1], 7.85, 'pago', 'Transferencia e2e', 'admin-e2e');`, acct.blocked);
    const paid = await json(await api(ctxBlocked, '/api/raas-debt'));
    assert.equal(paid.state, 'clear', 'pagado: al día');
    assert.equal((await api(ctxBlocked, FORM + '?download=1')).status(), 200, 'pagado: vuelve a descargar');
    assert.notEqual((await json(await api(ctxBlocked, '/api/toolbook')))?.code, 'account_blocked');
    await s.page.reload({ waitUntil: 'domcontentloaded' });
    await s.page.waitForTimeout(2500);
    assert.equal(await dialog.count(), 0, 'sin pantalla de bloqueo después de pagar');
    assert.ok(await s.page.evaluate(() => [...document.body.children].every(n => !n.hasAttribute('inert'))), 'nada queda inerte después de pagar');
    await s.page.close();

    // ---- 7. políticas y teléfono
    const phone = await context(acct.due, { width: 390, height: 844 });
    s = await open(phone);
    await s.page.locator('[data-testid="debt-pill"], [data-testid="debt-banner"]').first().waitFor({ timeout: 30000 });
    assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sin desborde a 390 px con el aviso');
    const bb = await s.page.locator('[data-testid="debt-banner"], [data-testid="debt-pill"]').first().boundingBox();
    assert.ok(bb.x >= 0 && bb.x + bb.width <= 390, 'el aviso cabe en el teléfono');
    await shot(s.page, 'raas-debt-390.png');
    await s.page.goto(base + '/privacy#politica-raas', { waitUntil: 'domcontentloaded' });
    for (const id of ['politica-privacidad', 'politica-raas', 'politica-conservacion', 'politica-cookies', 'condiciones-registro']) assert.equal(await s.page.locator('#' + id).count(), 1, id);
    assert.match(await s.page.locator('#politica-raas').textContent(), /retenid/i);
    assert.ok(await s.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '/privacy sin desborde a 390 px');
    await shot(s.page, 'politicas-390.png');
    assert.deepEqual(s.csp, []);
    await phone.close();

    // el bloqueo en el teléfono
    forget(acct.blocked);
    php(`require 'cache.php'; require 'raas-debt-lib.php'; $p = raasDebtPayments($argv[1]); raasDebtVoidPayment($argv[1], $p[0]['id'], 'admin-e2e');`, acct.blocked);
    const phoneBlocked = await context(acct.blocked, { width: 390, height: 844 });
    s = await open(phoneBlocked);
    await s.page.locator('[data-testid="debt-blocked"]').waitFor({ timeout: 30000 });
    const db = await s.page.locator('[data-testid="debt-blocked"]').boundingBox();
    assert.ok(db.x >= 0 && db.x + db.width <= 390, 'la pantalla de bloqueo cabe en el teléfono (pago anulado: vuelve a bloquear)');
    await shot(s.page, 'raas-debt-bloqueada-390.png');
    await phoneBlocked.close();

    console.log('raas debt: states (clear/due/blocked; pre-policy and tampered charges ignored), server downloads denied with debt, view allowed, blocked APIs + page redirect, allowlist open, banner/pill, browser downloads stopped, blocked dialog (inert, Escape-proof), payment unblocks, void re-blocks, /privacy policies, 390 px OK');
  } finally {
    await browser.close(); app.close();
    Object.values(acct).forEach(uid => { try { forget(uid); } catch { /* sigue */ } });
    own.forEach(f => fs.rmSync(f, { force: true }));
    for (const f of ls()) if (!existing.has(f)) fs.rmSync(f, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
