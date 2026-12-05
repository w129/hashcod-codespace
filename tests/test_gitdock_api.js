'use strict';
// GitDock en Hashcod (gitdock-lib.php, gitdock-api.php, docs/GITDOCK.md), real de punta a punta y solo HTTPS: router.php por php-cgi.
//  - la ventanita del MCSI (/api/gitdock, con la sesión de la cuenta): crear token (se ve una vez), subir el .md abierto, abrirlo,
//    borrar, revocar; visitas sin cuenta y otros sitios rechazados; tope de 5 tokens;
//  - el protocolo de gitdock (/gitdock/api/*, con Bearer o X-API-Key, sin cookies) con los mismos contratos que platform_server.py:
//    health, listar con filtros, POST (201 / 409 / 400 invalid_id / 422), GET con frontmatter e integridad, PUT, DELETE,
//    sync/changes?since= (y since malo → 400), events?after=N; token malo o revocado → 401; una cuenta no ve la bóveda de otra.
//   node tests/test_gitdock_api.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const { trustedTls, httpsPhp } = require('./e2e/lib/https-front');
const tls = trustedTls();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gitdock-'));
  const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true',
    L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
    HASHCOD_STATE_DATABASE_URL: '', HASHCOD_SEAL_DATABASE_URL: '', HASHCOD_SHARED_KV_DATABASE_URL: '', HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud' };
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
  const host = app.url.replace('https://', '');
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const now = Math.floor(Date.now() / 1000), exp = now + 86400;
  const cookiesFor = uid => [
    `hashcod_auth_v1=${seal({ kind: 'auth-v1', host, uid, email: 'HC4K-GDOK-' + uid.slice(0, 4), exp, ca: 0, ep: 0 })}`,
    `hashcod_platform_period_v1=${seal({ kind: 'platform-period-v1', host, state: 'active', subscription: null, days: 10, expiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) })}`,
    `hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now })}`,
  ].join('; ');
  const ana = crypto.randomUUID(), luis = crypto.randomUUID();
  const cookie = { ana: cookiesFor(ana), luis: cookiesFor(luis) };
  const parse = async r => { const t = r.headers.get('content-type') || ''; return { status: r.status, headers: r.headers, body: t.includes('json') ? await r.json() : await r.text() }; };
  const acct = async (who, body, extra = {}) => parse(await fetch(app.url + '/api/gitdock', { method: body ? 'POST' : 'GET',
    headers: { Cookie: cookie[who] || who, 'Sec-Fetch-Site': 'same-origin', 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra },
    body: body ? JSON.stringify(body) : undefined }));
  // el protocolo: como gitdock.exe, sin cookies ni cabeceras de navegador
  const gd = async (token, method, url, body, keyHeader = false) => parse(await fetch(app.url + '/gitdock' + url, { method,
    headers: { ...(token ? (keyHeader ? { 'X-API-Key': token } : { Authorization: 'Bearer ' + token }) : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined }));
  const store = (ns, key) => path.join(root, 'data_storage', 'gitdock', ns, crypto.createHash('sha256').update(key).digest('hex') + '.json');
  const tokens = [];
  let checks = 0;
  const ok = (v, m) => { assert.ok(v, m); checks++; };
  try {
    // ---- la ventanita: sin cuenta, otro sitio, bóveda vacía
    let r = await acct('hashcod_auth_v1=nada');
    ok(r.status === 401 || r.status === 403, 'sin sesión de cuenta: rechazado (' + r.status + ')');
    r = await acct('ana', { action: 'create-token' }, { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' });
    ok(r.status === 403, 'de otro sitio: rechazado');
    r = await acct('ana');
    ok(r.status === 200 && r.body.ok && r.body.url === `https://${host}/gitdock` && r.body.tokens.length === 0 && r.body.resources.length === 0, 'bóveda vacía, dirección https');
    ok(r.body.last_event_id === 'boot-0' && r.body.limits.tokens === 5, 'límites y sin eventos');

    // ---- token: se muestra una vez; en la lista solo su prefijo
    r = await acct('ana', { action: 'create-token', label: 'Mi laptop\u0007' });
    ok(r.status === 200 && /^gdk_[A-Za-z0-9_-]{43}$/.test(r.body.created.token) && r.body.created.label === 'Mi laptop', 'token creado (etiqueta limpia)');
    const tokA = r.body.created.token; tokens.push(tokA);
    ok(r.body.tokens.length === 1 && r.body.tokens[0].prefix === tokA.slice(0, 9) && !JSON.stringify(r.body.tokens).includes(tokA), 'la lista no trae el token');
    const vaultRaw = fs.readFileSync(store('gitdock-vault', 'u:' + ana), 'utf8');
    ok(!vaultRaw.includes(tokA) && vaultRaw.includes(crypto.createHash('sha256').update('gitdock-token-v1|' + tokA).digest('hex')), 'se guarda solo la huella');
    r = await acct('luis', { action: 'create-token', label: 'luis' });
    const tokL = r.body.created.token; tokens.push(tokL);

    // ---- protocolo: health, 401s
    r = await gd(null, 'GET', '/api/health');
    ok(r.status === 200 && r.body.status === 'ok' && r.body.tls === true && r.body.resource_count === 0, 'health sin token');
    ok(r.headers.get('access-control-allow-origin') === '*', 'CORS abierto como la referencia');
    r = await gd(null, 'GET', '/api/resources');
    ok(r.status === 401 && r.body.detail.error === 'unauthorized', 'sin token: 401');
    r = await gd('gdk_' + 'A'.repeat(43), 'GET', '/api/resources');
    ok(r.status === 401 && r.body.detail.message === 'Invalid Bearer token', 'token inventado: 401');
    r = await gd(tokA, 'GET', '/api/resources');
    ok(r.status === 200 && r.body.total === 0 && r.body.mode === 'strict', 'Bearer válido: lista vacía');
    r = await (async () => parse(await fetch(app.url + '/gitdock/api/resources', { method: 'OPTIONS' })))();
    ok(r.status === 204, 'preflight OPTIONS 204');

    // ---- POST / 409 / 400 / 422
    const doc = { id: 'guia-instalacion', title: 'Guía de instalación', body: '# Guía\r\n\r\nPaso uno: instala.\r\nPaso dos: ejecuta.', category: 'engineering', language: 'markdown',
      source_repo: 'hashcod', source_url: 'http://inseguro.example/x', tags: ['setup', 'setup', 'windows'], recall_mode: 'strict', privacy_level: 'public' };
    r = await gd(tokA, 'POST', '/api/resources', doc);
    const lf = doc.body.replace(/\r\n/g, '\n'), sha = crypto.createHash('sha256').update(lf).digest('hex');
    ok(r.status === 201 && r.body.status === 'created' && r.body.path === 'resources/engineering/guia-instalacion.md' && r.body.sha256 === sha && r.body.event_id === 'evt-1', 'POST 201 con sha256 sobre LF');
    r = await gd(tokA, 'POST', '/api/resources', doc);
    ok(r.status === 409 && r.body.error === 'conflict', 'POST repetido: 409');
    r = await gd(tokA, 'POST', '/api/resources', { ...doc, id: 'Mal_Id' });
    ok(r.status === 400 && r.body.error === 'invalid_id', 'id con mayúsculas: 400 invalid_id');
    r = await gd(tokA, 'POST', '/api/resources', { ...doc, id: 'otro', title: '' });
    ok(r.status === 422 && Array.isArray(r.body.detail) && r.body.detail[0].type === 'value_error', 'sin título: 422 como pydantic');
    r = await gd(tokA, 'POST', '/api/resources', '{no json');
    ok(r.status === 422, 'JSON roto: 422');
    r = await gd(tokA, 'POST', '/api/resources', { ...doc, id: 'enorme', body: 'x'.repeat(256 * 1024 + 1) });
    ok(r.status === 413 && r.body.error === 'too_large', 'más de 256 KiB: 413');

    // ---- GET uno: frontmatter, integridad, raw_markdown
    r = await gd(tokA, 'GET', '/api/resources/guia-instalacion', undefined, true);
    ok(r.status === 200 && r.body.body === lf && r.body.frontmatter.title === 'Guía de instalación' && r.body.unsealed === false, 'GET con X-API-Key');
    ok(r.body.integrity.sha256 === sha && r.body.integrity.lines === 4 && r.body.integrity.words === 8
      && r.body.integrity.crc32 === (require('node:zlib').crc32 ? require('node:zlib').crc32(Buffer.from(lf)).toString(16).padStart(8, '0') : r.body.integrity.crc32), 'integridad como compute_integrity');
    ok(r.body.frontmatter.source_url === '' && JSON.stringify(r.body.frontmatter.tags) === '["setup","windows"]', 'enlace http descartado, etiquetas sin repetir');
    ok(r.body.raw_markdown.startsWith('---\n{') && r.body.raw_markdown.endsWith(lf), 'raw_markdown con frontmatter');
    r = await gd(tokA, 'GET', '/api/resources/no-existe');
    ok(r.status === 404 && r.body.error === 'not_found', 'GET de uno que no existe: 404');

    // ---- otra cuenta no ve nada
    r = await gd(tokL, 'GET', '/api/resources/guia-instalacion');
    ok(r.status === 404, 'luis no ve el recurso de ana');
    r = await gd(tokL, 'GET', '/api/resources');
    ok(r.body.total === 0, 'la bóveda de luis sigue vacía');

    // ---- PUT (crear y reemplazar), filtros, sync/changes, events
    const t0 = new Date(Date.now() - 2000).toISOString().replace(/\.\d+Z$/, 'Z');
    r = await gd(tokA, 'PUT', '/api/resources/notas-sql', { title: 'Notas SQL', body: 'SELECT 1;', category: 'data', language: 'sql' });
    ok(r.status === 200 && r.body.status === 'updated' && r.body.event_id === 'evt-2', 'PUT crea');
    r = await gd(tokA, 'PUT', '/api/resources/notas-sql', { title: 'Notas SQL v2', body: 'SELECT 2;', category: 'data', language: 'sql' });
    ok(r.status === 200 && r.body.sha256 === crypto.createHash('sha256').update('SELECT 2;').digest('hex'), 'PUT reemplaza');
    r = await gd(tokA, 'PUT', '/api/resources/MAL', { title: 'x' });
    ok(r.status === 400 && r.body.error === 'invalid_id', 'PUT con id malo: 400');
    r = await gd(tokA, 'GET', '/api/resources?category=data');
    ok(r.body.total === 1 && r.body.items[0].id === 'notas-sql' && r.body.items[0].title === 'Notas SQL v2' && r.body.items[0].gate_decision.allowed, 'filtro por categoría');
    r = await gd(tokA, 'GET', '/api/resources?language=markdown&repo=hashcod');
    ok(r.body.total === 1 && r.body.items[0].id === 'guia-instalacion' && r.body.items[0].excerpt.includes('Paso uno'), 'filtro por lenguaje y repo');
    r = await gd(tokA, 'GET', '/api/sync/changes?since=' + encodeURIComponent(t0));
    ok(r.status === 200 && r.body.total === 2 && r.body.since === t0 && /Z$/.test(r.body.server_time), 'sync/changes desde antes: los dos');
    r = await gd(tokA, 'GET', '/api/sync/changes?since=2999-01-01T00:00:00Z');
    ok(r.status === 200 && r.body.total === 0, 'sync/changes desde el futuro: nada');
    r = await gd(tokA, 'GET', '/api/sync/changes?since=ayer');
    ok(r.status === 400 && r.body.error === 'invalid_since', 'since malo: 400');
    r = await gd(tokA, 'GET', '/api/events?after=1');
    ok(r.body.events.length === 2 && r.body.events.every(e => e.type === 'resource.upserted' && e.resource_id === 'notas-sql') && r.body.last_event_id === 'evt-3', 'eventos después de 1');

    // ---- DELETE
    r = await gd(tokA, 'DELETE', '/api/resources/notas-sql');
    ok(r.status === 200 && r.body.status === 'deleted' && r.body.event_id === 'evt-4', 'DELETE');
    r = await gd(tokA, 'DELETE', '/api/resources/notas-sql');
    ok(r.status === 404, 'DELETE dos veces: 404');
    r = await gd(tokA, 'GET', '/api/events?after=3');
    ok(r.body.events.length === 1 && r.body.events[0].type === 'resource.deleted', 'evento de borrado');
    r = await gd(tokA, 'PATCH', '/api/resources/guia-instalacion', {});
    ok(r.status === 405, 'método no permitido: 405');
    r = await gd(tokA, 'GET', '/api/nada');
    ok(r.status === 404 && r.body.error === 'not_found', 'ruta desconocida: 404');

    // ---- la ventanita: subir el .md abierto, abrir, borrar
    r = await acct('ana', { action: 'push', name: 'Plan de Lanzamiento.md', title: 'Plan de lanzamiento', body: '# Plan\n\n- [ ] probar', tags: ['plan'] });
    ok(r.status === 200 && r.body.pushed.id === 'plan-de-lanzamiento' && r.body.pushed.status === 'updated', 'subir: id desde el nombre del archivo');
    ok(r.body.resources.some(x => x.id === 'plan-de-lanzamiento' && x.privacy_level === 'private' && x.bytes === Buffer.byteLength('# Plan\n\n- [ ] probar')), 'aparece en la lista, privado');
    r = await gd(tokA, 'GET', '/api/resources/plan-de-lanzamiento');
    ok(r.status === 200 && r.body.frontmatter.source_repo === 'hashcod-mcsi' && r.body.body === '# Plan\n\n- [ ] probar', 'gitdock lo ve por el protocolo');
    r = await acct('ana', { action: 'push', name: 'ñ.md', body: 'x' });
    ok(r.status === 200 && /^[a-z0-9][a-z0-9-]{1,79}$/.test(r.body.pushed.id), 'nombre raro → id válido (' + r.body.pushed.id + ')');
    r = await acct('ana', { action: 'pull', id: 'guia-instalacion' });
    ok(r.status === 200 && r.body.resource.body === lf && r.body.resource.title === 'Guía de instalación' && r.body.resource.sha256 === sha, 'abrir trae el cuerpo');
    r = await acct('ana', { action: 'pull', id: 'no-existe' });
    ok(r.status === 404 && r.body.ok === false, 'abrir uno que no existe');
    r = await acct('ana', { action: 'delete', id: 'guia-instalacion' });
    ok(r.status === 200 && !r.body.resources.some(x => x.id === 'guia-instalacion'), 'borrar desde la ventanita');
    r = await acct('ana', { action: 'push', name: 'x.md', title: '', body: 'x'.repeat(256 * 1024 + 5) });
    ok(r.status === 413 && r.body.ok === false, 'subir más de 256 KiB: rechazado');
    r = await acct('ana', { action: 'nada' });
    ok(r.status === 400, 'acción desconocida');

    // ---- tokens: tope de 5, revocar deja al token sin acceso
    for (let i = 0; i < 4; i++) { r = await acct('ana', { action: 'create-token', label: 'extra ' + i }); tokens.push(r.body.created.token); }
    r = await acct('ana', { action: 'create-token', label: 'sexto' });
    ok(r.status === 409 && r.body.code === 'too_many_tokens', 'sexto token: 409');
    const idA = (await acct('ana')).body.tokens.find(t => t.prefix === tokA.slice(0, 9)).id;
    r = await acct('ana', { action: 'revoke-token', id: idA });
    ok(r.status === 200 && r.body.tokens.length === 4, 'revocado');
    ok(!fs.existsSync(store('gitdock-token', crypto.createHash('sha256').update('gitdock-token-v1|' + tokA).digest('hex'))), 'su índice se borró');
    r = await gd(tokA, 'GET', '/api/resources');
    ok(r.status === 401, 'token revocado: 401');
    r = await acct('ana', { action: 'revoke-token', id: idA });
    ok(r.status === 404, 'revocar dos veces: 404');

    console.log(`gitdock API: ${checks} checks passed (real router over HTTPS)`);
  } finally {
    app.close();
    for (const u of [ana, luis]) fs.rmSync(store('gitdock-vault', 'u:' + u), { force: true });
    for (const t of tokens) fs.rmSync(store('gitdock-token', crypto.createHash('sha256').update('gitdock-token-v1|' + t).digest('hex')), { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
