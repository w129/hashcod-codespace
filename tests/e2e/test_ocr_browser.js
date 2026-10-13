'use strict';
// Escáner OCR (Toolbook circle 9, slot 3-1) in Chromium against the real PHP router: Tesseract (WebAssembly) in the browser turns pictures of pages into a searchable PDF.
// Needs the Toolbook bundle (center-empty-state-build) and apps/ocr (ocr-build/build.mjs) and poppler's pdftotext (or python3 + pypdf).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
function pdfText(file) {
  try { return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' }); } catch { /* fall through */ }
  return execFileSync('python3', ['-c', "import sys,pypdf;r=pypdf.PdfReader(sys.argv[1]);print('\\n'.join(p.extract_text() for p in r.pages))", file], { encoding: 'utf8' });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES', acceptDownloads: true });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
    ]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|favicon|first-screen-branched-menu|file-vault-totp/.test(m.text())) errors.push(m.text()); });
    const hosts = new Set(); context.on('request', r => hosts.add(new URL(r.url()).host));
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    // --- test pictures drawn by the browser itself: a page of text, and a second page photographed on its side
    const draw = (lines, turn) => page.evaluate(([lines, turn]) => {
      const c = document.createElement('canvas'); c.width = turn ? 700 : 1100; c.height = turn ? 1100 : 560; const x = c.getContext('2d');
      x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.fillStyle = '#000'; x.font = '54px DejaVu Sans, Arial, sans-serif'; x.textBaseline = 'top';
      if (turn) { x.translate(c.width, 0); x.rotate(Math.PI / 2); }
      lines.forEach((l, i) => x.fillText(l, 50, 60 + i * 110));
      return c.toDataURL('image/png').split(',')[1];
    }, [lines, turn]);
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    const one = Buffer.from(await draw(['Hola mundo: factura 2026', 'Total a pagar 1250 euros', 'Gracias por su confianza'], false), 'base64');
    const two = Buffer.from(await draw(['Segunda pagina de prueba', 'Escaner con Tesseract'], true), 'base64');

    // --- Toolbook circle 9 opens it in a FREE period
    const slot = '.htb-slot--tool[data-slot="3-1"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Escáner OCR');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot); await page.waitForSelector('#d5OcrTool iframe');
    assert.equal(proRequired, false, 'a FREE period opens the scanner');
    const f = page.frameLocator('#d5OcrTool iframe');
    await f.locator('.ocr-app').waitFor({ timeout: 20000 });
    assert.equal(await f.locator('.ocr-go').isDisabled(), true, 'nothing to recognise yet');
    assert.equal(await f.locator('.sk-step').count(), 3, 'three steps');
    assert((await f.locator('.sk-svg path').count()) > 3, 'controls are drawn by hand (SVG strokes)');

    // --- add pages: a non-image is refused politely, the others become thumbnails
    await f.locator('input[data-testid="files"]').setInputFiles([{ name: 'notas.txt', mimeType: 'text/plain', buffer: Buffer.from('hola') }, { name: 'pagina-1.png', mimeType: 'image/png', buffer: one }, { name: 'pagina-2.png', mimeType: 'image/png', buffer: two }]);
    await f.locator('.ocr-page').nth(1).waitFor();
    assert.equal(await f.locator('.ocr-page').count(), 2); await f.locator('.sk-alert', { hasText: 'no son imágenes legibles' }).waitFor();
    assert.equal(await f.locator('.ocr-go').isDisabled(), false);
    await f.locator('.ocr-page').nth(1).locator('button[aria-label="Girar a la izquierda"]').click();     // the second page was photographed on its side
    await f.locator('.ocr-page').nth(1).locator('img').evaluate(img => new Promise(r => setTimeout(r, 400)));
    assert.match(await f.locator('.ocr-page').nth(1).locator('img').getAttribute('style'), /rotate\(270deg\)/);
    await f.locator('.ocr-page').nth(0).locator('button[aria-label="Mover después"]').click(); await f.locator('.ocr-page').nth(0).locator('button[aria-label="Mover antes"]').waitFor();
    await f.locator('.ocr-page').nth(0).locator('button[aria-label="Mover después"]').click();                  // back to the original order
    assert.equal(await f.locator('.ocr-page-n').first().innerText(), '1');

    if (process.env.HASHCOD_OCR_SCREENSHOT) await page.screenshot({ path: process.env.HASHCOD_OCR_SCREENSHOT.replace(/\.png$/, '-pages.png') });
    // --- options (Animate UI accordion + animated checkboxes): Spanish + English, A4
    await f.locator('.ocr-options-trigger').click(); await f.locator('#lang-eng').waitFor();
    await f.locator('#lang-eng').click(); assert.equal(await f.locator('#lang-eng').getAttribute('data-state'), 'checked');
    await f.locator('#size').selectOption('a4');

    // --- recognise: progress bar, then the result
    await f.locator('.ocr-go').click();
    await f.locator('[role=progressbar]').waitFor({ timeout: 20000 });
    assert.match(await f.locator('.ocr-status').innerText(), /Página \d de 2/);
    await f.locator('.ocr-result').waitFor({ timeout: 180000 });
    const text = (await f.locator('textarea.ocr-text').inputValue()).toLowerCase();
    for (const w of ['hola', 'factura', '2026', 'confianza', 'segunda', 'tesseract']) assert(text.includes(w), `recognised «${w}» in: ${text}`);
    assert.match(await f.locator('.sk-alert').last().innerText(), /2 páginas · PDF de .* MB · confianza media \d+ %/);
    if (process.env.HASHCOD_OCR_SCREENSHOT) { await f.locator('.ocr-result').scrollIntoViewIfNeeded(); await page.screenshot({ path: process.env.HASHCOD_OCR_SCREENSHOT.replace(/\.png$/, '-result.png') }); }
    await f.locator('.ocr-tabs button', { hasText: 'Por página' }).click(); await f.locator('.ocr-pt-trigger', { hasText: 'Página 2' }).click(); await f.locator('.ocr-pt-body', { hasText: /Segunda/i }).waitFor();

    if (process.env.HASHCOD_OCR_SCREENSHOT) await page.screenshot({ path: process.env.HASHCOD_OCR_SCREENSHOT, fullPage: false });
    // --- the searchable PDF: 2 A4 pages (landscape, like the pictures), text layer present and selectable
    const [dl] = await Promise.all([page.waitForEvent('download'), f.locator('button', { hasText: 'Descargar PDF' }).click()]);
    const pdfPath = path.join(os.tmpdir(), 'ocr-test-' + process.pid + '.pdf'); await dl.saveAs(pdfPath);
    assert.match(dl.suggestedFilename(), /^escaneo-\d{8}-\d{4}\.pdf$/);
    const bytes = fs.readFileSync(pdfPath); assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    const info = execFileSync('python3', ['-c', "import sys,pypdf;r=pypdf.PdfReader(sys.argv[1]);print(len(r.pages),[(round(float(q.mediabox.width)),round(float(q.mediabox.height))) for q in r.pages]);print(len(r.pages[0].images))", pdfPath], { encoding: 'utf8' });
    assert.match(info, /^2 \[\(842, 595\), \(842, 595\)\]/, "two A4 pages (landscape, like the pictures): " + info); assert(/\n1\s*$/.test(info), 'each page carries its picture');
    const pdfTxt = pdfText(pdfPath).toLowerCase(); for (const w of ['factura', '2026', 'segunda', 'tesseract']) assert(pdfTxt.includes(w), `the PDF's text layer has «${w}»: ${pdfTxt}`);
    fs.unlinkSync(pdfPath);
    const [tdl] = await Promise.all([page.waitForEvent('download'), f.locator('button', { hasText: 'Descargar texto' }).click()]);
    assert.match(fs.readFileSync(await tdl.path(), 'utf8').toLowerCase(), /factura[\s\S]*segunda/, 'the .txt follows the page order');

    // --- cancel in the middle of a run
    await f.locator('.ocr-go').click(); await f.locator('[role=progressbar]').waitFor();
    await f.locator('button', { hasText: 'Cancelar' }).click(); await f.locator('.sk-alert', { hasText: 'cancelado' }).waitFor({ timeout: 15000 });
    assert.equal(await f.locator('.ocr-go').isDisabled(), false, 'ready to run again');

    // --- everything stayed in the browser: only the platform host answered, no uploads of the pictures
    assert.deepEqual([...hosts].filter(h => h !== host), [], 'no third-party host (no CDN)');
    assert.deepEqual(errors, [], 'no page errors: ' + errors.join(' | '));
    console.log('Escáner OCR: círculo 9 gratis, páginas (girar/ordenar), idiomas, Tesseract en el navegador, PDF A4 con texto seleccionable, txt, cancelar y sin terceros OK');
  } finally { await browser.close(); app.kill(); }
})().catch(error => { console.error(error); app.kill(); process.exit(1); });
