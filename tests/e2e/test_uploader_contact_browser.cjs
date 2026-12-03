'use strict';
// The upload dialog asks the uploader's name, email and phone (admin-only) before the file is uploaded.
// Real PHP router + real /api/hashcod-file-code (issue + contact), real file-vault-totp bundle in Chromium:
// empty/invalid fields are refused in the dialog, valid ones are stored encrypted under the issued code, and the
// dialog resolves with that code for the upload. Phone and desktop widths; screenshots with HASHCOD_CONTACT_SCREENSHOT_DIR.
// Run: node tests/e2e/test_uploader_contact_browser.cjs
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const port = 8900 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const php = process.env.PHP_BIN || 'php';
const env = { ...process.env, HASHCOD_STATE_DATABASE_URL: 'off' };
const seal = p => execFileSync(php, ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(p)], { cwd: root, env, encoding: 'utf8' }).trim();
const pending = code => execFileSync(php, ['-r', "putenv('HASHCOD_STATE_DATABASE_URL=off'); require 'mldsa-access.php'; require 'hashcod-file-code-lib.php'; echo (string)hucGet('pending', hfcKey($argv[1]));", code], { cwd: root, env, encoding: 'utf8' });
const decrypt = code => JSON.parse(execFileSync(php, ['-r', "putenv('HASHCOD_STATE_DATABASE_URL=off'); require 'mldsa-access.php'; require 'hashcod-file-code-lib.php'; echo json_encode(hucDecrypt(hucGet('pending', hfcKey($argv[1]))));", code], { cwd: root, env, encoding: 'utf8' }));

(async () => {
  const server = spawn(php, ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let browser;
  try {
    await new Promise(r => setTimeout(r, 800));
    const now = Math.floor(Date.now() / 1000);
    const cookies = [
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: 'contact-test' }), url: origin, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: crypto.randomUUID(), acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' },
    ];
    browser = await chromium.launch();
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 860 }, reducedMotion: 'reduce' });
      await context.addCookies(cookies);
      const page = await context.newPage();
      await page.route('**/api/platform-period', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, serverNow: now }) }));
      await page.goto(origin + '/');
      await page.waitForFunction(() => window.HashcodFileVaultTotp && typeof window.HashcodFileVaultTotp.requestSetup === 'function', null, { timeout: 30000 });
      await page.evaluate(() => { window.__setup = window.HashcodFileVaultTotp.requestSetup('Contrato firmado.pdf'); });
      await page.locator('#hfvGeneratedCode').filter({ hasText: /^HC-/ }).waitFor();
      const code = (await page.locator('#hfvGeneratedCode').textContent()).trim();
      assert.match(code, /^HC-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}-[2-9A-HJ-NP-Z]{5}$/);
      await page.locator('legend', { hasText: 'Your contact details' }).waitFor();
      assert.match(await page.locator('#hfvContactNote').textContent(), /Only the platform administrator/);
      // Empty -> refused in the dialog, nothing stored.
      await page.getByRole('button', { name: 'Protect & upload' }).click();
      await page.locator('.hfv-totp-error', { hasText: 'Enter your name.' }).waitFor();
      assert.equal(await page.locator('#hfvContact-name').getAttribute('aria-invalid'), 'true');
      await page.locator('#hfvContact-name').fill('Ana Pérez');
      await page.locator('#hfvContact-email').fill('ana@example');
      await page.locator('#hfvContact-phone').fill('+1 809 555 1234');
      await page.getByRole('button', { name: 'Protect & upload' }).click();
      await page.locator('.hfv-totp-error', { hasText: 'valid email' }).waitFor();
      assert.equal(pending(code), '', 'invalid details are not stored');
      await page.locator('#hfvContact-email').fill('ana@example.com');
      const out = process.env.HASHCOD_CONTACT_SCREENSHOT_DIR;
      if (out) { fs.mkdirSync(out, { recursive: true }); await page.screenshot({ path: path.join(out, `upload-contact-${width}.png`) }); }
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow');
      await page.getByRole('button', { name: 'Protect & upload' }).click();
      const result = await page.evaluate(() => window.__setup);
      assert.equal(result.code, code, 'the dialog hands the issued code to the upload');
      const stored = pending(code);
      assert(stored.startsWith('v1.') && !stored.includes('ana@example.com'), 'stored encrypted under the code');
      assert.deepEqual((({ name, email, phone }) => ({ name, email, phone }))(decrypt(code)), { name: 'Ana Pérez', email: 'ana@example.com', phone: '+1 809 555 1234' });
      // Second upload in the same tab: details come prefilled.
      await page.evaluate(() => { window.__setup2 = window.HashcodFileVaultTotp.requestSetup('otro.json'); });
      await page.locator('#hfvContact-email').waitFor();
      assert.equal(await page.locator('#hfvContact-email').inputValue(), 'ana@example.com', 'prefilled for this tab');
      await page.getByRole('button', { name: 'Cancel' }).click();
      assert.equal(await page.evaluate(() => window.__setup2), null);
      // The contact API refuses codes the platform never issued.
      const forged = await page.evaluate(async () => (await fetch('/api/hashcod-file-code', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ action: 'contact', code: 'HC-ABCDE-FGHJK-MNPQR', name: 'X Y', email: 'x@y.co', phone: '8095551234' }) })).status);
      assert.equal(forged, 400);
      console.log(`OK uploader contact ${width}px: asked in the upload dialog, validated, stored encrypted under the issued code, prefilled, forged codes refused`);
      await context.close();
    }
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exit(1); });
