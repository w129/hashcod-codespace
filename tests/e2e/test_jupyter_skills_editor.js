'use strict';
// Jupyter MFA › Other › «MCSI skill-creation», in Chromium against the real PHP router and a REAL JupyterLite build:
//  - the launcher's «Other» section has the «MCSI skill-creation» card, with the editor's own HFM logo (the same path as HfmIcon.jsx);
//  - clicking it opens a Jupyter tab with the platform's MCSI skill-creation (/skills-editor?embed=jupyter): the same editor as the main
//    screen, loaded and editable (CodeMirror), without the page header; a second click goes back to that tab instead of opening another;
//  - /skills-editor needs an active platform period, may only be framed by the platform itself, and the editor's files are the same
//    ones the main screen keeps in this browser (shared localStorage).
// Needs a build: JUPYTER_BUILD_DIR, or `jupyter lite` on PATH (JUPYTER_BIN), as tests/e2e/test_jupyter_tool.js.
// SKILLS_SHOT_DIR=<dir> saves screenshots.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jupyter-skills-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let build = process.env.JUPYTER_BUILD_DIR;
if (!build) { build = path.join(tmp, 'lite'); execFileSync(process.env.JUPYTER_BIN || 'jupyter', ['lite', 'build', '--output-dir', build], { cwd: path.join(root, 'jupyter-lite'), stdio: 'ignore' }); }
const port = 47000 + Math.floor(Math.random() * 2000), host = `127.0.0.1:${port}`, target = `http://${host}/`;
const env = { ...process.env, REDIS_URL: '', L8_SHARED_STATE_URL: '', HASHCOD_ADDONS_OPEN: '', HASHCOD_JUPYTER_OPEN: '', HASHCOD_JUPYTER_DIR: build,
  HASHCOD_SEAL_DB: path.join(tmp, 'seal.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data') };
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, stdio: 'ignore', env });
const uid = crypto.randomUUID();
const bucket = crypto.createHash('sha256').update('raas-account:' + uid).digest('hex').slice(0, 32);
const hfmPath = /<path[^>]* d="([^"]+)"/.exec(fs.readFileSync(path.join(root, 'first-screen-branched-menu-build/code-editor/HfmIcon.jsx'), 'utf8'))[1];

(async () => {
  let browser;
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const cookies = {
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'skills-editor@example.com', exp, ca: 0, ep: 0 }),
    };
    const header = Object.entries(cookies).map(([n, v]) => `${n}=${v}`).join('; ');

    // the page on its own
    assert.equal((await fetch(target + 'skills-editor')).status, 403, 'no platform period: no editor');
    const page = await fetch(target + 'skills-editor?embed=jupyter', { headers: { Cookie: header } });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/, 'only the platform may frame it');
    assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN');
    const html = await page.text();
    assert.match(html, /<body class="hsk-page hsk-embed"><div id="hashcodSkillsEditorMount"><\/div>/);
    assert.match(html, /src="\/components\/skills-editor\.bundle\.js\?v=/);

    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' });
    await context.addCookies(Object.entries(cookies).map(([name, value]) => ({ name, value, url: target })));
    // a file the main screen's editor left in this browser (same key, CodeEditor.jsx STORE_KEY): the Jupyter tab must show it
    await context.addInitScript(() => {
      if (location.pathname !== '/skills-editor' || localStorage.getItem('hashcodCodeEditor')) return;
      localStorage.setItem('hashcodCodeEditor', JSON.stringify({ v: 1, active: 'a', files: [{ id: 'a', name: 'skill-desde-inicio.md', doc: '# Skill guardada en la pantalla principal\n', highlighted: [] }] }));
    });
    const tab = await context.newPage();
    const errors = []; tab.on('pageerror', e => errors.push(String(e)));
    await tab.goto(target + 'jupyter/lab/index.html');
    const card = tab.locator('.jp-LauncherCard[title^="Abre el MCSI skill-creation"]');
    await card.waitFor({ timeout: 90000 });
    const section = tab.locator('.jp-Launcher-section', { has: card });
    assert.equal((await section.locator('.jp-Launcher-sectionTitle').textContent()).trim(), 'Other', 'the card is in «Other»');
    assert.equal((await card.locator('.jp-LauncherCard-label').textContent()).trim(), 'MCSI skill-creation');
    assert.equal(await card.locator(`svg path[d="${hfmPath}"]`).count(), 1, 'the icon is the editor\'s own HFM logo, as is');
    if (process.env.SKILLS_SHOT_DIR) await section.screenshot({ path: path.join(process.env.SKILLS_SHOT_DIR, 'jupyter-other.png') });

    await card.click();
    const tabTitle = tab.locator('.lm-TabBar-tab', { hasText: 'MCSI skill-creation' });
    await tabTitle.waitFor();
    assert.equal(await tabTitle.locator(`svg path[d="${hfmPath}"]`).count(), 1, 'the Jupyter tab carries the same logo');
    const frame = tab.frameLocator('iframe[title="MCSI skill-creation"]');
    await frame.locator('.hce-block').waitFor({ timeout: 30000 });
    assert.equal(await frame.locator('.hsk-page-head').isVisible(), false, 'inside Jupyter the page header is hidden');
    await frame.locator('.hce-tab', { hasText: 'skill-desde-inicio.md' }).waitFor();
    await frame.locator('.hce-block').click({ position: { x: 300, y: 200 } });
    await frame.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    assert.match(await frame.locator('.cm-content').textContent(), /Skill guardada en la pantalla principal/, 'the same files as the main screen');
    await frame.locator('.cm-content').click();
    await tab.keyboard.press('End');
    await tab.keyboard.type(' editada en Jupyter');
    await frame.locator('.hce-saved.is-saved').waitFor();
    const stored = await tab.evaluate(() => localStorage.getItem('hashcodCodeEditor'));
    assert.match(stored, /editada en Jupyter/, 'edits are saved where the main screen reads them');
    // the editor fills the tab: its bottom edge sits inside the frame (nothing cut), with the Markdown bar showing
    const fit = await frame.locator('.hce-block').evaluate(el => ({ bottom: el.getBoundingClientRect().bottom, view: window.innerHeight, code: el.querySelector('.hce-content').getBoundingClientRect().height }));
    assert(fit.bottom <= fit.view && fit.view - fit.bottom < 40, `the editor reaches the bottom of the tab without being cut (${JSON.stringify(fit)})`);
    assert(fit.code > 400, `the code area grows with the tab (${fit.code}px)`);
    if (process.env.SKILLS_SHOT_DIR) await tab.screenshot({ path: path.join(process.env.SKILLS_SHOT_DIR, 'jupyter-skills-editor.png') });

    // a second click on the card, from a new launcher («+» of the tab bar), goes back to the same tab instead of opening another
    await tab.locator('.lm-DockPanel-tabBar .lm-TabBar-addButton').first().click();
    const again = tab.locator('.jp-Launcher:visible .jp-LauncherCard[title^="Abre el MCSI skill-creation"]');
    await again.waitFor();
    await again.click();
    await tab.locator('.lm-TabBar-tab.lm-mod-current', { hasText: 'MCSI skill-creation' }).waitFor();
    assert.equal(await tab.locator('.lm-TabBar-tab', { hasText: 'MCSI skill-creation' }).count(), 1, 'one tab only');
    assert.deepEqual(errors, []);
    console.log('Jupyter MFA › Other › MCSI skill-creation: card with the HFM logo, opens the real editor in a tab (same files, saves), header hidden, one tab, page guarded and frameable only by the platform OK');
  } finally {
    await browser?.close();
    server.kill();
    const raas = path.join(root, 'data_storage', 'platform-raas');
    for (const f of [bucket + '.json', bucket + '.m-jupyter.entry']) fs.rmSync(path.join(raas, f), { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); server.kill(); process.exit(1); });
