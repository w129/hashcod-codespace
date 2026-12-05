'use strict';
// «Traducir al inglés mientras escribes» (barra de Markdown del MCSI skill-creation, docs/CODE_EDITOR.md), real de punta a punta:
// router.php por HTTPS (php-cgi, con su CSP) y Chromium con el motor Bergamot (WASM en un Web Worker) y el modelo español → inglés
// servidos por la propia plataforma (components/translator/, sin CDN). Comprueba:
//   · el botón (icono lineal de traducir) se enciende, descarga el modelo y avisa;
//   · cada línea que se termina (Enter) pasa al inglés, conservando negrita, código en línea y la dirección del enlace;
//   · la línea donde está el cursor no se toca hasta que se deja, salvo una frase terminada (. ! ? …) tras una pausa, con el
//     cursor al final (sigue al final, y el emoji se conserva); sin puntuación no se toca;
//   · Alt+Enter traduce ya la línea del cursor, también una escrita antes de encender el traductor (y apagado no hace nada);
//   · la cabecera «---» y los bloques de código no se traducen;
//   · Ctrl+Z devuelve el español de esa línea (y no se vuelve a traducir sola);
//   · apagado, lo que se escribe se queda en español; ni errores de página ni de CSP.
//   node tests/e2e/test_code_editor_translate_browser.js   (antes: npm run build en first-screen-branched-menu-build)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-tr-'));
  let app, browser;
  try {
    for (const f of ['components/skills-editor.bundle.js', 'components/translator/translator.js', 'components/translator/registry.json', 'components/translator/worker/bergamot-translator-worker.wasm', 'components/translator/esen/model.esen.intgemm.alphas.bin']) {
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
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-TRANS-2026', exp, ca: 0, ep: 0 }),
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
    const lines = () => page.evaluate(() => [...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line')].map(l => l.textContent));
    const toast = text => page.locator('.hce-toast', { hasText: text }).waitFor({ timeout: 120000 });
    const editor = card.locator('.cm-content');
    const btn = card.locator('.hce-md-btn[data-md="translate"]');
    const waitLine = async (n, test, what) => {
      const t0 = Date.now();
      for (;;) {
        const l = (await lines())[n - 1];
        if (test(l)) return l;
        if (Date.now() - t0 > 60000) throw new Error(`${what}: la línea ${n} sigue «${l}»`);
        await page.waitForTimeout(150);
      }
    };

    // Un archivo Markdown con cabecera y un bloque de código, escrito con el traductor apagado.
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name = card.locator('.hce-name-input'); await name.fill('skill.md'); await name.press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    await editor.focus();
    await page.keyboard.insertText('---\nName: Instalación de la herramienta\n---\n\nTexto escrito antes de encender el traductor.\n\n```js\nconst saludo = "hola";\n```\n\n');

    // 1) El botón: icono lineal, apagado; al pulsarlo carga el motor y queda encendido con «EN».
    assert.equal(await btn.getAttribute('aria-pressed'), 'false');
    assert.equal(await btn.getAttribute('aria-label'), 'Traducir al inglés mientras escribes');
    assert.equal(await btn.locator('svg').count(), 1, 'icono vectorial');
    assert.equal(await btn.locator('svg [fill]:not([fill="none"]):not([fill="currentColor"])').count(), 0, 'lineal: sin rellenos de color');
    await btn.click();
    await toast('Traductor listo').catch(async e => { console.error((await page.locator('.hce-toast').allTextContents()).join(' | '), '\n' + log.join('\n')); throw e; });
    assert.equal(await btn.getAttribute('aria-pressed'), 'true');
    assert.equal((await btn.locator('.hce-md-translate-badge').textContent()).trim(), 'EN');
    if (shots) await card.locator('.hce-mdbar').screenshot({ path: path.join(shots, 'translate-bar.png') });

    // 2) Se escribe una línea en español: mientras el cursor está en ella no se toca; al pulsar Enter pasa al inglés.
    await editor.focus();
    await page.keyboard.press('Control+End');
    const n = (await lines()).length;
    await page.keyboard.type('Este documento explica cómo instalar la herramienta en tu computadora.', { delay: 2 });
    await page.waitForTimeout(800);
    assert.equal((await lines())[n - 1], 'Este documento explica cómo instalar la herramienta en tu computadora.', 'la línea del cursor no se traduce');
    await page.keyboard.press('Enter');
    const en = await waitLine(n, l => /document/i.test(l) && /install/i.test(l), 'no llegó la traducción');
    assert.match(en, /^This document explains how to install the tool on your computer\.?$/);
    // 3) Con formato: la negrita, el código en línea y la dirección del enlace se conservan.
    await page.keyboard.insertText('Usa **siempre** el comando `npm install` y lee la [guía oficial](https://example.com/guia).');
    await page.keyboard.press('Enter');
    const fmt = await waitLine(n + 1, l => /always/i.test(l), 'no llegó la traducción con formato');
    assert.match(fmt, /\*\*always\*\*/i, 'negrita conservada');
    assert.ok(fmt.includes('`npm install`'), 'código en línea intacto');
    assert.ok(fmt.includes('](https://example.com/guia)'), 'dirección del enlace intacta');
    assert.match(fmt, /\[[^\]]*guide[^\]]*\]/i, 'texto del enlace traducido');

    // 4) La cabecera y el bloque de código no se tocan, aunque se escriba en ellos con el traductor encendido.
    const before = await lines();
    const codeAt = before.indexOf('const saludo = "hola";');
    assert.ok(codeAt > 0);
    await card.locator('.cm-line').nth(codeAt).click();
    await page.keyboard.press('End'); await page.keyboard.type(' // saludo inicial');
    await card.locator('.cm-line').nth(1).click();
    await page.keyboard.press('End'); await page.keyboard.type(' rápida');
    await page.keyboard.press('Control+End');
    await page.waitForTimeout(2500);
    const after = await lines();
    assert.equal(after[codeAt], 'const saludo = "hola"; // saludo inicial', 'el código no se traduce');
    assert.equal(after[1], 'Name: Instalación de la herramienta rápida', 'la cabecera no se traduce');

    // 5) Ctrl+Z devuelve el español de la última línea traducida, y no se vuelve a traducir sola.
    await page.keyboard.insertText('Guarda los cambios antes de salir.');
    await page.keyboard.press('Enter');
    const last = n + 2;
    await waitLine(last, l => /save/i.test(l), 'no llegó la tercera traducción');
    await page.keyboard.press('Control+z');
    await waitLine(last, l => l === 'Guarda los cambios antes de salir.', 'Ctrl+Z no devolvió el español');
    await page.waitForTimeout(2000);
    assert.equal((await lines())[last - 1], 'Guarda los cambios antes de salir.', 'tras deshacer se queda en español');

    // 5c) Sin Enter: una frase terminada en «.» pasa al inglés tras la pausa, con su emoji, y el cursor sigue al final.
    await editor.focus(); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter');
    const idleAt = (await lines()).length;
    await page.keyboard.insertText('Revisa el archivo de configuración 🚀.');
    const idle = await waitLine(idleAt, l => /configuration/i.test(l), 'la frase terminada no pasó al inglés tras la pausa');
    assert.ok(idle.includes('🚀'), 'el emoji se conserva: ' + idle);
    await page.keyboard.type(' Ok');
    assert.equal((await lines())[idleAt - 1], idle + ' Ok', 'el cursor siguió al final de la línea');
    for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
    // 5d) Sin puntuación final no se traduce sola aunque se pare; Alt+Enter la traduce ya (sin partir la línea).
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('Paso siguiente sin punto');
    await page.waitForTimeout(3500);
    assert.equal((await lines())[idleAt], 'Paso siguiente sin punto', 'frase sin terminar con el cursor: no se toca');
    const count = (await lines()).length;
    await page.keyboard.press('Alt+Enter');
    const step = await waitLine(idleAt + 1, l => /step/i.test(l), 'Alt+Enter no tradujo la línea');
    assert.equal((await lines()).length, count, 'Alt+Enter no parte la línea');
    // 5e) Alt+Enter también traduce una línea escrita antes de encender el traductor.
    const pre = (await lines()).indexOf('Texto escrito antes de encender el traductor.');
    assert.ok(pre > 0);
    await card.locator('.cm-line').nth(pre).click();
    await page.keyboard.press('Alt+Enter');
    const preEn = await waitLine(pre + 1, l => /translat/i.test(l), 'Alt+Enter no tradujo una línea escrita antes');

    // 5b) Componentes insertados desde la barra: Trace (título y comentario del código; los datos JSON y el código no) y diagrama
    // (las etiquetas sí; los ids, las flechas y las formas no).
    await editor.focus(); await page.keyboard.press('Control+End'); await page.keyboard.press('Enter');
    await card.locator('.hce-mdbar button[aria-label="Insertar bloque Trace"]').click();
    const findLine = async (test, what) => {
      const t0 = Date.now();
      for (;;) {
        const all = await lines(), at = all.findIndex(test);
        if (at >= 0) return { at, all };
        if (Date.now() - t0 > 60000) throw new Error(`${what}: ${JSON.stringify(all.slice(-12))}`);
        await page.waitForTimeout(150);
      }
    };
    await findLine(l => l === '// Write your code here', 'el comentario del código de Trace no pasó al inglés');
    const traceTitle = (await lines()).indexOf('Nuevo bloque Trace');
    assert.ok(traceTitle > 0, 'el título del Trace queda seleccionado (el cursor está en él): no se traduce aún');
    await page.keyboard.type('Nacimiento del proceso', { delay: 2 });       // reemplaza el título seleccionado
    await page.keyboard.press('ArrowDown');
    const { all: afterTrace } = await findLine(l => /process/i.test(l) && /birth/i.test(l), 'el título del Trace no pasó al inglés');
    const meta = afterTrace[traceTitle - 1];
    assert.match(meta, /^\{"id":"trace-[A-Za-z0-9_-]+","icon":"pencil".*"language":"typescript"/, 'los datos JSON del Trace siguen igual');
    assert.ok(afterTrace.includes('---code---'));
    await page.keyboard.press('Control+End'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
    await card.locator('.hce-mdbar button[data-md="diagram-block"]').click();
    await page.keyboard.press('Control+End');
    const { all: afterDiagram } = await findLine(l => /^node fin "[^"]*" end$/.test(l) && !/Resultado/.test(l), 'las etiquetas del diagrama no pasaron al inglés');
    const nodes = afterDiagram.filter(l => l.startsWith('node '));
    assert.equal(nodes.length, 3);
    assert.match(nodes[0], /^node inicio "(?!Inicio")[^"]+" start$/, 'nodo inicio: id y forma iguales, etiqueta traducida');
    assert.match(nodes[1], /^node proceso "[^"]*(Validation|Validate|Verification)[^"]*"$/i);
    assert.match(nodes[2], /^node fin "[^"]*(Result|Outcome)[^"]*" end$/i);
    assert.ok(afterDiagram.includes('inicio -> proceso') && afterDiagram.includes('proceso -> fin'), 'las flechas no se tocan');
    if (shots) await card.screenshot({ path: path.join(shots, 'translate-components.png') });

    // 6) Apagado: lo que se escribe se queda en español.
    await btn.click();
    assert.equal(await btn.getAttribute('aria-pressed'), 'false');
    await editor.focus(); await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter'); await page.keyboard.insertText('Esta línea queda en español.'); await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowUp'); await page.keyboard.press('Alt+Enter');
    await page.waitForTimeout(2000);
    { const all = await lines(); assert.ok(all.includes('Esta línea queda en español.'), 'apagado no traduce: ' + JSON.stringify(all.slice(-4))); }

    assert.deepEqual(errors, [], 'sin errores de página');
    assert.deepEqual(csp, [], 'sin bloqueos de CSP');
    assert.deepEqual(external, [], 'todo lo sirve la plataforma: ni CDN ni servicios de traducción');
    console.log('ok: traductor al inglés mientras se escribe (Bergamot real, es→en)');
    console.log('   ', en);
    console.log('   ', fmt);
    console.log('   ', idle, '|', step, '|', preEn);
    console.log('   ', afterTrace[traceTitle], '|', nodes.join(' | '));
  } finally { await browser?.close(); app?.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exitCode = 1; });
