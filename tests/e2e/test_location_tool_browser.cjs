'use strict';
// Ubicación en tiempo real (Aleph map view) in Chromium against the real PHP router and the real OpenFreeMap basemap:
//  - the Aleph button sits next to "Tokenización"; geolocation is allowed for this origin (Permissions-Policy) and the
//    map origin is allowed by the CSP;
//  - with a live position the map shows it and the view is captured automatically (PNG: map + marker + stamp);
//  - the capture is handed to Files: the upload dialog opens with the image and a platform-generated code;
//  - permission denied shows clear instructions and a retry, never a blank map.
// Run: node tests/e2e/test_location_tool_browser.cjs   (HASHCOD_LOCATION_SCREENSHOT_DIR=… saves screenshots)
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const port = 9800 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const env = { ...process.env, HASHCOD_STATE_DATABASE_URL: 'off' };
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, env, encoding: 'utf8' }).trim();
const shots = process.env.HASHCOD_LOCATION_SCREENSHOT_DIR;
const SANTO_DOMINGO = { latitude: 18.4861, longitude: -69.9312, accuracy: 18 };
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;

(async () => {
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await new Promise(r => setTimeout(r, 120)); } }
    const headers = (await fetch(origin + '/')).headers;
    assert.match(headers.get('permissions-policy') || '', /geolocation=\(self\)/, 'geolocation allowed for this origin only');
    assert.match(headers.get('content-security-policy') || '', /connect-src[^;]*https:\/\/tiles\.openfreemap\.org/, 'the map origin is allowed');
    browser = await chromium.launch(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {});
    const now = Math.floor(Date.now() / 1000);
    const cookies = [
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: 'location-test' }), url: origin, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: crypto.randomUUID(), acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' }];
    const open = async (context) => {
      await context.addCookies(cookies);
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (m.type() === 'error' && /Content Security Policy|Permissions policy/i.test(m.text())) errors.push(m.text()); });
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, serverNow: now } }));
      await page.goto(origin + '/');
      await page.waitForSelector('#d5ExpandingAction4', { timeout: 30000 });
      return { page, errors };
    };

    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 860 }, geolocation: SANTO_DOMINGO, permissions: ['geolocation'] });
      const { page, errors } = await open(context);
      // The button sits right next to "Tokenización" and carries the Aleph mark in black.
      const pos = await page.evaluate(() => { const t = document.getElementById('d5ExpandingAction1').getBoundingClientRect(), a = document.getElementById('d5ExpandingAction4').getBoundingClientRect(); return { sameRow: Math.abs(t.top - a.top) < 3, gap: a.left - t.right }; });
      assert(pos.sameRow && pos.gap >= 0 && pos.gap < 24, 'Aleph button right beside Tokenización: ' + JSON.stringify(pos));
      assert.equal(await page.locator('#d5ExpandingAction4 svg.hloc-aleph-icon').count(), 1);
      const ink = await page.locator('#d5ExpandingAction4 svg.hloc-aleph-icon').evaluate(svg => getComputedStyle(svg).color);
      assert((ink.match(/\d+/g) || []).slice(0, 3).every(v => Number(v) < 40), 'black ink like its neighbours: ' + ink);
      // Record what Files receives.
      await page.evaluate(() => window.addEventListener('hashcod:files-upload', async e => {
        const f = e.detail.file, bitmap = await createImageBitmap(f), c = new OffscreenCanvas(bitmap.width, bitmap.height), g = c.getContext('2d');
        g.drawImage(bitmap, 0, 0); const d = g.getImageData(0, 0, bitmap.width, Math.floor(bitmap.height * .7)).data; const seen = new Set();
        for (let i = 0; i < d.length; i += 4 * 13) seen.add(d[i] * 65536 + d[i + 1] * 256 + d[i + 2]);
        window.__locationHandoff = { name: f.name, type: f.type, size: f.size, width: bitmap.width, height: bitmap.height, colours: seen.size };
      }));
      await page.click('#d5ExpandingAction4');
      await page.waitForSelector('#d5LocationTool');
      await page.waitForSelector('#d5LocationTool .maplibregl-canvas', { timeout: 30000 });
      await page.locator('.hloc-readout dd', { hasText: '18.486100' }).waitFor({ timeout: 30000 });
      if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, `location-live-${width}.png`) }).catch(() => {}); }
      // Automatic capture, then the hand-off to Files (the tool closes and the upload dialog asks for nothing but contact).
      await page.waitForSelector('.hloc-shot', { timeout: 30000 });
      if (shots) await page.screenshot({ path: path.join(shots, `location-captured-${width}.png`) });
      await page.waitForFunction(() => window.__locationHandoff, null, { timeout: 15000 });
      const handoff = await page.evaluate(() => window.__locationHandoff);
      assert.match(handoff.name, /^ubicacion-\d{4}-\d{2}-\d{2}-\d{6}\.png$/); assert.equal(handoff.type, 'image/png');
      assert(handoff.size > 20000 && handoff.height > 300 && handoff.colours > 40, 'the PNG has a real map in it, not a blank canvas: ' + JSON.stringify(handoff));
      await page.waitForSelector('#d5LocationTool', { state: 'detached', timeout: 10000 });
      await page.locator('#hfvGeneratedCode').filter({ hasText: /^HC-/ }).waitFor({ timeout: 30000 });
      assert.match(await page.locator('.hfv-totp-heading p').textContent(), /^ubicacion-.*\.png$/, 'Files is uploading the capture');
      if (shots) await page.screenshot({ path: path.join(shots, `location-files-code-${width}.png`) });
      assert.deepEqual(errors, [], 'no page errors, CSP or permission-policy violations');
      await context.close();
    }

    // Permission denied: instructions + retry, nothing captured.
    const denied = await browser.newContext({ viewport: { width: 390, height: 860 } });
    const { page } = await open(denied);
    await page.click('#d5ExpandingAction4');
    await page.locator('.hloc-problem h3', { hasText: 'Permiso de ubicación bloqueado' }).waitFor({ timeout: 30000 });
    assert.equal(await page.locator('.hloc-problem button:has-text("Volver a intentar")').count(), 1);
    if (shots) await page.screenshot({ path: path.join(shots, 'location-denied-390.png') });
    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5LocationTool', { state: 'detached' });
    await denied.close();
    console.log('OK location tool: Aleph button, live map, automatic capture, hand-off to Files with a platform code, denied state (1280 + 390 px)');
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exit(1); });
