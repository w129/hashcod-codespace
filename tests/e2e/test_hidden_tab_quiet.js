'use strict';
// Cost: Railway's Serverless puts the platform to sleep after 10 minutes without traffic, so a tab left open and hidden must stop
// calling the server. With the page's clock fast-forwarded: while the tab is visible the periodic checks run; while it is hidden,
// the platform period (60 s) and session (15 s) polls send nothing; coming back checks at once. Same page setup as the tool tests.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quiet-'));
  let app, browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    browser = await chromium.launch();
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 860 } });
    await ctx.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: '33333333-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
    // a switch for the tab's visibility, as the browser reports it
    await ctx.addInitScript(() => {
      window.__hidden = false;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__hidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__hidden ? 'hidden' : 'visible') });
    });
    const page = await ctx.newPage();
    await page.clock.install();
    const calls = { period: 0, session: 0 }; const hiddenCalls = []; let watchingHidden = false;
    page.on('request', r => { if (watchingHidden && new URL(r.url()).origin === base) hiddenCalls.push(new URL(r.url()).pathname + new URL(r.url()).search); const u = new URL(r.url()); if (u.pathname === '/api/platform-period') calls.period++; if (u.pathname === '/api/platform-auth' && u.searchParams.get('action') === 'session') calls.session++; });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.clock.runFor(5000);
    await page.waitForTimeout(1500);
    const setHidden = async hidden => { await page.evaluate(h => { window.__hidden = h; document.dispatchEvent(new Event('visibilitychange')); }, hidden); await page.waitForTimeout(500); };

    // visible: two minutes of the page's clock → the checks run
    let before = { ...calls };
    await page.clock.runFor(120000); await page.waitForTimeout(1500);
    assert(calls.period > before.period && calls.session > before.session, 'visible tab keeps checking: ' + JSON.stringify([before, calls]));

    // hidden: ten minutes → nothing reaches the server from these two
    await setHidden(true);
    // on hiding, unsaved local changes are saved once (cloud persistence): allowed, then silence
    await page.waitForTimeout(2500);
    before = { ...calls }; watchingHidden = true;
    await page.clock.runFor(600000); await page.waitForTimeout(1500);
    assert.deepEqual(calls, before, 'a hidden tab stays quiet for 10 minutes (the service can sleep)');
    watchingHidden = false;
    assert.deepEqual(hiddenCalls, [], 'nothing at all reaches the server from a hidden tab: ' + JSON.stringify([...new Set(hiddenCalls)]));

    // back: checks at once
    await setHidden(false);
    await page.waitForTimeout(1500);
    assert(calls.period > before.period && calls.session > before.session, 'coming back to the tab checks at once: ' + JSON.stringify([before, calls]));
    console.log('OK hidden tab: no request at all reaches the server in 10 minutes hidden; the platform period and session checks pause while the tab is hidden and resume on return (Railway Serverless can sleep)');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); if (app) await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
