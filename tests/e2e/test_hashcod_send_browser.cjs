'use strict';
// Hashcod Send (Toolbook circle 18) end to end against the real PHP router: a desktop browser opens
// slot 5-2 and sends a package — an image, a text file, JSON + Python (code viewer), a real 2-page PDF
// (PDF viewer), a whole folder, and a 20 MB binary that travels as 3 resumable chunks while the network
// drops one chunk mid-way. A separate phone-sized browser (its own cookies, like a second device) opens
// the share link, opens the code viewer and PDF viewer through their icon buttons, previews the image
// and downloads exact bytes. Also: wrong code, delete by the owner. Needs the PDF.js assets
// (center-empty-state-build: node build-pdf-assets.cjs + the pdf-engine esbuild step of `npm run build`).
// Run: node tests/e2e/test_hashcod_send_browser.cjs   (HASHCOD_SEND_SHOTS=<dir> saves screenshots)
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const port = 8000 + Math.floor(Math.random() * 900) + 100;
const origin = `http://127.0.0.1:${port}`;
const shots = process.env.HASHCOD_SEND_SHOTS || '';

// A real (decodable) PNG gradient, so the preview path is exercised with an actual image.
function makePng(width, height) {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = buf => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const body = Buffer.concat([Buffer.from(type), data]); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body)); return Buffer.concat([len, body, sum]); };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const rows = [];
  for (let y = 0; y < height; y++) { rows.push(0); for (let x = 0; x < width; x++) rows.push(40 + x, 110 + (y >> 1), 160 - (x >> 1)); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', zlib.deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}

// A real, minimal PDF with one line of text per page (offsets computed, so PDF.js parses it cleanly).
function makePdf(pages) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', null, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const kids = [];
  pages.forEach(text => {
    const content = `BT /F1 24 Tf 72 720 Td (${text}) Tj ET`;
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length} 0 R >>`);
    kids.push(`${objects.length} 0 R`);
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets = objects.map((body, i) => { const at = Buffer.byteLength(out); out += `${i + 1} 0 obj\n${body}\nendobj\n`; return at; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

function seal(payload) {
  return execFileSync(process.env.PHP_BIN || 'php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(payload)], { cwd: root, encoding: 'utf8' }).trim();
}

async function insidePlatform(browser, options) {
  const context = await browser.newContext(options);
  const now = Math.floor(Date.now() / 1000);
  const host = `127.0.0.1:${port}`;
  await context.addCookies([
    { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: `send-test-${crypto.randomUUID()}` }), url: origin, httpOnly: true, sameSite: 'Strict' },
    { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: crypto.randomUUID(), acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' },
  ]);
  const page = await context.newPage();
  await page.route('**/api/platform-period', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, serverNow: now }) }));
  await page.route('**/api/hashcod-shared-*', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"files":[],"state":{},"text":"","updatedAt":0}' }));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  return { context, page, errors };
}

(async () => {
  // Same upload limits as production (Dockerfile: 100M), so packages use the full 8 MiB chunks.
  const server = spawn(process.env.PHP_BIN || 'php', ['-d', 'upload_max_filesize=100M', '-d', 'post_max_size=100M', '-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore' });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-send-'));
  let browser;
  try {
    await new Promise(r => setTimeout(r, 800));
    const png = makePng(160, 110);
    const files = {
      'paisaje.png': png,
      'notas del viaje.txt': Buffer.from('Hola desde el escritorio.\nSegunda línea con acentos: ñandú.\n'),
      'config.json': Buffer.from('{"nombre":"Hashcod","version":2,"herramientas":["send","code"],"activo":true}'),
      'informe.pdf': makePdf(['Informe Hashcod pagina uno', 'Segunda pagina del informe']),
      'grande.bin': crypto.randomBytes(20 * 1048576 + 4321),
    };
    for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(temp, name), data);
    const folder = path.join(temp, 'proyecto');
    fs.mkdirSync(path.join(folder, 'src'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'src', 'main.py'), 'def saludo(nombre):\n    return f"Hola {nombre}"\n\nprint(saludo("Hashcod"))\n');
    fs.writeFileSync(path.join(folder, 'README.md'), '# Proyecto\n');

    browser = await chromium.launch();
    const desk = await insidePlatform(browser, { viewport: { width: 1280, height: 860 } });
    await desk.page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
    const slot = desk.page.locator('[data-slot="5-2"]');
    await slot.waitFor({ timeout: 30000 });
    assert.equal(await slot.getAttribute('aria-label'), 'Abrir Enviar archivos');
    await slot.scrollIntoViewIfNeeded();
    if (shots) await desk.page.locator('.htb-panel').screenshot({ path: path.join(shots, '0-toolbook-slot.png') });
    await slot.click();
    const dialog = desk.page.getByRole('dialog', { name: 'Enviar archivos' });
    await dialog.waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Enviar y obtener código' }).isDisabled(), true, 'empty state: send disabled');
    if (shots) await desk.page.screenshot({ path: path.join(shots, '1-send-empty.png') });

    await dialog.locator('input[type=file]:not([webkitdirectory])').setInputFiles(Object.keys(files).map(n => path.join(temp, n)));
    await dialog.locator('input[type=file][webkitdirectory]').setInputFiles(folder);
    await dialog.getByLabel('Mensaje para quien recibe (opcional)').fill('Fotos, código y el informe');
    assert.equal(await dialog.locator('.hsd-row').count(), 7, '5 files + 2 from the folder');
    assert.match(await dialog.locator('.hsd-summary').textContent(), /7 archivos en 1 carpeta/);
    if (shots) await desk.page.screenshot({ path: path.join(shots, '2-send-selected.png') });

    // Drop the connection on the 2nd chunk of grande.bin once: the uploader must resume, not restart.
    let chunkCalls = 0, dropped = false;
    await desk.page.route('**/api/hashcod-send', async route => {
      const body = (route.request().postDataBuffer() || Buffer.alloc(0)).subarray(0, 2048).toString('latin1');
      if (route.request().method() === 'POST' && body.includes('name="action"\r\n\r\nchunk')) {
        chunkCalls += 1;
        if (!dropped && body.includes(`name="offset"\r\n\r\n${8 * 1048576}\r\n`)) { dropped = true; return route.abort('connectionreset'); }
      }
      return route.continue();
    });
    await dialog.getByRole('button', { name: 'Enviar y obtener código' }).click();
    await dialog.getByText('Reintentando desde donde quedó').waitFor({ timeout: 20000 });
    if (shots) await desk.page.screenshot({ path: path.join(shots, '2b-send-retrying.png') });

    const codeEl = dialog.locator('.hsd-sent .hsd-code');
    await codeEl.waitFor({ timeout: 90000 });
    assert.ok(dropped, 'a chunk was dropped');
    assert.equal(chunkCalls, 6 + 3 + 1, '6 one-chunk files + 3 chunks for grande.bin, plus the one dropped attempt re-sent');
    const code = (await codeEl.getAttribute('aria-label')).replace(/^Código /, '').replace(/\s+/g, '');
    assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/, 'six-character code');
    const link = await dialog.locator('.hsd-link-text').textContent();
    assert.equal(link, `${origin}/#hashcod-send=${code}`);
    if (shots) await desk.page.screenshot({ path: path.join(shots, '3-send-code.png') });

    // Package note: the sender edits it after the upload (the creation message is revision 1).
    const noteIconD = fs.readFileSync(path.join(root, 'center-empty-state-build/hashcod-send/icons.jsx'), 'utf8').match(/NoteIcon[\s\S]*?<path d="([^"]+)"/)[1];
    const editNote = dialog.getByRole('button', { name: 'Editar nota' });
    assert.equal(await editNote.locator('svg path').first().getAttribute('d'), noteIconD, 'note button uses the supplied editar icon');
    await editNote.click();
    const editor = desk.page.getByRole('dialog', { name: 'Editar la nota del paquete' });
    await editor.waitFor();
    assert.equal(await editor.getByLabel('Texto de la nota').inputValue(), 'Fotos, código y el informe');
    await editor.getByLabel('Texto de la nota').fill('## Para revisar\n\n- Las fotos están en **paisaje.png**\n- [ ] Abrir el informe');
    await editor.getByRole('button', { name: 'Vista previa' }).click();
    await editor.locator('.hsn-rendered h2').filter({ hasText: 'Para revisar' }).waitFor();
    assert.equal(await editor.locator('.hsn-rendered strong').textContent(), 'paisaje.png', 'Markdown renders in the preview');
    if (shots) await desk.page.screenshot({ path: path.join(shots, '3b-note-editor.png') });
    await editor.getByRole('button', { name: 'Guardar cambios' }).click();
    await editor.getByRole('button', { name: 'Guardada' }).waitFor();
    await editor.getByRole('button', { name: 'Cerrar nota' }).click();
    await editor.waitFor({ state: 'detached' });
    await dialog.locator('.hsn-preview').filter({ hasText: 'Para revisar' }).waitFor();

    // Second device: phone-sized, its own cookies.
    const phone = await insidePlatform(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, acceptDownloads: true });
    await phone.page.goto(link, { waitUntil: 'domcontentloaded' });
    const recv = phone.page.getByRole('dialog', { name: 'Enviar archivos' });
    await recv.waitFor({ timeout: 30000 });
    await recv.getByRole('heading', { name: `Paquete ${code.slice(0, 3)}-${code.slice(3)}` }).waitFor({ timeout: 15000 });
    assert.equal(await recv.locator('.hsd-tile').count(), 1, 'the image is a tile');
    assert.equal(await recv.locator('.hsd-doc').count(), 6, 'everything else is a document row');
    assert.match(await recv.locator('.hsn-preview').textContent(), /Para revisar/, 'the edited note, not the creation message, is what arrives');
    assert.match(await recv.locator('.hsd-doc').filter({ hasText: 'main.py' }).textContent(), /proyecto\/src/, 'folder path shown');
    if (shots) await phone.page.screenshot({ path: path.join(shots, '4-receive-phone.png') });
    if (shots) { await recv.locator('.hsd-docs').evaluate(el => el.scrollIntoView({ block: 'start' })); await phone.page.screenshot({ path: path.join(shots, '4b-receive-docs.png') }); }

    // The receiver reads the note: preview card, "Ver nota" with the new-note dot, rendered Markdown.
    await recv.locator('.hsn-preview').filter({ hasText: 'Para revisar' }).waitFor();
    const readNote = recv.getByRole('button', { name: 'Ver nota (nota nueva)' });
    assert.equal(await readNote.locator('svg path').first().getAttribute('d'), noteIconD);
    await readNote.click();
    const reader = phone.page.getByRole('dialog', { name: 'Nota del paquete' });
    await reader.locator('h2', { hasText: 'Para revisar' }).waitFor();
    assert.equal(await reader.locator('input[type=checkbox]').count(), 1, 'task list item rendered');
    if (shots) await phone.page.screenshot({ path: path.join(shots, '4c-note-reader.png') });
    await reader.getByRole('button', { name: 'Listo' }).click();
    await recv.getByRole('button', { name: 'Ver nota', exact: true }).waitFor();

    // A later edit by the sender reaches the open package without reloading.
    await dialog.getByRole('button', { name: 'Editar nota' }).click();
    await editor.getByLabel('Texto de la nota').fill('Actualizado: usa la carpeta proyecto.');
    await editor.getByRole('button', { name: 'Guardar cambios' }).click();
    await editor.getByRole('button', { name: 'Guardada' }).waitFor();
    await editor.page().keyboard.press('Escape');
    await editor.waitFor({ state: 'detached' });
    await recv.locator('.hsn-preview').filter({ hasText: 'Actualizado: usa la carpeta proyecto.' }).waitFor({ timeout: 20000 });
    await recv.getByRole('button', { name: 'Ver nota (nota nueva)' }).waitFor();

    // Code viewer through the supplied icon button.
    const codeButton = recv.getByRole('button', { name: 'Ver código de config.json' });
    assert.equal(await codeButton.locator('svg path').getAttribute('d'), fs.readFileSync(path.join(root, 'center-empty-state-build/hashcod-send/icons.jsx'), 'utf8').match(/CodeViewIcon[\s\S]*?<path d="([^"]+)"/)[1]);
    await codeButton.click();
    const codeViewer = phone.page.getByRole('dialog', { name: 'Visor de código: config.json' });
    await codeViewer.waitFor();
    await codeViewer.getByText('JSON válido').waitFor();
    await codeViewer.getByRole('button', { name: 'Formatear' }).click();
    assert.ok(await codeViewer.locator('.hcv-line').count() >= 8, 'formatted JSON spans several lines');
    assert.ok(await codeViewer.locator('.hcv-code span[class*="token"]').count() > 5, 'JSON is syntax-highlighted');
    await codeViewer.getByLabel('Buscar en el archivo').fill('send');
    await codeViewer.getByText('1 de 1').waitFor();
    if (shots) await phone.page.screenshot({ path: path.join(shots, '6-code-viewer.png') });
    await phone.page.keyboard.press('Escape');
    await codeViewer.waitFor({ state: 'detached' });
    assert.equal(await recv.isVisible(), true, 'Escape closes only the viewer');

    await recv.getByRole('button', { name: 'Ver código de main.py' }).click();
    const pyViewer = phone.page.getByRole('dialog', { name: 'Visor de código: main.py' });
    await pyViewer.getByText('Python', { exact: false }).first().waitFor();
    assert.match(await pyViewer.locator('.hcv-pre').textContent(), /def saludo/);
    await pyViewer.getByRole('button', { name: 'Cerrar visor' }).click();

    // PDF viewer through the supplied icon button.
    const pdfButton = recv.getByRole('button', { name: 'Ver PDF informe.pdf' });
    assert.equal(await pdfButton.locator('svg path').getAttribute('d'), fs.readFileSync(path.join(root, 'center-empty-state-build/hashcod-send/icons.jsx'), 'utf8').match(/PdfViewIcon[\s\S]*?<path d="([^"]+)"/)[1]);
    await pdfButton.click();
    const pdfViewer = phone.page.getByRole('dialog', { name: 'Visor de PDF: informe.pdf' });
    await pdfViewer.getByText('2 páginas').waitFor({ timeout: 30000 });
    await pdfViewer.locator('canvas:not([hidden])').waitFor();
    await phone.page.waitForFunction(() => !document.querySelector('.hpv-busy'));
    const inked = await pdfViewer.locator('canvas').evaluate(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n; });
    assert.ok(inked > 100, 'page 1 text is drawn');
    if (shots) await phone.page.screenshot({ path: path.join(shots, '7-pdf-viewer.png') });
    await pdfViewer.getByRole('button', { name: 'Página siguiente' }).click();
    await phone.page.waitForFunction(() => document.querySelector('[aria-label="Ir a la página"]')?.value === '2', null, { timeout: 5000 });
    await phone.page.waitForFunction(() => !document.querySelector('.hpv-busy'));
    if (shots) await phone.page.screenshot({ path: path.join(shots, '7b-pdf-page2.png') });
    await pdfViewer.getByRole('button', { name: 'Cerrar visor' }).click();

    // Exact bytes for the chunked 20 MB file.
    const row = recv.locator('.hsd-doc').filter({ hasText: 'grande.bin' });
    const [download] = await Promise.all([phone.page.waitForEvent('download'), row.getByRole('link', { name: 'Descargar grande.bin' }).click()]);
    const saved = path.join(temp, 'descargado.bin');
    await download.saveAs(saved);
    assert.equal(download.suggestedFilename(), 'grande.bin');
    assert.ok(fs.readFileSync(saved).equals(files['grande.bin']), 'the 3-chunk file downloads byte for byte');

    // Range request across a part boundary (video seeking path).
    const ranged = await phone.page.evaluate(async c => {
      const r = await fetch(`/api/hashcod-send?action=file&code=${c}&index=0&disposition=inline`, { headers: { Range: 'bytes=10-19' } });
      return { status: r.status, range: r.headers.get('content-range'), len: (await r.arrayBuffer()).byteLength };
    }, code);
    assert.equal(ranged.status, 206); assert.equal(ranged.len, 10); assert.match(ranged.range, /^bytes 10-19\/\d+$/);

    await recv.getByRole('button', { name: 'Ver paisaje.png' }).click();
    await recv.locator('.hsd-preview img').waitFor();
    assert.ok(await recv.locator('.hsd-preview img').evaluate(img => img.complete && img.naturalWidth === 160), 'image preview decodes');
    if (shots) await phone.page.screenshot({ path: path.join(shots, '5-receive-preview.png') });

    // Wrong code on the phone.
    await recv.getByRole('button', { name: 'Cerrar vista previa' }).click();
    const cells = recv.getByRole('group', { name: 'Código del paquete' }).locator('input');
    await cells.first().fill('');
    await cells.first().evaluate(el => el.focus());
    await phone.page.keyboard.insertText('ZZZ999');
    await recv.getByRole('button', { name: 'Abrir paquete' }).click();
    await recv.getByRole('alert').filter({ hasText: 'No hay ningún paquete' }).waitFor();

    // Sender sees the download count, then deletes the package.
    await dialog.locator('.hsd-stats').filter({ hasText: '1descarga' }).waitFor({ timeout: 15000 });
    await dialog.getByRole('button', { name: 'Eliminar paquete' }).click();
    await dialog.getByRole('button', { name: 'Enviar y obtener código' }).waitFor();
    const gone = await phone.page.evaluate(async c => (await fetch(`/api/hashcod-send?action=open&code=${c}`)).status, code);
    assert.equal(gone, 404, 'deleted package is gone for the receiver');

    assert.deepEqual(desk.errors, [], 'no page errors on the sender');
    assert.deepEqual(phone.errors, [], 'no page errors on the receiver');
    console.log(`OK hashcod-send browser: code ${code}, note edited after upload + live on the receiver, 7 files incl. folder, 20 MB in resumable chunks with a dropped chunk, code viewer, PDF viewer, range, exact download, wrong code, delete`);
  } finally {
    await browser?.close();
    server.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
