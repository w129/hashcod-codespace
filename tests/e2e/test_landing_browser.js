// The first page (center-empty-state-build/Landing.jsx) through the real router: shown to visitors before anything else, real
// figures from /api/public/overview, every button leads to the account screen in the mode it promised, never shown to a signed-in
// account, nothing of the page behind reachable while it is open, no horizontal scroll on a phone, works with reduced motion.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.join(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-'));
const port = 19300 + Math.floor(Math.random() * 300);
const base = `http://127.0.0.1:${port}`;

(async () => {
  const guard = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 150000);
  const php = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, L8_AUTH_PEPPER: 'p'.repeat(40), HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite') } });
  const browser = await chromium.launch({ headless: true });
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(base + '/api/public/overview')).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 150)); }
    // the public figures: aggregates only, no account data, cached for everyone
    const api = await fetch(base + '/api/public/overview');
    assert.equal(api.status, 200);
    const data = await api.json();
    assert.equal(data.ok, true);
    for (const k of ['constancias', 'constanciasAi', 'constanciasBitcoin', 'servers', 'platforms']) assert.equal(typeof data[k], 'number', k);
    assert.equal(data.accounts, null, 'no account service in this test: null, not a made-up number');
    assert.match(api.headers.get('cache-control') || '', /max-age=60/);

    const visit = async ({ signedIn = false, width = 1440, height = 900, reduced = false } = {}) => {
      const ctx = await browser.newContext({ viewport: { width, height }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
      const page = await ctx.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/platform-auth?action=session', r => r.fulfill({ json: { ok: true, required: true, signedIn, email: signedIn ? 'dni-10000000009@accounts.hashcod.internal' : '', providers: {}, available: true } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      return { ctx, page, errors };
    };

    // a visitor: the first page, above everything
    let { ctx, page, errors } = await visit();
    const landing = page.locator('.hlp');
    await landing.waitFor({ timeout: 20000 });
    await page.getByRole('heading', { level: 1 }).waitFor();
    assert.match(await page.getByRole('heading', { level: 1 }).textContent(), /Lo que creas con IA/);
    assert.equal(await page.locator('.hlp-nav .hlp-logo path').count(), 1, 'the platform\'s original logo (inline vector) in the top bar');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('hlp-open')), true);
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('d5PolicyConsentMount')?.closest('body > *') || document.body).visibility), 'hidden', 'the page behind is hidden while the first page is open');
    // it is really usable: the button in the top bar is what a click there hits (the consent lock makes the page behind inert, not this)
    assert.equal(await page.evaluate(() => { const b = document.querySelector('.hlp-nav .hlp-btn--dark'), r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; }), true, 'the first page receives clicks');
    assert.equal(await page.evaluate(() => document.getElementById('hashcodLandingMount').inert), false);
    // the panda looks at the pointer
    const panda = page.locator('.hlp-stage-panda');
    const start = await panda.evaluate(n => n.style.backgroundPosition);
    await page.mouse.move(5, 5); await page.waitForTimeout(150);
    assert.notEqual(await panda.evaluate(n => n.style.backgroundPosition), start, 'the panda turns towards the pointer');
    // live figures, as the API gave them
    await landing.evaluate(n => { n.scrollTop = n.scrollHeight; });
    await page.locator('[data-figure="constancias"] b').waitFor({ timeout: 10000 });
    assert.equal(await page.locator('[data-figure="constancias"] b').textContent(), String(data.constancias));
    assert.equal(await page.locator('[data-figure="cuentas"]').count(), 0, 'a figure the server could not read is left out, not invented');
    assert.equal(await page.locator('.hlp-ribbon').getAttribute('aria-label'), 'En Hashcod Codespace', 'no public constancias yet: the ribbon shows the tools, not made-up activity');
    // the product window runs its steps
    await landing.evaluate(n => { n.scrollTop = 0; });
    await page.locator('.hlp-win-steps li[data-state="done"]').first().waitFor({ timeout: 10000 });
    assert.equal(errors.length, 0, errors.join('\n'));
    // «Crear cuenta» → the account screen, in sign-up mode
    await page.locator('.hlp-nav').getByRole('button', { name: 'Crear cuenta' }).click();
    await landing.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAuthStartMode')), 'signup');
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('hlp-open')), false, 'the page behind is back');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    assert.equal(await page.locator('.hlp').count(), 0, 'once past it, the same tab goes straight on');
    await ctx.close();

    // «Iniciar sesión» → login mode
    ({ ctx, page } = await visit());
    await page.locator('.hlp').waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: 'Entrar con mi xu.dni' }).click();
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAuthStartMode')), 'login');
    await ctx.close();

    // a signed-in account never sees it
    ({ ctx, page } = await visit({ signedIn: true }));
    await page.waitForTimeout(2500);
    assert.equal(await page.locator('.hlp').count(), 0, 'not shown to a signed-in account');
    await ctx.close();

    // phone, reduced motion: everything visible at once, no horizontal scroll
    ({ ctx, page, errors } = await visit({ width: 390, height: 844, reduced: true }));
    await page.locator('.hlp').waitFor({ timeout: 20000 });
    const sizes = await page.locator('.hlp').evaluate(n => [n.scrollWidth, n.clientWidth]);
    assert(sizes[0] <= sizes[1], 'no horizontal scroll on a phone: ' + sizes);
    assert.equal(await page.locator('.hlp-reveal').first().evaluate(n => getComputedStyle(n).opacity), '1', 'reduced motion: content is not hidden waiting for an animation');
    assert.equal(await page.locator('.hlp-win-steps li[data-state="done"]').count(), 5, 'reduced motion: the product window shows its finished state');
    const tap = await page.getByRole('button', { name: 'Crear cuenta gratis' }).boundingBox();
    assert(tap.height >= 44, 'touch target ≥ 44 px');
    assert.equal(errors.length, 0, errors.join('\n'));
    await ctx.close();
    console.log('OK first page: shown to visitors above everything, live figures (nothing invented), buttons open the account screen in their mode, hidden for signed-in accounts, phone and reduced motion');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { clearTimeout(guard); await browser.close(); php.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
