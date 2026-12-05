'use strict';
// «Exportar como skill (ZIP)» (barra de Markdown del MCSI skill-creation, docs/CODE_EDITOR.md), real de punta a punta: router.php por
// HTTPS (php-cgi, con su CSP) y Chromium. Comprueba:
//   · el botón (icono M↓ + ZIP) está en la barra de Markdown, con su nombre accesible;
//   · descarga <nombre>.zip con <nombre>/SKILL.md: cabecera Agent Skills (name en kebab-case, description, lo demás en metadata)
//     y el texto del documento tal cual, aunque lleve acentos y bloques de código;
//   · sin descripción posible avisa y no descarga nada; ni errores de página ni de CSP, ni peticiones fuera de la plataforma.
//   node tests/e2e/test_code_editor_skill_export_browser.js   (antes: npm run build en first-screen-branched-menu-build)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-skill-'));
  let app, browser;
  try {
    for (const f of ['components/skills-editor.bundle.js', ]) {
      assert.ok(fs.existsSync(path.join(root, f)), `falta ${f}: npm run build en first-screen-branched-menu-build`);
    }
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, acceptDownloads: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-SKILL-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [], external = [];
    page.on('pageerror', e => errors.push(e.message));
    const log = [];
    page.on('console', m => log.push(`${m.type()}: ${m.text()}`));
    page.on('response', r => { if (r.status() >= 400) log.push(`HTTP ${r.status()} ${r.url()}`); });
    page.on('requestfailed', r => log.push(`falló ${r.url()} ${r.failure()?.errorText}`));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    page.on('request', r => { if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/skills-editor', { waitUntil: 'domcontentloaded' });
    const card = page.locator('section.hce');
    await card.waitFor({ timeout: 30000 }); await card.scrollIntoViewIfNeeded();
    await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    const toast = text => page.locator('.hce-toast', { hasText: text }).waitFor({ timeout: 120000 });
    const editor = card.locator('.cm-content');
    const btn = card.locator('.hce-md-btn[data-md="export-skill"]');
    const unzip = async download => {
      const file = path.join(tmp, download.suggestedFilename());
      await download.saveAs(file);
      const out = execFileSync('python3', ['-I', '-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(json.dumps({n: z.read(n).decode("utf-8") for n in z.namelist()}))', file], { encoding: 'utf8' });
      return { name: download.suggestedFilename(), files: JSON.parse(out) };
    };

    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name = card.locator('.hce-name-input'); await name.fill('instalar.md'); await name.press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    await editor.focus();
    const body = '# Instalación\n\n1. Abre la **terminal** y ejecuta `npm install`.\n\n```bash\nnpm run build # sin acentos raros: ñ\n```\n';
    await page.keyboard.insertText('---\nName: Instalación de la Herramienta\ndescription: Instala la herramienta de Hashcod paso a paso. Úsala cuando pidan "instalar".\nicon: rocket\n---\n\n' + body);

    // 1) El botón: en la barra, con su icono vectorial y su nombre.
    assert.equal(await btn.getAttribute('aria-label'), 'Exportar como skill (ZIP)');
    assert.equal(await btn.locator('svg').count(), 1);
    if (shots) await btn.screenshot({ path: path.join(shots, 'skill-zip-button.png') });

    // 2) Descarga <nombre>.zip con <nombre>/SKILL.md válido y el texto igual.
    const [dl] = await Promise.all([page.waitForEvent('download'), btn.click()]);
    const zip = await unzip(dl);
    assert.equal(zip.name, 'instalacion-de-la-herramienta.zip');
    assert.deepEqual(Object.keys(zip.files), ['instalacion-de-la-herramienta/SKILL.md']);
    const md = zip.files['instalacion-de-la-herramienta/SKILL.md'];
    assert.equal(md, '---\nname: instalacion-de-la-herramienta\ndescription: "Instala la herramienta de Hashcod paso a paso. Úsala cuando pidan \\"instalar\\"."\nmetadata:\n  title: "Instalación de la Herramienta"\n  icon: "rocket"\n---\n\n' + body);
    await toast('Skill «instalacion-de-la-herramienta» lista');
    const official = process.env.SKILL_VALIDATOR; // opcional: scripts/quick_validate.py del skill-creator oficial
    if (official) {
      const dir = path.join(tmp, 'v', 'instalacion-de-la-herramienta'); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'SKILL.md'), md);
      assert.match(execFileSync('python3', [official, dir], { encoding: 'utf8' }), /valid/);
    }

    // 3) Sin descripción posible (solo cabecera y código): avisa y no descarga.
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name2 = card.locator('.hce-name-input'); await name2.fill('vacia.md'); await name2.press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    await editor.focus();
    await page.keyboard.insertText('---\nName: Solo código\n---\n\n```js\nx()\n```\n');
    let downloads = 0; page.on('download', () => downloads++);
    await btn.click();
    await toast('No se pudo exportar la skill: Falta la descripción');
    await page.waitForTimeout(500);
    assert.equal(downloads, 0, 'sin descarga');

    assert.deepEqual(errors, [], 'sin errores de página');
    assert.deepEqual(csp, [], 'sin bloqueos de CSP');
    assert.deepEqual(external, [], 'todo local: ni CDN ni servicios externos');
    console.log('ok: exportar como skill (ZIP con SKILL.md válido)');
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
