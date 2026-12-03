'use strict';
// Backend tool in the real platform page: Toolbook slot 1-3, live health checks, cron task execution and the same-origin guard.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await page.context().addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="1-3"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Backend', 'Toolbook slot 1-3 (third circle) is the backend tool');
    await page.click(slot);
    await page.waitForSelector('#d5BackendTool');
    await page.waitForSelector('.hbk-checks li');
    assert.equal(await page.locator('.hbk-badge[role=status]').first().innerText(), 'Operativo', 'overall status shown');
    const names = await page.locator('.hbk-checks li b').allInnerTexts();
    assert(['Almacenamiento', 'Espacio en disco', 'Criptografía'].every(n => names.includes(n)), 'dependency checks listed');
    assert((await page.locator('.hbk-probes code').allInnerTexts()).some(t => t.endsWith('/health/ready')), 'probe URLs listed');
    assert(await page.locator('.hbk-tasks li').count() >= 2, 'cron tasks listed');
    // run a task from the panel
    await page.click('.hbk-tasks li:has-text("diagram-cleanup") button');
    await page.waitForSelector('.hbk-run--ok:has-text("Hecho en")', { timeout: 20000 });
    // guards: same-origin header required, unknown task rejected
    const noHeader = await page.evaluate(async () => (await fetch('/api/backend-runtime/run', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: 'diagram-cleanup' }) })).status);
    assert.equal(noHeader, 403, 'running a task needs the same-origin XHR header');
    const unknown = await page.evaluate(async () => (await fetch('/api/backend-runtime/run', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ task: '../x' }) })).status);
    assert.equal(unknown, 404, 'only registered tasks run');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#d5BackendTool').count(), 0, 'Escape closes the tool');
    console.log('Backend tool: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
