// Administrator key entry through the real PHP router: authorized network only, wrong key refused and counted, right key (6 KB) opens the admin session.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = path.join(__dirname, '../..');
const port = 18700 + Math.floor(Math.random() * 200);
const key = crypto.randomBytes(3000).toString('base64');                       // made-up key, same shape as the real one
const env = { ...process.env, HASHCOD_ADMIN_KEY_SHA256: crypto.createHash('sha256').update(key).digest('hex'), L8_AUTH_PEPPER: 'p'.repeat(40), RENDER: 'true' };
delete env.DILITHIUM5_ADMIN_SIGNATURE;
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

(async () => {
  for (let i = 0; i < 50; i++) { try { await get('status', net(1)); break; } catch { await new Promise(r => setTimeout(r, 100)); } }
  const status = await (await get('status', net(1))).json();
  assert.equal(status.keyEntry, true, 'the authorized network is offered key entry');
  const outside = await (await get('status', { ...net(1), 'X-L8-Render-CF-IP': '192.0.2.9' })).json();
  assert.equal(outside.keyEntry, false, 'other networks are not even told key entry exists');
  const denied = await post('key', { key }, { ...net(1), 'X-L8-Render-CF-IP': '192.0.2.9' });
  assert.equal(denied.status, 403, 'a correct key from outside the authorized network is refused');

  const wrong = await post('key', { key: key.slice(0, -4) + 'AAAA' }, net(2));
  assert.equal(wrong.status, 403); assert.equal((await wrong.json()).error, 'Clave incorrecta.');
  assert.equal((await post('key', { key: 'x'.repeat(20000) }, net(3))).status, 413, 'oversized body refused');

  const ok = await post('key', { key }, net(4));
  assert.equal(ok.status, 200, 'the right key opens the session');
  const cookies = ok.cookies.join('; ');
  assert(cookies.includes('hashcod_admin_ticket'), 'a signed ticket cookie is issued');
  const inside = await (await get('status', { ...net(4), Cookie: cookies })).json();
  assert.equal(inside.authenticated, true, 'the ticket makes the admin status authenticated');
  assert.equal((await (await get('status', net(4))).json()).authenticated, false, 'without the ticket the admin stays closed');

  let last = 0;
  for (let i = 0; i < 6; i++) last = (await post('key', { key: 'wrong-' + 'k'.repeat(30) + i }, net(50))).status;
  assert.equal(last, 429, 'five wrong keys lock the entry for that address');
  assert.equal((await post('key', { key }, net(50))).status, 429, 'even the right key waits out the lock');
  console.log('OK admin key over HTTP');
})().catch(e => { console.error(e); process.exitCode = 1; }).finally(() => server.kill());
