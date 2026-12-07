// Administrator dual entry through the real PHP router: ML-DSA-87 signature AND a WebAuthn passkey, per-action passkey proofs and the
// hash-chained audit log. The passkey is a software authenticator built here (a real P-256 key that produces real attestation and
// assertion structures); the administrator key is a throw-away ML-DSA-87 key. Needs python3 with pqcrypto on PATH.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http'), crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const tool = path.join(root, 'scripts/mldsa87_access.py');
const keygen = () => JSON.parse(execFileSync('python3', [tool, 'keygen-json']).toString());
const sign = (secretB64, message) => JSON.parse(execFileSync('python3', [tool, 'sign-json'], { input: JSON.stringify({ secret_key_b64: secretB64, message }) }).toString()).signature_b64;
const owner = keygen();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-dual-'));
const RP = 'hashcodcodespace.dev', ORIGIN = 'https://' + RP;
const baseEnv = { ...process.env, HASHCOD_ADMIN_PUBKEY_B64: owner.public_key_b64, L8_AUTH_PEPPER: 'p'.repeat(40), RENDER: 'true', HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_STATE_DATABASE_URL: '' };
const start = (port, extra = {}) => spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env: { ...baseEnv, ...extra }, stdio: 'ignore' });
const port = 19300 + Math.floor(Math.random() * 300);
const server = start(port), glass = start(port + 400, { HASHCOD_ADMIN_DUAL: 'off' });

const b64u = b => Buffer.from(b).toString('base64url');
const sha256 = b => crypto.createHash('sha256').update(b).digest();
// ---- CBOR encoder (just what an attestation needs)
const head = (major, n) => n < 24 ? Buffer.from([major << 5 | n]) : n < 256 ? Buffer.from([major << 5 | 24, n]) : Buffer.from([major << 5 | 25, n >> 8, n & 255]);
const cbor = v => typeof v === 'number' ? (v >= 0 ? head(0, v) : head(1, -1 - v)) : Buffer.isBuffer(v) ? Buffer.concat([head(2, v.length), v]) : typeof v === 'string' ? Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)])
  : v instanceof Map ? Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]) : (() => { throw new Error('cbor'); })();
// ---- a software passkey
function authenticator({ uv = true } = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const id = crypto.randomBytes(32); let counter = 0;
  const flags = extra => 0x01 | (uv ? 0x04 : 0) | extra;
  const data = (extra, tail = Buffer.alloc(0), count = ++counter) => { const c = Buffer.alloc(4); c.writeUInt32BE(count); return Buffer.concat([sha256(RP), Buffer.from([flags(extra)]), c, tail]); };
  const client = (type, challenge, origin = ORIGIN) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id: b64u(id),
    create(options, { origin } = {}) {
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const len = Buffer.alloc(2); len.writeUInt16BE(id.length);
      const authData = data(0x40, Buffer.concat([Buffer.alloc(16), len, id, cose]), 0);
      return { token: options.token, label: 'Llave de prueba', clientDataJSON: b64u(client('webauthn.create', options.challenge, origin)), attestationObject: b64u(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]))) };
    },
    get(options, { origin, count, key = privateKey } = {}) {
      const authData = data(0, Buffer.alloc(0), count), cd = client('webauthn.get', options.challenge, origin);
      return { token: options.token, id: b64u(id), clientDataJSON: b64u(cd), authenticatorData: b64u(authData), signature: b64u(crypto.sign('sha256', Buffer.concat([authData, sha256(cd)]), key)) };
    },
    privateKey,
  };
}

// A different address for the platform's general rate limiter on every run (it keeps its counters on disk and trusts X-Forwarded-For from loopback);
// the admin's own address is the edge header below. The per-address lock files of earlier runs are cleared first.
const xff = () => '10.' + [1, 2, 3].map(() => crypto.randomInt(1, 250)).join('.');   // per request: this test is not about the general limiter
for (let o = 1; o <= 9; o++) fs.rmSync(path.join(root, 'data_storage/security', 'admin-key-' + crypto.createHash('sha256').update(`38.196.115.${o}`).digest('hex').slice(0, 24) + '.json'), { force: true });
const net = (octet, cookie) => ({ Host: RP, Origin: ORIGIN, 'X-Forwarded-For': xff(), 'X-L8-Render-CF-IP': `38.196.115.${octet}`, 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) });
const call = (p, method, route, body, headers) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port: p, path: route.startsWith('/') ? route : '/api/admin-device/' + route, method, headers: { ...headers, ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
    let text = ''; res.on('data', c => { text += c; });
    res.on('end', () => { let json = {}; try { json = JSON.parse(text || '{}'); } catch { /* not json */ } resolve({ status: res.statusCode, rawCookies: res.headers['set-cookie'] || [], cookies: (res.headers['set-cookie'] || []).map(c => c.split(';')[0]).filter(c => !/=$|=deleted$/.test(c)), json }); });
  });
  req.on('error', reject); if (data) req.write(data); req.end();
});
const post = (route, body, headers, p = port) => call(p, 'POST', route, body, headers);
const status = async (headers, p = port) => (await call(p, 'GET', 'status', undefined, headers)).json;
const jar = (...sets) => sets.flat().join('; ');
// the first proof: challenge → ML-DSA signature
const keyStep = async (octet, p = port) => { const c = (await post('key-challenge', {}, net(octet), p)).json; return post('key', { token: c.token, signature: sign(owner.secret_key_b64, c.message) }, net(octet), p); };
// both proofs
const enter = async (octet, device) => {
  const k = await keyStep(octet); assert.equal(k.json.passkeyRequired, true);
  const half = jar(k.cookies);
  const options = (await post('passkey-challenge', {}, net(octet, half))).json;
  const r = await post('passkey', device.get(options), net(octet, half));
  assert.equal(r.status, 200, 'both proofs open the admin: ' + JSON.stringify(r.json)); assert.equal(r.json.via, 'dual');
  return jar(r.cookies);
};

(async () => {
  try {
    for (let i = 0; i < 60; i++) { try { await status(net(1)); await status(net(1), port + 400); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
    const device = authenticator();

    // --- 1. nothing enrolled: the key alone still opens the admin (nobody is locked out by this deployment)
    assert.equal((await status(net(1))).dual, false);
    const first = await keyStep(1); assert.equal(first.status, 200); assert.deepEqual([first.json.authenticated, first.json.via, first.json.dual], [true, 'key', false]);
    let session = jar(first.cookies);
    assert.equal((await status(net(1, session))).authenticated, true);
    { const r = await post('action-challenge', { action: 'account-delete', target: 'x' }, net(1, session)); assert.equal(r.json.required, false, 'no per-action proof before a passkey exists: ' + r.status + ' ' + JSON.stringify(r.json) + ' jar=' + session.slice(0, 80)); }

    // --- 2. enrolling a passkey needs the administrator key in this session; a bad registration stores nothing
    assert.equal((await post('passkey-register-options', {}, net(1))).status, 403, 'no session, no enrollment');
    let options = (await post('passkey-register-options', {}, net(1, session))).json;
    assert.equal(options.rp.id, RP); assert.equal(Buffer.from(options.challenge, 'base64url').length, 32);
    assert.equal((await post('passkey-register', device.create(options, { origin: 'https://evil.example' }), net(1, session))).status, 400, 'another origin cannot enroll');
    assert.equal((await post('passkey-register', device.create(options), net(1, session))).status, 400, 'that challenge was burned by the failed attempt');
    options = (await post('passkey-register-options', {}, net(1, session))).json;
    { const r = await post('passkey-register', authenticator({ uv: false }).create(options), net(1, session)); assert.equal(r.status, 400, 'a key without user verification is refused: ' + JSON.stringify(r.json) + JSON.stringify(options).slice(0,200)); }
    assert.equal((await status(net(1, session))).dual, false, 'still not armed');
    options = (await post('passkey-register-options', {}, net(1, session))).json;
    const enrolled = await post('passkey-register', device.create(options), net(1, session));
    assert.equal(enrolled.status, 200, JSON.stringify(enrolled.json)); assert.deepEqual([enrolled.json.dual, enrolled.json.reenter], [true, true]);

    // --- 3. armed: the key-only session is over, and the key alone opens nothing
    assert.deepEqual([(await status(net(1, session))).authenticated, (await status(net(1, session))).dual], [false, true], 'the old key-only ticket no longer counts');
    assert.equal((await call(port, 'GET', '/api/admin/accounts', undefined, net(1, session))).status, 403);
    const half = await keyStep(2);
    assert.deepEqual([half.status, half.json.authenticated, half.json.passkeyRequired], [200, false, true]);
    const halfJar = jar(half.cookies);
    assert(halfJar.includes('hashcod_admin_half') && !halfJar.includes('admin_ticket'), 'only the 3-minute half cookie: ' + halfJar);
    assert.deepEqual([(await status(net(2, halfJar))).authenticated, (await status(net(2, halfJar))).passkeyPending], [false, true]);
    assert.equal((await call(port, 'GET', '/api/admin/accounts', undefined, net(2, halfJar))).status, 403, 'the key alone reaches no admin data');
    assert.equal((await post('passkey-challenge', {}, net(2))).status, 403, 'no passkey challenge without the first proof');
    assert.equal((await post('passkey-challenge', {}, net(3, halfJar))).status, 403, 'the half cookie is bound to the address');

    // --- 4. the second proof, and everything that must not pass for it
    const chal = async () => (await post('passkey-challenge', {}, net(2, halfJar))).json;
    const refused = async (assertion, why, headers = net(2, halfJar)) => { const r = await post('passkey', assertion, headers); assert.equal(r.status, 403, why + ' -> ' + r.status + ' ' + JSON.stringify(r.json)); assert.equal(r.cookies.some(c => c.includes('admin_ticket')), false, why); };
    await refused(device.get(await chal(), { origin: 'https://hashcodcodespace.dev.evil.example' }), 'a phishing origin');
    await refused(authenticator().get(await chal()), 'a passkey that was never enrolled');
    await refused(device.get(await chal(), { key: crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey }), 'the right credential id signed by another key');
    const good = device.get(await chal());
    const open = await post('passkey', good, net(2, halfJar));
    assert.equal(open.status, 200, JSON.stringify(open.json)); assert.deepEqual([open.json.authenticated, open.json.via, open.json.dual], [true, 'dual', true]);
    session = jar(open.cookies);
    assert.equal((await status(net(2, session))).authenticated, true);
    // the session lasts 24 h (ADMIN_SESSION_TTL, owner request): what the client is told and what the signed ticket itself carries
    assert.equal(open.json.expiresIn, 86400);
    const ticket = JSON.parse(Buffer.from(decodeURIComponent(open.cookies.find(c => c.includes('admin_ticket')).split('=')[1]).split('.')[0], 'base64url').toString());
    assert(Math.abs(ticket.exp - (Date.now() / 1000 + 86400)) < 30 && ticket.via === 'dual', 'ticket: ' + JSON.stringify({ exp: ticket.exp - Math.floor(Date.now() / 1000), via: ticket.via }));
    assert.notEqual((await call(port, 'GET', '/api/admin/accounts', undefined, net(2, session))).status, 403, 'admin data opens with both proofs');
    await refused(good, 'replaying the accepted assertion');
    // (the half cookie is still inside its 3 minutes: these are judged on the assertion alone)
    await refused({ ...device.get(await chal()), authenticatorData: b64u(Buffer.concat([sha256(RP), Buffer.from([0x01]), Buffer.alloc(4)])) }, 'user verification missing');
    const stale = await chal(); const other = await chal();
    await refused({ ...device.get(stale), token: other.token }, 'an assertion for another challenge');

    assert.equal((await status(net(9, session))).authenticated, false, 'the dual ticket is bound to the address too');
    // a cloned credential shows up as a counter that does not advance
    const again = await keyStep(4); const againJar = jar(again.cookies);
    await refused(device.get((await post('passkey-challenge', {}, net(4, againJar))).json, { count: 1 }), 'a signature counter that went backwards', net(4, againJar));
    // the CodeKey notebook is no longer an entry
    const codekey = await post('verify', { filename: 'x.ipynb', notebook: '{}' }, net(5));
    assert.equal(codekey.status, 403, 'the CodeKey opens nothing');

    // --- 5. per-action proof: destructive routes need a passkey assertion for that exact action and target
    const uid = crypto.randomUUID(), other2 = crypto.randomUUID();
    const del = (id, token, cookie = session) => call(port, 'POST', '/api/admin/account-delete', { id, email: '' }, { ...net(2, cookie), ...(token ? { 'X-Hashcod-Admin-Action': token } : {}) });
    const need = await del(uid); assert.deepEqual([need.status, need.json.code], [428, 'action_proof_required']);
    const prove = async (action, target) => { const c = (await post('action-challenge', { action, target }, net(2, session))).json; assert.equal(c.required, true); const r = await post('action', device.get(c), net(2, session)); assert.equal(r.status, 200, JSON.stringify(r.json)); return r.json.actionToken; };
    assert.equal((await post('action-challenge', { action: 'drop-database', target: uid }, net(2, session))).status, 400, 'only known actions');
    for (const action of ['minired-assign', 'market-tick', 'dokploy-app-delete']) {   // protegidas con adminRequireAction: la llave tiene que poder firmarlas
      const c = await post('action-challenge', { action, target: uid }, net(2, session));
      assert.equal(c.status, 200, action + ': ' + JSON.stringify(c.json)); assert.equal(c.json.required, true, action);
      const r = await post('action', device.get(c.json), net(2, session));
      assert.equal(r.status, 200, action + ': ' + JSON.stringify(r.json)); assert.ok(r.json.actionToken, action);
    }
    assert.equal((await post('action-challenge', { action: 'account-delete', target: uid }, net(2, halfJar))).status, 403, 'no action proofs without the dual session');
    const token = await prove('account-delete', uid);
    assert.equal((await del(other2, token)).status, 428, 'a proof for one account does not delete another');
    assert.equal((await call(port, 'POST', '/api/admin/pro-grant', { id: uid, email: '', plan: 'month' }, { ...net(2, session), 'X-Hashcod-Admin-Action': await prove('pro-revoke', uid) })).status, 428, 'a proof for one action does not perform another');
    const done = await del(uid, await prove('account-delete', uid));
    assert.notEqual(done.status, 428, 'with the proof the request reaches the account service: ' + done.status); assert.notEqual(done.status, 403);
    const once = await prove('account-delete', uid);
    assert.notEqual((await del(uid, once)).status, 428); assert.equal((await del(uid, once)).status, 428, 'an action token works once');

    let audit;
    // --- 5b. RaaS prices (Negocio › Precios RaaS): reading needs the administrator; each change needs a proof for that exact tool
    const pricesFile = path.join(root, 'data_storage/platform-raas/prices.json');
    const pricesBefore = fs.existsSync(pricesFile) ? fs.readFileSync(pricesFile) : null;
    try {
      const prices = (body, token, cookie = session, extra = {}) => call(port, body === undefined ? 'GET' : 'POST', '/api/admin/raas-prices', body, { ...net(2, cookie), 'X-Forwarded-Proto': 'https', ...(token ? { 'X-Hashcod-Admin-Action': token } : {}), ...extra });
      assert.equal((await prices(undefined, null, '')).status, 403, 'prices: not the administrator, refused');
      const list = await prices();
      assert.equal(list.status, 200, JSON.stringify(list.json));
      assert.equal(list.json.tools.find(t => t.key === '3-2').price, 1.99, 'Hashcod Craft starts at US$1.99');
      { const r = await prices({ key: '3-2', usd: 2.5 }); assert.equal(r.status, 428, 'a price change needs a proof: ' + JSON.stringify(r.json)); }
      assert.equal((await prices({ key: '3-2', usd: 2.5 }, await prove('raas-price', '1-1'))).status, 428, 'a proof for another tool does not change this one');
      assert.equal((await prices({ key: '3-2', usd: 2.5 }, await prove('raas-payment', '3-2'))).status, 428, 'a proof for another action does not change a price');
      assert.equal((await prices({ key: '3-2', usd: 2.5 }, await prove('raas-price', '3-2'), session, { 'Sec-Fetch-Site': 'cross-site' })).status, 403, 'cross-site: refused');
      const bad = await prices({ key: '3-2', usd: 500 }, await prove('raas-price', '3-2'));
      assert.deepEqual([bad.status, bad.json.error], [400, 'El precio debe estar entre US$0.00 y US$100.00.'], 'over the cap: refused');
      const once = await prove('raas-price', '3-2');
      const set = await prices({ key: '3-2', usd: 2.5 }, once);
      assert.equal(set.status, 200, JSON.stringify(set.json));
      assert.equal(set.json.price, 2.5); assert.equal(set.json.tools.find(t => t.key === '3-2').changed, true);
      assert.deepEqual([set.json.log[0].key, set.json.log[0].from, set.json.log[0].to], ['3-2', 1.99, 2.5], 'the change is in the history');
      assert.equal((await prices({ key: '3-2', usd: 2 }, once)).status, 428, 'a price proof works once');
      const back = await prices({ key: '3-2', usd: null }, await prove('raas-price', '3-2'));
      assert.deepEqual([back.status, back.json.price, back.json.tools.find(t => t.key === '3-2').changed], [200, 1.99, false], 'reset to the starting price');
      // Once per admin session (owner, 2026-12-03): the first price proof also leaves a grant cookie, and then no change of price asks again.
      assert.equal((await prices()).json.keyRequired, true, 'before confirming, the page knows the key will be asked once');
      const ask = (await post('action-challenge', { action: 'raas-price', target: '3-2' }, net(2, session))).json;
      const proved = await post('action', device.get(ask), net(2, session));
      const raw = proved.rawCookies.find(c => c.includes('admin_grant_raas_price'));
      assert.ok(raw && /HttpOnly/i.test(raw) && /SameSite=Strict/i.test(raw) && /Secure/i.test(raw) && /Path=\//i.test(raw), 'grant cookie: HttpOnly, Secure, SameSite=Strict: ' + raw);
      assert.ok(proved.json.grantedUntil > Date.now() / 1000 + 3600, 'the grant lasts the admin session: ' + proved.json.grantedUntil);
      const granted = jar(session, proved.cookies.filter(c => c.includes('admin_grant_raas_price')));
      const state = (await prices(undefined, null, granted)).json;
      assert.deepEqual([state.keyRequired, state.grantedUntil], [false, proved.json.grantedUntil], 'with the grant the page says no key is needed');
      for (const [key, usd] of [['3-2', 2], ['1-1', 0.2], ['3-2', null], ['1-1', null]]) {
        const r = await prices({ key, usd }, null, granted);
        assert.equal(r.status, 200, `no new prompt for ${key} → ${usd}: ` + JSON.stringify(r.json));
      }
      assert.equal((await prices({ key: '3-2', usd: 2 })).status, 428, 'without the grant cookie, the key is asked again');
      const forged = granted.replace(/(admin_grant_raas_price=[^;]*)([0-9a-f])(;|$)/, (m, a, c, e) => a + (c === '0' ? '1' : '0') + e);
      assert.notEqual(forged, granted); assert.equal((await prices({ key: '3-2', usd: 2 }, null, forged)).status, 428, 'a forged grant is refused');
      assert.equal((await prices({ key: '3-2', usd: 2 }, null, granted.replace(/admin_ticket=[^;]*/, m => m.slice(0, -4) + 'AAAA'))).status, 428, 'the grant is bound to the admin ticket it was issued with');
      assert.equal((await del(uid, null, granted)).status, 428, 'the price grant does not open any other protected action');
      audit = (await post('audit', {}, net(2, session))).json;
      assert.ok(audit.entries.some(e => e.event === 'raas-price'), 'each price change is in the audit chain');
      for (const e of ['action-grant', 'action-granted']) assert.ok(audit.entries.some(x => x.event === e), 'logged: ' + e);
    } finally { if (pricesBefore) fs.writeFileSync(pricesFile, pricesBefore); else fs.rmSync(pricesFile, { force: true }); }

    // --- 6. the audit chain: every step above is a link; editing or deleting one is detected
    audit = (await post('audit', {}, net(2, session))).json;
    assert.equal(audit.chain.ok, true); assert(audit.chain.count >= 12, 'links: ' + audit.chain.count);
    const events = audit.entries.map(e => e.event);
    for (const e of ['entry', 'key-accepted', 'passkey-refused', 'passkey-register', 'action-proved', 'action-refused']) assert(events.includes(e), 'logged: ' + e + ' in ' + events.join(','));
    const php = code => execFileSync('php', ['-r', code], { cwd: root, env: baseEnv, encoding: 'utf8' });
    php("require 'constancia-lib.php'; constanciaDb()->exec(\"UPDATE admin_audit SET data = '{}' WHERE seq = 3\");");
    audit = (await post('audit', {}, net(2, session))).json;
    assert.deepEqual([audit.chain.ok, audit.chain.brokenAt], [false, 3], 'an edited record breaks the chain at that record');
    php("require 'constancia-lib.php'; constanciaDb()->exec('DELETE FROM admin_audit');");

    // --- 7. a second passkey needs the dual session; removing one needs its own proof; removing the last disarms
    const spare = authenticator();
    options = (await post('passkey-register-options', {}, net(2, session))).json;
    assert.equal(options.excludeCredentials.length, 1);
    const second = await post('passkey-register', spare.create(options), net(2, session));
    assert.deepEqual([second.status, second.json.reenter], [200, false]);
    assert.equal((await post('passkeys', {}, net(2, session))).json.passkeys.length, 2);
    session = await enter(6, spare);   // the spare opens the admin as well
    assert.equal((await post('passkey-remove', { id: spare.id }, net(6, session))).status, 428, 'removing a passkey needs a proof');
    const proveAt = async (octet, d, action, target) => { const c = (await post('action-challenge', { action, target }, net(octet, session))).json; return (await post('action', d.get(c), net(octet, session))).json.actionToken; };
    assert.equal((await call(port, 'POST', '/api/admin-device/passkey-remove', { id: spare.id }, { ...net(6, session), 'X-Hashcod-Admin-Action': await proveAt(6, device, 'passkey-remove', spare.id) })).status, 200);
    assert.equal((await post('passkeys', {}, net(6, session))).json.passkeys.length, 1);

    // --- 8. break-glass: HASHCOD_ADMIN_DUAL=off on the server returns to key-only entry (same database, same passkeys)
    const bg = await keyStep(7, port + 400);
    assert.deepEqual([bg.status, bg.json.authenticated, bg.json.dual], [200, true, false]);
    assert.equal((await status(net(7, jar(bg.cookies)), port + 400)).authenticated, true);
    console.log('OK admin dual entry: key alone until a passkey exists; then ML-DSA-87 + WebAuthn (origin, credential, key, user verification, challenge, replay, counter, address all enforced); CodeKey retired; per-action single-use proofs; hash-chained audit detects edits; spare passkey, removal, break-glass');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { server.kill(); glass.kill(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
