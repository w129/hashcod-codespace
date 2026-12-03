'use strict';
// Anatomy tool in the real platform page: Toolbook slot 3-3, real static gallery assets served by router.php
// (no mocking — these are the committed wheresryan22/anatomy files), and a mocked BYOK generator flow (the
// real provider call is server-side PHP curl, which Playwright cannot intercept; that path is covered by
// tests/test_anatomy_ai.php instead, same split as the existing notebook-tool browser test).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await page.context().addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));

    let configured = false;
    const keyCalls = [];
    await page.route('**/api/notebook-ai/key', route => { keyCalls.push(route.request().postDataJSON()); configured = true; route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, provider: 'anthropic', model: 'claude-sonnet-5-5', expiresAt: Math.floor(Date.now() / 1000) + 1800 }) }); });
    await page.route('**/api/anatomy/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured }) }));
    const generateCalls = [];
    const scene = { title: 'Limitador de tasa', hint: 'Pasa el cursor sobre cada módulo', modules: [
      { label: 'Entrada', color: 'blue', height: 28, knob: false, readout: 'solicitudes entrantes' },
      { label: 'Cubeta', color: 'amber', height: 60, knob: true, readout: '42/100 tokens' },
      { label: 'Salida', color: 'green', height: 36, knob: false, readout: 'aceptadas' },
    ], connections: [{ from: 0, to: 1 }, { from: 1, to: 2 }] };
    await page.route('**/api/anatomy/generate', route => { generateCalls.push(route.request().postDataJSON()); route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, scene, expiresAt: Math.floor(Date.now() / 1000) + 1800 }) }); });

    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
    await page.goto(target, { waitUntil: 'domcontentloaded' });

    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="3-3"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Anatomy', 'Toolbook slot 3-3 (eleventh circle) is the Anatomy tool');
    await page.click(slot);
    await page.waitForSelector('#d5AnatomyTool');

    // Gallery tab: real cards, real static assets (no mocking) served by router.php.
    assert.equal(await page.locator('.an-card').count(), 27, '7 vendored figures + 20 original objects listed');
    await page.click('.an-card:has-text("Indicador de cuadrante")');
    await page.waitForSelector('.an-viewer-stage svg.iso-svg', { timeout: 10000 });
    assert(await page.locator('.an-viewer-stage [data-readout]').count() > 0, 'the real dial-indicator figure (with its live readout element) rendered from committed assets');
    // Regression check: the CSP has no 'unsafe-inline' for style-src, so a runtime-injected <style> tag is
    // silently dropped and every shaded path falls back to black fill. The stylesheet must load as a real
    // same-origin <link> (or bundled CSS) for the figure to be shaded instead of a solid black silhouette.
    const shadeFill = await page.locator('.an-viewer-stage .iso-shade').first().evaluate(el => getComputedStyle(el).fill);
    assert.notEqual(shadeFill, 'rgb(0, 0, 0)', `gallery figure must be shaded, not a black silhouette (CSS failed to load), got fill=${shadeFill}`);
    await page.click('.an-viewer-head button[aria-label="Cerrar figura"]');
    assert.equal(await page.locator('.an-viewer').count(), 0, 'closing the figure removes its DOM (so a second example can mount cleanly)');

    // Original objects (center-empty-state-build/anatomy-objects/): no fetch, built directly from the kit and
    // driven by the shared press/slide spring controller (mechanism.js) — a real interactive mechanism, not a
    // canned animation. One press object (Engrapadora) and one slide object (Lámpara de mesa).
    await page.click('.an-card:has-text("Engrapadora")');
    await page.waitForSelector('.an-viewer-stage svg.iso-svg', { timeout: 10000 });
    assert.equal((await page.locator('.an-readout').textContent()).trim(), 'En reposo', 'press object starts at rest');
    let stageBox = await page.locator('.an-viewer-stage').boundingBox();
    await page.mouse.move(stageBox.x + stageBox.width / 2, stageBox.y + stageBox.height / 2);
    await page.mouse.down();
    await page.waitForFunction(() => document.querySelector('.an-readout')?.textContent.trim() === 'Grapa expulsada', { timeout: 3000 });
    await page.mouse.up();
    await page.click('.an-viewer-head button[aria-label="Cerrar figura"]');

    await page.click('.an-card:has-text("Lámpara de mesa")');
    await page.waitForSelector('.an-viewer-stage svg.iso-svg', { timeout: 10000 });
    assert.equal((await page.locator('.an-readout').textContent()).trim(), 'Brillo 0%', 'slide object starts at 0');
    const lampStage = await page.locator('.an-viewer-stage .iso').boundingBox();
    await page.mouse.move(lampStage.x + 5, lampStage.y + lampStage.height / 2);
    await page.mouse.move(lampStage.x + lampStage.width - 5, lampStage.y + lampStage.height / 2, { steps: 15 });
    await page.waitForFunction(() => {
      const m = document.querySelector('.an-readout')?.textContent.match(/Brillo (\d+)%/);
      return m && Number(m[1]) > 80;
    }, { timeout: 3000 });
    await page.click('.an-viewer-head button[aria-label="Cerrar figura"]');
    assert.equal(await page.locator('.an-viewer').count(), 0, 'closing an original object removes its DOM too');

    // Generator tab: key form first, then prompt -> mocked scene -> rendered figure with working hover.
    await page.click('.an-tabs button:has-text("Generador")');
    await page.waitForSelector('.an-key-form');
    await page.fill('#an-key', 'sk-ant-test-' + 'x'.repeat(32));
    await page.check('.an-consent input');
    await page.click('.an-key-form button[type=submit]');
    await page.waitForSelector('.an-generator textarea');
    assert.equal(keyCalls.length, 1, 'the key was validated through the shared notebook-ai endpoint');

    await page.fill('#an-prompt', 'cómo funciona un limitador de tasa de cubeta de tokens');
    await page.click('.an-generator button[type=submit]');
    await page.waitForSelector('.an-figure svg');
    assert.equal(generateCalls.length, 1, 'the prompt reached /api/anatomy/generate');
    assert.equal(await page.locator('.an-figure .anatomy-module').count(), 3, 'all 3 scene modules drawn with real isometric geometry');
    const generatedFill = await page.locator('.an-figure .iso-shade').first().evaluate(el => getComputedStyle(el).fill);
    assert.notEqual(generatedFill, 'rgb(0, 0, 0)', `generated figure must be shaded with its module color, got fill=${generatedFill}`);
    await page.hover('.an-figure .anatomy-module[data-index="1"]');
    await page.waitForSelector('.an-readout:has-text("Cubeta: 42/100 tokens")');

    await page.keyboard.press('Escape');
    await page.waitForSelector('#d5AnatomyTool', { state: 'detached' });
    console.log('Anatomy tool: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
