'use strict';
// WordCraft (Toolbook circle 10, slot 3-2) in Chromium against the real PHP router: the Rust word processor compiled to WebAssembly opens from the Toolbook,
// renders its Word-style UI on a canvas (software WebGL), reacts to typing, and never calls a third-party host.
// Needs the Toolbook bundle (center-empty-state-build) and the committed wordcraft-build/dist.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, HASHCOD_ADDONS_OPEN: '1' } });   // Hashcod Craft is sold apart: here an account that has it
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const hasCjk = (() => { try { return execFileSync('fc-list', [':lang=zh'], { encoding: 'utf8' }).trim().length > 0; } catch { return false; } })();
function pdfText(file) {
  try { return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }); } catch { /* fall through */ }
  return execFileSync('python3', ['-c', "import sys,pypdf;r=pypdf.PdfReader(sys.argv[1]);print('\\n'.join(p.extract_text() for p in r.pages))", file], { encoding: 'utf8' });
}

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES', acceptDownloads: true });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
    ]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|favicon|first-screen-branched-menu|file-vault-totp|^Warning: Parameter not found|GPU stall|swiftshader|WebGL/.test(m.text())) errors.push(m.text()); });
    const hosts = new Set(); context.on('request', r => hosts.add(new URL(r.url()).host));
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    // --- the engine files: gzip on the wire, inflated for a client without gzip, protected by the platform period
    const wasm = await fetch(target + 'apps/wordcraft/assets/wordcraft_bg-rel0713.wasm', { headers: { 'Accept-Encoding': 'identity' } });
    assert.equal(wasm.status, 403, 'no period cookie: no engine');
    // --- Toolbook circle 10 opens it in a FREE period
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="3-2"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Hashcod Craft');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot); await page.waitForSelector('#d5WordcraftTool iframe');
    assert.equal(proRequired, false, 'a FREE period opens Hashcod Craft');
    const fb = await page.locator('#d5WordcraftTool iframe').boundingBox(); assert(fb.y === 0 && fb.x === 0 && fb.width >= 1400, 'the editor fills the screen: no bar outside it'); assert.equal(await page.locator('#d5WordcraftTool .hwc-bar').count(), 0); assert.equal(await page.locator('#d5WordcraftTool .hwc-frame-close').count(), 1);
    const f = page.frameLocator('#d5WordcraftTool iframe');
    await f.locator('#wordcraft_canvas').waitFor({ timeout: 20000 });
    await page.waitForFunction(() => { const fr = document.querySelector('#d5WordcraftTool iframe'); return fr && !fr.contentDocument.getElementById('wordcraft_loading'); }, null, { timeout: 120000 });
    await sleep(2500);
    const frame = page.frames().find(x => x.url().includes('/apps/wordcraft/'));
    // The WebGL canvas cannot be read back (no preserved drawing buffer), so judge what the page actually shows: a real screenshot of the frame.
    const clip = async () => { const bx = await page.locator('#d5WordcraftTool iframe').boundingBox(); return page.screenshot({ clip: bx }); };
    const a = await clip(); if (process.env.HASHCOD_WORDCRAFT_SCREENSHOT) fs.writeFileSync(process.env.HASHCOD_WORDCRAFT_SCREENSHOT, a);
    const cv = await frame.locator('#wordcraft_canvas').boundingBox(); assert(cv.width > 300 && cv.height > 300, 'canvas has a real size');
    assert(a.length > 40000, 'WordCraft drew its UI, not a blank canvas (screenshot is ' + a.length + ' bytes)');
    // --- it reacts to the keyboard: click into the page and type
    const box = cv;
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45); await sleep(300);
    await page.keyboard.type('Hola WordCraft', { delay: 40 }); await sleep(800);
    const b = await clip(); assert(!a.equals(b), 'typing changed what the canvas draws');
    // --- the 1300 bundled typefaces were copied (once) into WordCraft's own font store, and are all distinct
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'wordcraft-build/dist/fonts/manifest.json'), 'utf8')).fonts;
    assert.equal(manifest.length, 1300); assert.equal(new Set(manifest.map(f => f.family.toLowerCase())).size, 1300, 'no two typefaces share a family name');
    assert.equal(new Set(manifest.map(f => require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root, 'wordcraft-build/dist/fonts', f.file))).digest('hex'))).size, 1300, 'no two font files are identical');
    const stored = await frame.evaluate(() => new Promise((ok, no) => { const r = indexedDB.open('wordcraft', 1); r.onsuccess = () => { const q = r.result.transaction('fonts').objectStore('fonts').getAllKeys(); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }; r.onerror = () => no(r.error); }));
    assert.equal(stored.filter(k => k.startsWith('hc-')).length, 1300, 'all 1300 font files stored for WordCraft');
    // --- nothing left the origin
    for (const h of hosts) assert.equal(h, `127.0.0.1:${appPort}`, 'only same-origin requests: ' + [...hosts].join(','));
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
    console.log('OK wordcraft toolbook browser');
  } finally { await browser.close(); app.kill(); }
})().catch(e => { console.error(e); process.exit(1); });
