'use strict';
// OpenCode's free default engine (opencode-build/src/webllm.js, @mlc-ai/web-llm): a small open model running
// entirely in the browser via WebGPU, with the BYOK key form as the explicit upgrade path. Real model
// inference needs a real GPU (not available in this sandbox), so this test exercises the parts that ARE
// testable here without one: the mode UI switches correctly, and a WebGPU failure degrades gracefully to
// the key form instead of leaving the user stuck on a spinner forever. The BYOK relay path itself (VM boot,
// a real tool-call round trip) is covered by test_opencode_tool_browser.js.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    const cookies = [
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }];
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    // 1) No navigator.gpu at all (old browser / Safari / Firefox default): straight to the key form, with its
    //    explanatory copy, and no dangling "use local model" offer since there is none to fall back to.
    {
      const context = await browser.newContext();
      await context.addInitScript(() => Object.defineProperty(navigator, 'gpu', { get: () => undefined }));
      await context.addCookies(cookies);
      const page = await context.newPage();
      await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: false }) }));
      await page.goto(target + 'apps/opencode/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => !document.querySelector('#key')?.hidden, { timeout: 10000 });
      assert.match(await page.locator('#key-intro').textContent(), /no soporta el modelo local/, 'explains why: no WebGPU in this browser');
      assert.equal(await page.locator('#key-use-local').isHidden(), true, 'no point offering a local-model fallback that cannot work here');
      await context.close();
    }

    // 2) navigator.gpu exists (as this sandbox's own Chromium reports) but there is no real GPU behind it:
    //    the app still tries the free local model first (same as a real browser would), then degrades to the
    //    key form instead of hanging forever when WebGPU actually fails to find an adapter.
    {
      const context = await browser.newContext();
      await context.addCookies(cookies);
      const page = await context.newPage();
      await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: false }) }));
      await page.goto(target + 'apps/opencode/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('#mode-badge')?.textContent === 'Local (gratis)', { timeout: 10000 });
      assert.equal(await page.locator('#key').isHidden(), true, 'tries the free local model first, not the key form');
      await page.waitForFunction(() => {
        const el = document.querySelector('#model-use-key');
        return el && !el.hidden;
      }, { timeout: 60000 });
      assert.match(await page.locator('#model-text').textContent(), /GPU|WebGPU/i, 'a real failure reason is shown, not a silent hang');
      await page.click('#model-use-key');
      await page.waitForFunction(() => !document.querySelector('#key')?.hidden, { timeout: 5000 });
      assert.equal(await page.locator('#key-use-local').isHidden(), false, 'from here the user can still try local again (e.g. after fixing a GPU driver issue)');
      await context.close();
    }

    // 3) Already has a key configured: skips both the local model and the key form entirely, same as before.
    {
      const context = await browser.newContext();
      await context.addCookies(cookies);
      const page = await context.newPage();
      await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: true }) }));
      await page.goto(target + 'apps/opencode/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('#mode-badge')?.textContent === 'Build', { timeout: 10000 });
      assert.equal(await page.locator('#key').isHidden(), true);
      await context.close();
    }

    console.log('OpenCode free local model (WebGPU): OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
