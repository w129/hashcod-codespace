// Menú «Inicio» → Centro de información (first-screen-branched-menu-build/InfoCenter.tsx) en la página de inicio real
// (mldsaGateHtml) con APIs simuladas: las opciones antiguas (FAQ, Card, Workspace, Text Card, Documents) ya no están; cada
// sección muestra datos reales de la sesión y sus acciones funcionan. Escritorio y móvil, teclado y movimiento reducido.
//   node tests/e2e/test_info_center_browser.js        (INFO_CENTER_SHOTS=<carpeta> guarda capturas)
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const html = execFileSync(process.env.PHP_BIN || 'php', ['-r', "putenv('L8_CODE_ACCESS_REQUIRED=0'); require 'mldsa-access.php'; echo mldsaGateHtml('/', true);"], { cwd: root }).toString()
  .replace('data-hashcod-policy-version=', 'data-hashcod-policy-consent="1" data-hashcod-policy-version=');   // términos ya aceptados, como una cuenta real
const types = { '.css': 'text/css', '.js': 'application/javascript', '.mjs': 'application/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const now = () => Math.floor(Date.now() / 1000);
const proUntil = now() + 30 * 86400;
const files = [
  { id: 'a', name: 'Informe anual.pdf', type: 'application/pdf', size: 2 * 1024 * 1024, uploadedAt: '2026-11-25T10:00:00Z' },
  { id: 'b', name: 'datos.csv', type: 'text/csv', size: 512 * 1024, uploadedAt: '2026-11-26T09:00:00Z' },
];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const json = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (u.pathname === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(html); }
  if (u.pathname === '/api/platform-period') return json({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: proUntil, trial: { active: false }, guest: { active: false } }, days: 10, expiresAt: now() + 864000, serverNow: now(), addons: ['jupyter-mfa'] });
  if (u.pathname === '/api/platform-auth') return json({ ok: true, required: true, signedIn: true, userId: '12345678-1234-4234-8234-123456789abc', email: 'persona@example.com', guest: { active: false, expiresAt: 0 } });
  if (u.pathname === '/api/platform-raas') return json({ ok: true, month: '2026-11', rate: 0.05, totalUsd: 0.15, items: [{ key: 'notebook', label: 'Cuaderno de IA', count: 3 }] });
  if (u.pathname === '/api/hashcod-file-vault' || u.pathname === '/api/hashcod-shared-files') return json({ ok: true, files });
  if (u.pathname === '/api/policy-consent') return json({ ok: true, accepted: true });
  if (u.pathname === '/api/minired/status') return setTimeout(() => json({ ok: true, active: false }), 40);
  if (u.pathname === '/api/inbox') return json({ ok: false, error: 'Inicia sesión' }, 401);
  if (u.pathname.startsWith('/api/')) return json({ ok: false }, 503);
  const f = path.join(root, decodeURIComponent(u.pathname));
  if (!f.startsWith(root + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404); return res.end(); }
  res.setHeader('Content-Type', types[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`, shots = process.env.INFO_CENTER_SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } }), errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(base);
    const menu = page.locator('#d5FirstBranchedMenuMount');
    await menu.getByRole('button', { name: 'Mi cuenta', exact: true }).waitFor({ timeout: 20000 });

    // 1) El menú Inicio: las 9 secciones nuevas, nada de lo anterior.
    const labels = await menu.locator('.hcs-item[data-nav] .hcs-item__label').allTextContents();
    for (const label of ['Inicio rápido', 'Mi cuenta', 'Estado', 'Herramientas', 'Archivos', 'Comandos', 'Atajos', 'Seguridad', 'Ayuda']) assert(labels.some(text => text.trim() === label), `falta «${label}» en el menú`);
    for (const old of ['FAQ', 'Card', 'Workspace', 'Text Card', 'Configuración']) assert(!labels.some(text => text.trim() === old), `«${old}» sigue en el menú`);

    // 2) Mi cuenta: plan real, correo enmascarado, complementos y consumo RaaS.
    await menu.getByRole('button', { name: 'Mi cuenta', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Tu cuenta y tu plan' }); await dialog.waitFor();
    assert.equal(new URL(page.url()).hash, '#info-account');
    await dialog.getByText('Premium+', { exact: true }).waitFor();
    await dialog.getByText('p••••••@example.com', { exact: true }).waitFor();
    assert(!(await dialog.innerText()).includes('persona@example.com'), 'el correo completo no se muestra');
    await dialog.getByText('jupyter-mfa', { exact: true }).waitFor();
    await dialog.getByText('US$0.15', { exact: true }).waitFor();
    assert.match(await dialog.innerText(), /quedan (29|30) días/);
    if (shots) await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, 'cuenta.png') });

    // 3) Estado: cada servicio comprobado desde el navegador (StatusIndicator de jalco-ui).
    await dialog.getByRole('button', { name: 'Estado' }).click();
    const status = page.getByRole('dialog', { name: 'Estado de la plataforma' });
    await status.locator('.ic-status-list [data-status]:not([data-status="unknown"])').nth(4).waitFor();
    assert.equal(await status.locator('.ic-status-list li').count(), 5);
    assert.equal(await status.locator('.ic-status-list li', { hasText: 'Plataforma' }).locator('[data-status]').getAttribute('data-status'), 'operational');
    assert.equal(await status.locator('.ic-status-list li', { hasText: 'Buzón' }).locator('[data-status]').getAttribute('data-status'), 'maintenance');
    await status.getByText('Inicia sesión', { exact: true }).waitFor();
    await status.getByRole('button', { name: 'Comprobar de nuevo' }).click();
    await status.locator('.ic-status-head [data-status="operational"], .ic-status-head [data-status="partial-outage"], .ic-status-head [data-status="degraded"]').waitFor();
    if (shots) await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, 'estado.png') });

    // 4) Archivos: el resumen real de Files.
    await status.getByRole('button', { name: 'Archivos' }).click();
    const filesDialog = page.getByRole('dialog', { name: 'Tus archivos' });
    await filesDialog.locator('.ic-stat strong', { hasText: /^2$/ }).waitFor();
    await filesDialog.getByText('2,5 MB', { exact: true }).waitFor();
    await filesDialog.getByText('datos.csv', { exact: true }).waitFor();

    // 5) Comandos (el catálogo de Hashcod Command), Atajos (Kbd), Seguridad y Ayuda.
    await filesDialog.getByRole('button', { name: 'Comandos' }).click();
    const commands = page.getByRole('dialog', { name: 'Hashcod Command' });
    assert.equal(await commands.locator('.ic-commands > li').count(), 10);
    await commands.getByText('hashcod ver "archivo"', { exact: true }).waitFor();
    await commands.getByRole('button', { name: 'Atajos' }).click();
    const keys = page.getByRole('dialog', { name: 'Atajos de teclado' });
    assert(await keys.locator('kbd.jui-kbd').count() >= 10);
    if (shots) await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, 'atajos.png') });
    await keys.getByRole('button', { name: 'Seguridad' }).click();
    assert.equal(await page.getByRole('dialog', { name: 'Seguridad y privacidad' }).locator('.ic-checks li').count(), 6);
    await page.getByRole('dialog').getByRole('button', { name: 'Ayuda' }).click();
    const help = page.getByRole('dialog', { name: 'Preguntas frecuentes y contacto' });
    await help.getByText('¿Cómo leo un archivo sin descargarlo?').click();
    await help.getByText(/Pulsa «Ver en la consola»/).waitFor();

    // 6) Inicio rápido (Stepper): los pasos hechos según los datos reales.
    await help.getByRole('button', { name: 'Inicio rápido' }).click();
    const start = page.getByRole('dialog', { name: 'Empieza en 5 pasos' });
    assert.deepEqual(await start.locator('[data-slot="stepper-item"]').evaluateAll(nodes => nodes.map(n => n.dataset.status)), ['completed', 'completed', 'completed', 'default', 'default']);
    if (shots) await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, 'inicio-rapido.png') });

    // 7) Herramientas: búsqueda y una acción real (abre Hashcod Command por su evento y cierra el centro).
    await start.getByRole('button', { name: 'Herramientas' }).click();
    const tools = page.getByRole('dialog', { name: 'Todas las herramientas' });
    assert.equal(await tools.locator('.ic-tools--grid .ic-tool').count(), 21);
    if (shots) await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, 'herramientas.png') });
    await tools.getByRole('searchbox', { name: 'Buscar una herramienta' }).fill('anatomy');   // Sherlock se retiró en «Quitar herramientas y código que ya no se usan»
    assert.equal(await tools.locator('.ic-tool').count(), 1);
    await tools.getByRole('searchbox', { name: 'Buscar una herramienta' }).fill('notas');
    assert.equal(await tools.getByRole('button', { name: 'Abrir Notas' }).count(), 1, 'Notas está en la pantalla principal');
    await tools.getByRole('searchbox', { name: 'Buscar una herramienta' }).fill('hashcod command');
    await tools.getByRole('button', { name: 'Abrir Hashcod Command' }).click();
    await page.getByRole('dialog', { name: 'Todas las herramientas' }).waitFor({ state: 'detached' });
    await page.getByRole('combobox', { name: 'Escribe un comando de Hashcod' }).waitFor();
    await page.keyboard.press('Escape');

    // 8) Teclado: Esc cierra y quita el enlace; un enlace directo abre su sección.
    await menu.locator('[data-fold="center"] .hcs-fold__toggle').click();   // Ayuda está en el desplegable «Centro»
    await menu.locator('#hcs-panel-inicio [data-nav="info-help"]').click();
    await page.getByRole('dialog', { name: 'Preguntas frecuentes y contacto' }).waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', { name: 'Preguntas frecuentes y contacto' }).waitFor({ state: 'detached' });
    assert.equal(new URL(page.url()).hash, '');
    await page.goto(base + '#info-status'); await page.reload();
    await page.getByRole('dialog', { name: 'Estado de la plataforma' }).waitFor({ timeout: 20000 });

    // 9) Móvil: pantalla completa, sin desbordes; movimiento reducido sin animaciones del diálogo.
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.locator('.ic-shell').evaluate(el => el.getBoundingClientRect().width <= innerWidth && el.scrollWidth <= el.clientWidth + 1));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.equal(await page.locator('.ic-shell').evaluate(el => getComputedStyle(el).animationName), 'none');
    if (shots) await page.waitForTimeout(500), await page.screenshot({ path: path.join(shots, 'movil.png') });
    assert.deepEqual(errors, []);
    console.log('Centro de información: menú Inicio con 9 secciones nuevas (sin FAQ/Card/Workspace/Text Card/Documents), cuenta real con correo enmascarado, estado de 5 servicios, archivos, comandos, atajos, seguridad, ayuda, inicio rápido, herramientas con búsqueda y acción, teclado, enlace directo, móvil y movimiento reducido.');
  } finally { await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
