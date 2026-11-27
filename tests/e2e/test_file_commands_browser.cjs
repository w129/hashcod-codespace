// Hashcod Command sin bloques: una ficha de comando por archivo de Files (`hashcod ver "archivo"`) y su vista en la consola, con el
// bundle completo de la plataforma. Files, el código de acceso (HashcodFileVaultTotp.preview) y /api/hashcod-file-text son
// simulados aquí (el endpoint real se prueba en test_file_text_http.js).
//   node tests/e2e/test_file_commands_browser.cjs        (FILE_COMMANDS_SHOTS=<carpeta> guarda capturas)
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const A = '12345678-1234-4234-8234-123456789abc';
const files = [
  { id: 'f1', name: 'Informe Q3.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 48213, uploadedAt: '2026-11-20T10:00:00Z' },
  { id: 'f2', name: 'factura.pdf', type: 'application/pdf', size: 90112, uploadedAt: '2026-11-21T10:00:00Z' },
  { id: 'f3', name: 'notas "privadas".txt', type: 'text/plain', size: 12, uploadedAt: '2026-11-22T10:00:00Z' },
];
const longText = Array.from({ length: 300 }, (_, i) => `Línea ${i + 1} del informe`).join('\n') + '\n';
(async () => {
  const until = Math.floor(Date.now() / 1000) + 86400, conversions = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/components/')) { const file = path.resolve(root, '.' + url.pathname); if (!file.startsWith(root + '/components/') || !fs.existsSync(file)) return res.writeHead(404).end(); res.setHeader('Content-Type', file.endsWith('.css') ? 'text/css' : 'application/javascript'); return fs.createReadStream(file).pipe(res); }
    const json = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    if (url.pathname === '/api/hashcod-file-text') {
      const parts = []; req.on('data', c => parts.push(c)); req.on('end', () => {
        const name = decodeURIComponent(req.headers['x-hashcod-file-name'] || ''), body = Buffer.concat(parts).toString();
        conversions.push({ name, body, xrw: req.headers['x-requested-with'], method: req.method });
        const review = { sha256: 'a'.repeat(64), kind: '', script: false, notes: [], signs: [], notable: false };
        if (name === 'factura.pdf') return json({ ok: false, error: 'Es un programa de Windows: no se muestra como texto.', review: { ...review, kind: 'programa de Windows', notable: true, notes: ['Por dentro es un programa de Windows, aunque su nombre dice que es un «pdf».'] } }, 422);
        json({ ok: true, markdown: name === 'Informe Q3.docx' ? longText : '<script>alert(1)</script> hola', format: name.endsWith('.docx') ? 'Word' : 'Texto', title: '', pages: 0, words: 1200, warnings: [], truncated: false, review });
      }); return;
    }
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/platform-auth') return json({ ok: true, required: true, signedIn: true, userId: A });
      if (url.pathname === '/api/platform-period') return json({ ok: true, state: 'active', expiresAt: until, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt: until } });
      if (url.pathname === '/api/hashcod-file-vault' || url.pathname === '/api/hashcod-shared-files') return json({ ok: true, files });
      return json({ ok: true, files: [], requests: [] });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}" data-hashcod-period-expires-at="${until}" data-hashcod-pro-expires-at="${until}"><div id="d5CenterEmptyStateMount"></div><script src="/components/center-empty-state.bundle.js"></script></body>`);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const shots = process.env.FILE_COMMANDS_SHOTS;
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (process.env.DEBUG_FC) page.on('request', r => { if (r.url().includes('/api/')) console.log('REQ', new URL(r.url()).pathname + new URL(r.url()).search); });
    // El código de acceso de cada archivo: aquí siempre se acepta, salvo «cancelar» (null), como cuando la persona cierra el diálogo.
    await page.addInitScript(() => {
      window.__previews = []; window.__cancelNext = false;
      window.HashcodFileVaultTotp = { preview: async file => { window.__previews.push(file.name); if (window.__cancelNext) { window.__cancelNext = false; return null; } return new Blob([`bytes de ${file.name}`], { type: 'application/octet-stream' }); } };
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.getByRole('button', { name: 'Hashcod Command', exact: true }).click();
    const input = page.getByRole('combobox', { name: 'Escribe un comando de Hashcod' }); await input.waitFor();

    // 1) Sin bloques de código: la consola y una ficha (pestaña «hashcod») por archivo, el más reciente primero.
    assert.equal(await page.locator('.hatch-code-pane:not([hidden])').count(), 0);
    await page.getByRole('heading', { name: 'Comandos de tus archivos', exact: true }).waitFor();
    await page.waitForFunction(() => document.querySelectorAll('.hfcmd-card').length === 3);
    const commands = await page.locator('.hfcmd-card .cbc-code').allTextContents();
    assert.deepEqual(commands.map(c => c.replace(/^\$\s*/, '')), ['hashcod ver "notas \\"privadas\\".txt"', 'hashcod ver "factura.pdf"', 'hashcod ver "Informe Q3.docx"']);
    assert.deepEqual(await page.locator('.hfcmd-card [role="tab"]').allTextContents(), ['hashcod', 'hashcod', 'hashcod']);
    assert.equal(await page.locator('.hfcmd-count').textContent(), '3');
    if (shots) { fs.mkdirSync(shots, { recursive: true }); await page.locator('#d5HatchCodeEditor').screenshot({ path: path.join(shots, 'fichas.png') }); }

    // 2) «Ver en la consola»: pide el código del archivo, lo convierte sin descargarlo y lo muestra paginado con números de línea.
    await page.getByRole('button', { name: 'Ver Informe Q3.docx en la consola', exact: true }).click();
    await page.locator('.hcfv-preview').waitFor();
    assert.deepEqual(await page.evaluate(() => window.__previews), ['Informe Q3.docx']);
    assert.equal(conversions.length, 1); assert.equal(conversions[0].method, 'POST'); assert.equal(conversions[0].xrw, 'XMLHttpRequest');
    assert.equal(conversions[0].name, 'Informe Q3.docx'); assert.equal(conversions[0].body, 'bytes de Informe Q3.docx');
    assert.equal(await page.locator('.hcfv-line').count(), 120);
    assert.equal(await page.locator('.hcfv-line').first().innerText(), '1\nLínea 1 del informe');
    await page.getByText('Página 1 de 3 · líneas 1–120 de 300', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Página siguiente', exact: true }).click();
    await page.getByText('Página 2 de 3 · líneas 121–240 de 300', { exact: true }).waitFor();
    assert.equal(await page.locator('.hcfv-ln').first().textContent(), '121');
    assert.equal(await page.locator('.hcfv-meta dd').first().textContent(), 'Informe Q3.docx');
    await page.getByText('Nada llamativo', { exact: true }).waitFor();
    assert.equal(await page.locator('.hcfv-hash a').getAttribute('href'), 'https://www.virustotal.com/gui/file/' + 'a'.repeat(64));
    assert.equal(await page.locator('.hcfv-hash a').getAttribute('rel'), 'noopener noreferrer');
    if (shots) await page.locator('.hcc-record').first().screenshot({ path: path.join(shots, 'visor.png') });

    // 3) Un programa con nombre de PDF: no se muestra, y la revisión explica por qué vale la pena mirarlo.
    await input.fill('hashcod ver "factura.pdf"'); await input.press('Enter');
    await page.getByText('factura.pdf: no se muestra como texto', { exact: true }).waitFor();
    await page.getByText('Vale la pena mirarlo', { exact: true }).waitFor();
    await page.getByText('Por dentro es un programa de Windows, aunque su nombre dice que es un «pdf».', { exact: true }).waitFor();
    if (shots) await page.locator('.hcc-record').first().screenshot({ path: path.join(shots, 'revision.png') });

    // 4) El texto del archivo nunca se interpreta como HTML; los nombres con comillas funcionan.
    await page.getByRole('button', { name: 'Ver notas "privadas".txt en la consola', exact: true }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('.hcfv-text')].some(n => n.textContent.includes('<script>alert(1)</script> hola')));
    assert.equal(await page.locator('.hcc-results script').count(), 0);
    assert.equal(conversions.at(-1).name, 'notas "privadas".txt');

    // 5) Cancelar el código: no se envía nada. Un archivo que no está: error claro. Autocompletado con los nombres de Files.
    const before = conversions.length;
    await page.evaluate(() => { window.__cancelNext = true; });
    await input.fill('hashcod ver "Informe Q3.docx"'); await input.press('Enter');
    await page.getByText('Vista cancelada', { exact: true }).waitFor();
    assert.equal(conversions.length, before);
    await input.fill('hashcod ver "no-existe.pdf"'); await input.press('Enter');
    await page.getByText('No hay ningún archivo «no-existe.pdf» en Files. Súbelo o copia el comando desde su ficha.', { exact: true }).waitFor();
    // Enter ejecuta un comando ya completo aunque la lista de sugerencias esté abierta; con uno incompleto, completa.
    await input.fill('hashcod ayuda'); await input.press('Enter'); await page.getByText('Comandos de Hashcod', { exact: true }).waitFor();
    await input.fill('hashcod ay'); await input.press('Enter'); assert.equal(await input.inputValue(), 'hashcod ayuda');
    await input.fill('hashcod ver "inf');
    await page.getByRole('option', { name: /hashcod ver "Informe Q3\.docx"/ }).waitFor();

    // 6) Móvil sin desbordes y movimiento reducido.
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.locator('.hcc-pane').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.ok(await page.locator('.hfcmd').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.hfcmd-card').first().evaluate(el => getComputedStyle(el).animationName), 'none');
    if (shots) await page.screenshot({ path: path.join(shots, 'movil.png') });
    assert.deepEqual(errors, []);
    console.log('PASS fichas de archivo: sin bloques, una ficha «hashcod» por archivo, ver en la consola sin descargar (código de acceso, paginado, números de línea, metadatos, revisión y VirusTotal por huella), programa disfrazado, texto nunca interpretado, cancelar, archivo inexistente, autocompletado, móvil y movimiento reducido.');
  } finally { await browser.close(); await new Promise(r => server.close(r)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
