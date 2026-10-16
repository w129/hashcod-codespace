// Administrator entry by ML-DSA-87 challenge-response through the real PHP router, with throw-away test keys (never the owner's).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn, execFileSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const tool = path.join(root, 'scripts/mldsa87_access.py');
const keygen = () => JSON.parse(execFileSync('python3', [tool, 'keygen-json']).toString());
const sign = (secretB64, message) => JSON.parse(execFileSync('python3', [tool, 'sign-json'], { input: JSON.stringify({ secret_key_b64: secretB64, message }) }).toString()).signature_b64;
const owner = keygen(), stranger = keygen();
const port = 18700 + Math.floor(Math.random() * 200);
const env = { ...process.env, HASHCOD_ADMIN_PUBKEY_B64: owner.public_key_b64, L8_AUTH_PEPPER: 'p'.repeat(40), RENDER: 'true' };
const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env, stdio: 'ignore' });
const net = octet => ({ Host: 'hashcodcodespace.dev', Origin: 'https://hashcodcodespace.dev', 'X-L8-Render-CF-IP': `38.196.115.${octet}`, 'Content-Type': 'application/json' });

// node:http (not fetch) so the Host header can be set: the admin routes insist on the production host name
const call = (method, route, body, headers) => new Promise((resolve, reject) => {
  const data = body === undefined ? null : JSON.stringify(body);
  const req = http.request({ host: '127.0.0.1', port, path: '/api/admin-device/' + route, method, headers: { ...headers, ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}) } }, res => {
    let text = ''; res.on('data', c => { text += c; });
    res.on('end', () => resolve({ status: res.statusCode, cookies: (res.headers['set-cookie'] || []).map(c => c.split(';')[0]), json: async () => JSON.parse(text || '{}') }));
  });
  req.on('error', reject); if (data) req.write(data); req.end();
});
const post = (route, body, headers) => call('POST', route, body, headers);
const get = (route, headers) => call('GET', route, undefined, headers);
const challenge = async octet => { const r = await post('key-challenge', {}, net(octet)); const j = await r.json(); assert.equal(r.status, 200, 'challenge for .' + octet + ' -> ' + r.status + ' ' + JSON.stringify(j)); return j; };

(async () => {
  for (let i = 0; i < 50; i++) { try { await get('status', net(1)); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  assert.equal((await (await get('status', net(1))).json()).keyEntry, true, 'the authorized network is offered the entry');
  assert.equal((await (await get('status', { ...net(1), 'X-L8-Render-CF-IP': '192.0.2.9' })).json()).keyEntry, false, 'other networks are not told it exists');
  assert.equal((await post('key-challenge', {}, { ...net(1), 'X-L8-Render-CF-IP': '192.0.2.9' })).status, 403, 'no challenge outside the authorized network');

  // the owner: challenge -> sign on their computer -> enter
  const c = await challenge(4);
  assert.match(c.message, /^HASHCOD-ADMIN-V1\|38\.196\.115\.4\|[0-9a-f]{32}\|\d+$/);
  const signature = sign(owner.secret_key_b64, c.message);
  const ok = await post('key', { token: c.token, signature }, net(4));
  assert.equal(ok.status, 200, 'the owner signature opens the session');
  const cookies = ok.cookies.join('; ');
  assert(cookies.includes('hashcod_admin_ticket'), 'a signed ticket cookie is issued');
  assert.equal((await (await get('status', { ...net(4), Cookie: cookies })).json()).authenticated, true, 'the admin status is authenticated');
  assert.equal((await (await get('status', net(4))).json()).authenticated, false, 'without the ticket the admin stays closed');

  // a copied signature is worthless
  assert.equal((await post('key', { token: c.token, signature }, net(4))).status, 403, 'replaying the same signed challenge is refused');
  const c2 = await challenge(5);
  assert.equal((await post('key', { token: c2.token, signature }, net(5))).status, 403, 'the old signature does not fit a new challenge');
  // a stranger's key, and a challenge answered from another address
  const c3 = await challenge(6);
  assert.equal((await post('key', { token: c3.token, signature: sign(stranger.secret_key_b64, c3.message) }, net(6))).status, 403, 'another key is refused');
  const c4 = await challenge(7);
  assert.equal((await post('key', { token: c4.token, signature: sign(owner.secret_key_b64, c4.message) }, net(8))).status, 403, 'the challenge only works from the address that asked');
  assert.equal((await post('key', { token: c4.token, signature: 'x'.repeat(20000) }, net(9))).status, 413, 'oversized answers refused');

  // five wrong answers lock that address, even for the owner
  for (let i = 0; i < 5; i++) { const cc = await challenge(50); assert.equal((await post('key', { token: cc.token, signature: sign(stranger.secret_key_b64, cc.message) }, net(50))).status, 403); }
  assert.equal((await post('key-challenge', {}, net(50))).status, 429, 'five wrong answers lock the entry: no new challenge, even for the owner');
  console.log('OK admin ML-DSA-87 entry over HTTP');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => { server.kill(); fs.rmSync(path.join(root, 'data_storage/security/admin-key-nonces'), { recursive: true, force: true }); });
