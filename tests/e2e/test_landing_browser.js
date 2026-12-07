// Browser regression: neoclassical second-screen landing and both xu.dni account routes.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hdf-test-'));
const port = 19300 + Math.floor(Math.random() * 300);
const base = 'http://127.0.0.1:' + port;
const title = 'Ensure quality & tokenization in what you create with AI.';

(async () => {
  const guard = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 150000);
  const server = spawn('php', ['-S', '127.0.0.1:' + port, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, L8_AUTH_PEPPER: 'p'.repeat(40), HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite') } });
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH && { executablePath: process.env.CHROMIUM_PATH }), args: ['--no-sandbox'] });
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(base + '/api/public/overview')).ok) break; } catch (_) {}
      await new Promise(r => setTimeout(r, 150));
    }
    const visit = async ({ signedIn = false, width = 1440, height = 900, reduced = false, forceIntro = false } = {}) => {
      const mobile = width <= 600;
      const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1, reducedMotion: reduced ? 'reduce' : 'no-preference' });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/platform-auth?action=session', r => r.fulfill({ json: { ok: true, required: true, signedIn, guest: { active: false }, providers: {}, available: true } }));
      await page.goto(base + (forceIntro ? '/?intro=1' : '/'), { waitUntil: 'domcontentloaded' });
      return { context, page, errors };
    };
    let { context, page, errors } = await visit();
    let landing = page.locator('.hlp.hdf-landing');
    await landing.waitFor({ timeout: 25000 });
    assert.equal(await landing.locator('h1').innerText(), title);
    assert.match(await landing.locator('.hlp-subtitle').innerText(), /Hashcod Codespace validates, seals, and tokenizes AI-built platforms/);
    assert.equal(await landing.locator('.hlp-hero-sculpture').count(), 1, 'neoclassical hero sculpture artwork');
    assert.equal(await landing.locator('.hlp-card').count(), 3, 'three platform overview cards');
    assert.equal(await landing.locator('.hlp-nav').count(), 1, 'editorial top nav');
    const bounds = await landing.evaluate(n => { const r = n.getBoundingClientRect(); return { w: r.width, h: r.height }; });
    assert.equal(Math.round(bounds.w), 1440);
    assert.equal(Math.round(bounds.h), 900);
    const signIn = landing.getByRole('button', { name: 'Sign in' });
    const create = landing.getByRole('button', { name: 'Create account' });
    assert.equal(await create.evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(255, 255, 255)');
    assert((await signIn.boundingBox()).height >= 44);
    assert((await create.boundingBox()).height >= 44);
    assert.equal(errors.length, 0, errors.join('\n'));
    await create.click();
    await landing.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAuthStartMode')), 'signup');
    await context.close();

    ({ context, page, errors } = await visit());
    landing = page.locator('.hlp.hdf-landing');
    await landing.waitFor({ timeout: 25000 });
    await landing.getByRole('button', { name: 'Sign in' }).click();
    await landing.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAuthStartMode')), 'login');
    assert.equal(errors.length, 0, errors.join('\n'));
    await context.close();

    ({ context, page } = await visit({ signedIn: true }));
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('.hlp.hdf-landing').count(), 0);
    await context.close();

    ({ context, page, errors } = await visit({ width: 390, height: 844, reduced: true }));
    landing = page.locator('.hlp.hdf-landing');
    await landing.waitFor({ timeout: 25000 });
    const widths = await landing.evaluate(n => [n.scrollWidth, n.clientWidth]);
    assert(widths[0] <= widths[1] + 1, 'mobile overflow: ' + widths);
    assert.equal(await landing.getByRole('heading', { level: 1 }).innerText(), title);
    assert((await landing.getByRole('button', { name: 'Sign in' }).boundingBox()).height >= 44);
    assert((await landing.getByRole('button', { name: 'Create account' }).boundingBox()).height >= 44);
    assert.equal(errors.length, 0, errors.join('\n'));
    await context.close();

    // Regression: when the first-page welcome (#hashcodPlatformIntro) is active on entry or reload,
    // Landing.jsx (.hlp.hdf-landing) must NOT appear until #hashcodPlatformIntroEnter is pressed,
    // and once pressed its mobile buttons must remain touchable (never inert).
    for (const [name, mode] of [['Sign in', 'login'], ['Create account', 'signup']]) {
      ({ context, page, errors } = await visit({ width: 390, height: 844, forceIntro: true }));
      const intro = page.locator('#hashcodPlatformIntro');
      const introEnter = page.locator('#hashcodPlatformIntroEnter');
      landing = page.locator('.hlp.hdf-landing');
      await introEnter.waitFor({ timeout: 15000 });
      await page.waitForTimeout(600);
      assert.equal(await landing.count(), 0, 'DitherField landing must not appear before pressing the first-page button');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await introEnter.waitFor({ timeout: 15000 });
      await page.waitForTimeout(600);
      assert.equal(await landing.count(), 0, 'DitherField landing must not appear after reload before pressing the first-page button');
      await introEnter.tap();
      await landing.waitFor({ timeout: 25000 });
      await intro.waitFor({ state: 'detached', timeout: 10000 });
      assert.equal(await page.locator('#hashcodLandingMount').evaluate(node => node.inert), false, 'landing mount must not remain inert');
      assert.equal(await landing.evaluate(node => node.closest('[inert]') !== null), false, 'no inert ancestor may swallow touch events');
      const button = landing.getByRole('button', { name });
      assert.equal(await button.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return hit === node || node.contains(hit);
      }), true, 'button must be the actual touch target: ' + name);
      await button.tap();
      await landing.waitFor({ state: 'detached', timeout: 10000 });
      assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAuthStartMode')), mode, 'mobile touch must select ' + mode);
      // Reloading again brings back the first page and keeps DitherField hidden until the first-page button is tapped again.
      await page.reload({ waitUntil: 'domcontentloaded' });
      await introEnter.waitFor({ timeout: 15000 });
      await page.waitForTimeout(600);
      assert.equal(await landing.count(), 0, 'Reload after Sign in / Create account shows first page first without DitherField');
      await introEnter.tap();
      await landing.waitFor({ timeout: 25000 });
      assert.equal(errors.length, 0, errors.join('\n'));
      await context.close();
    }
    console.log('PASS DitherField landing: gated behind first-page button on entry & reload, fullscreen, touch login/signup, phone, reduced motion');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { clearTimeout(guard); await browser.close(); server.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
