'use strict';
// The «Manual» button (left of Formularios): the manual dialog (chapters, PDF) and the guided tour over the real page, in
// Chromium over HTTPS (php-cgi gateway), desktop and phone. Every tour step's spotlight must sit on its own area, the card
// must stay on screen, the keyboard drives it, «Abrirla» opens the area, and /manual.pdf is served as a PDF.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.MANUAL_SHOT_DIR || os.tmpdir();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-tour-'));
  const servers = [];
  let browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
      RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    assert(base.startsWith('https://'), 'HTTPS only');

    // the PDF
    const pdf = await fetch(base + '/manual.pdf');
    const bytes = Buffer.from(await pdf.arrayBuffer());
    assert(pdf.status === 200 && pdf.headers.get('content-type') === 'application/pdf' && bytes.subarray(0, 5).toString() === '%PDF-' && pdf.headers.get('x-content-type-options') === 'nosniff', '/manual.pdf is the manual, as a PDF');
    assert.equal((await fetch(base + '/manual.pdf', { method: 'POST' })).status, 404, 'only GET/HEAD');

    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    browser = await chromium.launch();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      await ctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: '11111111-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5ManualTrigger', { timeout: 30000 });

      // the button sits right before Formularios, same row
      const [m, f] = await Promise.all(['#d5ManualTrigger', '#d5FormsTrigger'].map(s => page.locator(s).boundingBox()));
      assert(Math.abs(m.y - f.y) < 4 && m.x < f.x, 'the manual button is to the left of Formularios: ' + JSON.stringify([m, f]));
      assert.equal(await page.getAttribute('#d5ManualTrigger', 'aria-label'), 'Manual de la plataforma');

      // the manual dialog
      await page.click('#d5ManualTrigger');
      await page.waitForSelector('.hmn [role=dialog], section.hmn');
      assert.equal(await page.locator('#hmn-title').textContent(), 'Manual de la plataforma');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Hacer el tour', 'focus on «Hacer el tour»');
      assert.equal(await page.getAttribute('.hmn-hero a', 'href'), '/manual.pdf', 'the PDF link');
      await page.click('.hmn-chapter-trigger:has-text("Constancias de autoría")');
      await page.waitForSelector('.hmn-show');
      if (width === 1440) await page.screenshot({ path: path.join(shots, 'manual-dialog.png') });

      // «Mostrármelo» jumps straight to the tour step of that chapter, on its real area
      await page.click('.hmn-show');
      await page.waitForSelector('.hmt-card');
      await page.waitForTimeout(700);
      assert.equal(await page.locator('#hmt-title').textContent(), 'Constancias de autoría');
      const onArea = async selector => page.evaluate(sel => {
        const spot = document.querySelector('.hmt-spot'); const el = typeof sel === 'string' ? document.querySelector(sel) : null;
        if (!spot || !el) return false;
        const a = spot.getBoundingClientRect(), b = el.getBoundingClientRect();
        return b.left >= a.left - 2 && b.top >= a.top - 2 && b.right <= a.right + 2 && b.bottom <= a.bottom + 2;
      }, selector);
      assert(await onArea('#d5SealTrigger'), 'the spotlight is on the Constancias button');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.hmt-card', { state: 'detached' });

      // the whole tour with the keyboard: every step on screen, spotlight on its area
      await page.click('#d5ManualTrigger');
      await page.click('.hmn button:has-text("Repetir el tour"), .hmn button:has-text("Hacer el tour")');
      await page.waitForSelector('.hmt-card');
      const seen = [];
      for (let i = 0; i < 25; i++) {
        await page.waitForTimeout(550);
        const info = await page.evaluate(() => {
          const card = document.querySelector('.hmt-card').getBoundingClientRect();
          return { title: document.querySelector('#hmt-title').textContent, step: document.querySelector('.hmt-step').textContent, spot: !!document.querySelector('.hmt-spot'),
            inside: card.left >= 0 && card.top >= 0 && card.right <= innerWidth + 1 && card.bottom <= innerHeight + 1, focus: document.activeElement?.closest('.hmt-card') !== null };
        });
        assert(info.inside, `the card stays on screen (${width}px): ${info.title}`);
        assert(info.focus, `the card has the focus: ${info.title}`);
        seen.push(info.title);
        if (width === 1440 && info.title === 'El Toolbook') await page.screenshot({ path: path.join(shots, 'manual-tour-toolbook.png') });
        if (width === 390 && info.title === 'Constancias de autoría') await page.screenshot({ path: path.join(shots, 'manual-tour-390.png') });
        if (info.title === '¡Ya conoces la plataforma!') break;
        await page.keyboard.press('ArrowRight');
      }
      for (const t of ['Bienvenido a Hashcod Codespace', 'Hashcod Command', 'Este manual', 'Formularios PSOT', 'Constancias de autoría', 'El Toolbook', 'Mis servidores', '¡Ya conoces la plataforma!'])
        assert(seen.includes(t), `the tour shows «${t}» (${width}px): ${seen.join(' · ')}`);
      assert.equal(new Set(seen).size, seen.length, 'no step repeats');
      await page.keyboard.press('ArrowLeft');
      await page.waitForTimeout(500);
      assert.notEqual(await page.locator('#hmt-title').textContent(), '¡Ya conoces la plataforma!', '← goes back');
      await page.keyboard.press('Escape');
      await page.waitForSelector('.hmt-card', { state: 'detached' });
      assert.equal(await page.evaluate(() => localStorage.getItem('hashcod-manual-tour-v1')), '1', 'the tour is remembered as done');

      // «Abrirla» opens the area under the spotlight (here: Formularios)
      await page.click('#d5ManualTrigger');
      await page.click('.hmn-chapter-trigger:has-text("Constancias de autoría")');
      await page.click('.hmn-show');
      await page.waitForSelector('.hmt-card');
      await page.keyboard.press('ArrowLeft');   // one step back: Formularios PSOT
      await page.waitForTimeout(600);
      assert.equal(await page.locator('#hmt-title').textContent(), 'Formularios PSOT');
      await page.click('.hmt-card button:has-text("Abrirla")');
      await page.waitForSelector('.hmt-card', { state: 'detached' });
      await page.waitForFunction(() => document.querySelector('#d5FormsTrigger')?.getAttribute('aria-expanded') === 'true', null, { timeout: 10000 });
      await ctx.close();
    }
    console.log('Manual (HTTPS, Chromium): button left of Formularios, manual dialog with chapters and PDF, guided tour over the real areas (keyboard, on screen, focus), «Mostrármelo», «Abrirla»; desktop and phone OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
