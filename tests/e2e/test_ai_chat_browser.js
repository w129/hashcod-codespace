'use strict';
// Chat de IA de la página de comienzo (docs/AI_CHAT.md), de punta a punta en Chromium: página real (router.php por HTTPS, su CSP),
// relevo real en Go (ai-relay/) detrás de un frente que hace de Caddy, y la puerta de sesión de PHP.
//  A) Con los proveedores REALES: al tocar una IA se abre su chat con su color; una clave inválida la rechaza el proveedor de verdad
//     (Anthropic, Google) y el chat lo explica sin guardarla.
//  B) Sin claves válidas ningún proveedor responde, así que el flujo del agente se prueba con un servidor local que habla el formato
//     documentado de OpenAI (es el «proveedor», no el producto): respuesta en vivo, herramientas sobre los archivos REALES del editor
//     (listar, leer, editar con diferencias y aprobación, crear y rechazar), medidor de contexto y selector de modelos.
//   node tests/e2e/test_ai_chat_browser.js
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto'), http = require('node:http'), net = require('node:net');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.AI_SHOTS;

const freePort = () => new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
const waitFor = async (url, ms = 20000) => { const end = Date.now() + ms; for (;;) { try { const r = await fetch(url); if (r.status < 500) return; } catch {} if (Date.now() > end) throw new Error('no arrancó: ' + url); await new Promise(r => setTimeout(r, 150)); } };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-chat-'));
  const procs = [];
  let app, browser, fake;
  try {
    assert.ok(fs.existsSync(path.join(root, 'components/first-screen-branched-menu.bundle.js')), 'falta el paquete: npm run build en first-screen-branched-menu-build');
    const bin = path.join(tmp, 'ai-relay');
    execFileSync('go', ['build', '-o', bin, '.'], { cwd: path.join(root, 'ai-relay'), stdio: 'inherit' });
    // El relevo llama a la puerta por HTTPS con el certificado de prueba, y a los proveedores con los certificados del sistema.
    const bundle = path.join(tmp, 'ca.pem');
    fs.writeFileSync(bundle, [fs.readFileSync(tls.certPath, 'utf8'), ...['/etc/ssl/certs/ca-certificates.crt', '/root/.ccr/ca-bundle.crt'].filter(f => fs.existsSync(f)).map(f => fs.readFileSync(f, 'utf8'))].join('\n'));
    const realPort = await freePort(), fakeRelayPort = await freePort(), fakePort = await freePort();
    let relayPort = realPort;
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
    app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls, proxy: { '/api/ai-chat/': () => `http://127.0.0.1:${relayPort}` } });
    const relayEnv = extra => ({ ...process.env, SSL_CERT_FILE: bundle, AI_RELAY_GATE: `${app.url}/api/ai-chat-gate`, ...extra });
    procs.push(spawn(bin, ['-addr', `127.0.0.1:${realPort}`], { env: relayEnv({}), stdio: 'ignore' }));
    procs.push(spawn(bin, ['-addr', `127.0.0.1:${fakeRelayPort}`], { env: relayEnv({ AI_RELAY_TEST_BASE: `http://127.0.0.1:${fakePort}` }), stdio: 'ignore' }));
    await waitFor(`http://127.0.0.1:${realPort}/api/ai-chat/health`); await waitFor(`http://127.0.0.1:${fakeRelayPort}/api/ai-chat/health`);

    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const now = Math.floor(Date.now() / 1000), exp = now + 86400;
    browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, deviceScaleFactor: shots ? 2 : 1 });
    await ctx.addCookies(Object.entries({
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid: crypto.randomUUID(), email: 'HC4K-AICHAT-2026', exp, ca: 0, ep: 0 }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now }),
    }).map(([name, value]) => ({ name, value, url: base, httpOnly: true, sameSite: 'Strict' })));
    const page = await ctx.newPage(), errors = [], csp = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp }, days: 10, expiresAt: exp, serverNow: now } }));
    // El editor de código arranca con un archivo conocido (el agente trabajará sobre él).
    await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('hashcodCodeEditor', JSON.stringify({ files: [{ id: 'f1', name: 'saludo.js', doc: 'function saludo() {\n  return "hola";\n}\n', highlighted: [] }], active: 'f1', wrap: false, folders: [] })); } });
    await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('nav.hc-ai-orbit[data-ready="true"]', { timeout: 30000 });
    // El editor de código cargado (aparece en pantalla): así el cambio del agente pasa por el editor abierto, con su deshacer.
    await page.locator('section.hce').scrollIntoViewIfNeeded();
    await page.locator('section.hce .hce-block[data-status="ready"] .cm-editor').waitFor({ timeout: 30000 });
    const chat = page.locator('.hai');

    // ── A) Proveedores reales ────────────────────────────────────────────────────────────────────────────────────────────────────
    await page.locator('.hc-ai-orbit__item[data-ai="claude"]').click();
    await chat.waitFor();
    assert.equal(await chat.getAttribute('data-ai'), 'claude');
    assert.equal(await chat.evaluate(n => getComputedStyle(n).getPropertyValue('--ai').trim()), '#D97757', 'el color de Claude');
    assert.equal(await page.locator('.hc-ai-orbit__item[data-ai="claude"]').getAttribute('aria-pressed'), 'true', 'el botón de la IA abierta queda marcado');
    assert.equal(await chat.locator('.hai-brand-text').textContent(), 'ClaudeAnthropic');
    assert.equal(await chat.locator('.hai-key-steps a').getAttribute('href'), 'https://console.anthropic.com/settings/keys');
    if (shots) await page.screenshot({ path: path.join(shots, 'ia-clave.png') });
    await chat.getByLabel(/Tu clave de API de Anthropic/).fill('sk-ant-clave-invalida-de-prueba-0000');
    await chat.getByRole('button', { name: 'Conectar Claude' }).click();
    const keyErr = chat.locator('.hai-key .hai-error');
    await keyErr.waitFor({ timeout: 30000 });
    assert.match(await keyErr.textContent(), /La clave de Claude no es válida/);
    assert.match(await keyErr.textContent(), /Anthropic dijo: invalid x-api-key/, 'el mensaje real de Anthropic');
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAiKey:claude') || localStorage.getItem('hashcodAiKey:claude')), null, 'una clave rechazada no se guarda');
    await page.keyboard.press('Escape');
    await chat.waitFor({ state: 'detached' });
    assert.equal(await page.locator('.hc-ai-orbit__item[aria-pressed="true"]').count(), 0, 'al cerrar, ningún botón marcado');
    // Gemini: su color y su degradado; Google también rechaza la clave de verdad.
    await page.locator('.hc-ai-orbit__item[data-ai="gemini"]').click();
    await chat.waitFor();
    assert.equal(await chat.evaluate(n => getComputedStyle(n).getPropertyValue('--ai').trim()), '#3186FF');
    assert.match(await chat.locator('.hai-line').evaluate(n => getComputedStyle(n).backgroundImage), /linear-gradient/);
    await chat.getByLabel(/Tu clave de Google AI Studio/).fill('AIza-clave-invalida-de-prueba-0000');
    await chat.getByRole('button', { name: 'Conectar Gemini' }).click();
    await keyErr.waitFor({ timeout: 30000 });
    assert.match(await keyErr.textContent(), /La clave de Gemini no es válida/);
    await chat.getByRole('button', { name: 'Cerrar el chat' }).click();
    await chat.waitFor({ state: 'detached' });

    // ── B) El agente, con un proveedor local en el formato documentado de OpenAI ─────────────────────────────────────────────────
    const seen = [];
    fake = http.createServer((req, res) => {
      let raw = ''; req.on('data', c => { raw += c; }); req.on('end', async () => {
        assert.equal(req.headers.authorization, 'Bearer sk-ok-local-0000000000');
        if (req.url.endsWith('/v1/models')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'gpt-5' }, { id: 'gpt-5-mini' }, { id: 'text-embedding-3-small' }] })); return; }
        const body = JSON.parse(raw); seen.push(body);
        const tools = body.messages.filter(m => m.role === 'tool');
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const send = o => res.write(`data: ${JSON.stringify(o)}\n\n`);
        const text = async t => { for (const w of t.match(/\S+\s*/g)) { send({ choices: [{ delta: { content: w } }] }); await new Promise(z => setTimeout(z, 40)); } };
        const tool = (id, name, args) => send({ choices: [{ delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } }] });
        const last = body.messages[body.messages.length - 1];
        if (/crea un archivo/i.test(body.messages.filter(m => m.role === 'user').pop().content) && last.role === 'user') { tool('w1', 'write_file', { name: 'notas.txt', content: 'hola\n' }); send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }); }
        else if (last.role === 'tool' && last.tool_call_id === 'w1') { await text(`Entendido: ${last.content.startsWith('La persona rechazó') ? 'no creo el archivo.' : 'creado.'}`); send({ choices: [{ delta: {}, finish_reason: 'stop' }] }); }
        else if (tools.length === 0) { await text('Voy a revisar tus archivos. '); tool('c1', 'list_files', {}); send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }); }
        else if (tools.length === 1) { tool('c2', 'read_file', { name: 'saludo.js' }); send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }); }
        else if (tools.length === 2) { tool('c3', 'edit_file', { name: 'saludo.js', old_text: 'return "hola";', new_text: 'return "¡hola, mundo!";' }); send({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }); }
        else { await text('Listo: **cambié** el saludo en `saludo.js`.'); send({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 40000, completion_tokens: 120 } }); }
        res.end();
      });
    });
    await new Promise(z => fake.listen(fakePort, '127.0.0.1', z));
    relayPort = fakeRelayPort;
    await page.locator('.hc-ai-orbit__item[data-ai="chatgpt"]').click();
    await chat.waitFor();
    assert.equal(await chat.evaluate(n => getComputedStyle(n).getPropertyValue('--ai').trim()), '#10A37F', 'el verde de ChatGPT');
    await chat.getByLabel(/Tu clave de API de OpenAI/).fill('sk-ok-local-0000000000');
    await chat.getByRole('button', { name: 'Conectar ChatGPT' }).click();
    await chat.locator('.hai-empty').waitFor({ timeout: 15000 });
    assert.equal(await page.evaluate(() => sessionStorage.getItem('hashcodAiKey:chatgpt')), 'sk-ok-local-0000000000', 'la clave buena queda en la pestaña (no se pidió recordarla)');
    assert.equal(await page.evaluate(() => localStorage.getItem('hashcodAiKey:chatgpt')), null);
    // Selector de modelos: los reales de la cuenta (sin los que no son de chat).
    await chat.locator('.hai-pill').first().click();
    const pop = page.locator('.hce-create.hai-pop');
    await pop.waitFor();
    assert.deepEqual(await pop.locator('.hai-model-name').allTextContents(), ['gpt-5', 'gpt-5-mini']);
    await pop.locator('.hai-model', { hasText: 'gpt-5-mini' }).click();
    assert.match(await chat.locator('.hai-pill').first().textContent(), /gpt-5-mini/);
    if (shots) await page.screenshot({ path: path.join(shots, 'ia-vacio.png') });

    // Un mensaje: texto en vivo, pasos (listar, leer), y un cambio que espera aprobación con sus diferencias.
    const box = chat.getByLabel('Mensaje para ChatGPT');
    await box.fill('Cambia el saludo para que diga hola mundo');
    await box.press('Enter');
    await chat.locator('.hai-msg.is-user', { hasText: 'Cambia el saludo' }).waitFor();
    await chat.locator('.hai-msg.is-ai', { hasText: 'Voy a revisar tus archivos.' }).waitFor({ timeout: 15000 });
    await chat.locator('.hai-step[data-step="list_files"].is-done').waitFor({ timeout: 15000 });
    await chat.locator('.hai-step[data-step="read_file"].is-done', { hasText: 'Leyendo «saludo.js»' }).waitFor();
    const approval = chat.locator('.hai-step.is-waiting');
    await approval.waitFor({ timeout: 15000 });
    assert.match(await approval.locator('.hai-step-stats').textContent(), /\+1\s*−1/);
    assert.deepEqual(await approval.locator('.hai-diff-line.is-del code').allTextContents(), ['  return "hola";']);
    assert.deepEqual(await approval.locator('.hai-diff-line.is-add code').allTextContents(), ['  return "¡hola, mundo!";']);
    assert.equal(await chat.locator('.hai-send').getAttribute('aria-label'), 'Detener', 'mientras trabaja, el botón es Detener');
    if (shots) await page.screenshot({ path: path.join(shots, 'ia-aprobar.png') });
    // Lo que la IA recibió: las herramientas, el sistema y el contenido REAL del archivo del editor.
    assert.deepEqual(seen[0].tools.map(t => t.function.name), ['list_files', 'read_file', 'write_file', 'edit_file']);
    assert.equal(seen[0].model, 'gpt-5-mini');
    assert.match(seen[0].messages[0].content, /Eres ChatGPT/);
    assert.deepEqual(JSON.parse(seen[1].messages.find(m => m.role === 'tool').content), [{ name: 'saludo.js', lines: 4, active: true }]);
    assert.equal(seen[2].messages.filter(m => m.role === 'tool')[1].content, 'function saludo() {\n  return "hola";\n}\n');
    await approval.getByRole('button', { name: 'Aprobar cambio' }).click();
    await chat.locator('.hai-msg.is-ai .hai-md strong', { hasText: 'cambié' }).waitFor({ timeout: 15000 });
    assert.equal(await chat.locator('.hai-step[data-step="edit_file"]').getAttribute('class'), 'hai-step is-done');
    // El archivo del editor cambió de verdad (lo que se ve en el editor y lo que se guarda).
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('hashcodCodeEditor')).files.find(f => f.name === 'saludo.js').doc.includes('¡hola, mundo!'), null, { timeout: 5000 });
    assert.match(await page.evaluate(() => document.querySelector('section.hce .hce-host').shadowRoot.querySelector('.cm-content').textContent), /¡hola, mundo!/);
    // Medidor de contexto con el uso real que devolvió la respuesta (40 120 de 400 000 en gpt-5-mini → 10 %).
    assert.equal(await chat.locator('.hai-meter span').textContent(), '10%');
    assert.equal(await chat.locator('.hai-send').getAttribute('aria-label'), 'Enviar');
    if (shots) await page.screenshot({ path: path.join(shots, 'ia-hecho.png') });
    // La ventana es siempre clara, también con el sistema en oscuro (decisión del dueño, 2026-12-02).
    await page.emulateMedia({ colorScheme: 'dark' });
    const look = await chat.evaluate(n => { const c = s => getComputedStyle(n.querySelector(s)); return {
      win: getComputedStyle(n).backgroundColor, text: getComputedStyle(n).color, scheme: getComputedStyle(n).colorScheme,
      box: c('.hai-compose-box>textarea').backgroundColor, step: c('.hai-step').backgroundColor, diff: c('.hai-diff').backgroundColor,
      md: c('.hai-md').color, backdrop: getComputedStyle(n.parentElement).backgroundColor }; });
    assert.deepEqual(look, { win: 'rgb(255, 255, 255)', text: 'rgb(24, 24, 27)', scheme: 'light', box: 'rgb(255, 255, 255)', step: 'rgb(250, 250, 250)',
      diff: 'rgb(255, 255, 255)', md: 'rgb(24, 24, 27)', backdrop: 'rgba(250, 250, 250, 0.55)' }, 'ventana clara con el sistema en oscuro');
    if (shots) await page.screenshot({ path: path.join(shots, 'ia-clara-sistema-oscuro.png') });
    await page.emulateMedia({ colorScheme: 'light' });

    // Otro mensaje: quiere crear un archivo y la persona lo rechaza: no se crea, y la IA lo sabe.
    await box.fill('Crea un archivo de notas');
    await box.press('Enter');
    const create = chat.locator('.hai-step.is-waiting', { hasText: 'Crear «notas.txt»' });
    await create.waitFor({ timeout: 15000 });
    assert.equal(await create.locator('em').textContent(), 'nuevo');
    await create.getByRole('button', { name: 'Rechazar' }).click();
    await chat.locator('.hai-msg.is-ai', { hasText: 'no creo el archivo' }).waitFor({ timeout: 15000 });
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('hashcodCodeEditor')).files.some(f => f.name === 'notas.txt')), false, 'rechazado: no se creó');
    // La conversación se recuerda al cerrar y volver a abrir.
    await page.keyboard.press('Escape'); await chat.waitFor({ state: 'detached' });
    await page.locator('.hc-ai-orbit__item[data-ai="chatgpt"]').click(); await chat.waitFor();
    assert.ok(await chat.locator('.hai-msg.is-user').count() >= 2, 'la conversación sigue ahí');
    await chat.getByRole('button', { name: 'Conversación nueva' }).click();
    await chat.locator('.hai-empty').waitFor();

    assert.deepEqual(csp, [], 'sin bloqueos de la CSP');
    assert.deepEqual(errors, []);
    console.log('Chat de IA: se abre con el color de cada IA, claves inválidas rechazadas por Anthropic y Google de verdad (sin guardarse), modelos de la cuenta, respuesta en vivo, agente que lista/lee/edita los archivos reales del editor con diferencias y aprobación, rechazo, medidor de contexto, conversación recordada y nueva.');
  } finally {
    await browser?.close(); app?.close(); fake?.close();
    for (const p of procs) p.kill('SIGTERM');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
