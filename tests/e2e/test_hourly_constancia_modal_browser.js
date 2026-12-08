#!/usr/bin/env node
'use strict';

/**
 * Playwright E2E test for hourly-plan-only certificate issuance («ventanita» modal):
 *  1. Non-hourly (RaaS) session sees locked notice (`rental-emit-locked`) and NO emit button.
 *  2. Active hourly (`5h`) session sees «Enviar / emitir constancia» (`rental-emit-open`),
 *     clicking it opens the modal (`rental-seal-modal`) with page-3 crypto banner
 *     (Dilithium-5, HMAC-SHA-512, AES-256-GCM), hashes a local file, fills data, submits to
 *     POST /api/constancia/mine/seal, and shows confirmation on desktop (1440x900) and mobile (390x844).
 */

const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitPort(port, ms = 10000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    try {
      await new Promise((res, rej) => {
        const s = net.connect(port, '127.0.0.1', () => { s.end(); res(); });
        s.on('error', rej);
      });
      return;
    } catch {
      await new Promise(r => setTimeout(r, 120));
    }
  }
  throw new Error(`PHP server did not open port ${port}`);
}

function mintCookies(port, cookieSecret, rental) {
  const code = `
    putenv('L8_ACCESS_GATE_COOKIE_SECRET=' . $argv[1]);
    $_ENV['L8_ACCESS_GATE_COOKIE_SECRET'] = $argv[1];
    require_once '${ROOT}/platform-auth-lib.php';
    require_once '${ROOT}/mldsa-access.php';
    $host = '127.0.0.1:' . $argv[2];
    $exp = time() + 3600;
    $auth = [
      'kind' => 'auth-v1',
      'host' => $host,
      'uid' => '11111111-2222-4333-8444-555555555555',
      'email' => '12345-67890-1@accounts.hashcod.internal',
      'exp' => $exp,
      'ca' => time() - 60,
      'ep' => 0,
      'guestUntil' => 0,
    ];
    if ($argv[3] === '5h') {
      $auth['rental'] = ['plan' => '5h', 'hours' => 5, 'startedAt' => time() - 60, 'expiresAt' => time() + 18000];
    }
    $period = ['kind' => 'platform-period-v1', 'host' => $host, 'state' => 'active', 'subscription' => ['tier' => 'pro', 'expiresAt' => $exp + 86400], 'days' => 10, 'expiresAt' => $exp, 'proExpiresAt' => $exp, 'token' => 'hourly-e2e'];
    $consent = ['kind' => 'policy-consent-v1', 'host' => $host, 'version' => '2026.12.03-1', 'receipt' => '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', 'acceptedAt' => time()];
    echo json_encode([
      'auth' => mldsaSeal($auth),
      'period' => mldsaSeal($period),
      'consent' => mldsaSeal($consent),
    ]);
  `;
  return JSON.parse(execFileSync('php', ['-r', code, cookieSecret, String(port), rental || 'none'], { encoding: 'utf8' }).trim());
}

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-hourly-constancia-e2e-'));
  const cacheDir = path.join(tmpDir, 'cache');
  const securityDir = path.join(tmpDir, 'security');
  const constanciaDir = path.join(tmpDir, 'constancia');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(securityDir, { recursive: true });
  fs.mkdirSync(constanciaDir, { recursive: true });

  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const cookieSecret = 'e2e-hourly-constancia-secret-32chars-abc';
  const desktopToken = 'e2e-hourly-desktop-token-0123456789abcdef';

  const srv = spawn('php', ['-S', `127.0.0.1:${port}`, path.join(ROOT, 'router.php')], {
    cwd: ROOT,
    env: {
      ...process.env,
      L8_ACCESS_GATE_COOKIE_SECRET: cookieSecret,
      HASHCOD_CACHE_DIR: cacheDir,
      HASHCOD_SECURITY_DIR: securityDir,
      HASHCOD_CONSTANCIA_DIR: constanciaDir,
      HASHCOD_DESKTOP: '1',
      HASHCOD_DESKTOP_TOKEN: desktopToken,
    },
    stdio: 'ignore',
  });

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/google-chrome',
  });

  try {
    await waitPort(port);
    const raasCookies = mintCookies(port, cookieSecret, 'none');
    const hourlyCookies = mintCookies(port, cookieSecret, '5h');
    const asJar = c => [
      { name: 'hashcod_auth_v1', value: c.auth, url: origin, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_platform_period_v1', value: c.period, url: origin, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: c.consent, url: origin, httpOnly: true, sameSite: 'Strict' },
    ];
    const stubWorkspace = async page => {
      const now = Math.floor(Date.now() / 1000);
      await page.route('**/api/platform-period', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 86400 }, days: 10, expiresAt: now + 3600, serverNow: now }) }));
      await page.route('**/api/hashcod-shared-*', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    };

    // 1. Non-hourly (RaaS) user: locked note shown, NO emit button
    {
      const ctx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: 'reduce',
        extraHTTPHeaders: { 'X-Hashcod-Desktop-Token': desktopToken },
      });
      await ctx.addCookies(asJar(raasCookies));
      const page = await ctx.newPage();
      await stubWorkspace(page);
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      const trigger = page.locator('#d5SealTrigger');
      await trigger.waitFor({ timeout: 20000 });
      await trigger.click();
      const dialog = page.locator('#d5SealTool');
      await dialog.waitFor({ timeout: 15000 });
      await dialog.locator('[data-testid="rental-emit-locked"]').waitFor({ timeout: 10000 });
      assert.equal(await dialog.locator('[data-testid="rental-emit-open"]').count(), 0, 'RaaS user cannot see emit button');
      assert.deepEqual(pageErrors, [], 'no page errors for RaaS user');
      await ctx.close();
    }

    // 2. Active 5h hourly user on desktop (1440x900) and mobile (390x844)
    for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const ctx = await browser.newContext({
        viewport: vp,
        reducedMotion: 'reduce',
        extraHTTPHeaders: { 'X-Hashcod-Desktop-Token': desktopToken },
      });
      await ctx.addCookies(asJar(hourlyCookies));
      const page = await ctx.newPage();
      await stubWorkspace(page);
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));

      // Stub POST /api/constancia/mine/seal to simulate successful TSA + issuance while capturing the real payload
      let capturedBody = null;
      await page.route('**/api/constancia/mine/seal', async route => {
        capturedBody = JSON.parse(route.request().postData() || '{}');
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            number: 'HC-2026-000099',
            fingerprint: 'a'.repeat(64),
            digest: capturedBody.digest,
            verifyUrl: `${origin}/verificar/HC-2026-000099`,
            pdfReady: true,
            rental: { plan: '5h', hours: 5 },
          }),
        });
      });

      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      const trigger = page.locator('#d5SealTrigger');
      await trigger.waitFor({ timeout: 20000 });
      await trigger.click();

      const dialog = page.locator('#d5SealTool');
      await dialog.waitFor({ timeout: 15000 });
      const emitBtn = dialog.locator('[data-testid="rental-emit-open"]');
      await emitBtn.waitFor({ timeout: 10000 });
      await emitBtn.click();

      // Modal («ventanita») opens with page-3 crypto codes banner
      const modal = page.locator('[data-testid="rental-seal-modal"]');
      await modal.waitFor({ timeout: 10000 });
      const bannerText = await modal.locator('[data-testid="p3-crypto-banner"]').innerText();
      assert.match(bannerText, /Dilithium-5/i, 'page-3 banner mentions Dilithium-5');
      assert.match(bannerText, /HMAC-SHA-512/i, 'page-3 banner mentions HMAC-SHA-512');
      assert.match(bannerText, /AES-256-GCM/i, 'page-3 banner mentions AES-256-GCM');

      // Attach a local file, fill user & asset details, check declaration, submit
      await modal.locator('[data-testid="rental-seal-file"]').setInputFiles({
        name: 'obra-prueba.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('contenido de prueba para constancia'),
      });
      await modal.locator('.hst-root').waitFor({ timeout: 10000 });
      await modal.locator('[data-testid="rental-seal-holder"]').fill('Ana Pérez');
      await modal.locator('[data-testid="rental-seal-asset"]').fill('Obra de Prueba');
      await modal.locator('[data-testid="rental-seal-version"]').fill('1.0');
      await modal.locator('[data-testid="rental-seal-declaration"]').check();
      await modal.locator('[data-testid="rental-seal-submit"]').click();

      // Modal closes and success confirmation appears
      await dialog.locator('[data-testid="rental-emit-success"]').waitFor({ timeout: 10000 });
      assert.ok(capturedBody && typeof capturedBody.digest === 'string' && capturedBody.digest.length === 128, 'sent real SHA-512 digest');
      assert.equal(capturedBody.holderName, 'Ana Pérez');
      assert.equal(capturedBody.assetName, 'Obra de Prueba');
      assert.deepEqual(pageErrors, [], `no page errors on ${vp.width}x${vp.height}`);
      await ctx.close();
    }

    console.log('PASS: test_hourly_constancia_modal_browser.js (RaaS locked + 5h modal issuance + page-3 codes banner on 1440x900 & 390x844)');
  } finally {
    await browser.close();
    srv.kill('SIGTERM');
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
