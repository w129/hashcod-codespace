'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const REPO_ROOT = path.resolve(__dirname, '../..');
const SYNTHETIC_CODE = '1234567';
const CAPTURE_DIR = process.env.RSA_CAPTURE_DIR || '';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

function buildSyntheticHash(code) {
  return execFileSync(
    'php',
    [
      '-r',
      'const K="hashcod-review-scientific-article-topt-v1"; $d=hash_hmac("sha256","topt|".$argv[1],K); echo password_hash($d, PASSWORD_ARGON2ID, ["memory_cost"=>16384,"time_cost"=>2,"threads"=>1]);',
      code,
    ],
    { encoding: 'utf8' }
  ).trim();
}

function httpRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, options, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function waitForServer(baseUrl, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await httpRequest(`${baseUrl}/review-scientific-article`);
      if (res.status === 200) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('PHP test server did not become ready in time');
}

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const syntheticHash = buildSyntheticHash(SYNTHETIC_CODE);
  assert.ok(syntheticHash.startsWith('$argon2id$'), 'Expected Argon2id synthetic hash');

  const tmpData = fs.mkdtempSync(path.join('/tmp', 'rsa-topt-test-'));
  const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      RSA_TOPT_CODE_HASH: syntheticHash,
      HASHCOD_CACHE_DIR: tmpData,
      TMPDIR: tmpData,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  try {
    await waitForServer(baseUrl);

    // 1. Direct access to internal PHP / metadata files must return 404
    for (const denied of [
      '/projects/review-scientific-article/topt-gate.php',
      '/projects/review-scientific-article/serve.php',
      '/projects/review-scientific-article/README.md',
      '/projects/review-scientific-article/package.json',
    ]) {
      const res = await httpRequest(`${baseUrl}${denied}`);
      assert.equal(res.status, 404, `Expected 404 for ${denied}, got ${res.status}`);
    }

    // 2. Cross-origin and missing X-Requested-With POST must be rejected (403)
    const noXhr = await httpRequest(`${baseUrl}/review-scientific-article/api/topt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
      },
      body: JSON.stringify({ code: SYNTHETIC_CODE }),
    });
    assert.equal(noXhr.status, 403, 'POST without X-Requested-With must return 403');

    const crossOrigin = await httpRequest(`${baseUrl}/review-scientific-article/api/topt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example',
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ code: SYNTHETIC_CODE }),
    });
    assert.equal(crossOrigin.status, 403, 'Cross-origin POST must return 403');

    // 3. Initial GET status is unauthorized
    const initStatus = await httpRequest(`${baseUrl}/review-scientific-article/api/topt`);
    assert.equal(initStatus.status, 200);
    assert.deepEqual(JSON.parse(initStatus.body), { ok: true, authorized: false });

    // 4. Browser E2E: cover Begin -> /access -> invalid -> valid -> reload persistence
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    const failedRequests = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error' && !msg.text().includes('status of 401')) {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('/api/topt')) {
        failedRequests.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(`${baseUrl}/review-scientific-article`, { waitUntil: 'networkidle' });
    const cta = page.locator('a.cover__link');
    await cta.waitFor({ state: 'visible' });
    const ctaText = (await cta.innerText()).trim();
    assert.ok(ctaText.startsWith('Begin'), `Expected CTA to start with Begin, got "${ctaText}"`);
    assert.equal(await cta.getAttribute('href'), '/review-scientific-article/access');

    if (CAPTURE_DIR) {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      await page.screenshot({ path: path.join(CAPTURE_DIR, 'rsa_cover_begin_1440x900.png') });
    }

    await Promise.all([
      page.waitForURL('**/review-scientific-article/access'),
      cta.click(),
    ]);
    await page.waitForLoadState('networkidle');

    // Verify prompt, 7 inputs, black Enter button, and low-opacity mountain+trees background
    const heading = (await page.locator('.topt-gate__title').innerText()).trim();
    assert.equal(heading, 'Enter the code TOPT to continue');

    const slotCount = await page.locator('.topt-gate__slot').count();
    assert.equal(slotCount, 7, 'Expected 7 TOPT digit slots');

    const enterBtn = page.locator('button.topt-gate__submit');
    assert.equal((await enterBtn.innerText()).trim(), 'Enter');
    assert.equal(await page.locator('.topt-gate__verified').isVisible(), false, 'Verified panel must stay hidden before authentication');

    const layoutMetrics = await page.evaluate(() => {
      const bg = document.querySelector('.topt-page__bg img');
      const card = document.querySelector('.topt-gate');
      const btn = document.querySelector('button.topt-gate__submit');
      const cardRect = card.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      return {
        bgLoaded: Boolean(bg && bg.complete && bg.naturalWidth > 0),
        bgOpacity: bg ? parseFloat(getComputedStyle(bg).opacity) : 0,
        btnBg: getComputedStyle(btn).backgroundColor,
        overflowX: document.documentElement.scrollWidth - vw,
        centerDx: Math.abs((cardRect.left + cardRect.width / 2) - vw / 2),
        centerDy: Math.abs((cardRect.top + cardRect.height / 2) - vh / 2),
      };
    });
    assert.ok(layoutMetrics.bgLoaded, 'Background mountain/trees artwork must load');
    assert.ok(layoutMetrics.bgOpacity > 0.05 && layoutMetrics.bgOpacity <= 0.45, `Expected subtle background opacity, got ${layoutMetrics.bgOpacity}`);
    assert.equal(layoutMetrics.btnBg, 'rgb(18, 18, 18)', `Expected black Enter button, got ${layoutMetrics.btnBg}`);
    assert.ok(layoutMetrics.overflowX <= 1, `Unexpected horizontal overflow on 1440px: ${layoutMetrics.overflowX}`);
    assert.ok(layoutMetrics.centerDx < 24, `Card not horizontally centered: dx=${layoutMetrics.centerDx}`);
    assert.ok(layoutMetrics.centerDy < 90, `Card not vertically centered: dy=${layoutMetrics.centerDy}`);

    if (CAPTURE_DIR) {
      await page.screenshot({ path: path.join(CAPTURE_DIR, 'rsa_access_1440x900.png') });
    }

    // Check mobile viewports (390x844 and 320x568)
    for (const [w, h, snap] of [
      [390, 844, 'rsa_access_390x844.png'],
      [320, 568, null],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(150);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `Horizontal overflow on ${w}x${h}: ${overflow}`);
      if (CAPTURE_DIR && snap) {
        await page.screenshot({ path: path.join(CAPTURE_DIR, snap) });
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Incomplete code client validation
    await page.locator('.topt-gate__slot').nth(0).fill('1');
    await page.locator('.topt-gate__slot').nth(1).fill('2');
    await enterBtn.click();
    const incompleteMsg = (await page.locator('.topt-gate__status').innerText()).trim();
    assert.ok(incompleteMsg.toLowerCase().includes('7'), `Expected incomplete validation message, got "${incompleteMsg}"`);

    // Wrong 7-digit code -> 401 from server
    const slots = page.locator('.topt-gate__slot');
    for (let i = 0; i < 7; i += 1) {
      await slots.nth(i).fill('0');
    }
    const [badResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/topt') && r.request().method() === 'POST'),
      enterBtn.click(),
    ]);
    assert.equal(badResp.status(), 401, 'Invalid TOPT code must return 401');
    const badMsg = (await page.locator('.topt-gate__status').innerText()).trim();
    assert.ok(badMsg.toLowerCase().includes('invalid'), `Expected invalid message, got "${badMsg}"`);

    // Valid synthetic code -> 200 + HttpOnly cookie + unlocked state
    for (let i = 0; i < 7; i += 1) {
      await slots.nth(i).fill(SYNTHETIC_CODE[i]);
    }
    const [okResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/topt') && r.request().method() === 'POST'),
      enterBtn.click(),
    ]);
    assert.equal(okResp.status(), 200, 'Valid TOPT code must return 200');
    await page.locator('.topt-gate__verified').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.topt-gate__form').isVisible(), false, 'Form must hide after verification');

    const cookies = await context.cookies();
    const toptCookie = cookies.find((c) => c.name === 'rsa_topt_access_v1');
    assert.ok(toptCookie, 'Expected rsa_topt_access_v1 cookie');
    assert.equal(toptCookie.httpOnly, true, 'rsa_topt_access_v1 must be HttpOnly');
    assert.equal(toptCookie.sameSite, 'Strict', 'rsa_topt_access_v1 must be SameSite=Strict');

    // Reload preserves unlocked state via GET /api/topt
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('.topt-gate__verified').waitFor({ state: 'visible' });

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Unexpected failed asset requests: ${failedRequests.join('; ')}`);

    // 5. Rate limiting check (5 attempts / 300s sliding window -> 429 on burst)
    let got429 = false;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const r = await httpRequest(`${baseUrl}/review-scientific-article/api/topt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: baseUrl,
          'X-Requested-With': 'XMLHttpRequest',
          'Sec-Fetch-Site': 'same-origin',
        },
        body: JSON.stringify({ code: '0000000' }),
      });
      if (r.status === 429) {
        got429 = true;
        assert.ok(r.headers['retry-after'], '429 response must include Retry-After header');
        break;
      }
    }
    assert.ok(got429, 'Expected 429 rate-limit response after repeated invalid attempts');

    console.log('PASS: review-scientific-article TOPT gate E2E & security tests');
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    fs.rmSync(tmpData, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
