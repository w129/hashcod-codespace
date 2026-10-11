'use strict';
// drawDB in the real platform page: Toolbook slot 1-4, the app running from the platform's own files under its own CSP, local persistence, source offer.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await page.context().addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    const external = [], problems = [];
    page.on('request', r => { const u = r.url(); if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(u)) external.push(u); });
    page.on('console', m => { if (m.type() === 'error') problems.push(m.text().slice(0, 200)); });
    page.on('pageerror', e => problems.push(String(e).slice(0, 200)));
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    const slot = '.htb-slot--tool[data-slot="1-4"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir drawDB', 'Toolbook slot 1-4 (fourth circle) is drawDB');
    assert.equal(await page.locator('.htb-slot--tool').count(), 4, 'four Toolbook tools');
    await page.click(slot);
    await page.waitForSelector('#d5DrawdbTool iframe.hdd-frame', { timeout: 20000 });
    const frame = page.frameLocator('iframe.hdd-frame');
    await frame.locator('text=Choose a database').waitFor({ timeout: 30000 });
    // build a small schema through the real UI
    await frame.locator('text=PostgreSQL').first().click();
    await frame.locator('button:has-text("Confirm")').click();
    await frame.locator('button:has-text("Add table")').click();
    await frame.locator('text=Tables (1)').waitFor({ timeout: 15000 });
    // the "Code" (DBML) view uses Monaco: it must come from our own files
    await frame.locator('text=Code').first().click();
    await frame.locator('.monaco-editor').first().waitFor({ timeout: 30000 });
    await frame.locator('.monaco-editor:has-text("increment")').first().waitFor({ timeout: 20000 });   // generated DBML rendered by the locally served Monaco
    // persistence: the diagram is saved in the user browser (IndexedDB inside the platform origin)
    await sleep(1500);
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name));
    assert(dbs.some(n => /drawdb/i.test(n)), 'the diagram store lives in IndexedDB: ' + dbs.join(','));
    assert.deepEqual(external, [], 'no request leaves the platform origin (fonts, CDN, analytics): ' + external.join(' '));
    assert.deepEqual(problems.filter(t => /Content Security Policy/i.test(t) || /apps\/drawdb/.test(t)), [], 'no CSP violations');
    // app and licence files, source offer, 404 for missing assets, own CSP
    const info = await page.evaluate(async () => {
      const get = async (u, o) => { const r = await fetch(u, { credentials: 'same-origin', ...o }); return { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), xfo: r.headers.get('x-frame-options'), text: u.endsWith('.tar.gz') ? '' : (await r.text()).slice(0, 80), size: u.endsWith('.tar.gz') ? (await r.arrayBuffer()).byteLength : 0 }; };
      return { license: await get('/apps/drawdb/LICENSE'), source: await get('/apps/drawdb/source.tar.gz'), missing: await get('/apps/drawdb/assets/nope.js'), deep: await get('/apps/drawdb/editor/diagrams/1'), trav: await get('/apps/drawdb/..%2f..%2frouter.php'), post: (await fetch('/apps/drawdb/', { method: 'POST', credentials: 'same-origin' })).status };
    });
    assert(info.license.status === 200 && /AFFERO/.test(info.license.text), 'AGPL licence text is served');
    assert(info.source.status === 200 && info.source.type === 'application/gzip' && info.source.size > 100000, 'Corresponding Source offered as tar.gz (' + info.source.size + ' bytes)');
    assert.equal(info.missing.status, 404, 'a missing asset is a 404, not the app');
    assert(info.deep.status === 200 && /html/.test(info.deep.type) && /default-src 'none'/.test(info.deep.csp) && info.deep.xfo === 'SAMEORIGIN', 'client routes fall back to the app under its own strict CSP');
    assert(info.trav.status !== 200 || !/<\?php/.test(info.trav.text), 'no path traversal');
    assert.equal(info.post, 405, 'only GET/HEAD');
    // without a Pro period the app files are closed
    const anon = await browser.newContext(); const ap = await anon.newPage();
    const status = (await ap.goto(target + 'apps/drawdb/editor')).status();
    assert.equal(status === 403 || status === 401 || status === 302, true, 'no Pro period: closed (' + status + ')');
    await anon.close();
    await page.keyboard.press('Escape');
    console.log('drawDB tool: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
