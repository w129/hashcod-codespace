'use strict';
// Hashcod Send (Toolbook circle 18) end to end against the real PHP router: a desktop browser opens
// slot 5-2, uploads a package (image + text + PDF-less binary), gets a code; a separate phone-sized
// browser (its own cookies, like a second device) opens the share link, sees the files, previews the
// image and the text, and downloads the exact bytes. Also: wrong code, delete by the owner.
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

function seal(payload) {
  return execFileSync(process.env.PHP_BIN || 'php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(payload)], { cwd: root, encoding: 'utf8' }).trim();
}

async function insidePlatform(browser, options) {
  const context = await browser.newContext(options);
  const now = Math.floor(Date.now() / 1000);
  const host = `127.0.0.1:${port}`;
  await context.addCookies([
    { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: `send-test-${crypto.randomUUID()}` }), url: origin, httpOnly: true, sameSite: 'Strict' },
    { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: crypto.randomUUID(), acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' },
  ]);
  const page = await context.newPage();
  await page.route('**/api/platform-period', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, serverNow: now }) }));
  await page.route('**/api/hashcod-shared-*', r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"files":[],"state":{},"text":"","updatedAt":0}' }));
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  return { context, page, errors };
}

(async () => {
  const server = spawn(process.env.PHP_BIN || 'php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, stdio: 'ignore' });
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-send-'));
  let browser;
  try {
    await new Promise(r => setTimeout(r, 800));
    const png = makePng(160, 110);
    const files = {
      'paisaje.png': png,
      'notas del viaje.txt': Buffer.from('Hola desde el escritorio.\nSegunda línea con acentos: ñandú.\n'),
      'datos.bin': crypto.randomBytes(300 * 1024),
    };
    for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(temp, name), data);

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

    await dialog.locator('input[type=file]').setInputFiles(Object.keys(files).map(n => path.join(temp, n)));
    await dialog.getByLabel('Mensaje para quien recibe (opcional)').fill('Fotos y notas');
    assert.equal(await dialog.locator('.hsd-row').count(), 3);
    if (shots) await desk.page.screenshot({ path: path.join(shots, '2-send-selected.png') });
    await dialog.getByRole('button', { name: 'Enviar y obtener código' }).click();

    const codeEl = dialog.locator('.hsd-sent .hsd-code');
    await codeEl.waitFor({ timeout: 30000 });
    const code = (await codeEl.getAttribute('aria-label')).replace(/^Código /, '').replace(/\s+/g, '');
    assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/, 'six-character code');
    const link = await dialog.locator('.hsd-link-text').textContent();
    assert.equal(link, `${origin}/#hashcod-send=${code}`);
    if (shots) await desk.page.screenshot({ path: path.join(shots, '3-send-code.png') });

    // Second device: phone-sized, its own cookies.
    const phone = await insidePlatform(browser, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, acceptDownloads: true });
    await phone.page.goto(link, { waitUntil: 'domcontentloaded' });
    const recv = phone.page.getByRole('dialog', { name: 'Enviar archivos' });
    await recv.waitFor({ timeout: 30000 });
    await recv.getByRole('heading', { name: `Paquete ${code.slice(0, 3)}-${code.slice(3)}` }).waitFor({ timeout: 15000 });
    assert.equal(await recv.locator('.hsd-card').count(), 3);
    assert.equal(await recv.locator('.hsd-note').textContent(), 'Fotos y notas');
    if (shots) await phone.page.screenshot({ path: path.join(shots, '4-receive-phone.png'), fullPage: false });

    await recv.getByRole('button', { name: 'Ver', exact: true }).nth(1).click();
    await recv.locator('.hsd-preview-text').waitFor();
    assert.match(await recv.locator('.hsd-preview-text').textContent(), /ñandú/);
    await recv.getByRole('button', { name: 'Cerrar vista previa' }).click();

    const card = recv.locator('.hsd-card').filter({ hasText: 'datos.bin' });
    const [download] = await Promise.all([phone.page.waitForEvent('download'), card.getByRole('link', { name: 'Descargar' }).click()]);
    const saved = path.join(temp, 'descargado.bin');
    await download.saveAs(saved);
    assert.equal(download.suggestedFilename(), 'datos.bin');
    assert.ok(fs.readFileSync(saved).equals(files['datos.bin']), 'downloaded bytes are identical');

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
    console.log(`OK hashcod-send browser: code ${code}, 3 files, preview, exact download, wrong code, delete`);
  } finally {
    await browser?.close();
    server.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
