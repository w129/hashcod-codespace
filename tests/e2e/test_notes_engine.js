'use strict';
// Notas de punta a punta, todo real (docs/NOTES.md): el bloque /api/notes/* del Caddyfile de producción (solo cambian los
// puertos) con Caddy real por https, el router PHP real (php -S, como en docker-entrypoint.sh) como puerta forward_auth, y el
// motor en Go compilado aquí, solo por https con TLS mutuo con los certificados de scripts/notes-tls.sh.
//
// Comprueba: sin sesión 401; cabeceras X-Notes-* falsas del navegador se borran; con sesión, guardar y leer una página con
// texto tipado (Span[], nunca HTML); una subida real de Hashcod Send deja su código en Notas › Códigos; al motor no se llega
// sin certificado de cliente ni por http.
//
//   node tests/e2e/test_notes_engine.js            (CADDY_BIN=<ruta> si caddy no está en el PATH)
//   NOTES_TEST_PG=postgres://… node tests/e2e/…    (mismo flujo con PostgreSQL en PHP y en el motor)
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

/** El bloque «handle /api/notes/* { … }» tal como está en el Caddyfile, con los puertos de esta prueba. */
function notesBlock(phpPort, enginePort) {
  const src = fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8');
  const start = src.indexOf('\thandle /api/notes/* {');
  assert(start > 0, 'el Caddyfile tiene el bloque de Notas');
  let depth = 0, end = start;
  // Los marcadores de Caddy ({$VAR:…}, {http.request…}) abren y cierran su propia llave: contar todas basta.
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { end = i + 1; break; }
  }
  const block = src.slice(start, end);
  assert(block.includes('reverse_proxy 127.0.0.1:8096') && block.includes('forward_auth 127.0.0.1:8001'), 'puertos de producción en el bloque');
  return block.replace('forward_auth 127.0.0.1:8001', `forward_auth 127.0.0.1:${phpPort}`).replace('reverse_proxy 127.0.0.1:8096', `reverse_proxy 127.0.0.1:${enginePort}`);
}

(async () => {
  const caddy = process.env.CADDY_BIN || which('caddy');
  assert(caddy && fs.existsSync(caddy), 'falta Caddy: instala caddy o pasa CADDY_BIN (la prueba no simula el proxy)');
  assert(which('go'), 'falta Go para compilar el motor');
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

    const [phpPort, enginePort, caddyPort] = await Promise.all([freePort(), freePort(), freePort()]);
    const pg = (process.env.NOTES_TEST_PG || '').trim();
    const shared = { HASHCOD_NOTES_DIR: path.join(tmp, 'notes'), HASHCOD_STATE_DATABASE_URL: pg || 'off' };
    if (pg) execFileSync('psql', [pg, '-qc', 'DROP TABLE IF EXISTS hc_notes_outbox'], { stdio: 'pipe' });
    const engine = start(engineBin, ['-addr', `127.0.0.1:${enginePort}`, '-tls-cert', path.join(tlsDir, 'server.pem'), '-tls-key', path.join(tlsDir, 'server.key'), '-client-ca', path.join(tlsDir, 'ca.pem')],
      { env: { ...process.env, ...shared } }, 'motor');

    // 2) PHP como en producción (php -S en loopback, detrás de Caddy).
    const env = { ...process.env, ...shared, HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
      RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '', HASHCOD_PEAK_OFF: '1' };
    const php = start('php', ['-S', `127.0.0.1:${phpPort}`, 'router.php'], { cwd: root, env }, 'php');

    // 3) Caddy por https con el bloque real de Notas; el resto va a PHP.
    const caddyfile = path.join(tmp, 'Caddyfile');
    fs.writeFileSync(caddyfile, `{\n\tadmin off\n\tauto_https off\n\tskip_install_trust\n}\nhttps://127.0.0.1:${caddyPort} {\n\ttls ${path.join(process.env.HASHCOD_TEST_TLS_DIR, 'cert.pem')} ${path.join(process.env.HASHCOD_TEST_TLS_DIR, 'key.pem')}\n${notesBlock(phpPort, enginePort)}\n\thandle {\n\t\treverse_proxy 127.0.0.1:${phpPort}\n\t}\n}\n`);
    start(caddy, ['run', '--config', caddyfile, '--adapter', 'caddyfile'], { env: { ...process.env, HASHCOD_NOTES_TLS_DIR: tlsDir, XDG_DATA_HOME: tmp, XDG_CONFIG_HOME: tmp } }, 'caddy');

    const base = `https://127.0.0.1:${caddyPort}`, host = `127.0.0.1:${caddyPort}`;
    await until(async () => (await fetch(base + '/robots.txt')).status > 0, 20000, 'Caddy y PHP');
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

    // 6) Con sesión de cuenta (cookie sellada como la emite la plataforma).
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
    const now = Math.floor(Date.now() / 1000);
    const cookieFor = uid => [
      `hashcod_auth_v1=${seal({ kind: 'auth-v1', host, uid, email: 'HC4K-NOTES-E2E', exp: now + 3600, ca: 0, ep: 0 })}`,
      `hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now })}`,
      // periodo de la plataforma con Premium+, como lo sella platform-period-api.php (Hashcod Send lo exige)
      `hashcod_platform_period_v1=${seal({ kind: 'platform-period-v1', host, token: 'notes-e2e-' + uid, state: 'active', days: 10, expiresAt: now + 86400, proExpiresAt: now + 864000, trialEndsAt: 0 })}`,
    ].join('; ');
    const alice = { ...xhr, Cookie: cookieFor(crypto.randomUUID()) }, bob = { ...xhr, Cookie: cookieFor(crypto.randomUUID()) };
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
    assert.equal(finished.savedToNotes, true, 'con sesión, el servidor guarda el código en Notas');
    r = await fetch(base + '/api/notes/workspace', { headers: alice });
    const ws1 = await r.json();
    assert.equal(ws1.newCodes, 1, 'el motor recoge el código de la bandeja de salida al abrir Notas');
    r = await fetch(base + '/api/notes/page?id=codes', { headers: alice });
    const codes = (await r.json()).page.codes;
    assert.equal(codes.length, 1);
    assert.equal(codes[0].code.replace(/[^A-Z0-9]/gi, ''), String(created.code).replace(/[^A-Z0-9]/gi, ''), 'el mismo código del paquete');
    assert.deepEqual(codes[0].names, ['hola.txt']);
    assert.equal((await (await fetch(base + '/api/notes/workspace', { headers: alice })).json()).newCodes, 0, 'no se aplica dos veces');
    assert.equal((await (await fetch(base + '/api/notes/page?id=codes', { headers: bob })).json()).page, undefined, 'Bob no ve los códigos de Alice');

    // Sin sesión, Send sigue funcionando y dice la verdad: no guardó nada en Notas.
    // Mismas cookies de plataforma pero sin la de cuenta (hashcod_auth_v1).
    const anonHeaders = { ...xhr, Cookie: cookieFor('anon').split('; ').filter(c => !c.startsWith('hashcod_auth_v1=')).join('; ') };
    const anon = body => fetch(base + '/api/hashcod-send', { method: 'POST', headers: { ...anonHeaders, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const c2 = await (await anon({ action: 'create', note: '', device: 'e2e', files: [{ name: 'a.txt', size: 1, type: 'text/plain', path: '' }] })).json();
    const f2 = new FormData();
    for (const [k, v] of Object.entries({ action: 'chunk', code: c2.code, ownerToken: c2.ownerToken, index: '0', offset: '0' })) f2.append(k, v);
    f2.append('chunk', new Blob([Buffer.from('x')]), 'chunk');
    assert.equal((await fetch(base + '/api/hashcod-send', { method: 'POST', headers: anonHeaders, body: f2 })).status, 200);
    const fin2 = await (await anon({ action: 'finish', code: c2.code, ownerToken: c2.ownerToken })).json();
    assert.equal(fin2.ok, true); assert.equal(fin2.savedToNotes, false, 'sin sesión no se guarda en Notas');

    // Hashcod Send guarda en data_storage/hashcod-send: se borran los dos paquetes de prueba.
    for (const c of [created, c2]) assert.equal((await sendPost({ action: 'delete', code: c.code, ownerToken: c.ownerToken })).status, 200);
    console.log(`Notas e2e (${pg ? 'PostgreSQL' : 'carpeta'}): Caddy real con el bloque de producción, puerta PHP, motor por https con TLS mutuo; 401 sin sesión, cabeceras falsas borradas, texto tipado sin HTML, Hashcod Send → Notas › Códigos una vez, cuentas aisladas, motor inaccesible sin certificado o por http.`);
    if (engine.exitCode !== null || php.exitCode !== null) throw new Error('un proceso terminó antes de tiempo');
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
