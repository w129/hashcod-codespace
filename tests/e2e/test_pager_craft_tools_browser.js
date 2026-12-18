'use strict';
// Paginador de herramientas (decisión del dueño, 2026-12-02), real de punta a punta: router.php por HTTPS (php-cgi, con su CSP), el
// servicio de cuentas local (lib/pro-accounts.js: Pro lo decide el servidor) y Chromium.
//  1) PdfCraft (página 1): la app original (WebAssembly) se sirve en /apps/pdfcraft/ a cualquier período activo; abre un PDF real y lo que
//     guarda se descarga al equipo (nada va al servidor).
//  2) Hashcod Craft (página 2): una cuenta Hashcod Pro lo abre sin asignación aparte; una cuenta sin Pro recibe «viene con Hashcod Pro».
//   node tests/e2e/test_pager_craft_tools_browser.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const { chromium } = require('playwright');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const { proAccountService } = require('./lib/pro-accounts');
const root = path.resolve(__dirname, '../..');
const tls = trustedTls();
const shots = process.env.PAGER_SHOTS;
// Un PDF real de una página («Hola desde Hashcod»), con su tabla xref exacta.
function samplePdf() {
  const text = 'BT /F1 28 Tf 72 700 Td (Hola desde Hashcod) Tj ET';
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n'; const offsets = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(out + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}
const PRO = '11111111-2222-4333-8444-555555555555', FREE = '77777777-2222-4333-8444-555555555555';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pager-craft-'));
  const servers = [];
  let browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true',
      L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '' };
    const pro = await proAccountService({ tls, uids: [PRO] });
    servers.push(pro.server); Object.assign(env, pro.env);
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    // La cuenta sin Pro está en su mes de prueba (ve las herramientas y el paginador), que no incluye Hashcod Craft.
    const cookies = (uid, email, isPro) => ({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: isPro ? { tier: 'pro', expiresAt: exp + 800000 } : null, days: 10, expiresAt: exp, proExpiresAt: isPro ? exp : 0, token: 't', ...(isPro ? {} : { trialEndsAt: exp }) }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email, exp, ca: 0, ep: 0 }),
    });
    const header = c => Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ');
    const PRO_C = cookies(PRO, 'pro@example.com', true), FREE_C = cookies(FREE, 'libre@example.com', false);
    const get = (p, c) => fetch(base + p, { headers: c ? { Cookie: header(c) } : {} });

    // 1) El servidor: quién puede qué.
    let r = await get('/apps/pdfcraft/');
    assert.equal(r.status, 403, 'PdfCraft necesita haber entrado a la plataforma'); assert.match((await r.json()).code, /^(policy_consent|platform_period)_required$/);
    for (const [who, c] of [['Pro', PRO_C], ['sin Pro', FREE_C]]) {
      r = await get('/apps/pdfcraft/', c);
      assert.equal(r.status, 200, 'PdfCraft abre con cualquier período activo: ' + who);
      assert.match(r.headers.get('content-security-policy'), /script-src 'self' 'wasm-unsafe-eval'/);
      assert.match(await r.text(), /<canvas id="pdfcraft">/);
    }
    r = await get('/apps/pdfcraft/pdfcraft-web_bg.wasm', FREE_C);
    assert.equal(r.status, 200); assert.equal(r.headers.get('content-type'), 'application/wasm');
    assert.ok((await r.arrayBuffer()).byteLength > 20e6, 'el motor completo (fetch lo descomprime)');
    r = await get('/apps/pdfcraft/models/text-detection.onnx', FREE_C); assert.equal(r.status, 200, 'modelos de OCR');
    r = await get('/apps/pdfcraft/../../config.php', FREE_C); assert.notEqual(r.status, 200, 'nada fuera de la carpeta de PdfCraft');
    r = await get('/apps/wordcraft/', PRO_C);
    assert.equal(r.status, 200, 'Hashcod Craft abre con Hashcod Pro, sin asignación aparte');
    r = await get('/apps/wordcraft/', FREE_C);
    assert.equal(r.status, 403, 'sin Pro (ni asignación) sigue cerrado'); assert.equal((await r.json()).code, 'addon_required');
    const addonsOf = async c => (await (await get('/', c)).text()).match(/data-hashcod-addons="([^"]*)"/)?.[1];
    assert.equal(await addonsOf(PRO_C), 'jupyter,craft', 'la página de una cuenta Pro trae Hashcod Craft (y Jupyter MFA, abierto a todas)');
    assert.equal(await addonsOf(FREE_C), 'jupyter', 'la de una cuenta sin Pro, solo Jupyter MFA');

    // 2) PdfCraft en Chromium, desde la página 1 del paginador.
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const open = async c => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, acceptDownloads: true, deviceScaleFactor: shots ? 2 : 1 });
      await ctx.addCookies(Object.entries(c).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
      const page = await ctx.newPage(), errors = [], csp = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      const pager = page.getByRole('navigation', { name: 'Páginas de herramientas' });
      await pager.waitFor({ timeout: 30000 });
      return { ctx, page, pager, errors, csp };
    };
    const P = await open(PRO_C);
    // Páginas (2026-12-18): 1 CRSM, 2 NinjaTrader 8, 3 Hashcod Craft, 4 PdfCraft.
    await P.pager.getByRole('button', { name: 'Página 4', exact: true }).click();
    await P.page.locator('#d5PdfcraftTrigger').click();
    const pdfFrame = P.page.locator('#d5PdfcraftTool iframe');
    await pdfFrame.waitFor({ timeout: 15000 });
    const frame = P.page.frameLocator('#d5PdfcraftTool iframe');
    await frame.locator('canvas#pdfcraft').waitFor();
    // RaaS real (/api/platform-raas, platform-raas-lib.php): abrir PdfCraft cuesta US$0.30 y queda anotado una sola vez.
    const raas = page => page.evaluate(() => fetch('/api/platform-raas', { credentials: 'same-origin', cache: 'no-store', headers: { 'X-Requested-With': 'XMLHttpRequest' } }).then(r => r.json()));
    const line = async (page, key) => { const d = await raas(page); return (d.items || []).find(i => i.key === key) || null; };
    const charged = async (page, key, count) => { const end = Date.now() + 10000; let l; while (Date.now() < end) { l = await line(page, key); if ((l?.count || 0) >= count) return l; await page.waitForTimeout(200); } return l; };
    assert.deepEqual(await charged(P.page, 'm-pdfcraft', 1), { key: 'm-pdfcraft', label: 'PdfCraft', count: 1, price: 0.3, usd: 0.3 }, 'abrir PdfCraft cobra US$0.30');
    // La app arrancó cuando dibuja su barra (el lienzo deja de estar en blanco).
    const painted = async () => { const png = await P.page.screenshot({ clip: { x: 0, y: 0, width: 400, height: 80 } }); return png.length; };
    const blank = await painted();
    const end = Date.now() + 60000; while (await painted() === blank && Date.now() < end) await P.page.waitForTimeout(500);
    await P.page.waitForTimeout(2000);
    const pdfPath = path.join(tmp, 'hola.pdf'); fs.writeFileSync(pdfPath, samplePdf());
    // Abrir: el atajo de PdfCraft (Ctrl+O) abre su selector de archivos; se le da un PDF real.
    //   (Chromium sin pantalla no le entrega los clics de ratón a este lienzo, ni siquiera abierto solo; el teclado sí.)
    const fr = P.page.frames().find(f => f.url().includes('/apps/pdfcraft/'));
    await frame.locator('canvas#pdfcraft').focus();
    const chooser = P.page.waitForEvent('filechooser', { timeout: 15000 });
    await P.page.keyboard.press('Control+o');
    await (await chooser).setFiles(pdfPath);
    await fr.waitForFunction(() => document.title === 'hola.pdf — PdfCraft', null, { timeout: 30000 });   // el documento quedó abierto
    await P.page.waitForTimeout(3000);
    if (shots) await P.page.screenshot({ path: path.join(shots, 'pdfcraft-abierto.png') });
    // Guardar: lo descarga al equipo.
    const download = P.page.waitForEvent('download', { timeout: 20000 }).catch(e => e);
    await P.page.keyboard.press('Control+s');
    const d = await download;
    assert.ok(d && d.suggestedFilename, 'guardar descarga el documento: ' + d);
    assert.equal(d.suggestedFilename(), 'hola.pdf');
    const saved = fs.readFileSync(await d.path());
    assert.equal(saved.subarray(0, 5).toString(), '%PDF-', 'un PDF de verdad');
    assert.match(saved.toString('latin1'), /Hola desde Hashcod/, 'con el contenido del documento abierto');
    assert.equal(await P.page.locator('.hwm-status').evaluate(n => getComputedStyle(n).display).catch(() => 'none'), 'none', '«Control IA» no tapa la app');
    assert.deepEqual(P.errors, [], 'sin errores en la página'); assert.deepEqual(P.csp, [], 'sin bloqueos de la CSP');
    await P.page.getByRole('button', { name: 'Cerrar PdfCraft' }).click();
    await P.page.locator('#d5PdfcraftTool').waitFor({ state: 'detached' });

    // 3) Hashcod Craft (página 2) con Hashcod Pro: se abre el editor.
    await P.pager.getByRole('button', { name: 'Página 3', exact: true }).click();
    await P.page.locator('#d5CraftPagerTrigger').click();
    await P.page.frameLocator('#d5WordcraftTool iframe').locator('#wordcraft_canvas').waitFor({ timeout: 30000 });
    await P.page.waitForFunction(() => { const fr = document.querySelector('#d5WordcraftTool iframe'); return fr && fr.contentDocument && !fr.contentDocument.getElementById('wordcraft_loading'); }, null, { timeout: 120000 });
    if (shots) await P.page.screenshot({ path: path.join(shots, 'craft-pro.png') });
    await P.page.locator('#d5WordcraftTool .hwc-frame-close').click();
    assert.deepEqual(await charged(P.page, '3-2', 1), { key: '3-2', label: 'Hashcod Craft', count: 1, price: 1.99, usd: 1.99 }, 'usar Hashcod Craft cobra US$1.99');
    assert.equal((await line(P.page, 'm-pdfcraft')).count, 1, 'usar PdfCraft (abrir y guardar un PDF) se cobró una sola vez');
    assert.equal((await raas(P.page)).totalUsd, 2.29, 'total del mes: 0.30 + 1.99');
    // Jupyter MFA (US$0.50 por 3 horas) y el certificado PSOT (US$67) los cobra solo el servidor: el navegador no puede anotarlos.
    for (const button of ['m-jupyter', 'psot-cert']) {
      const r = await P.page.evaluate(b => fetch('/api/platform-raas', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify({ button: b }) }).then(r => r.status), button);
      assert.equal(r, 400, button + ' no se puede anotar desde el navegador');
    }
    assert.equal((await raas(P.page)).totalUsd, 2.29, 'nada cambió');

    // 4) Sin Hashcod Pro (mes de prueba): PdfCraft abre igual; Hashcod Craft explica que viene con Pro.
    const F = await open(FREE_C);
    await F.pager.getByRole('button', { name: 'Página 3', exact: true }).click();
    await F.page.locator('#d5CraftPagerTrigger').click();
    assert.equal(await F.page.locator('#d5WordcraftTool [role="alert"]').textContent({ timeout: 15000 }), 'Hashcod Craft viene con Premium+. Activa Premium+ en tu cuenta para usarlo.');
    assert.equal(await F.page.locator('#d5WordcraftTool iframe').count(), 0);
    if (shots) await F.page.screenshot({ path: path.join(shots, 'craft-sin-pro.png') });
    await F.page.waitForTimeout(1500);
    assert.equal(await line(F.page, '3-2'), null, 'el aviso «viene con Hashcod Pro» no cobra nada');
    await F.page.locator('#d5WordcraftTool .hwc-frame-close').click();
    await F.pager.getByRole('button', { name: 'Página 4', exact: true }).click();
    await F.page.locator('#d5PdfcraftTrigger').click();
    await F.page.locator('#d5PdfcraftTool iframe').waitFor({ timeout: 15000 });
    assert.equal((await charged(F.page, 'm-pdfcraft', 1)).count, 1, 'PdfCraft también se cobra en el mes de prueba');
    assert.equal((await raas(F.page)).totalUsd, 0.3);
    console.log('Paginador: PdfCraft (página 1) abre un PDF real y guardar lo descarga; Hashcod Craft (página 2) abre con Hashcod Pro sin asignación y sin Pro explica que viene con Pro; RaaS real: PdfCraft US$0.30 y Craft US$1.99 al abrirse, el aviso no cobra; servidor, CSP y candados reales.');
  } finally {
    await browser?.close(); for (const s of servers) await s.close?.(); fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
