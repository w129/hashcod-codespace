'use strict';
// Visual/functional harness: serves the platform (php -S) with a free period, opens /apps/bash/, boots the VM and types commands.
//   node tools/shoot.cjs <out.png> [panel]
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const [out = '/tmp/bash-shot.png', panel = ''] = process.argv.slice(2);
const port = 43000 + Math.floor(Math.random() * 2000);
const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  await sleep(1200);
  const browser = await chromium.launch();
  try {
    const host = `127.0.0.1:${port}`, url = `http://${host}`, exp = Math.floor(Date.now() / 1000) + 86400;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' });
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url, httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e).slice(0, 300))); page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
    const t0 = Date.now();
    await page.goto(`${url}/apps/bash/`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#boot', { state: 'hidden', timeout: 240000 });
    console.log('boot seconds', (Date.now() - t0) / 1000);
    await page.click('#term');
    await page.keyboard.type('echo $BASH_VERSION; bash-it version 2>/dev/null | head -2; ls ~/.bash_it/enabled | head -3\n');
    await sleep(4000);
    if (panel) { await page.click(`[data-panel=${panel}]`); await sleep(800); }
    await page.screenshot({ path: out });
    console.log('rows:', (await page.locator('.xterm-rows').innerText()).replace(/\n{2,}/g, '\n').slice(0, 600));
    console.log(errors.length ? 'ERRORS ' + errors.join(' | ') : 'no console errors');
  } catch (e) { console.log('FAIL', e.message.slice(0, 400)); } finally { await browser.close(); server.kill(); }
})();
