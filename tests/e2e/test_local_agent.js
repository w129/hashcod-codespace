// Local terminal agent (local-agent/): every gate that stops other websites from using the user's shell, plus real sessions.
const assert = require('assert');
const http = require('http');
const path = require('path');
const WebSocket = require(path.resolve(__dirname, '../../local-agent/node_modules/ws'));
const { createLocalTerminalServer } = require('../../local-agent/terminal-server');

const GOOD = 'https://hashcodcodespace.dev';
const OTHER = 'https://other-allowed.example';
const EVIL = 'https://evil.example';
let approvals = []; let approveAnswer = true;

function req(port, { method = 'GET', path: p = '/', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: Object.assign({ Host: `127.0.0.1:${port}` }, headers) }, (res) => {
      let data = ''; res.on('data', (c) => data += c); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    r.on('error', reject); if (body) r.write(body); r.end();
  });
}
const pair = (port, origin, extra = {}) => req(port, { method: 'POST', path: '/hashcod-agent/pair', headers: Object.assign({ Origin: origin, 'Content-Type': 'application/json' }, extra), body: '{}' });

function open(port, { origin = GOOD, host } = {}) {
  return new Promise((resolve) => {
    const headers = origin === null ? {} : { Origin: origin };
    if (host) headers.Host = host;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/hashcod-agent/term`, { headers });
    const msgs = []; let closed = null;
    ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
    ws.on('close', (code) => { closed = code; });
    ws.on('open', () => resolve({ ws, msgs, opened: true, closeCode: () => closed }));
    ws.on('error', (e) => resolve({ ws, msgs, opened: false, error: e.message }));
  });
}
const until = async (fn, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 25)); } throw new Error('timeout waiting for condition'); };

async function run(usePty) {
  const label = usePty ? 'pty' : 'pipe';
  process.env.HASHCOD_ADMIN_SECRET_TEST = 'must-not-leak'; process.env.SOME_API_KEY = 'must-not-leak';
  const server = createLocalTerminalServer({ allowedOrigins: [GOOD, OTHER], approve: async (o) => { approvals.push(o); return approveAnswer; }, shell: '/bin/sh', shellArgs: [], cwd: '/tmp',
    maxSessions: 2, authTimeoutMs: 600, tokenTtlMs: 60000, denyCooldownMs: 0, maxMessageBytes: 2048, usePty });
  const port = await server.listen(0, 1);
  try {
    // --- network surface
    const net = require('net'); const addr = await new Promise((r) => { const s = net.connect(port, '127.0.0.1', () => { r(s.remoteAddress); s.destroy(); }); });
    assert.strictEqual(addr, '127.0.0.1', `[${label}] bound to loopback`);

    // --- Host header (DNS rebinding)
    assert.strictEqual((await req(port, { path: '/hashcod-agent/hello', headers: { Origin: GOOD, Host: 'evil.example' } })).status, 421, 'foreign Host is refused');
    assert.strictEqual((await req(port, { path: '/hashcod-agent/hello', headers: { Origin: GOOD, Host: `evil.example:${port}` } })).status, 421, 'foreign Host with port is refused');
    assert.strictEqual((await req(port, { path: '/hashcod-agent/hello', headers: { Origin: GOOD, Host: `localhost:${port}` } })).status, 200, 'localhost Host is accepted');

    // --- Origin gate and CORS
    const hello = await req(port, { path: '/hashcod-agent/hello', headers: { Origin: GOOD } });
    assert.strictEqual(hello.status, 200); assert.strictEqual(hello.headers['access-control-allow-origin'], GOOD, 'CORS echoes the exact allowed origin (never *)');
    const evilHello = await req(port, { path: '/hashcod-agent/hello', headers: { Origin: EVIL } });
    assert.strictEqual(evilHello.status, 403); assert(!evilHello.headers['access-control-allow-origin'], 'no CORS for other sites');
    assert.strictEqual((await req(port, { path: '/hashcod-agent/hello' })).status, 403, 'a request without Origin is refused');
    const pre = await req(port, { method: 'OPTIONS', path: '/hashcod-agent/pair', headers: { Origin: GOOD, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' } });
    assert.strictEqual(pre.status, 204); assert.strictEqual(pre.headers['access-control-allow-private-network'], 'true', 'answers the Private Network Access preflight');
    assert.strictEqual((await req(port, { method: 'OPTIONS', path: '/hashcod-agent/pair', headers: { Origin: EVIL } })).status, 403, 'preflight from another site is refused');

    // --- pairing: the user decides, on their machine
    approvals = [];
    assert.strictEqual((await pair(port, EVIL)).status, 403); assert.strictEqual(approvals.length, 0, 'a disallowed origin never reaches the approval prompt');
    assert.strictEqual((await req(port, { method: 'POST', path: '/hashcod-agent/pair', headers: { Origin: GOOD, 'Content-Type': 'text/plain' }, body: '{}' })).status, 415, 'pairing requires JSON (forces a CORS preflight)');
    approveAnswer = false;
    const denied = await pair(port, GOOD); assert.strictEqual(denied.status, 403); assert(!JSON.parse(denied.body).token, 'a denied pairing returns no token');
    approveAnswer = true;
    const paired = JSON.parse((await pair(port, GOOD)).body); assert(/^[0-9a-f]{64}$/.test(paired.token), 'a 256-bit token is issued after approval');
    const pairedOther = JSON.parse((await pair(port, OTHER)).body);

    // --- WebSocket gates
    assert(!(await open(port, { origin: EVIL })).opened, 'WebSocket from another site is refused at the handshake');
    assert(!(await open(port, { origin: null })).opened, 'WebSocket without Origin is refused');
    assert(!(await open(port, { host: 'evil.example' })).opened, 'WebSocket with a foreign Host is refused');
    const noAuth = await open(port); await until(() => noAuth.closeCode() !== null); assert.strictEqual(noAuth.closeCode(), 4401, 'no auth message in time: closed');
    const bad = await open(port); bad.ws.send(JSON.stringify({ type: 'auth', token: 'f'.repeat(64) })); await until(() => bad.closeCode() !== null); assert.strictEqual(bad.closeCode(), 4401, 'wrong token: closed');
    const crossOrigin = await open(port, { origin: OTHER }); crossOrigin.ws.send(JSON.stringify({ type: 'auth', token: paired.token })); await until(() => crossOrigin.closeCode() !== null);
    assert.strictEqual(crossOrigin.closeCode(), 4401, 'a token paired for one origin does not work from another');
    const notJson = await open(port); notJson.ws.send('not json'); await until(() => notJson.closeCode() !== null); assert.strictEqual(notJson.closeCode(), 1007, 'malformed JSON closes the socket');

    // --- a real session
    const s = await open(port); s.ws.send(JSON.stringify({ type: 'auth', token: paired.token, cols: 100, rows: 30 }));
    const ready = await until(() => s.msgs.find((m) => m.type === 'ready')); assert.strictEqual(ready.backend, usePty ? 'pty' : 'pipe');
    s.ws.send(JSON.stringify({ type: 'input', data: 'echo hello-$((40+2))\n' }));
    await until(() => s.msgs.filter((m) => m.type === 'output').map((m) => m.data).join('').includes('hello-42'));
    s.ws.send(JSON.stringify({ type: 'resize', cols: 120, rows: 40 }));
    s.ws.send(JSON.stringify({ type: 'ping' })); await until(() => s.msgs.find((m) => m.type === 'pong'));
    s.ws.send(JSON.stringify({ type: 'input', data: 'printenv HASHCOD_ADMIN_SECRET_TEST SOME_API_KEY; echo done-env\n' }));
    await until(() => s.msgs.filter((m) => m.type === 'output').map((m) => m.data).join('').includes('done-env'));
    assert(!s.msgs.filter((m) => m.type === 'output').map((m) => m.data).join('').includes('must-not-leak'), 'the shell does not inherit secrets from the agent environment');
    s.ws.send(JSON.stringify({ type: 'input', data: 'x'.repeat(5000) })); await until(() => s.closeCode() !== null); assert.strictEqual(s.closeCode(), 1009, 'a message over the size cap closes the socket');
    await until(() => server.sessionCount() === 0); // closing the socket ends the shell

    // --- limits
    const a = await open(port), b = await open(port), c = await open(port);
    for (const x of [a, b, c]) x.ws.send(JSON.stringify({ type: 'auth', token: paired.token }));
    await until(() => c.closeCode() !== null); assert.strictEqual(c.closeCode(), 4429, 'session cap (2) refuses the third');
    a.ws.send(Buffer.from([1, 2, 3]), { binary: true }); await until(() => a.closeCode() !== null); assert.strictEqual(a.closeCode(), 1003, 'binary frames are refused');
    b.ws.send(JSON.stringify({ type: 'input', data: 'exit\n' })); await until(() => b.msgs.find((m) => m.type === 'exit')); assert.strictEqual(b.msgs.find((m) => m.type === 'exit').code, 0, 'shell exit is reported');
    await until(() => server.sessionCount() === 0);

    // --- revocation and expiry
    const r = await open(port, { origin: OTHER }); r.ws.send(JSON.stringify({ type: 'auth', token: pairedOther.token })); await until(() => r.msgs.find((m) => m.type === 'ready'));
    server.revokeAll(); await until(() => r.closeCode() !== null); assert.strictEqual(r.closeCode(), 4401, 'revokeAll closes live sessions');
    const afterRevoke = await open(port); afterRevoke.ws.send(JSON.stringify({ type: 'auth', token: paired.token })); await until(() => afterRevoke.closeCode() !== null);
    assert.strictEqual(afterRevoke.closeCode(), 4401, 'revoked tokens stop working');
    console.log(`  [${label}] ok`);
  } finally { await server.close(); }
}

(async () => {
  await run(false);
  let ptyOk = true; try { require(path.resolve(__dirname, '../../local-agent/node_modules/node-pty')); } catch { ptyOk = false; }
  if (ptyOk) await run(true); else console.log('  [pty] skipped: node-pty not installed here');
  // approval prompt spam: a pending approval blocks a second one
  let release; const slow = createLocalTerminalServer({ allowedOrigins: [GOOD], approve: () => new Promise((r) => { release = r; }), usePty: false });
  const sp = await slow.listen(0, 1);
  const first = pair(sp, GOOD); await until(() => release);
  assert.strictEqual((await pair(sp, GOOD)).status, 429, 'only one approval prompt at a time'); release(true); assert.strictEqual((await first).status, 200);
  const cool = createLocalTerminalServer({ allowedOrigins: [GOOD], approve: async () => false, denyCooldownMs: 60000, usePty: false });
  const cp = await cool.listen(0, 1); assert.strictEqual((await pair(cp, GOOD)).status, 403); assert.strictEqual((await pair(cp, GOOD)).status, 429, 'cooldown after a denial stops prompt spam');
  await slow.close(); await cool.close();
  console.log('Agente local de terminal: Host/Origin/aprobación/token, límites, sesión real y secretos OK');
})().catch((e) => { console.error(e); process.exit(1); });
