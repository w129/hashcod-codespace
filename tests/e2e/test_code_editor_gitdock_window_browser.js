// GitDock completo dentro del MCSI (code-editor/gitdock/GitDockWindow.jsx, docs/GITDOCK.md), real de punta a punta y solo HTTPS:
// router.php por php-cgi detrás de un frente TLS, Chromium de verdad, sin simulaciones del servidor.
//   · el título de la ventanita y de la ventana es solo el icono (sin nombre a la vista);
//   · «Abrir completo» → biblioteca inicial (17) → lector con el Markdown pintado y saneado;
//   · crear con todos los campos y sellado: al servidor llega solo el sobre happier-e2ee (y abre con la frase, aquí y en Node);
//   · modo estricto: lo de poca confianza queda fuera con su razón; búsqueda BM25 con resaltado, sin ver lo sellado;
//   · skills (SKILL.md idéntico al del servidor), contexto con tope de tokens, actividad;
//   · choque de versiones (409) con «Guardar mi versión igual»; sin red: bandeja y subida al volver;
//   · Esc cierra y devuelve el foco; sin errores, sin CSP rota, nada fuera del sitio.
//   node tests/e2e/test_code_editor_gitdock_window_browser.js   (antes: npm run build en first-screen-branched-menu-build)
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

(async () => {
  const { unsealText } = await import('../../first-screen-branched-menu-build/code-editor/gitdock/seal.mjs');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-gdw-'));
  const uid = crypto.randomUUID();
  const store = (ns, key) => path.join(root, 'data_storage', 'gitdock', ns, crypto.createHash('sha256').update(key).digest('hex') + '.json');
  let app, browser;
  try {
    assert.ok(fs.existsSync(path.join(root, 'components/skills-editor.bundle.js')), 'falta el bundle: npm run build en first-screen-branched-menu-build');
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1', HASHCOD_SHARED_KV_DATABASE_URL: '',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-GDWIN-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [], external = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    page.on('request', r => { if (!r.url().startsWith(base) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) external.push(r.url()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    await page.goto(base + '/skills-editor', { waitUntil: 'domcontentloaded' });
    const card = page.locator('section.hce');
    await card.waitFor({ timeout: 30000 }); await card.scrollIntoViewIfNeeded();
    await card.locator('.hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    const toast = text => page.locator('.hce-toast', { hasText: text }).last().waitFor({ timeout: 15000 });
    // la API de la cuenta, con la misma sesión del navegador (para comprobar lo que guarda el servidor)
    const api = body => page.evaluate(async b => (await fetch('/api/gitdock', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' }, body: JSON.stringify(b) })).json(), body);

    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name = card.locator('.hce-name-input'); await name.fill('notas.md'); await name.press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    await card.locator('.cm-content').focus();
    await page.keyboard.insertText('# Notas del equipo\n\nTexto abierto.');

    // 1) ventanita: título solo con el icono → «Abrir completo»
    const btn = card.locator('.hce-md-btn[data-md="gitdock"]');
    await btn.click();
    const pop = page.locator('.hgd-popover');
    await pop.locator('.hgd-sec').first().waitFor();
    const headText = (await pop.locator('.hgd-head').innerText()).trim();
    assert.ok(!/gitdock/i.test(headText), 'el título de la ventanita no muestra el nombre: ' + headText);
    assert.equal(await pop.locator('.hgd-head .hgd-logo svg').count(), 1, 'el título es el icono');
    await pop.locator('[data-gitdock="expand"]').click();
    const win = page.locator('[data-gitdock="window"]');
    await win.waitFor();
    assert.equal(await pop.count(), 0, 'la ventanita se cierra al abrir la ventana');
    const winHead = (await win.locator('.hgdw-head').innerText()).trim();
    assert.ok(!/gitdock/i.test(winHead), 'el título de la ventana no muestra el nombre: ' + winHead);
    assert.equal(await win.locator('.hgdw-head .hgdw-logo svg').count(), 1, 'el título de la ventana es el icono');
    assert.equal(await win.getAttribute('aria-modal'), 'true');

    // 2) vacía → biblioteca inicial (17)
    await win.locator('[data-gitdock="seed"]').click();
    await toast('Biblioteca inicial: 17 recursos añadidos.');
    await win.locator('[data-gitdock="vault"] .hgdw-row').nth(16).waitFor();
    assert.equal(await win.locator('[data-gitdock="vault"] .hgdw-row').count(), 17, '17 recursos en la lista');
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-ventana-boveda.png') });

    // 3) lector: Markdown pintado y saneado, compuerta, datos
    await win.locator('.hgdw-row[data-id="longmemory-temporal-recall-modes"]').click();
    const reader = win.locator('[data-gitdock="reader"]');
    await reader.locator('[data-gitdock="rendered"]').waitFor();
    assert.ok((await reader.locator('[data-gitdock="rendered"] h1, [data-gitdock="rendered"] h2').count()) > 0, 'títulos pintados');
    assert.equal(await reader.locator('[data-gitdock="rendered"] script, [data-gitdock="rendered"] [onclick]').count(), 0, 'sin scripts');
    assert.ok((await reader.locator('.hgdw-chip.is-ok').innerText()).includes('Vigente'), 'compuerta estricta: vigente');
    await reader.getByRole('tab', { name: 'Markdown' }).click();
    assert.ok((await reader.locator('[data-gitdock="raw"]').innerText()).startsWith('---\nid: "longmemory-temporal-recall-modes"'), 'Markdown con frontmatter');
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-ventana-lector.png') });

    // 4) nuevo, con todos los campos y sellado
    const PASS = 'frase larga del sello ñ 2026', SECRET = 'Secreto: clave-ñandú-42';
    await win.getByRole('tab', { name: 'Nuevo' }).click();
    const form = win.locator('form.hgdw-form');
    await form.locator('#hgdw-title').fill('Plan de despliegue privado');
    assert.equal(await form.locator('#hgdw-id').inputValue(), 'plan-de-despliegue-privado', 'id desde el título');
    await form.locator('#hgdw-cat').selectOption('long-memory');
    await form.locator('#hgdw-tags').fill('despliegue, railway, despliegue');
    await form.locator('#hgdw-url').fill('https://example.org/plan');
    await form.locator('#hgdw-conf').fill('0.5');
    await form.getByRole('radio', { name: 'Sensible' }).click();
    await form.locator('textarea.hgdw-body').fill('# Plan\n\n' + SECRET + '\n');
    await form.getByLabel(/Sellar el cuerpo/).check();
    await form.locator('#hgdw-pa').fill(PASS); await form.locator('#hgdw-pb').fill('otra frase distinta');
    await form.locator('[data-gitdock="save"]').click();
    await form.getByText('Las dos frases no coinciden.').waitFor();
    await form.locator('#hgdw-pb').fill(PASS);
    await form.locator('[data-gitdock="save"]').click();
    await toast('Guardado: «Plan de despliegue privado»');
    let got = await api({ action: 'get', id: 'plan-de-despliegue-privado' });
    const stored = got.resource.body;
    assert.ok(stored.startsWith('```happier-e2ee\n{') && !stored.includes('ñandú') && !stored.includes('Secreto'), 'el servidor solo tiene el sobre');
    assert.equal(await unsealText(stored, PASS), '# Plan\n\n' + SECRET + '\n', 'el sobre abre con la frase (Node, Web Crypto)');
    const fm = got.resource.frontmatter;
    assert.deepEqual([fm.category, fm.privacy_level, fm.confidence, fm.source_url, fm.sealed, fm.tags], ['long-memory', 'sensitive', 0.5, 'https://example.org/plan', true, ['despliegue', 'railway']], 'campos guardados');

    // 5) lector del sellado: frase mala, frase buena
    await reader.locator('.hgdw-lockbox').waitFor();
    await reader.getByLabel('Frase del sello').fill('no es la frase');
    await reader.locator('[data-gitdock="unseal"]').click();
    await reader.getByText(/La frase no abre/).waitFor();
    await reader.getByLabel('Frase del sello').fill(PASS);
    await reader.locator('[data-gitdock="unseal"]').click();
    await reader.locator('[data-gitdock="rendered"]', { hasText: 'clave-ñandú-42' }).waitFor();
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-ventana-sellado.png') });

    // 6) modo estricto: queda fuera por la confianza, con su razón
    await win.locator('[data-gitdock="mode"]').selectOption('strict');
    await win.locator('.hgdw-out button').waitFor();
    await win.locator('.hgdw-out button').click();
    const out = win.locator('[data-gitdock="rejected"] .hgdw-row', { hasText: 'Plan de despliegue privado' });
    await out.waitFor();
    assert.ok((await out.innerText()).includes('confianza 0,5 (menos de 0,7)'), 'razón en español: ' + await out.innerText());
    assert.equal(await win.locator('[data-gitdock="vault"] .hgdw-row', { hasText: 'Plan de despliegue privado' }).count(), 0, 'no está entre lo vigente');
    await win.locator('[data-gitdock="mode"]').selectOption('');

    // 7) búsqueda BM25 con resaltado; lo sellado no se busca por dentro
    await win.getByRole('tab', { name: 'Buscar' }).click();
    const q = win.locator('[data-gitdock="search"]');
    await q.fill('recall modes');
    await win.locator('[data-gitdock="hits"] .hgdw-hit').first().waitFor();
    const srv = await api({ action: 'search', q: 'recall modes' });
    assert.equal(await win.locator('[data-gitdock="hits"] .hgdw-hit').count(), srv.search.hits.length, 'los mismos resultados que el servidor');
    assert.equal(await win.locator('[data-gitdock="hits"] .hgdw-hit b').first().innerText(), srv.search.hits[0].title, 'mismo orden');
    assert.ok((await win.locator('[data-gitdock="hits"] mark').count()) > 0, 'términos resaltados');
    await q.fill('ñandú');
    await win.getByText('Nada coincide.').waitFor();

    // 8) skills: SKILL.md idéntico al del servidor
    await win.getByRole('tab', { name: /Skills/ }).click();
    await win.locator('.hgdw-card').first().waitFor();
    assert.equal(await win.locator('.hgdw-card').count(), 4, '4 skills');
    await win.locator('.hgdw-card').first().getByRole('button', { name: 'Ver SKILL.md' }).click();
    const md = await win.locator('[data-gitdock="skill-md"]').innerText();
    const firstId = (await api({ action: 'skills' })).skills.skills[0].id;
    assert.equal(md, (await api({ action: 'export-skill', id: firstId })).bundle.skill_markdown, 'SKILL.md igual al del servidor');

    // 9) contexto con tope de tokens, sin lo sellado
    await win.getByRole('tab', { name: 'Contexto IA' }).click();
    await win.locator('[data-gitdock="context-md"]').waitFor();
    const ctxSrv = (await api({ action: 'context', q: '', mode: 'strict', max_tokens: 2000 })).context;
    assert.equal(await win.locator('[data-gitdock="context-md"]').innerText(), ctxSrv.packed_markdown, 'el contexto es el del servidor');
    assert.ok(ctxSrv.used_tokens <= 2000 && !ctxSrv.packed_markdown.includes('ñandú'), 'dentro del tope y sin lo sellado');

    // 10) resumen y actividad
    await win.getByRole('tab', { name: 'Resumen' }).click();
    await win.locator('[data-gitdock="audit"] li').first().waitFor();
    const kpi = await win.locator('.hgdw-kpi').first().innerText();
    assert.ok(kpi.includes('18'), '18 recursos: ' + kpi);
    const audit = await win.locator('[data-gitdock="audit"]').innerText();
    assert.ok(audit.includes('biblioteca inicial') && audit.includes('MCSI (este sitio)') && audit.includes('plan-de-despliegue-privado'), 'actividad con su origen');
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-ventana-resumen.png') });

    // 11) choque de versiones: se cambia por otro lado mientras se edita
    await win.getByRole('tab', { name: 'Bóveda' }).click();
    await win.locator('.hgdw-row[data-id="build-your-own-git"]').click();
    await reader.locator('[data-gitdock="edit"]').click();
    await form.locator('#hgdw-tags').waitFor();
    const cur = (await api({ action: 'get', id: 'build-your-own-git' })).resource;
    const other = await api({ action: 'save', create: false, base_sha256: cur.frontmatter.sha256, resource: { ...cur.frontmatter, body: cur.body + '\n\nCambio desde otro equipo.' } });
    assert.ok(other.ok, 'el cambio de otro equipo entra');
    await form.locator('#hgdw-tags').fill('git, internals, mio');
    await form.locator('[data-gitdock="save"]').click();
    await win.locator('.hgdw-stale').waitFor();
    assert.ok((await api({ action: 'get', id: 'build-your-own-git' })).resource.body.endsWith('Cambio desde otro equipo.'), 'no se pisó nada');
    await win.getByRole('button', { name: 'Guardar mi versión igual' }).click();
    await toast('Guardado: «Build Your Own Content-Addressed');
    got = (await api({ action: 'get', id: 'build-your-own-git' })).resource;
    assert.deepEqual(got.frontmatter.tags, ['git', 'internals', 'mio'], 'se guardó mi versión al pedirlo');

    // 12) sin red: el guardado espera en la bandeja y se sube al volver
    let offline = true;
    await page.route('**/api/gitdock', r => (offline && r.request().method() === 'POST' && /"action":"save"/.test(r.request().postData() || '') ? r.abort('internetdisconnected') : r.continue()));
    await win.getByRole('tab', { name: 'Nuevo' }).click();
    await form.locator('#hgdw-title').fill('Nota sin red');
    await form.locator('textarea.hgdw-body').fill('Escrita sin conexión.');
    await form.locator('[data-gitdock="save"]').click();
    await toast('Sin conexión: el cambio espera');
    const box = win.locator('[data-gitdock="outbox"]');
    await box.waitFor();
    assert.ok((await box.innerText()).includes('1 cambio sin subir') && (await box.innerText()).includes('Nota sin red'), 'en la bandeja');
    assert.equal((await api({ action: 'get', id: 'nota-sin-red' })).ok, false, 'todavía no está en el servidor');
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-ventana-bandeja.png') });
    offline = false;
    await box.getByRole('button', { name: 'Subir ahora' }).click();
    await toast('Se subió 1 cambio');
    await box.waitFor({ state: 'detached' });
    assert.equal((await api({ action: 'get', id: 'nota-sin-red' })).resource.body, 'Escrita sin conexión.', 'subido al volver');
    await page.unroute('**/api/gitdock');

    // 13) Conectar: token y comandos dentro de la ventana
    await win.getByRole('tab', { name: 'Conectar' }).click();
    await win.locator('[data-gitdock="create-token"]').click();
    await win.locator('[data-gitdock="token"] code').waitFor();
    const token = (await win.locator('[data-gitdock="token"] code').innerText()).trim();
    assert.ok((await win.locator('[data-gitdock="commands"]').innerText()).includes(`--token "${token}"`), 'comandos con el token');
    const r = await fetch(base + '/gitdock/api/resources/nota-sin-red', { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(r.status, 200, 'la app de escritorio ve lo guardado en la ventana');
    fs.rmSync(store('gitdock-token', crypto.createHash('sha256').update('gitdock-token-v1|' + token).digest('hex')), { force: true });

    // 14) oscuro y teléfono (capturas), Esc cierra y devuelve el foco
    if (shots) {
      await win.evaluate(w => w.classList.add('is-dark'));
      await win.getByRole('tab', { name: 'Bóveda' }).click();
      await win.locator('.hgdw-row[data-id="plan-de-despliegue-privado"]').click();
      await win.screenshot({ path: path.join(shots, 'gitdock-ventana-oscuro.png') });
      await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
      await win.screenshot({ path: path.join(shots, 'gitdock-ventana-telefono.png') });
      await page.setViewportSize({ width: 1440, height: 900 });
    }
    await win.locator('[role="tab"][aria-selected="true"]').focus();
    await page.keyboard.press('Escape');
    await win.waitFor({ state: 'detached' });
    assert.equal(await btn.evaluate(b => b === document.activeElement || b.getRootNode().activeElement === b), true, 'Esc devuelve el foco al botón');

    assert.deepEqual(errors, [], 'sin errores de página');
    assert.deepEqual(csp, [], 'sin bloqueos de CSP');
    assert.deepEqual(external, [], 'nada fuera del sitio');
    console.log('GitDock completo (MCSI) e2e: título solo icono, biblioteca, lector, sello E2EE, modos, búsqueda, skills, contexto, actividad, choque, sin red, conectar — OK');
  } finally {
    await browser?.close(); app?.close();
    fs.rmSync(store('gitdock-vault', 'u:' + uid), { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
