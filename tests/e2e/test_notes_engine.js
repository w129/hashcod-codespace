'use strict';
// Notas de punta a punta, todo real (docs/NOTES.md): los bloques /api/notes/* del Caddyfile de producción (solo cambian los
// puertos) con Caddy real por https, el gateway de Rust compilado aquí como puerta forward_auth y delante del router PHP real
// (php -S, como en docker-entrypoint.sh), y el motor en Go, solo por https con TLS mutuo con los certificados de scripts/notes-tls.sh.
//
// Comprueba: sin sesión 401; cabeceras X-Notes-* falsas del navegador se borran; con sesión, guardar y leer una página con
// texto tipado (Span[], nunca HTML); una subida real de Hashcod Send deja su código en Notas › Códigos; al motor no se llega
// sin certificado de cliente ni por http, y la ruta interna no existe desde fuera; si el motor cae, Send lo dice («unavailable»).
//
//   node tests/e2e/test_notes_engine.js            (CADDY_BIN=<ruta> si caddy no está en el PATH)
//   NOTES_TEST_PG=postgres://… node tests/e2e/…    (mismo flujo con PostgreSQL en el motor)
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const https = require('node:https'), http = require('node:http'), net = require('node:net');
const { trustedTls } = require('./lib/https-front');

const root = path.resolve(__dirname, '../..');
const tls = trustedTls();   // vuelve a lanzar esta prueba con el certificado de prueba de confianza (NODE_EXTRA_CA_CERTS)

const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer(); s.once('error', reject);
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});
async function until(fn, ms, what) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { if (await fn()) return; } catch (e) { last = e; } await new Promise(r => setTimeout(r, 150)); }
  throw new Error(`no llegó: ${what}${last ? ` (${last.message})` : ''}`);
}
function which(bin) { try { return execFileSync('sh', ['-c', `command -v "${bin}"`], { encoding: 'utf8' }).trim(); } catch { return ''; } }

/** Los bloques «handle /api/notes/internal/* { … }» y «handle /api/notes/* { … }» tal como están en el Caddyfile, con los puertos de esta prueba. */
function notesBlock(gatewayPort, enginePort) {
  return caddyBlock('\thandle /api/notes/internal/* {') + '\n' + caddyBlock('\thandle /api/notes/* {')
    .replace('forward_auth 127.0.0.1:8002', `forward_auth 127.0.0.1:${gatewayPort}`).replace('reverse_proxy 127.0.0.1:8096', `reverse_proxy 127.0.0.1:${enginePort}`);
}
function caddyBlock(opening) {
  const src = fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8');
  const start = src.indexOf(opening);
  assert(start > 0, 'el Caddyfile tiene ' + opening.trim());
  let depth = 0, end = start;
  // Los marcadores de Caddy ({$VAR:…}, {http.request…}) abren y cierran su propia llave: contar todas basta.
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const block = src.slice(start, end);
  if (opening.includes('/api/notes/* ')) assert(block.includes('reverse_proxy 127.0.0.1:8096') && block.includes('forward_auth 127.0.0.1:8002'), 'puertos de producción en el bloque (puerta = gateway de Rust)');
  return block;
}

/** WAV real y diminuto (PCM 8 kHz, 8 bits, 0,05 s de silencio) para probar el bloque de audio. */
function tinyWav() {
  const samples = 400, buf = Buffer.alloc(44 + samples, 0x80);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + samples, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(8000, 24); buf.writeUInt32LE(8000, 28);
  buf.writeUInt16LE(1, 32); buf.writeUInt16LE(8, 34); buf.write('data', 36); buf.writeUInt32LE(samples, 40);
  return buf;
}

/** Ningún botón visible de Notas recorta su texto ni lo pega al borde (los .hnt-btn conservan su relleno). */
async function checkButtons(page, where) {
  const bad = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('#d5NotesTool button, #d5NotesTool a.hnt-btn, #d5CenterEmptyStateAction')) {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || el.closest('[hidden]')) continue;
      let o = el; let hidden = false;
      while ((o = o.parentElement)) if (Number(getComputedStyle(o).opacity) === 0) { hidden = true; break; }
      if (hidden) continue;
      const label = (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40);
      if (el.scrollWidth > el.clientWidth + 1) out.push(`${label}: el texto se sale (${el.scrollWidth} > ${el.clientWidth})`);
      if (el.classList.contains('hnt-btn') && parseFloat(cs.paddingLeft) < 8) out.push(`${label}: sin relleno (${cs.paddingLeft})`);
    }
    return out;
  });
  assert.deepEqual(bad, [], `${where}: botones sin desborde ni texto pegado al borde`);
}

/** La interfaz de Notas en Chromium con la sesión de Alice: lo que se escribe se guarda como Span[] y se comprueba por la API. */
async function uiPhase({ base, cookies, alice }) {
  const { chromium } = require('playwright');
  const shots = (process.env.NOTES_SHOTS || '').trim();
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const now = Math.floor(Date.now() / 1000), exp = now + 86400;
  const open = async (viewport, colorScheme = 'light', mobile = false) => {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport, colorScheme, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(cookies.split('; ').map(c => { const i = c.indexOf('='); return { name: c.slice(0, i), value: c.slice(i + 1), url: base, httpOnly: true, sameSite: 'Strict' }; }));
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    // el plan Premium+ que el resto de pruebas de pantalla también fija (la API real del plan llama a Supabase)
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    const btn = page.locator('#d5CenterEmptyStateAction');
    await btn.waitFor({ timeout: 30000 });
    assert.equal((await btn.textContent()).trim(), 'Notas', 'el botón del centro es Notas');
    assert.match(await btn.locator('svg path').first().getAttribute('d'), /^M4\.459 4\.208/, 'el botón Notas lleva el logo de Notion (Simple Icons)');
    await btn.click();
    const tool = page.locator('#d5NotesTool');
    await tool.waitFor({ timeout: 15000 });
    // la entrada es un fundido de 180 ms: las capturas y medidas esperan a que termine
    await page.waitForFunction(() => getComputedStyle(document.querySelector('#d5NotesTool')).opacity === '1', null, { timeout: 5000 });
    return { ctx, page, tool, errors };
  };
  try {
    const { ctx, page, tool, errors } = await open({ width: 1440, height: 900 });
    assert.equal(await page.locator('#d5CenterEmptyStateAction').getAttribute('aria-expanded'), 'true');
    // Galería: la página creada por la API (su título se ve como texto) y la tarjeta de Códigos con el código de Send.
    await tool.locator('.hnt-card', { hasText: 'Plan <b>Q1</b>' }).waitFor({ timeout: 15000 });
    await tool.locator('.hnt-codes-card').waitFor();
    assert.equal(await tool.locator('.hnt-crumbs-brand svg path').count(), 1, 'logo de Notion en la cabecera');
    const avatar = tool.locator('.hnt-side-avatar');
    assert.equal((await avatar.textContent()).trim(), '', '«Mis notas» ya no lleva la letra N');
    assert.match(await avatar.locator('svg path').first().getAttribute('d'), /^M5\.34 14\.77/, '«Mis notas» lleva el lápiz propio');
    assert.equal(await avatar.locator('svg').evaluate(el => getComputedStyle(el).color), 'rgb(255, 255, 255)', 'lápiz blanco');
    const newBtn = tool.locator('.hnt-home').getByRole('button', { name: 'Nueva página' });
    assert.equal(await newBtn.evaluate(el => getComputedStyle(el).paddingLeft), '12px', '«Nueva página» conserva su relleno');
    await checkButtons(page, 'inicio');
    if (shots) await page.screenshot({ path: path.join(shots, 'notas-inicio.png') });

    // Página nueva: título, texto con negrita (atajo Ctrl+B sobre la selección), «<i>x</i>» escrito a mano y un bloque de código por «/».
    await tool.locator('.hnt-home').getByRole('button', { name: 'Nueva página' }).click();
    const title = tool.getByRole('textbox', { name: 'Título de la página' });
    await title.waitFor();
    await title.fill('Diario');
    await title.press('Enter');
    await page.waitForFunction(() => document.activeElement?.classList.contains('hnt-editable'), null, { timeout: 5000 });
    // (como en Notion, lo que se escribe justo después de una negrita la continúa: por eso se marca «mundo» en medio del texto)
    await page.keyboard.type('Hola mundo <i>x</i>');
    await page.keyboard.press('Home');
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Control+b');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/cód');
    await tool.locator('.hnt-slash').waitFor();
    assert.match(await tool.locator('.hnt-slash [role="option"]').first().textContent(), /Código/);
    const opts = await tool.locator('.hnt-slash [role="option"]').count();
    assert.equal(await tool.locator('.hnt-slash [role="option"] .hnt-slash-glyph svg').count(), opts, 'cada bloque del menú «/» tiene su icono');
    await page.keyboard.press('Enter');
    await tool.locator('.hnt-code-input').waitFor();
    await tool.locator('.hnt-code-input').click();
    await page.keyboard.type('print(1)');
    await page.waitForFunction(() => /^Guardado/.test(document.querySelector('#d5NotesTool .hnt-save')?.textContent || ''), null, { timeout: 15000 });

    // Lo guardado en el motor: datos tipados, nada de HTML.
    const ws = await (await fetch(base + '/api/notes/workspace', { headers: alice })).json();
    const sum = ws.pages.find(p => p.title === 'Diario');
    assert(sum, 'la página nueva está en el motor');
    const saved = (await (await fetch(base + '/api/notes/page?id=' + encodeURIComponent(sum.id), { headers: alice })).json()).page;
    assert.deepEqual(saved.blocks[0].rich, [{ t: 'Hola ' }, { t: 'mundo', b: true }, { t: ' <i>x</i>' }], 'texto tipado: ' + JSON.stringify(saved.blocks));
    assert.equal(saved.blocks[1].type, 'code');
    assert.equal(saved.blocks[1].text, 'print(1)');
    // En pantalla: la negrita es un elemento creado desde los datos; «<i>» es solo texto.
    const editable = tool.locator('.hnt-editable').first();
    assert.equal(await editable.locator('i, em').count(), 0, '«<i>x</i>» no se convierte en cursiva');
    assert.equal(await editable.locator('b, strong').count(), 1);
    if (shots) await page.screenshot({ path: path.join(shots, 'notas-pagina.png') });

    // Icono de la página en sus tres formatos, con el selector de pestañas: emoji buscado en español, icono de Lucide con color
    // e imagen subida (se guarda reducida a WebP). Cada uno llega tipado al motor y se pinta en la barra lateral.
    const iconOf = async () => (await (await fetch(base + '/api/notes/page?id=' + encodeURIComponent(sum.id), { headers: alice })).json()).page.icon;
    const savedIcon = async (want, what) => {
      await page.waitForFunction(() => /^Guardado/.test(document.querySelector('#d5NotesTool .hnt-save')?.textContent || ''), null, { timeout: 15000 });
      await until(async () => want(await iconOf()), 10000, what);
    };
    await tool.locator('.hnt-title').hover();
    await tool.getByRole('button', { name: 'Añadir icono' }).click();
    const picker = page.locator('.hnt-ipick');
    await picker.waitFor();
    await picker.getByRole('textbox', { name: 'Buscar emoji…' }).fill('cohete');
    await picker.locator('.hnt-ipick-grid button').first().waitFor();
    assert.equal((await picker.locator('.hnt-ipick-grid button').first().textContent()), '🚀', 'el primer resultado de «cohete» es 🚀');
    assert(await picker.locator('.hnt-ipick-grid button').count() < 20, 'la búsqueda filtra');
    await picker.getByRole('textbox', { name: 'Buscar emoji…' }).fill('');
    await page.waitForFunction(() => document.querySelectorAll('.hnt-ipick-section').length >= 8, null, { timeout: 5000 });
    if (shots) await page.screenshot({ path: path.join(shots, 'notas-icono-emoji.png') });
    await picker.getByRole('textbox', { name: 'Buscar emoji…' }).fill('cohete');
    await picker.getByRole('button', { name: /cohete/i }).first().click();
    await savedIcon(v => v === '🚀', 'icono emoji guardado');
    assert.equal(await tool.locator('.hnt-page-icon .hnt-glyph').textContent(), '🚀');

    await tool.getByRole('button', { name: 'Cambiar icono' }).click();
    await picker.getByRole('tab', { name: 'Iconos' }).click();
    await picker.locator('.hnt-ipick-grid.is-icons button svg').first().waitFor({ timeout: 15000 });
    assert(await picker.locator('.hnt-ipick-grid.is-icons button').count() >= 200, 'el set de iconos se pinta por tandas');
    await picker.getByRole('button', { name: /^Color:/ }).click();
    await picker.getByRole('radio', { name: 'Azul' }).click();
    await picker.getByRole('textbox', { name: /Buscar icono/ }).fill('casa');
    if (shots) await page.screenshot({ path: path.join(shots, 'notas-icono-lucide.png') });
    await picker.getByRole('button', { name: 'house', exact: true }).click();
    await savedIcon(v => v === 'icon:house:blue', 'icono de Lucide guardado');
    assert.equal(await tool.locator('.hnt-page-icon .hnt-glyph-icon.hnt-ic-blue svg').count(), 1, 'el icono se pinta como svg azul');
    await tool.locator('.hnt-side-row .hnt-glyph-icon.hnt-ic-blue svg').first().waitFor({ timeout: 10000 }); // la barra lateral también

    await tool.getByRole('button', { name: 'Cambiar icono' }).click();
    await picker.getByRole('tab', { name: 'Subir' }).click();
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
    await picker.locator('input[type="file"]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
    await savedIcon(v => /^data:image\/(webp|png);base64,/.test(v || ''), 'imagen de icono guardada');
    assert.equal(await tool.locator('.hnt-page-icon img.hnt-glyph-img').count(), 1, 'la imagen subida se pinta');
    await tool.getByRole('button', { name: 'Cambiar icono' }).click();
    await picker.getByRole('button', { name: 'Quitar' }).click();
    await savedIcon(v => !v, 'icono quitado');
    await tool.locator('.hnt-title').hover();
    await tool.getByRole('button', { name: 'Añadir icono' }).click();
    await picker.getByRole('textbox', { name: 'Buscar emoji…' }).fill('cohete');
    await page.keyboard.press('Enter');
    await savedIcon(v => v === '🚀', 'Intro elige el primer emoji');

    // Herramientas de Notion: tabla, título desplegable, tabla de contenido, archivo y audio, por el menú «/».
    const slash = async (q, label) => {
      await tool.locator('.hnt-editor-end').click();
      await page.keyboard.type('/' + q);
      await tool.locator('.hnt-slash [role="option"]').first().waitFor();
      assert.match(await tool.locator('.hnt-slash [role="option"]').first().textContent(), label);
      await page.keyboard.press('Enter');
    };
    await slash('tabla', /^Tabla/);
    await tool.locator('.hnt-dtable [data-cell="0:0"]').click();
    await page.keyboard.type('Nombre');
    await page.keyboard.press('Tab');
    await page.keyboard.type('Valor');
    await page.keyboard.press('Enter'); // baja a la fila de abajo
    await page.keyboard.type('Tipado');
    await slash('título desplegable 2', /Título desplegable 2/);
    await page.keyboard.type('Sección');
    await slash('tabla de contenido', /Tabla de contenido/);
    await tool.locator('.hnt-toc button', { hasText: 'Sección' }).waitFor();
    await slash('archivo', /Archivo/);
    await tool.locator('.hnt-media-empty input[type="file"]').setInputFiles({ name: 'informe.txt', mimeType: 'text/plain', buffer: Buffer.from('hola notas') });
    await tool.locator('.hnt-file', { hasText: 'informe.txt' }).waitFor();
    await slash('audio', /Audio/);
    await tool.locator('.hnt-media-empty input[type="file"]').setInputFiles({ name: 'voz.wav', mimeType: 'audio/wav', buffer: tinyWav() });
    await tool.locator('.hnt-audio audio[src^="blob:"]').waitFor();
    await page.waitForFunction(() => /^Guardado/.test(document.querySelector('#d5NotesTool .hnt-save')?.textContent || ''), null, { timeout: 15000 });
    const full = (await (await fetch(base + '/api/notes/page?id=' + encodeURIComponent(sum.id), { headers: alice })).json()).page;
    const byType = t => full.blocks.find(x => x.type === t);
    assert.deepEqual(byType('table')?.rows, [['Nombre', 'Valor', ''], ['', 'Tipado', ''], ['', '', '']], 'celdas de la tabla: ' + JSON.stringify(byType('table')));
    assert.equal(byType('table').header, true);
    assert.deepEqual(byType('th2')?.rich, [{ t: 'Sección' }]);
    assert(byType('toc'), 'bloque de tabla de contenido');
    assert.equal(byType('file')?.url, 'data:text/plain;base64,' + Buffer.from('hola notas').toString('base64'));
    assert.equal(byType('file').title, 'informe.txt');
    assert.equal(byType('audio')?.url, 'data:audio/wav;base64,' + tinyWav().toString('base64'));
    await checkButtons(page, 'página con bloques nuevos');
    if (shots) await page.screenshot({ path: path.join(shots, 'notas-bloques.png'), fullPage: true });

    // Opciones de página: tipo de letra serif y bloqueo (el editor pasa a solo lectura), y duplicar.
    const more = async () => { await tool.getByRole('button', { name: 'Más opciones' }).click(); await tool.locator('.hnt-fonts').waitFor(); };
    await more();
    await checkButtons(page, 'menú Más opciones');
    await tool.getByRole('radio', { name: 'Serif' }).click();
    await tool.getByRole('menuitemcheckbox', { name: 'Bloquear página' }).click();
    await tool.locator('.hnt-locked').waitFor();
    assert.equal(await tool.locator('.hnt-editable').first().getAttribute('contenteditable'), 'false', 'página bloqueada: sin edición');
    assert.equal(await tool.locator('article.hnt-page').evaluate(el => el.classList.contains('is-font-serif')), true);
    await page.waitForFunction(() => /^Guardado/.test(document.querySelector('#d5NotesTool .hnt-save')?.textContent || ''), null, { timeout: 15000 });
    const opts2 = (await (await fetch(base + '/api/notes/page?id=' + encodeURIComponent(sum.id), { headers: alice })).json()).page;
    assert.equal(opts2.font, 'serif');
    assert.equal(opts2.locked, true);
    await tool.locator('.hnt-locked').getByRole('button', { name: 'Desbloquear' }).click();
    await tool.locator('.hnt-locked').waitFor({ state: 'detached' });
    await more();
    await tool.getByRole('menuitem', { name: 'Duplicar página' }).click();
    await page.waitForFunction(() => document.querySelector('#d5NotesTool .hnt-title')?.value === 'Diario (copia)', null, { timeout: 15000 });
    assert.equal(await tool.locator('.hnt-dtable').count(), 1, 'la copia trae la tabla');
    assert.deepEqual(errors, [], 'sin errores en la página');
    await ctx.close();

    // Oscuro y móvil: abre, se ve la galería y no hay desborde horizontal.
    for (const [name, viewport, scheme, mobile] of [['oscuro', { width: 1280, height: 800 }, 'dark', false], ['movil', { width: 390, height: 844 }, 'light', true]]) {
      const v = await open(viewport, scheme, mobile);
      await v.tool.locator('.hnt-card', { hasText: 'Diario' }).first().waitFor({ timeout: 15000 }).catch(async e => {
        if (shots) await v.page.screenshot({ path: path.join(shots, `fallo-${name}.png`) });
        throw e;
      });
      const overflow = await v.page.evaluate(() => { const r = document.querySelector('#d5NotesTool'); return r.scrollWidth - r.clientWidth; });
      assert(overflow <= 1, `${name}: sin desborde horizontal (${overflow}px)`);
      await checkButtons(v.page, name);
      if (shots) await v.page.screenshot({ path: path.join(shots, `notas-${name}.png`) });
      // el selector de iconos también cabe y se lee en oscuro y en móvil
      await v.tool.locator('.hnt-card', { hasText: 'Diario' }).first().click();
      await v.tool.getByRole('button', { name: 'Cambiar icono' }).click();
      await v.page.locator('.hnt-ipick-grid button').first().waitFor({ timeout: 15000 });
      const box = await v.page.locator('.hnt-pop--ipick').boundingBox();
      assert(box.x >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1, `${name}: el selector cabe en pantalla ${JSON.stringify(box)}`);
      await checkButtons(v.page, `${name} · selector de iconos`);
      if (shots) await v.page.screenshot({ path: path.join(shots, `notas-icono-${name}.png`) });
      assert.deepEqual(v.errors, [], `${name}: sin errores en la página`);
      await v.ctx.close();
    }
  } finally { await browser.close(); }
}

(async () => {
  const caddy = process.env.CADDY_BIN || which('caddy');
  assert(caddy && fs.existsSync(caddy), 'falta Caddy: instala caddy o pasa CADDY_BIN (la prueba no simula el proxy)');
  assert(which('go'), 'falta Go para compilar el motor');
  assert(which('cargo'), 'falta cargo para compilar el gateway de Rust');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-e2e-'));
  const procs = [];
  const start = (cmd, args, opts, name) => {
    const p = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
    const log = []; p.stdout.on('data', d => log.push(d)); p.stderr.on('data', d => log.push(d));
    p.logText = () => Buffer.concat(log).toString('utf8').slice(-4000); p.label = name;
    procs.push(p); return p;
  };
  try {
    // 1) Motor y certificados, como en el despliegue.
    const engineBin = path.join(tmp, 'hashcod-notes-engine');
    execFileSync('go', ['build', '-o', engineBin, '.'], { cwd: path.join(root, 'notes-engine'), stdio: 'pipe' });
    const tlsDir = path.join(tmp, 'notes-tls');
    execFileSync('sh', [path.join(root, 'scripts/notes-tls.sh'), tlsDir], { stdio: 'pipe' });
    assert.equal(fs.existsSync(path.join(tlsDir, 'ca.key')), false, 'la clave de la CA se borra: nadie emite otro certificado de cliente');

    const gatewayDir = path.join(root, 'rust-gateway');
    execFileSync('cargo', ['build', '--release', '--quiet'], { cwd: gatewayDir, stdio: 'pipe' });
    const gatewayBin = path.join(gatewayDir, 'target/release/hashcod-gateway');

    const [phpPort, enginePort, caddyPort, gatewayPort] = await Promise.all([freePort(), freePort(), freePort(), freePort()]);
    const pg = (process.env.NOTES_TEST_PG || '').trim();
    const shared = { HASHCOD_NOTES_DIR: path.join(tmp, 'notes'), HASHCOD_STATE_DATABASE_URL: pg || 'off' };
    if (pg) execFileSync('psql', [pg, '-qc', 'DROP TABLE IF EXISTS hc_notes_outbox'], { stdio: 'pipe' });
    const engine = start(engineBin, ['-addr', `127.0.0.1:${enginePort}`, '-tls-cert', path.join(tlsDir, 'server.pem'), '-tls-key', path.join(tlsDir, 'server.key'), '-client-ca', path.join(tlsDir, 'ca.pem')],
      { env: { ...process.env, ...shared } }, 'motor');

    // 2) PHP como en producción (php -S en loopback, detrás de Caddy).
    // Secretos de la plataforma, en variables de entorno como en Railway: PHP sella la cookie y Rust la abre con el mismo secreto.
    const secrets = { L8_AUTH_PEPPER: 'p'.repeat(40), L8_ACCESS_GATE_COOKIE_SECRET: crypto.randomBytes(24).toString('hex'), L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex') };
    const env = { ...process.env, ...shared, ...secrets, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
      RENDER: 'true', APP_ENV: 'test', HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1' };
    const php = start('php', ['-S', `127.0.0.1:${phpPort}`, 'router.php'], { cwd: root, env }, 'php');

    // 2b) El gateway de Rust delante de PHP, como en docker-entrypoint.sh: puerta de Notas y aviso de Send → Notas por TLS mutuo.
    const gateway = start(gatewayBin, [], { env: { ...env, HASHCOD_APP_DIR: root, HASHCOD_GATEWAY_LISTEN: `127.0.0.1:${gatewayPort}`, HASHCOD_GATEWAY_UPSTREAM: `127.0.0.1:${phpPort}`,
      HASHCOD_NOTES_ENGINE: `127.0.0.1:${enginePort}`, HASHCOD_NOTES_TLS_DIR: tlsDir } }, 'gateway');

    // 3) Caddy por https con los bloques reales de Notas; el resto va al gateway (y de ahí a PHP).
    const caddyfile = path.join(tmp, 'Caddyfile');
    fs.writeFileSync(caddyfile, `{\n\tadmin off\n\tauto_https off\n\tskip_install_trust\n}\nhttps://127.0.0.1:${caddyPort} {\n\ttls ${path.join(process.env.HASHCOD_TEST_TLS_DIR, 'cert.pem')} ${path.join(process.env.HASHCOD_TEST_TLS_DIR, 'key.pem')}\n${notesBlock(gatewayPort, enginePort)}\n\thandle {\n\t\treverse_proxy 127.0.0.1:${gatewayPort}\n\t}\n}\n`);
    start(caddy, ['run', '--config', caddyfile, '--adapter', 'caddyfile'], { env: { ...process.env, HASHCOD_NOTES_TLS_DIR: tlsDir, XDG_DATA_HOME: tmp, XDG_CONFIG_HOME: tmp } }, 'caddy');

    const base = `https://127.0.0.1:${caddyPort}`, host = `127.0.0.1:${caddyPort}`;
    await until(async () => (await fetch(base + '/robots.txt')).status > 0, 20000, 'Caddy, gateway y PHP');
    const clientCert = { cert: fs.readFileSync(path.join(tlsDir, 'caddy.pem')), key: fs.readFileSync(path.join(tlsDir, 'caddy.key')) };
    const direct = (opts = {}) => new Promise((resolve, reject) => {
      const req = https.request({ host: '127.0.0.1', port: enginePort, path: '/api/notes/healthz', servername: 'hashcod-notes.internal', ca: fs.readFileSync(path.join(tlsDir, 'ca.pem')), ...opts }, res => {
        let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject); req.end();
    });
    await until(async () => (await direct(clientCert)).status === 200, 30000, 'motor de Notas');

    // 4) Al motor solo se llega con el certificado de cliente de Caddy, y nunca por http.
    await assert.rejects(direct(), /certificate|handshake|socket hang up|ECONNRESET|alert/i, 'sin certificado de cliente no hay conexión');
    const plain = await new Promise(resolve => {
      const req = http.request({ host: '127.0.0.1', port: enginePort, path: '/api/notes/healthz' }, res => { res.resume(); resolve(res.statusCode); });
      req.on('error', () => resolve(0)); req.end();
    });
    assert.notEqual(plain, 200, 'el motor no contesta por http');

    // 5) Sin sesión: 401, aunque el navegador mande cabeceras X-Notes-* inventadas.
    const xhr = { 'X-Requested-With': 'XMLHttpRequest', Origin: base };
    const forgedKey = Buffer.alloc(32, 7).toString('base64');
    let r = await fetch(base + '/api/notes/workspace', { headers: { ...xhr, 'X-Notes-Acct': 'a'.repeat(32), 'X-Notes-Key': forgedKey } });
    assert.equal(r.status, 401, 'sin sesión no se entra con cabeceras falsas');
    assert.match((await r.json()).error, /Inicia sesión/);
    // La ruta con la que el gateway guarda códigos no existe desde fuera (y el motor además exige el certificado del gateway).
    r = await fetch(base + '/api/notes/internal/code', { method: 'POST', headers: { ...xhr, 'Content-Type': 'application/json' }, body: '{"code":"K7Q-4MP"}' });
    assert.equal(r.status, 404, 'la ruta interna no se expone');

    // 6) Con sesión de cuenta (cookie sellada como la emite la plataforma).
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
    const now = Math.floor(Date.now() / 1000);
    const cookieFor = uid => [
      `hashcod_auth_v1=${seal({ kind: 'auth-v1', host, uid, email: 'HC4K-NOTES-E2E', exp: now + 3600, ca: 0, ep: 0 })}`,
      `hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now })}`,
      // periodo de la plataforma con Premium+, como lo sella platform-period-api.php (Hashcod Send lo exige)
      `hashcod_platform_period_v1=${seal({ kind: 'platform-period-v1', host, token: 'notes-e2e-' + uid, state: 'active', days: 10, expiresAt: now + 86400, proExpiresAt: now + 864000, trialEndsAt: 0 })}`,
    ].join('; ');
    const aliceUid = crypto.randomUUID();
    const alice = { ...xhr, Cookie: cookieFor(aliceUid) }, bob = { ...xhr, Cookie: cookieFor(crypto.randomUUID()) };
    r = await fetch(base + '/api/notes/workspace', { headers: alice });
    const ws0 = await r.json();
    assert.equal(r.status, 200, 'con sesión entra: ' + JSON.stringify(ws0));
    assert.deepEqual(ws0.pages.filter(p => p.kind !== 'codes'), [], 'cuenta nueva sin páginas');
    assert.equal(r.headers.get('cache-control'), 'no-store, private');

    // Página con texto tipado: lo que parece HTML se queda como texto; un enlace javascript: se descarta.
    const page = { id: 'p-e2e-1', kind: 'page', title: 'Plan <b>Q1</b>', blocks: [
      { id: 'b1', type: 'text', rich: [{ t: '<img src=x onerror=alert(1)> ' }, { t: 'fuerte', b: true }, { t: ' web', href: 'https://hashcod.com' }, { t: ' mal', href: 'javascript:alert(1)' }] },
      { id: 'b2', type: 'code', text: 'const a = "<script>";', lang: 'javascript' },
    ] };
    r = await fetch(base + '/api/notes/page', { method: 'PUT', headers: { ...alice, 'Content-Type': 'application/json', 'X-Notes-Acct': 'b'.repeat(32), 'X-Notes-Key': forgedKey }, body: JSON.stringify({ page }) });
    assert.equal(r.status, 200, 'guardar: ' + (await r.clone().text()));
    r = await fetch(base + '/api/notes/page?id=p-e2e-1', { headers: alice });
    const saved = (await r.json()).page;
    assert.equal(saved.title, 'Plan <b>Q1</b>', 'el título es texto plano');
    assert.deepEqual(saved.blocks[0].rich, [{ t: '<img src=x onerror=alert(1)> ' }, { t: 'fuerte', b: true }, { t: ' web', href: 'https://hashcod.com' }, { t: ' mal' }]);
    assert.equal(saved.blocks[0].text, undefined, 'un bloque de texto no guarda «text»');
    assert.equal(saved.blocks[1].text, 'const a = "<script>";');
    // Las cabeceras falsas no desviaron la escritura: la página está en la cuenta de la sesión y no en otra.
    assert.equal((await fetch(base + '/api/notes/page?id=p-e2e-1', { headers: bob })).status, 404, 'otra cuenta no ve la página');

    // 7) Hashcod Send real: crear, subir un trozo y cerrar con la sesión de Alice → el código aparece en Notas › Códigos.
    const sendPost = body => fetch(base + '/api/hashcod-send', { method: 'POST', headers: { ...alice, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const bytes = Buffer.from('Hola desde Notas e2e\n');
    r = await sendPost({ action: 'create', note: '', device: 'e2e', files: [{ name: 'hola.txt', size: bytes.length, type: 'text/plain', path: '' }] });
    const created = await r.json();
    assert.equal(r.status, 200, 'Send create: ' + JSON.stringify(created));
    const form = new FormData();
    for (const [k, v] of Object.entries({ action: 'chunk', code: created.code, ownerToken: created.ownerToken, index: '0', offset: '0' })) form.append(k, v);
    form.append('chunk', new Blob([bytes]), 'chunk');
    r = await fetch(base + '/api/hashcod-send', { method: 'POST', headers: { ...alice }, body: form });
    assert.equal(r.status, 200, 'Send chunk: ' + (await r.clone().text()));
    r = await sendPost({ action: 'finish', code: created.code, ownerToken: created.ownerToken });
    const finished = await r.json();
    assert.equal(r.status, 200, 'Send finish: ' + JSON.stringify(finished));
    assert.equal(finished.savedToNotes, true, 'con sesión, el gateway guarda el código en Notas: ' + JSON.stringify(finished));
    assert.equal(finished.package.code.replace(/[^A-Z0-9]/gi, ''), String(created.code).replace(/[^A-Z0-9]/gi, ''), 'la respuesta de PHP llega intacta');
    r = await fetch(base + '/api/notes/page?id=codes', { headers: alice });
    const codes = (await r.json()).page.codes;
    assert.equal(codes.length, 1);
    assert.equal(codes[0].code.replace(/[^A-Z0-9]/gi, ''), String(created.code).replace(/[^A-Z0-9]/gi, ''), 'el mismo código del paquete');
    assert.deepEqual(codes[0].names, ['hola.txt']);
    assert.equal((await (await fetch(base + '/api/notes/workspace', { headers: alice })).json()).newCodes, 0, 'ya aplicado al subir: no se aplica dos veces');
    assert.equal((await (await fetch(base + '/api/notes/page?id=codes', { headers: bob })).json()).page, undefined, 'Bob no ve los códigos de Alice');

    // Sin sesión, Send sigue funcionando y dice la verdad: no guardó nada en Notas.
    // Mismas cookies de plataforma pero sin la de cuenta (hashcod_auth_v1).
    const anonHeaders = { ...xhr, Cookie: cookieFor('anon').split('; ').filter(c => !c.startsWith('hashcod_auth_v1=')).join('; ') };
    const anon = body => fetch(base + '/api/hashcod-send', { method: 'POST', headers: { ...anonHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const c2 = await (await anon({ action: 'create', note: '', device: 'e2e', files: [{ name: 'a.txt', size: 1, type: 'text/plain', path: '' }] })).json();
    assert.equal(c2.ok, true, 'Send create sin sesión: ' + JSON.stringify(c2));
    const f2 = new FormData();
    for (const [k, v] of Object.entries({ action: 'chunk', code: c2.code, ownerToken: c2.ownerToken, index: '0', offset: '0' })) f2.append(k, v);
    f2.append('chunk', new Blob([Buffer.from('x')]), 'chunk');
    assert.equal((await fetch(base + '/api/hashcod-send', { method: 'POST', headers: anonHeaders, body: f2 })).status, 200);
    const fin2 = await (await anon({ action: 'finish', code: c2.code, ownerToken: c2.ownerToken })).json();
    assert.equal(fin2.ok, true, 'Send finish sin sesión: ' + JSON.stringify(fin2)); assert.equal(fin2.savedToNotes, false, 'sin sesión no se guarda en Notas');
    assert.equal(fin2.notesReason, 'signin');

    // Hashcod Send guarda en data_storage/hashcod-send: se borran los dos paquetes de prueba.
    for (const c of [created, c2]) assert.equal((await sendPost({ action: 'delete', code: c.code, ownerToken: c.ownerToken })).status, 200);
    // 8) La interfaz real en Chromium, contra esta misma pila (NOTES_E2E_UI=0 la salta; NOTES_SHOTS=<carpeta> guarda capturas).
    const ui = process.env.NOTES_E2E_UI !== '0';
    if (ui) await uiPhase({ base, cookies: cookieFor(aliceUid), alice });

    // 9) Motor caído: Send sigue entregando el código y dice la verdad («unavailable», no «inicia sesión»).
    engine.kill('SIGTERM');
    await new Promise(res => engine.once('exit', res));
    const c3 = await (await sendPost({ action: 'create', note: '', device: 'e2e', files: [{ name: 'b.txt', size: 1, type: 'text/plain', path: '' }] })).json();
    const f3 = new FormData();
    for (const [k, v] of Object.entries({ action: 'chunk', code: c3.code, ownerToken: c3.ownerToken, index: '0', offset: '0' })) f3.append(k, v);
    f3.append('chunk', new Blob([Buffer.from('y')]), 'chunk');
    assert.equal((await fetch(base + '/api/hashcod-send', { method: 'POST', headers: { ...alice }, body: f3 })).status, 200);
    const fin3 = await (await sendPost({ action: 'finish', code: c3.code, ownerToken: c3.ownerToken })).json();
    assert.equal(fin3.ok, true, 'Send termina aunque Notas no esté: ' + JSON.stringify(fin3));
    assert.equal(fin3.savedToNotes, false);
    assert.equal(fin3.notesReason, 'unavailable');
    assert.equal((await sendPost({ action: 'delete', code: c3.code, ownerToken: c3.ownerToken })).status, 200);
    console.log(`Notas e2e (${pg ? 'PostgreSQL' : 'carpeta'}): Caddy real con el bloque de producción, puerta en el gateway de Rust, motor por https con TLS mutuo; 401 sin sesión, cabeceras falsas borradas, texto tipado sin HTML, Hashcod Send → Notas › Códigos una vez (y «unavailable» con el motor caído), ruta interna oculta, cuentas aisladas, motor inaccesible sin certificado o por http${ui ? '; interfaz en Chromium (botón Notas, galería, editor tipado, menú «/», guardado; claro, oscuro y móvil)' : ''}.`);
    if (gateway.exitCode !== null || php.exitCode !== null) throw new Error('un proceso terminó antes de tiempo');
  } catch (e) {
    console.error(e);
    for (const p of procs) console.error(`--- ${p.label}\n${p.logText()}`);
    process.exitCode = 1;
  } finally {
    for (const p of procs) p.kill('SIGTERM');
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})();
