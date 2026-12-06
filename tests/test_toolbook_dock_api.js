'use strict';
// Tooldock de la Toolbook (/api/toolbook, toolbook-dock-lib.php), real de punta a punta y solo HTTPS: router.php por php-cgi y un
// GitHub falso (tests/fixtures/github-fake.php) también por HTTPS con el certificado de prueba (la lib nunca habla HTTP).
//  - agregar un repositorio público por su enlace (con el token del servidor en la consulta), duplicado, privado rechazado, enlace
//    malo, GitHub limitando; los datos se limpian (sin «javascript:» de homepage);
//  - bloques de código: agregar, editar, lenguaje fuera de la lista, 64 KB, vacío; ordenar (y orden viejo → «stale» con la dock);
//    quitar; el tope de 24 repositorios;
//  - la dock es de la cuenta (otra cuenta no la ve) y se guarda (otra petición la lee igual);
//  - avatar: solo de dueños que están en tu dock, solo imágenes de verdad (por sus bytes), con nosniff;
//  - sin sesión de la plataforma → «Entrar gratis»; de otro sitio → 403.
//   node tests/test_toolbook_dock_api.js
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const { trustedTls, httpsPhp } = require('./e2e/lib/https-front');
const tls = trustedTls();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tooldock-'));
  const log = path.join(tmp, 'github.log');
  const github = await httpsPhp({ script: path.join(root, 'tests/fixtures/github-fake.php'), cwd: root, env: { GITHUB_FAKE_LOG: log }, tls });
  const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_CACHE_DIR: path.join(tmp, 'cache'), HASHCOD_SECURITY_DIR: path.join(tmp, 'security'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true',
    L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', REDIS_URL: '',
    HASHCOD_STATE_DATABASE_URL: '', HASHCOD_SEAL_DATABASE_URL: '', HASHCOD_SHARED_CLOUD_URL: 'https://127.0.0.1:9/functions/v1/hashcod-shared-cloud',
    HASHCOD_GITHUB_API: github.url, HASHCOD_GITHUB_AVATARS: github.url, HASHCOD_GITHUB_CA: tls.certPath, GITHUB_TOKEN: 'tok-de-prueba', GH_TOKEN: '' };
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
  const host = app.url.replace('https://', '');
  const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const now = Math.floor(Date.now() / 1000), exp = now + 86400;
  const cookiesFor = (uid, period = true) => [
    `hashcod_auth_v1=${seal({ kind: 'auth-v1', host, uid, email: 'HC4K-DOCK-' + uid.slice(0, 4), exp, ca: 0, ep: 0 })}`,
    period && `hashcod_platform_period_v1=${seal({ kind: 'platform-period-v1', host, state: 'active', subscription: null, days: 10, expiresAt: exp, trialEndsAt: exp, token: crypto.randomUUID() + '.' + 'x'.repeat(43) })}`,
    `hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: now })}`,
  ].filter(Boolean).join('; ');
  const ana = crypto.randomUUID(), luis = crypto.randomUUID();
  const cookie = { ana: cookiesFor(ana), luis: cookiesFor(luis) };
  const call = async (who, method, url, body, extra = {}) => {
    const r = await fetch(app.url + url, { method, headers: { Cookie: typeof who === 'string' && cookie[who] ? cookie[who] : who, 'Sec-Fetch-Site': 'same-origin', 'X-Requested-With': 'XMLHttpRequest',
      ...(body ? { 'Content-Type': 'application/json' } : {}), ...extra }, body: body ? JSON.stringify(body) : undefined });
    const type = r.headers.get('content-type') || '';
    return { status: r.status, headers: r.headers, body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) };
  };
  const post = (who, body) => call(who, 'POST', '/api/toolbook', body);
  const dockFile = uid => path.join(root, 'data_storage', 'toolbook-dock', crypto.createHash('sha256').update('u:' + uid).digest('hex') + '.json');
  const avatars = ['4242', '777'].map(id => path.join(root, 'data_storage', 'toolbook-avatars', id + '.img'));
  avatars.forEach(f => fs.rmSync(f, { force: true }));
  const githubCalls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
  let checks = 0;
  const ok = (v, m) => { assert.ok(v, m); checks++; };
  try {
    // ---- empty dock
    let r = await call('ana', 'GET', '/api/toolbook');
    ok(r.status === 200 && r.body.ok && r.body.items.length === 0 && r.body.limits.repos === 24 && r.body.limits.code === 24 && r.body.langs.includes('typescript'), 'empty dock with its limits');

    // ---- add a public repository by its link (the server asks GitHub, with its token)
    r = await post('ana', { action: 'add-repo', url: 'https://github.com/acme/rocket/tree/main/src' });
    ok(r.status === 200 && r.body.added && r.body.items.length === 1, 'repo added from a deep link');
    const rocket = r.body.items[0];
    ok(rocket.type === 'repo' && rocket.repo.fullName === 'acme/rocket' && rocket.repo.owner === 'acme' && rocket.repo.ownerId === 4242 && rocket.repo.ownerType === 'Organization', 'repo identity');
    ok(rocket.repo.stars === 1234 && rocket.repo.forks === 56 && rocket.repo.watchers === 7 && rocket.repo.issues === 3 && rocket.repo.license === 'MIT' && rocket.repo.language === 'TypeScript', 'repo numbers');
    ok(rocket.repo.homepage === '' && rocket.repo.topics.join() === 'ui,react,dock' && rocket.repo.pushedAt === '2026-11-30T12:00:00Z', 'a «javascript:» homepage is dropped; topics and dates kept');
    const calls = githubCalls();
    ok(calls.length === 1 && calls[0].path === '/repos/acme/rocket' && calls[0].auth === 'Bearer tok-de-prueba' && /tooldock/.test(calls[0].ua), 'one GitHub call, with the server token');

    // ---- refused: duplicate (any spelling), private, bad link, not found, GitHub limiting
    r = await post('ana', { action: 'add-repo', url: 'ACME/Rocket.git' });
    ok(r.status === 409 && r.body.code === 'duplicate', 'duplicate refused without asking GitHub');
    ok(githubCalls().length === 1, 'the duplicate never reached GitHub');
    r = await post('ana', { action: 'add-repo', url: 'https://github.com/acme/secret' });
    ok(r.status === 404 && r.body.code === 'not_found' && /privado/.test(r.body.error), 'a private repository is refused even if the token sees it');
    for (const bad of ['https://gitlab.com/a/b', 'http://github.com/acme/rocket', 'acme', 'https://github.com/-bad/x', '../../etc/passwd'])
      ok((await post('ana', { action: 'add-repo', url: bad })).body.code === 'bad_url', `bad link refused: ${bad}`);
    r = await post('ana', { action: 'add-repo', url: 'acme/nope' });
    ok(r.status === 404 && r.body.code === 'not_found', 'unknown repository');
    r = await post('ana', { action: 'add-repo', url: 'acme/limit' });
    ok(r.status === 503 && r.body.code === 'rate_limited', 'GitHub rate limit explained');

    r = await post('ana', { action: 'add-repo', url: 'github.com/lune/notes' });
    ok(r.status === 200 && r.body.items[1].repo.homepage === 'https://lune.example' && r.body.items[1].repo.ownerType === 'User', 'second repository, https homepage kept');

    // ---- code blocks
    r = await post('ana', { action: 'add-code', title: '  Hola   mundo ', lang: 'TypeScript', code: 'const a = 1;\r\nconsole.log(a);\r\n' });
    ok(r.status === 200 && r.body.items.length === 3, 'code block added');
    const block = r.body.items[2];
    ok(block.type === 'code' && block.title === 'Hola mundo' && block.lang === 'typescript' && block.code === 'const a = 1;\nconsole.log(a);\n', 'title tidied, language lower-cased, CRLF → LF');
    for (const [bad, code] of [[{ title: '', lang: 'go', code: 'x' }, 'title_required'], [{ title: 'a', lang: 'cobol', code: 'x' }, 'bad_lang'], [{ title: 'a', lang: 'go', code: '  \n' }, 'code_required'],
      [{ title: 'x'.repeat(81), lang: 'go', code: 'x' }, 'title_long'], [{ title: 'a', lang: 'go', code: 'x'.repeat(64 * 1024 + 1) }, 'code_long']])
      ok((await post('ana', { action: 'add-code', ...bad })).body.code === code, `code block refused: ${code}`);
    r = await post('ana', { action: 'update-code', id: block.id, code: 'print("hola")', lang: 'python' });
    ok(r.status === 200 && r.body.items[2].code === 'print("hola")' && r.body.items[2].lang === 'python' && r.body.items[2].title === 'Hola mundo', 'code block edited; untouched fields kept');

    // ---- order (drag in the dock), and an old order from another tab
    const ids = r.body.items.map(i => i.id);
    r = await post('ana', { action: 'order', ids: [ids[2], ids[0], ids[1]] });
    ok(r.status === 200 && r.body.items.map(i => i.id).join() === [ids[2], ids[0], ids[1]].join(), 'new order saved');
    r = await post('ana', { action: 'order', ids: [ids[0], ids[1]] });
    ok(r.status === 409 && r.body.code === 'stale' && r.body.items.length === 3, 'an order missing an item is refused and the dock comes back');

    // ---- the dock belongs to the account, and is kept
    r = await call('luis', 'GET', '/api/toolbook');
    ok(r.status === 200 && r.body.items.length === 0, 'another account does not see it');
    r = await call('ana', 'GET', '/api/toolbook');
    ok(r.body.items.map(i => i.id).join() === [ids[2], ids[0], ids[1]].join() && fs.existsSync(dockFile(ana)), 'read back in the saved order');

    // ---- avatars: only owners in your dock, only real images
    r = await call('ana', 'GET', '/api/toolbook/avatar?id=4242');
    ok(r.status === 200 && r.headers.get('content-type') === 'image/png' && r.headers.get('x-content-type-options') === 'nosniff' && r.body.subarray(0, 4).toString('latin1') === '\x89PNG', 'owner avatar served as PNG');
    ok(/sandbox/.test(r.headers.get('content-security-policy')), 'avatar CSP sandbox');
    const before = githubCalls().length;
    await call('ana', 'GET', '/api/toolbook/avatar?id=4242');
    ok(githubCalls().length === before, 'second time from the local cache');
    ok((await call('luis', 'GET', '/api/toolbook/avatar?id=4242')).status === 404, 'not in your dock: no avatar (no open proxy)');
    ok((await call('ana', 'GET', '/api/toolbook/avatar?id=777')).status === 404, 'an «image» that is really SVG/HTML is refused by its bytes');
    ok((await call('ana', 'GET', '/api/toolbook/avatar?id=abc')).status === 404, 'bad id');

    // ---- remove
    r = await post('ana', { action: 'remove', id: ids[0] });
    ok(r.status === 200 && r.body.items.length === 2 && !r.body.items.some(i => i.id === ids[0]), 'removed');
    ok((await post('ana', { action: 'remove', id: ids[0] })).body.code === 'missing', 'removing twice');
    ok((await post('ana', { action: 'nope' })).body.code === 'bad_action', 'unknown action');

    // ---- the cap of 24 repositories (filled straight in the stored dock, then one more through the API)
    const stored = JSON.parse(fs.readFileSync(dockFile(ana), 'utf8'));
    for (let i = stored.items.filter(x => x.type === 'repo').length; i < 24; i++) stored.items.push({ type: 'repo', id: 'f' + i, addedAt: now, repo: { fullName: `fill/r${i}`, ownerId: 1 } });
    fs.writeFileSync(dockFile(ana), JSON.stringify(stored));
    r = await post('ana', { action: 'add-repo', url: 'acme/rocket' });
    ok(r.status === 409 && r.body.code === 'full', 'the 25th repository is refused');

    // ---- guards: no platform session → «Entrar gratis»; another site → refused
    r = await call(cookiesFor(crypto.randomUUID(), false), 'GET', '/api/toolbook');
    ok(r.status === 403 && /^platform_period/.test(String(r.body.code || '')), 'without a platform session: asks to enter');
    r = await call('ana', 'POST', '/api/toolbook', { action: 'remove', id: ids[1] }, { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' });
    ok(r.status === 403, 'cross-site refused');
    ok((await call('ana', 'GET', '/api/toolbook')).body.items.some(i => i.id === ids[1]), 'and nothing was removed');

    console.log(`tooldock API: ${checks} checks passed (real router over HTTPS, fake GitHub over HTTPS)`);
  } finally {
    app.close(); github.close();
    [dockFile(ana), dockFile(luis), ...avatars].forEach(f => fs.rmSync(f, { force: true }));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exit(1); });
