'use strict';
// The OCR scanner inside the REAL desktop shell (local-app/desktop/main.js): Electron + the loopback PHP runtime, with the desktop permission policy (camera, downloads).
// Linux/CI harness: a wrapper "php.exe" runs the system PHP and the repository (with its built apps) is staged as the packaged "site" payload, exactly the layout main.js expects.
// Needs: electron (npm i electron@37.6.0), playwright, the built apps (ocr-build, center-empty-state-build), pdftotext/pypdf, and a display (xvfb-run).
const assert = require('node:assert/strict');
const { _electron } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const electronBin = require('electron');
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SECRET = 'only-a-test-cookie-secret-'.repeat(3);

function stage(resources) {
  const skip = new Set(['.git', '.github', 'node_modules', 'local-app', 'icons8-library', 'data_storage', 'tests']);
  fs.rmSync(path.join(resources, 'site'), { recursive: true, force: true }); fs.rmSync(path.join(resources, 'php'), { recursive: true, force: true });
  fs.cpSync(root, path.join(resources, 'site'), { recursive: true, filter: src => !skip.has(path.basename(src)) || path.dirname(src) !== root && !(path.basename(src) === 'node_modules') });
  fs.mkdirSync(path.join(resources, 'php'), { recursive: true });
  fs.writeFileSync(path.join(resources, 'php', 'php.exe'), '#!/bin/sh\nexec php "$@"\n', { mode: 0o755 });
}

(async () => {
  const resources = path.join(path.dirname(electronBin), 'resources'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-electron-'));
  stage(resources);
  const downloads = path.join(tmp, 'downloads'); fs.mkdirSync(downloads);
  const app = await _electron.launch({
    executablePath: electronBin, cwd: path.join(root, 'local-app/desktop'),
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--user-data-dir=' + path.join(tmp, 'profile'), path.join(root, 'local-app/desktop')],
    env: { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: SECRET },
  });
  try {
    await app.evaluate(({ session }, dir) => { session.defaultSession.on('will-download', (event, item) => item.setSavePath(dir + '/' + item.getFilename())); }, downloads);
    let win = null, origin = '';
    for (let i = 0; i < 240 && !win; i++) { for (const w of app.windows()) { const u = w.url(); if (/^http:\/\/127\.0\.0\.1:\d+\//.test(u)) { win = w; origin = new URL(u).origin; } } if (!win) await sleep(250); }
    assert(win, 'the desktop window loaded the loopback runtime');
    const exp = Math.floor(Date.now() / 1000) + 86400, host = new URL(origin).host;
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: path.join(resources, 'site'), encoding: 'utf8', env: { ...process.env, L8_ACCESS_GATE_COOKIE_SECRET: SECRET } }).trim();
    const context = app.context();
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: origin, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: origin, httpOnly: true, sameSite: 'Strict' },
    ]);
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    const errors = [], consoleLog = []; win.on('pageerror', e => errors.push(String(e))); context.on('response', r => { if (r.status() >= 400) consoleLog.push('HTTP ' + r.status() + ' ' + r.url().slice(0, 160)); }); win.on('console', m => consoleLog.push(m.type() + ': ' + m.text().slice(0, 300)));
    await win.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const png = Buffer.from(await win.evaluate(() => { const c = document.createElement('canvas'); c.width = 1100; c.height = 460; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000'; x.font = '54px DejaVu Sans, Arial, sans-serif'; x.textBaseline = 'top'; ['Hola mundo: factura 2026', 'Total a pagar 1250 euros'].forEach((l, i) => x.fillText(l, 50, 60 + i * 110)); return c.toDataURL('image/png').split(',')[1]; }), 'base64');

    // --- desktop-only facts: the shell relaxes the camera policy for the loopback origin only
    await openToolbookTools(win, { timeout: 30000 });
    const slot = '.htb-slot--tool[data-slot="3-1"]'; await win.waitForSelector(slot, { timeout: 30000 });
    assert.equal(await win.getAttribute(slot, 'aria-label'), 'Abrir Escáner OCR');
    await win.click(slot); await win.waitForSelector('#d5OcrTool iframe');
    const f = win.frameLocator('#d5OcrTool iframe'); await f.locator('.ocr-app').waitFor({ timeout: 30000 });

    // --- add a photo, recognise it (Tesseract WebAssembly inside Electron), download the PDF
    await f.locator('input[data-testid="files"]').setInputFiles({ name: 'pagina.png', mimeType: 'image/png', buffer: png }); await f.locator('.ocr-page').first().waitFor();
    await f.locator('.ocr-go').click(); await f.locator('.ocr-result').waitFor({ timeout: 180000 });
    const text = (await f.locator('textarea.ocr-text').inputValue()).toLowerCase(); for (const w of ['hola', 'factura', '2026']) assert(text.includes(w), `desktop OCR recognised «${w}»: ${text}`);
    await f.locator('button', { hasText: 'Descargar PDF' }).click();
    let pdf = null; for (let i = 0; i < 80 && !pdf; i++) { pdf = fs.readdirSync(downloads).find(n => /^escaneo-.*\.pdf$/.test(n)); if (!pdf) await sleep(250); }
    assert(pdf, 'the PDF was saved by the desktop download handler'); const pdfPath = path.join(downloads, pdf); await sleep(300);
    const out = execFileSync('python3', ['-c', "import sys,pypdf;r=pypdf.PdfReader(sys.argv[1]);print(len(r.pages));print(r.pages[0].extract_text())", pdfPath], { encoding: 'utf8' });
    assert(out.startsWith('1\n') && out.toLowerCase().includes('factura'), 'searchable PDF from the desktop runtime: ' + out);

    // --- reading that PDF back, and the live camera (the desktop permission handler grants "media" to the loopback origin only)
    await f.locator('button', { hasText: 'Vaciar' }).click(); await f.locator('.ocr-page').first().waitFor({ state: 'detached' });
    await f.locator('input[data-testid="files"]').setInputFiles(pdfPath);
    try { await f.locator('.ocr-page').first().waitFor({ timeout: 60000 }); } catch (e) { console.error('alerts:', await f.locator('.sk-alert').allInnerTexts(), 'errors:', errors, 'console:', consoleLog.slice(-8)); throw e; }
    await f.locator('button', { hasText: 'Cámara en vivo' }).click(); await f.locator('.ocr-camera video').waitFor();
    await win.waitForFunction(() => { const v = document.querySelector('#d5OcrTool iframe').contentDocument.querySelector('.ocr-camera video'); return v && v.videoWidth > 0; }, null, { timeout: 20000 });
    await f.locator('button', { hasText: 'Capturar página' }).click(); await f.locator('.ocr-page').nth(1).waitFor(); assert.equal(await f.locator('.ocr-page').count(), 2, 'a camera capture became a page');
    assert.deepEqual(errors.filter(e => !/Parameter not found/.test(e)), [], 'no page errors in the desktop window');
    console.log('Escáner OCR en Electron (shell de escritorio real): Tesseract, PDF buscable guardado, lectura de PDF y cámara en vivo OK');
  } finally { await app.close().catch(() => {}); fs.rmSync(path.join(resources, 'site'), { recursive: true, force: true }); fs.rmSync(path.join(resources, 'php'), { recursive: true, force: true }); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exit(1); });
