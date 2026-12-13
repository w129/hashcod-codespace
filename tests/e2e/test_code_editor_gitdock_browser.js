'use strict';
// GitDock en la barra de Markdown del MCSI skill-creation (docs/GITDOCK.md), real de punta a punta y sin un solo salto HTTP:
// router.php por HTTPS (php-cgi, con su CSP), Chromium, el relevo en Go de verdad (ai-relay, compilado aquí) detrás del frente HTTPS
// para wss://…/gitdock/api/ws (y el relevo le pregunta a PHP por HTTPS), y un cliente que hace de gitdock.exe con el protocolo.
//   · el botón (la computadora retro, lineal) está justo a la derecha del traductor;
//   · bóveda vacía → crear token (se ve una vez) → los comandos de PowerShell traen la dirección y el token;
//   · el botón abre directo la ventana completa; «Subir este archivo» sube el .md abierto (título desde «Name:») y gitdock lo ve
//     por el protocolo y por el WSS en vivo;
//   · lo que gitdock sube aparece en la ventana y «Abrir en el editor» lo abre como archivo nuevo;
//   · borrar (con confirmación) avisa por WSS; revocar el token cierra el WSS con 1008;
//   · ni errores de página ni de CSP ni peticiones fuera del sitio.
//   node tests/e2e/test_code_editor_gitdock_browser.js   (antes: npm run build en first-screen-branched-menu-build)
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), net = require('node:net');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.EDITOR_SHOTS;

const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-gd-'));
  const uid = crypto.randomUUID();
  const store = (ns, key) => path.join(root, 'data_storage', 'gitdock', ns, crypto.createHash('sha256').update(key).digest('hex') + '.json');
  let app, browser, relay, ws, token = '';
  try {
    assert.ok(fs.existsSync(path.join(root, 'components/skills-editor.bundle.js')), 'falta el bundle: npm run build en first-screen-branched-menu-build');
    // el relevo de verdad
    const relayBin = path.join(tmp, 'hashcod-ai-relay');
    execFileSync('go', ['build', '-o', relayBin, '.'], { cwd: path.join(root, 'ai-relay'), stdio: 'pipe' });
    const relayPort = await freePort();
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1', HASHCOD_SHARED_KV_DATABASE_URL: '',
      HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, proxy: { '/gitdock/api/ws': `http://127.0.0.1:${relayPort}` } });
    const base = app.url, host = base.replace('https://', '');
    relay = spawn(relayBin, ['-addr', `127.0.0.1:${relayPort}`], { env: { ...process.env, GITDOCK_EVENTS: `${base}/gitdock/api/events` }, stdio: ['ignore', 'ignore', 'pipe'] });
    const relayLog = []; relay.stderr.on('data', c => relayLog.push(String(c)));
    for (let i = 0; i < 100 && !(await new Promise(r => net.connect(relayPort, '127.0.0.1').on('connect', function () { this.end(); r(true); }).on('error', () => r(false)))); i++) await new Promise(r => setTimeout(r, 50));

    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'HC4K-GDOCK-2026', exp, ca: 0, ep: 0 }),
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
    const docText = () => page.evaluate(() => [...document.querySelector('section.hce .hce-host').shadowRoot.querySelectorAll('.cm-line')].map(l => l.textContent).join('\n'));
    const toast = text => page.locator('.hce-toast', { hasText: text }).waitFor({ timeout: 15000 });
    const protocol = async (method, url, body) => { const r = await fetch(base + '/gitdock' + url, { method, headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; };

    // el .md abierto
    await card.getByRole('button', { name: 'Archivo nuevo', exact: true }).click();
    const name = card.locator('.hce-name-input'); await name.fill('skill.md'); await name.press('Enter');
    await card.locator('.hce-mdbar').waitFor();
    await card.locator('.cm-content').focus();
    const doc = '---\nName: Guía de GitDock\n---\n\n# Hola\n\nTexto de prueba en español.';
    await page.keyboard.insertText(doc);

    // 1) el botón, a la derecha del traductor; icono lineal
    const btn = card.locator('.hce-md-btn[data-md="gitdock"]');
    assert.equal(await card.locator('.hce-md-btn[data-md="translate"]').evaluate(b => b.nextElementSibling?.getAttribute('data-md')), 'gitdock', 'justo a la derecha del traductor');
    assert.equal(await btn.getAttribute('aria-label'), 'Dock: sincronizar con gitdock.exe');
    assert.equal(await btn.getAttribute('title'), 'Dock: tus .md, skills y memoria para agentes');
    assert.equal(await btn.locator('svg[stroke="currentColor"][fill="none"]').count(), 1, 'icono lineal');
    assert.equal(await btn.locator('svg [fill]:not([fill="none"])').count(), 0, 'sin rellenos');

    // 2) el botón abre directo la ventana completa; bóveda vacía y token (sección Conectar)
    await btn.click();
    const win = page.locator('[data-gitdock="window"]');
    await win.waitFor();
    await win.getByText('Tu bóveda está vacía').waitFor({ timeout: 15000 });
    assert.equal(await btn.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator('.hgd-popover').count(), 0, 'sin ventanita: se abre la ventana completa');
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-vacio.png') });
    await win.getByRole('tab', { name: 'Conectar' }).click();
    await win.locator('.hgd-input').fill('Mi laptop');
    await win.locator('[data-gitdock="create-token"]').click();
    await win.locator('[data-gitdock="token"] code').waitFor();
    token = (await win.locator('[data-gitdock="token"] code').textContent()).trim();
    assert.match(token, /^gdk_[A-Za-z0-9_-]{43}$/, 'token visible una vez');
    const cmds = await win.locator('[data-gitdock="commands"]').textContent();
    assert.ok(cmds.includes(`sync-config --db data\\local_sync.db --url "${base}/gitdock" --token "${token}"`), 'comando sync-config con dirección y token: ' + cmds);
    assert.ok(cmds.includes('python -m ingestor sync-once') && cmds.includes('python -m ingestor tui'), 'sync-once y tui');
    assert.ok(await win.locator('.hgd-tokens .hgd-item', { hasText: 'Mi laptop' }).count() === 1, 'token en la lista');

    // 3) gitdock en vivo por wss:// (Node, como gitdock.exe): bienvenida
    const msgs = [];
    let closed = null;
    ws = new WebSocket(`${base.replace('https:', 'wss:')}/gitdock/api/ws?token=${encodeURIComponent(token)}`);
    ws.onmessage = e => msgs.push(JSON.parse(e.data));
    ws.onclose = e => { closed = e.code; };
    const waitMsg = async (test, what, ms = 12000) => { const t0 = Date.now(); for (;;) { const m = msgs.find(test); if (m) return m; if (Date.now() - t0 > ms) throw new Error(`${what}: ${JSON.stringify(msgs)} ${relayLog.join('')}`); await new Promise(r => setTimeout(r, 100)); } };
    assert.equal((await waitMsg(m => m.type === 'sync.welcome', 'bienvenida WSS')).event_id, 'boot-0');
    ws.send('ping-desde-gitdock');
    assert.equal((await waitMsg(m => m.type === 'sync.heartbeat', 'latido')).echo, 'ping-desde-gitdock');

    // 4) subir el .md abierto (botón de la cabecera de la ventana)
    await win.locator('[data-gitdock="push"]').click();
    await toast('Subido a Dock como «skill»');
    await win.locator('[data-gitdock="reader"] h3', { hasText: 'Guía de GitDock' }).waitFor();
    let r = await protocol('GET', '/api/resources/skill');
    assert.equal(r.status, 200);
    assert.equal(r.body.frontmatter.title, 'Guía de GitDock', 'título desde Name:');
    assert.equal(r.body.body, doc, 'el cuerpo es el documento');
    assert.equal(r.body.frontmatter.source_repo, 'hashcod-mcsi');
    assert.equal((await waitMsg(m => m.type === 'resource.upserted' && m.resource_id === 'skill', 'evento WSS de la subida')).event_id, 'evt-1');

    // 5) gitdock sube algo: aparece en la ventana (se refresca sola) y se abre en el editor
    r = await protocol('PUT', '/api/resources/notas-remotas', { title: 'Notas remotas', body: '# Notas remotas\n\nDesde gitdock.exe.', category: 'engineering', language: 'markdown', source_repo: 'gitdock' });
    assert.equal(r.status, 200);
    await waitMsg(m => m.type === 'resource.upserted' && m.resource_id === 'notas-remotas', 'evento WSS del PUT');
    const row = win.locator('.hgdw-row[data-id="notas-remotas"]');
    await row.waitFor({ timeout: 15000 });
    if (shots) await win.screenshot({ path: path.join(shots, 'gitdock-lleno.png') });
    await row.click();
    await win.locator('[data-gitdock="reader"] h3', { hasText: 'Notas remotas' }).waitFor();
    await win.locator('[data-gitdock="reader"]').getByRole('button', { name: 'Abrir en el editor' }).click();
    await toast('Abierto en el editor: «Notas remotas»');
    await win.waitFor({ state: 'detached' });
    await card.locator('.hce-tab.is-active, [role="tab"][aria-selected="true"]', { hasText: 'notas-remotas.md' }).first().waitFor({ timeout: 10000 });
    const t0 = Date.now(); while (!(await docText()).includes('Desde gitdock.exe.')) { if (Date.now() - t0 > 10000) throw new Error('el editor no muestra lo abierto: ' + await docText()); await page.waitForTimeout(100); }

    // 6) borrar con confirmación → evento WSS
    await card.locator('.hce-md-btn[data-md="gitdock"]').click();
    await win.waitFor();
    await win.locator('.hgdw-row[data-id="skill"]').click();
    const reader = win.locator('[data-gitdock="reader"]');
    await reader.locator('h3', { hasText: 'Guía de GitDock' }).waitFor();
    await reader.getByRole('button', { name: 'Borrar', exact: true }).click();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Sí, borrar', 'el foco pasa a la confirmación');
    await reader.getByRole('button', { name: 'Sí, borrar' }).click();
    await win.locator('.hgdw-row[data-id="skill"]').waitFor({ state: 'detached' });
    await waitMsg(m => m.type === 'resource.deleted' && m.resource_id === 'skill', 'evento WSS del borrado');
    assert.equal((await protocol('GET', '/api/resources/skill')).status, 404);

    // 7) revocar → el WSS se cierra con 1008 y el token ya no entra
    await win.getByRole('tab', { name: 'Conectar' }).click();
    await win.locator('.hgd-tokens .hgd-item', { hasText: 'Mi laptop' }).getByRole('button', { name: 'Revocar' }).click();
    await toast('revocado');
    const t1 = Date.now(); while (closed === null) { if (Date.now() - t1 > 12000) throw new Error('el WSS no se cerró'); await new Promise(r => setTimeout(r, 100)); }
    assert.equal(closed, 1008, 'cierre 1008 al revocar');
    assert.equal((await protocol('GET', '/api/resources')).status, 401);

    // 8) oscuro (captura), el foco sigue en la ventana tras revocar, y Esc devuelve el foco al botón
    if (shots) {
      await win.evaluate(w => w.classList.add('is-dark'));
      await win.screenshot({ path: path.join(shots, 'gitdock-oscuro.png') });
    }
    await page.waitForTimeout(100);
    assert.ok(await win.evaluate(w => w.contains(document.activeElement)), 'tras revocar, el foco sigue en la ventana');
    await page.keyboard.press('Escape');
    await win.waitFor({ state: 'detached' });
    const gbtn = card.locator('.hce-md-btn[data-md="gitdock"]');
    await page.waitForTimeout(100);
    assert.equal(await gbtn.evaluate(b => b === document.activeElement || b.getRootNode().activeElement === b), true, 'Esc devuelve el foco al botón');

    assert.deepEqual(errors, [], 'sin errores de página');
    assert.deepEqual(csp, [], 'sin bloqueos de CSP');
    assert.deepEqual(external, [], 'nada fuera del sitio');
    console.log('GitDock (MCSI) e2e: botón, token, subir, WSS en vivo, abrir, borrar y revocar — OK');
  } finally {
    try { ws?.close(); } catch { /* ya cerrado */ }
    await browser?.close(); app?.close(); relay?.kill();
    fs.rmSync(store('gitdock-vault', 'u:' + uid), { force: true });
    if (token) fs.rmSync(store('gitdock-token', crypto.createHash('sha256').update('gitdock-token-v1|' + token).digest('hex')), { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
