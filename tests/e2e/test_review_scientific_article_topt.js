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

function writeFixture(dir) {
  const fixturePath = path.join(dir, 'research-fixture.json');
  const fixture = {
    papers: [
      {
        articleId: 'ART-01',
        source: 'OpenAlex',
        externalId: 'DOI:10.1000/rsa-test-1',
        doi: '10.1000/rsa-test-1',
        title: 'Reproducible Clinical Triage Models Evaluated on MIMIC-IV',
        year: 2025,
        venue: 'Journal of Clinical Reproducibility',
        authors: ['M. Rivera', 'S. Patel'],
        citedBy: 37,
        openAccess: true,
        url: 'https://example.org/art-01',
        abstract: 'This observational retrospective cohort study evaluates a deep triage model on MIMIC-IV (n = 4200, AUC = 0.89, p < 0.01). The model outperforms standard protocols by 9.2% in sensitivity. Code is available at https://github.com/example-lab/clinical-triage-repro.',
        githubLinks: [{ repo: 'example-lab/clinical-triage-repro', url: 'https://github.com/example-lab/clinical-triage-repro' }],
        referencedWorks: ['W100', 'W200'],
      },
      {
        articleId: 'ART-02',
        source: 'arXiv',
        externalId: 'arXiv:2501.01234',
        doi: '',
        title: 'External Validation Reveals Calibration Bias in MIMIC-IV Triage Classifiers',
        year: 2025,
        venue: 'arXiv Preprint',
        authors: ['K. Tan', 'R. Gomez'],
        citedBy: 12,
        openAccess: true,
        url: 'https://arxiv.org/pdf/2501.01234',
        abstract: 'In a multi-center randomized controlled trial and external validation on MIMIC-IV (n = 1800), previously reported classifiers show inconsistent calibration and limited generalizability across rural clinics. Our ablation experiments highlight dataset shift and bias.',
        githubLinks: [],
        referencedWorks: ['W100', 'W300'],
      },
    ],
    topicRepos: [
      {
        repo: 'example-lab/clinical-triage-repro',
        url: 'https://github.com/example-lab/clinical-triage-repro',
        stars: 148,
        language: 'Python',
        description: 'Reproducible evaluation scripts for clinical triage benchmarks.',
      },
    ],
  };
  fs.writeFileSync(fixturePath, JSON.stringify(fixture), 'utf8');
  return fixturePath;
}

async function run() {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const syntheticHash = buildSyntheticHash(SYNTHETIC_CODE);
  assert.ok(syntheticHash.startsWith('$argon2id$'), 'Expected Argon2id synthetic hash');

  const tmpData = fs.mkdtempSync(path.join('/tmp', 'rsa-topt-test-'));
  const fixtureFile = writeFixture(tmpData);
  const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      RSA_TOPT_CODE_HASH: syntheticHash,
      RSA_RESEARCH_FIXTURE_FILE: fixtureFile,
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
      '/projects/review-scientific-article/research-api.php',
      '/projects/review-scientific-article/serve.php',
      '/projects/review-scientific-article/README.md',
      '/projects/review-scientific-article/package.json',
    ]) {
      const res = await httpRequest(`${baseUrl}${denied}`);
      assert.equal(res.status, 404, `Expected 404 for ${denied}, got ${res.status}`);
    }

    // 2. Unauthenticated dashboard redirects (302) to /access and /api/research returns 401
    const unauthDash = await httpRequest(`${baseUrl}/review-scientific-article/dashboard`);
    assert.equal(unauthDash.status, 302, 'Unauthenticated /dashboard must redirect 302');
    assert.equal(unauthDash.headers.location, '/review-scientific-article/access');

    const unauthApi = await httpRequest(`${baseUrl}/review-scientific-article/api/research`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
        'X-Requested-With': 'XMLHttpRequest',
      },
      body: JSON.stringify({ topic: 'clinical triage' }),
    });
    assert.equal(unauthApi.status, 401, 'Unauthenticated /api/research must return 401');

    // 3. Cross-origin and missing X-Requested-With POST to /api/topt must be rejected (403)
    const noXhr = await httpRequest(`${baseUrl}/review-scientific-article/api/topt`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: baseUrl },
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

    // 4. Browser E2E: cover Begin -> /access -> invalid -> valid -> auto-redirect to /dashboard -> search & audit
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
    assert.ok((await cta.innerText()).trim().startsWith('Begin'));
    assert.equal(await cta.getAttribute('href'), '/review-scientific-article/access');
    if (CAPTURE_DIR) {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      await page.screenshot({ path: path.join(CAPTURE_DIR, 'rsa_cover_begin_1440x900.png'), fullPage: false });
    }

    await Promise.all([
      page.waitForURL('**/review-scientific-article/access'),
      cta.click(),
    ]);
    await page.waitForLoadState('networkidle');

    assert.equal((await page.locator('.topt-gate__title').innerText()).trim(), 'Enter the code TOPT to continue');
    assert.equal(await page.locator('.topt-gate__slot').count(), 7);
    assert.equal(await page.locator('.topt-gate__verified').isVisible(), false);

    // Wrong 7-digit code -> 401
    const slots = page.locator('.topt-gate__slot');
    for (let i = 0; i < 7; i += 1) await slots.nth(i).fill('0');
    const enterBtn = page.locator('button.topt-gate__submit');
    const [badResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/topt') && r.request().method() === 'POST'),
      enterBtn.click(),
    ]);
    assert.equal(badResp.status(), 401);

    // Valid synthetic code -> 200 + HttpOnly cookie + auto-redirect to /dashboard
    for (let i = 0; i < 7; i += 1) await slots.nth(i).fill(SYNTHETIC_CODE[i]);
    const [okResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/topt') && r.request().method() === 'POST'),
      page.waitForURL('**/review-scientific-article/dashboard'),
      enterBtn.click(),
    ]);
    assert.equal(okResp.status(), 200);
    await page.waitForLoadState('networkidle');

    const cookies = await context.cookies();
    const toptCookie = cookies.find((c) => c.name === 'rsa_topt_access_v1');
    assert.ok(toptCookie && toptCookie.httpOnly && toptCookie.sameSite === 'Strict');

    // Revisiting /access while already unlocked must redirect straight to /dashboard
    await page.goto(`${baseUrl}/review-scientific-article/access`, { waitUntil: 'networkidle' });
    assert.ok(page.url().endsWith('/review-scientific-article/dashboard'), `Expected redirect to /dashboard, got ${page.url()}`);

    // Test Groq / BYOK API key drawer inside .rsa-search
    const dummyKey = 'gsk_test_synthetic_0123456789abcdef';
    await page.locator('.rsa-ai-drawer__summary').click();
    await page.locator('#rsaAiKeyInput').fill(dummyKey);
    const [saveKeyResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/ai-key') && r.request().method() === 'POST'),
      page.locator('#rsaAiSaveBtn').click(),
    ]);
    assert.equal(saveKeyResp.status(), 200, 'Saving synthetic BYOK key must return 200');
    const saveKeyJson = await saveKeyResp.json();
    assert.equal(saveKeyJson.hasUserKey, true);
    assert.equal(saveKeyJson.provider, 'groq');
    assert.ok(!JSON.stringify(saveKeyJson).includes(dummyKey), 'API must never echo raw key back');

    const cookiesAfterKey = await context.cookies();
    const aiCookie = cookiesAfterKey.find((c) => c.name === 'rsa_ai_key_v1');
    assert.ok(aiCookie && aiCookie.httpOnly && aiCookie.sameSite === 'Strict', 'rsa_ai_key_v1 must be HttpOnly SameSite=Strict');

    if (CAPTURE_DIR) {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      await page.locator('.rsa-search').screenshot({ path: path.join(CAPTURE_DIR, 'rsa_search_card_ai_drawer_1440.png') });
    }

    // Clear synthetic key so research test runs cleanly against local deterministic fixture
    const [delKeyResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/ai-key') && r.request().method() === 'DELETE'),
      page.locator('#rsaAiClearBtn').click(),
    ]);
    assert.equal(delKeyResp.status(), 200, 'Deleting BYOK key must return 200');
    await page.locator('.rsa-ai-drawer__summary').click();

    // Run scientific topic search on Dashboard
    await page.locator('#rsaTopicInput').fill('LLM clinical diagnosis reproducibility');
    if (CAPTURE_DIR) {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      await page.screenshot({ path: path.join(CAPTURE_DIR, 'rsa_dashboard_backdrop_1440.png'), fullPage: false });
      await page.locator('.rsa-search').screenshot({ path: path.join(CAPTURE_DIR, 'rsa_search_card_1440.png') });
    }
    const [researchResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/research') && r.request().method() === 'POST'),
      page.locator('.rsa-search__form button[type="submit"]').click(),
    ]);
    assert.equal(researchResp.status(), 200);
    await page.locator('.rsa-report').waitFor({ state: 'visible' });

    // Verify AI Search & Synthesis Card + Collection Summary + 7-section Sampieri report + GitHub toolkit
    const aiCardText = await page.locator('.rsa-ai-card').innerText();
    assert.ok(aiCardText.includes('Búsqueda y síntesis hecha por IA'), 'Expected AI search synthesis card heading');
    assert.ok(aiCardText.toUpperCase().includes('HALLAZGOS CLAVE DE LA BÚSQUEDA'), 'Expected AI key takeaways section');
    if (CAPTURE_DIR) {
      await page.locator('.rsa-ai-card').screenshot({ path: path.join(CAPTURE_DIR, 'rsa_ai_search_card_1440.png') });
    }

    const aiArticlesText = await page.locator('#rsaAiArticlesMount').innerText();
    assert.ok(aiArticlesText.includes('Artículos científicos buscados por la IA'), 'Expected AI-discovered articles section');
    assert.ok((await page.locator('.rsa-ai-article').count()) >= 1, 'Expected at least 1 AI-discovered article card');

    const collectionText = await page.locator('#rsaCollectionMount').innerText();
    assert.ok(collectionText.includes('Resumen de la colección'));
    assert.ok(collectionText.includes('MIMIC-IV'), 'Expected shared MIMIC-IV dataset detection');

    const reportText = await page.locator('.rsa-report').innerText();
    for (const heading of [
      '1. RESUMEN',
      '2. AFIRMACIONES PRINCIPALES',
      '3. VERIFICACIÓN DE LA EVIDENCIA',
      '4. VERIFICACIÓN DE DATOS Y CÓDIGO',
      '5. DETECCIÓN DE CARENCIAS',
      '6. PREGUNTAS PARA LOS AUTORES',
      '7. RECOMENDACIÓN EDITORIAL',
    ]) {
      assert.ok(reportText.toUpperCase().includes(heading), `Missing report section: ${heading}`);
    }

    const toolkitText = await page.locator('.rsa-toolkit').innerText();
    assert.ok(toolkitText.includes('Future-House/paper-qa'));
    assert.ok(toolkitText.includes('grobidOrg/grobid'));

    assert.equal(await page.locator('#rsaExportBtn').isDisabled(), false);

    // Switch to ART-02 tab
    await page.locator('.rsa-article-tab').nth(1).click();
    assert.ok((await page.locator('.rsa-report__title').innerText()).includes('External Validation'));
    await page.locator('.rsa-article-tab').nth(0).click();

    if (CAPTURE_DIR) {
      fs.mkdirSync(CAPTURE_DIR, { recursive: true });
      await page.screenshot({ path: path.join(CAPTURE_DIR, 'rsa_dashboard_1440x900.png'), fullPage: false });
    }

    // Check responsive zero overflow on 1440, 390, 320
    for (const [w, h, snap] of [
      [1440, 900, null],
      [390, 844, 'rsa_dashboard_390x844.png'],
      [320, 568, null],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForTimeout(120);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 1, `Dashboard horizontal overflow on ${w}x${h}: ${overflow}`);
      if (CAPTURE_DIR && snap) {
        await page.screenshot({ path: path.join(CAPTURE_DIR, snap), fullPage: false });
      }
    }

    // Test Log out button: clears session cookie, returns to cover, and requires TOPT again on Begin
    await page.setViewportSize({ width: 1440, height: 900 });
    const logoutBtn = page.locator('#rsaLogoutBtn');
    await logoutBtn.waitFor({ state: 'visible' });
    const [logoutResp] = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/review-scientific-article/api/topt') && r.request().method() === 'DELETE'),
      page.waitForURL((u) => u.pathname === '/review-scientific-article'),
      logoutBtn.click(),
    ]);
    assert.equal(logoutResp.status(), 200, 'DELETE /api/topt logout must return 200');
    await page.locator('a.cover__link').waitFor({ state: 'visible' });

    await Promise.all([
      page.waitForURL('**/review-scientific-article/access'),
      page.locator('a.cover__link').click(),
    ]);
    await page.locator('.topt-gate__slot').first().waitFor({ state: 'visible' });
    assert.equal(await page.locator('.topt-gate__verified').isVisible(), false, 'After logout, /access must require TOPT again');

    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Unexpected failed asset requests: ${failedRequests.join('; ')}`);

    // 5. Rate limiting check on /api/topt (5 attempts / 300s sliding window -> 429)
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

    console.log('PASS: review-scientific-article TOPT gate + Sampieri Dashboard E2E & security tests');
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
