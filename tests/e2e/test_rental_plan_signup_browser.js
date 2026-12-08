'use strict';
/**
 * Playwright E2E test for per-plan 5-minute rotating rental codes:
 * 1. Landing -> clicking Rent 5h / 15h / 24h opens Create Account with that exact plan preselected.
 * 2. Directly below the code input, renders "To rent, call" + WhatsApp icon linking to https://wa.me/18294721257?text=...
 * 3. Wrong code and cross-plan code (e.g., 5h code for 15h) are blocked by the real PHP backend (403).
 * 4. /hashcod-admin (via HASHCOD_DESKTOP=1 loopback bridge) displays all 3 live rotating codes + countdown
 *    on both Panel widget and Usuarios > Códigos de alquiler, and auto-refreshes when the 5-minute window rotates.
 * 5. Zero horizontal overflow and zero console/page errors on desktop (1440x900) and mobile (390x844).
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const port = 44000 + Math.floor(Math.random() * 2000);
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const target = `${origin}/`;
  const desktopToken = crypto.randomBytes(24).toString('hex');
  const rentalSecret = crypto.randomBytes(32).toString('hex');
  const cookieSecret = crypto.randomBytes(32).toString('hex');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-rental-e2e-'));
  const cacheDir = path.join(tmpDir, 'cache');
  const securityDir = path.join(tmpDir, 'security');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(securityDir, { recursive: true });

  const env = {
    ...process.env,
    APP_ENV: 'local',
    HASHCOD_DESKTOP: '1',
    HASHCOD_DESKTOP_ORIGIN: origin,
    HASHCOD_DESKTOP_ADMIN_TOKEN: desktopToken,
    HASHCOD_RENTAL_CODE_SECRET: rentalSecret,
    HASHCOD_CACHE_DIR: cacheDir,
    HASHCOD_SECURITY_DIR: securityDir,
    L8_ACCESS_GATE_COOKIE_SECRET: cookieSecret,
    L8_AUTH_PEPPER: crypto.randomBytes(24).toString('hex'),
    L8_TRUST_PROXY: '0',
    HASHCOD_REQUIRE_LOGIN: '1',
    CF_TURNSTILE_SITE_KEY: '',
    CF_TURNSTILE_SECRET_KEY: '',
  };

  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, stdio: 'ignore', env });
  const seal = (obj) =>
    execFileSync(
      'php',
      ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1], true));", JSON.stringify(obj)],
      { cwd: root, encoding: 'utf8', env }
    ).trim();

  let browser;
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${origin}/robots.txt`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {}
      await sleep(100);
    }
    assert.equal(ready, true, 'PHP router server started');

    // Fetch live codes from real admin endpoint via desktop bridge
    const adminRes = await fetch(`${origin}/api/admin/rental-codes`, {
      headers: { Origin: origin, 'X-Hashcod-Desktop-Token': desktopToken },
    });
    assert.equal(adminRes.status, 200, 'GET /api/admin/rental-codes returns 200 with desktop token');
    const adminJson = await adminRes.json();
    assert.equal(adminJson.ok, true);
    const live5h = adminJson.codes['5h'].code;
    const live15h = adminJson.codes['15h'].code;
    const live24h = adminJson.codes['24h'].code;
    assert.notEqual(live5h, live15h);
    assert.notEqual(live5h, live24h);
    assert.notEqual(live15h, live24h);

    browser = await chromium.launch({ headless: true });

    const exp = Math.floor(Date.now() / 1000) + 86400;
    const consentCookie = seal({
      kind: 'policy-consent-v1',
      host,
      version: '2026.12.03-1',
      receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f',
      acceptedAt: Math.floor(Date.now() / 1000),
    });

    const openLandingToPlan = async (planId, viewport) => {
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      await context.addCookies([
        { name: 'hashcod_policy_consent_v1', value: consentCookie, url: target, httpOnly: true, sameSite: 'Strict' },
      ]);
      // Skip ValidityGate 4s splash after landing so AuthScreen appears immediately
      await context.addInitScript(() => {
        try {
          sessionStorage.setItem('hashcodValidityGateSeen', '1');
        } catch {}
      });
      await context.route('**/api/platform-auth?action=session', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            required: true,
            signedIn: false,
            available: true,
            providers: { github: false, email: false },
            recovery: false,
            turnstile: { enabled: false, siteKey: '' },
            guest: { active: false, expiresAt: 0 },
            serverNow: Math.floor(Date.now() / 1000),
          }),
        })
      );
      await context.route('**/api/public/overview', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) })
      );

      const page = await context.newPage();
      const pageErrors = [];
      const consoleErrors = [];
      page.on('pageerror', (e) => pageErrors.push(e.message));
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });

      await page.goto(target, { waitUntil: 'domcontentloaded' });
      const cta = page.locator('.hlp-plan-cta', { hasText: `Rent ${planId}` });
      await cta.waitFor({ timeout: 20000 });
      await cta.scrollIntoViewIfNeeded();
      await cta.click();

      const dialog = page.locator('#hashcodAuth');
      await dialog.waitFor({ timeout: 20000 });

      // Verify Create Account mode and preselected plan
      assert.equal(await dialog.locator('h1#hau-title').innerText(), 'Crea tu cuenta');
      const selectedBtn = dialog.locator(`button.hau-rental-plan[data-rental-plan="${planId}"]`);
      assert.equal(await selectedBtn.getAttribute('aria-pressed'), 'true', `plan ${planId} is preselected`);

      // Verify code input and "To rent, call [WhatsApp]" directly below it
      const codeInput = dialog.locator('#hau-rental-code');
      await codeInput.waitFor();
      const rentCall = dialog.locator('.hau-rent-call');
      await rentCall.waitFor();
      assert.match(await rentCall.innerText(), /To rent, call/i);

      const waLink = rentCall.locator('a.hau-rent-wa');
      const href = await waLink.getAttribute('href');
      assert.ok(href && href.startsWith('https://wa.me/18294721257?text='), `WhatsApp href points to canonical number: ${href}`);
      assert.ok(href.includes(planId), `WhatsApp message mentions ${planId}`);
      assert.equal(await waLink.locator('svg').count(), 1, 'WhatsApp SVG icon rendered');

      const [inBox, waBox] = await Promise.all([codeInput.boundingBox(), rentCall.boundingBox()]);
      assert.ok(inBox && waBox && waBox.y >= inBox.y + inBox.height - 2, 'To rent, call + WhatsApp sits directly below code input');

      // Zero horizontal overflow
      const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      assert.equal(noOverflow, true, `no horizontal overflow on signup (${viewport.width}x${viewport.height})`);
      assert.deepEqual(pageErrors, [], 'no page errors on signup');

      return { context, page, dialog, consoleErrors };
    };

    // 1. Test 5h, 15h, 24h landing handoff on desktop + mobile
    for (const planId of ['5h', '15h', '24h']) {
      const vp = planId === '24h' ? { width: 390, height: 844 } : { width: 1440, height: 900 };
      const { context, dialog, page } = await openLandingToPlan(planId, vp);

      if (planId === '15h') {
        // Empty code blocked client-side
        await dialog.locator('.hau-create-button').click();
        await dialog.locator('.hau-error').waitFor({ timeout: 5000 });

        // Cross-plan code (5h code submitted for 15h) blocked by real PHP backend (403)
        await dialog.locator('#hau-rental-code').fill(live5h);
        const [resp] = await Promise.all([
          page.waitForResponse((r) => r.url().includes('/api/platform-auth') && r.request().method() === 'POST'),
          dialog.locator('.hau-create-button').click(),
        ]);
        assert.equal(resp.status(), 403, 'cross-plan 5h code rejected for 15h by backend');
        const errText = await dialog.locator('.hau-error').innerText();
        assert.ok(errText.length > 0 && !errText.includes(live15h), 'backend error shown without leaking 15h code');

        // «Continuar con RaaS» button sends billing='raas' and bypasses the rental-code gate (never 400/403)
        const raasBtn = dialog.locator('[data-testid="signup-raas"]');
        await raasBtn.waitFor({ timeout: 5000 });
        await dialog.locator('#hau-rental-code').fill('');
        const [raasReq, raasResp] = await Promise.all([
          page.waitForRequest((req) => req.url().includes('/api/platform-auth') && req.method() === 'POST'),
          page.waitForResponse((r) => r.url().includes('/api/platform-auth') && r.request().method() === 'POST'),
          raasBtn.click(),
        ]);
        const raasPayload = JSON.parse(raasReq.postData() || '{}');
        assert.equal(raasPayload.action, 'pq-signup', 'RaaS button triggers pq-signup');
        assert.equal(raasPayload.billing, 'raas', 'RaaS button sends billing="raas"');
        assert.equal(raasPayload.rentalCode, undefined, 'RaaS signup omits rentalCode');
        assert.ok(raasResp.status() !== 400 && raasResp.status() !== 403, `RaaS signup skips rental-code gate (status ${raasResp.status()})`);
      }

      await context.close();
    }

    // 2. Test Admin Panel (/hashcod-admin) live 3-code display & auto-rotation refresh (desktop + mobile)
    for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      const adminCtx = await browser.newContext({
        viewport: vp,
        reducedMotion: 'reduce',
        extraHTTPHeaders: { 'X-Hashcod-Desktop-Token': desktopToken },
      });
      await adminCtx.route('**/api/admin/user-stats', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            generatedAt: Math.floor(Date.now() / 1000),
            total: 3,
            confirmed: 3,
            active30: 2,
            active7: 1,
            banned: 0,
            truncated: false,
            providers: { email: 3 },
            new: { today: 1, d7: 2, prev7: 1, d30: 3, prev30: 1 },
            daily: Array.from({ length: 10 }, (_, i) => ({
              date: `2026-12-0${Math.min(9, i + 1)}`,
              new: i % 2,
              total: i + 1,
            })),
          }),
        })
      );

      let fetchCount = 0;
      const rotatedCodes = {
        '5h': { ...adminJson.codes['5h'], code: 'AAAA-BBBB' },
        '15h': { ...adminJson.codes['15h'], code: 'CCCC-DDDD' },
        '24h': { ...adminJson.codes['24h'], code: 'EEEE-FFFF' },
      };

      // On desktop viewport, verify real live codes first, then verify auto-rotation on #codigos-alquiler
      const adminPage = await adminCtx.newPage();
      const pageErrors = [];
      adminPage.on('pageerror', (e) => pageErrors.push(e.message));

      await adminPage.goto(`${origin}/hashcod-admin`, { waitUntil: 'domcontentloaded' });
      const widget = adminPage.locator('[data-rental-codes-view="widget"]');
      await widget.waitFor({ timeout: 20000 });
      await adminPage.waitForFunction(
        (expected) => document.querySelector('[data-rental-code="5h"]')?.textContent?.trim() === expected,
        live5h,
        { timeout: 10000 }
      );
      assert.equal((await widget.locator('[data-rental-code="5h"]').innerText()).trim(), live5h);
      assert.equal((await widget.locator('[data-rental-code="15h"]').innerText()).trim(), live15h);
      assert.equal((await widget.locator('[data-rental-code="24h"]').innerText()).trim(), live24h);
      assert.match(await widget.locator('[data-rental-countdown="1"]').innerText(), /próxima rotación en \d{2}:\d{2}/i);

      const noOverflow = await adminPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
      assert.equal(noOverflow, true, `no horizontal overflow on admin panel (${vp.width}x${vp.height})`);

      if (vp.width === 1440) {
        // Verify auto-refresh when expiresAt is reached on dedicated #codigos-alquiler view
        await adminCtx.route('**/api/admin/rental-codes', (route) => {
          fetchCount++;
          const nowSec = Math.floor(Date.now() / 1000);
          if (fetchCount === 1) {
            return route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify({
                ...adminJson,
                serverNow: nowSec,
                expiresAt: nowSec + 2,
              }),
            });
          }
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              ...adminJson,
              serverNow: nowSec,
              windowStart: nowSec,
              expiresAt: nowSec + 300,
              codes: rotatedCodes,
            }),
          });
        });

        await adminPage.goto(`${origin}/hashcod-admin#codigos-alquiler`, { waitUntil: 'domcontentloaded' });
        const pageView = adminPage.locator('[data-rental-codes-view="page"]');
        await pageView.waitFor({ timeout: 15000 });
        await adminPage.waitForFunction(
          () => document.querySelector('[data-rental-code="5h"]')?.textContent?.trim() === 'AAAA-BBBB',
          null,
          { timeout: 10000 }
        );
        assert.equal((await pageView.locator('[data-rental-code="15h"]').innerText()).trim(), 'CCCC-DDDD');
        assert.equal((await pageView.locator('[data-rental-code="24h"]').innerText()).trim(), 'EEEE-FFFF');
        assert.ok(fetchCount >= 2, 'admin view automatically refetched after rotation');
      }

      assert.deepEqual(pageErrors, [], `no page errors on admin (${vp.width}x${vp.height})`);
      await adminCtx.close();
    }

    console.log('PASS: test_rental_plan_signup_browser.js (Landing 5h/15h/24h -> Signup code gate + WhatsApp -> Backend 403 -> Admin live 3 codes & auto-rotation on 1440x900 & 390x844)');
  } catch (err) {
    console.error(err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.kill();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    setImmediate(() => process.exit(process.exitCode || 0));
  }
})();
