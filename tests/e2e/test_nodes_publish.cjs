'use strict';
// Hashcod servers, phase 2 (publishing), end to end: real PHP router + REAL local agent (gateway + tunnel supervisor)
// + a real user app, against a local fake of the Cloudflare API and a stand-in cloudflared binary.
//  - the platform creates the tunnel, the proxied CNAME s<n>.<domain> and the ingress → the agent's gateway;
//  - the agent receives its connector token + access key, opens the gateway and runs cloudflared (token via env);
//  - private: 401 without the owner's entry link; the link is single-use, sets a host-only cookie; tampering fails;
//  - the user app never sets cookies for the parent domain and never sees the gateway cookie; WebSockets pass;
//  - public: open to anyone; app down → 502 page; suspension → ingress answers 503 at the edge; delete → DNS + tunnel removed;
//  - the platform API refuses requests coming from a sibling subdomain; missing cloudflared is reported.
// Run: node tests/e2e/test_nodes_publish.cjs
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const rnd = () => 20000 + Math.floor(Math.random() * 20000);
const port = rnd(), cfPort = rnd(), appPort = rnd(), gwPort = rnd();
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const ACCOUNT = 'a'.repeat(32), ZONE = 'b'.repeat(32), CF_TOKEN = 'cf-test-token';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hnodes-pub-'));
const env = { ...process.env, APP_ENV: 'test', HASHCOD_NODES_FREE_SERVERS: '5', HASHCOD_NODES_FREE_PUBLIC: '1', HASHCOD_STATE_DATABASE_URL: 'off', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
  CLOUDFLARE_API_TOKEN: CF_TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, CLOUDFLARE_ZONE_ID: ZONE, HASHCOD_CLOUDFLARE_API_BASE: `http://127.0.0.1:${cfPort}` };
const php = (code, ...args) => execFileSync('php', ['-r', code, ...args], { cwd: root, env, encoding: 'utf8' }).trim();
const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o));
const A = 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid: 'aaaaaaaa-1111-4222-8333-444444444444', email: 'ana@example.com', exp: Math.floor(Date.now() / 1000) + 3600, ca: 0, ep: 0 });
const post = (p, body, cookie, extra = {}) => fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Requested-With': 'XMLHttpRequest', ...(cookie ? { Cookie: cookie } : {}), ...extra }, body: JSON.stringify(body) }).then(async r => ({ status: r.status, ...(await r.json()) }));
const mine = () => fetch(origin + '/api/nodes', { headers: { Cookie: A } }).then(r => r.json()).then(d => d.servers);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- fake Cloudflare API
const cf = { tunnels: new Map(), dns: new Map(), configs: new Map(), deleted: [] };
const cfServer = http.createServer((req, res) => {
  let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
    const ok = (result) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ success: true, errors: [], result })); };
    if (req.headers.authorization !== `Bearer ${CF_TOKEN}`) { res.writeHead(403); res.end('{"success":false}'); return; }
    const u = req.url, j = body ? JSON.parse(body) : null;
    let m;
    if (req.method === 'POST' && u === `/accounts/${ACCOUNT}/cfd_tunnel`) { const id = crypto.randomUUID(); cf.tunnels.set(id, j); return ok({ id, name: j.name }); }
    if (req.method === 'POST' && u === `/zones/${ZONE}/dns_records`) { const id = crypto.randomBytes(16).toString('hex'); cf.dns.set(id, j); return ok({ id }); }
    if (req.method === 'PUT' && (m = u.match(new RegExp(`^/accounts/${ACCOUNT}/cfd_tunnel/([a-f0-9-]{36})/configurations$`)))) { cf.configs.set(m[1], j); return ok({}); }
    if (req.method === 'GET' && (m = u.match(new RegExp(`^/accounts/${ACCOUNT}/cfd_tunnel/([a-f0-9-]{36})/token$`)))) return ok('eyJ' + Buffer.from(m[1]).toString('base64'));
    if (req.method === 'DELETE') { cf.deleted.push(u); return ok({}); }
    res.writeHead(404); res.end('{"success":false}');
  });
});

// ---- the user's app
let lastCookieSeen = null;
const app = http.createServer((req, res) => {
  lastCookieSeen = req.headers.cookie || '';
  res.setHeader('Set-Cookie', ['app=1; Path=/; HttpOnly', 'steal=1; Domain=hashcodcodespace.dev; Path=/', `${'__Host-hashcod_srv'}=forged; Path=/; Secure`]);
  res.end('hola desde la app ' + req.url);
});
app.on('upgrade', (req, socket) => { socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: echo\r\nConnection: Upgrade\r\n\r\n'); socket.pipe(socket); });

// ---- stand-in cloudflared: needs TUNNEL_TOKEN, reports a registered connection, stays alive
const fakeCloudflared = path.join(tmp, 'cloudflared');
fs.writeFileSync(fakeCloudflared, `#!${process.execPath}\nconst fs=require('fs');if(!process.env.TUNNEL_TOKEN||process.argv.join(' ').includes('eyJ'))process.exit(3);fs.writeFileSync(${JSON.stringify(path.join(tmp, 'token-seen'))},process.env.TUNNEL_TOKEN);process.stderr.write('INF Registered tunnel connection connIndex=0\\n');setInterval(()=>{},1000);\n`, { mode: 0o755 });

const cfgFile = path.join(tmp, 'server.json');
function runAgent(args, extraEnv = {}) {
  const child = spawn(process.execPath, [path.join(root, 'local-agent/agent.js'), '--origin', origin, '--server-only', ...args],
    { env: { ...process.env, HASHCOD_SERVER_CONFIG: cfgFile, HASHCOD_CLOUDFLARED: fakeCloudflared, HASHCOD_GATEWAY_PORT: String(gwPort), ...extraEnv } });
  let out = ''; child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; });
  child.waitFor = re => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('agent timeout waiting ' + re + ':\n' + out)), 15000); const c = () => (re.test(out) ? (clearTimeout(t), res(out)) : setTimeout(c, 100)); c(); });
  child.stopAndWait = () => new Promise(r => { child.once('exit', r); child.kill('SIGTERM'); });
  return child;
}
const gw = (p, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: gwPort, path: p, method, headers: { Host: 's1.hashcodcodespace.dev', ...headers } }, res => {
    let body = ''; res.on('data', c => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  });
  req.on('error', reject); req.end();
});

(async () => {
  fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  await new Promise(r => cfServer.listen(cfPort, '127.0.0.1', r));
  await new Promise(r => app.listen(appPort, '127.0.0.1', r));
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  let agent;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await sleep(120); } }
    // Requests from a sibling subdomain never reach the platform API.
    assert.equal((await post('/api/nodes', { action: 'pair-start' }, A, { 'Sec-Fetch-Site': 'same-site' })).code, 'sibling_origin');
    assert.equal((await post('/api/nodes', { action: 'pair-start' }, A, { Origin: 'http://s9.127.0.0.1' })).code, 'sibling_origin');

    // Link: the platform provisions the tunnel, the proxied CNAME and an ingress to the gateway.
    const { code } = await post('/api/nodes', { action: 'pair-start' }, A);
    agent = runAgent(['--connect', code, '--yes', '--name', 'PC de Ana']);
    await agent.waitFor(/en línea/);
    assert.equal(cf.tunnels.size, 1); const [tunnelId] = cf.tunnels.keys();
    const [dns] = cf.dns.values();
    assert.deepEqual([dns.type, dns.name, dns.content, dns.proxied], ['CNAME', 's1.hashcodcodespace.dev', `${tunnelId}.cfargotunnel.com`, true]);
    assert.deepEqual(cf.configs.get(tunnelId).config.ingress[0], { hostname: 's1.hashcodcodespace.dev', service: 'http://127.0.0.1:47616', originRequest: { httpHostHeader: 's1.hashcodcodespace.dev' } });
    let s = (await mine())[0];
    assert.equal(s.address, 'https://s1.hashcodcodespace.dev'); assert.equal(s.tunnelReady, true);
    assert(!JSON.stringify(s).includes('access_key') && !JSON.stringify(await mine()).includes('eyJ'), 'no key or connector token in the account view');

    // Choose the app port (private by default) → on the next beat the agent opens the gateway and runs cloudflared.
    await post('/api/nodes', { action: 'settings', id: s.id, port: appPort, visibility: 'private' }, A);
    await agent.stopAndWait();
    agent = runAgent([]);
    await agent.waitFor(/Túnel de Cloudflare conectado/);
    assert.equal(fs.readFileSync(path.join(tmp, 'token-seen'), 'utf8'), 'eyJ' + Buffer.from(tunnelId).toString('base64'), 'cloudflared got the platform token through TUNNEL_TOKEN');
    const saved = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    assert(/^[a-f0-9]{64}$/.test(saved.accessKey) && saved.tunnelToken.startsWith('eyJ'), 'access key and connector token kept in the 0600 file');
    for (let i = 0; i < 40 && !((s = (await mine())[0]).tunnel === 'running' && s.appUp === true); i++) await sleep(250);   // the agent reports the change within seconds
    assert.deepEqual([s.tunnel, s.appUp], ['running', true], JSON.stringify(s));

    // Private: owner-only entry links.
    let r = await gw('/'); assert.equal(r.status, 401); assert.match(r.body, /Servidor privado/);
    const open = await post('/api/nodes', { action: 'open', id: s.id }, A);
    assert(open.ok && open.url.startsWith('https://s1.hashcodcodespace.dev/__hashcod/enter?t='), JSON.stringify(open));
    const entry = new URL(open.url);
    r = await gw(entry.pathname + entry.search);
    assert.equal(r.status, 302); const setCookie = r.headers['set-cookie'][0];
    assert.match(setCookie, /^__Host-hashcod_srv=.+; Path=\/; Secure; HttpOnly; SameSite=Lax/); assert.doesNotMatch(setCookie, /Domain=/i);
    assert.equal((await gw(entry.pathname + entry.search)).status, 403, 'entry links are single-use');
    const t = entry.searchParams.get('t'); assert.equal((await gw('/__hashcod/enter?t=' + t.slice(0, -2) + '00')).status, 403, 'forged links fail');
    const cookie = setCookie.split(';')[0];
    r = await gw('/panel?x=1', { Cookie: `${cookie}; theirs=1` });
    assert.equal(r.status, 200); assert.equal(r.body, 'hola desde la app /panel?x=1');
    assert.equal(lastCookieSeen, 'theirs=1', 'the app never sees the gateway cookie');
    const appCookies = r.headers['set-cookie'];
    assert(appCookies.some(c => c.startsWith('app=1')) && appCookies.some(c => c.startsWith('steal=1')), 'app cookies pass');
    assert(appCookies.every(c => !/domain=/i.test(c)), 'no cookie can target the platform domain: ' + JSON.stringify(appCookies));
    assert(appCookies.every(c => !c.startsWith('__Host-hashcod_srv')), 'the app cannot forge the gateway cookie');
    assert.equal((await gw('/', { Cookie: cookie.slice(0, -4) + 'aaaa' })).status, 401, 'tampered session refused');
    // WebSocket upgrade after the same checks.
    const echoed = await new Promise((resolve, reject) => {
      const sock = net.connect(gwPort, '127.0.0.1', () => sock.write(`GET /ws HTTP/1.1\r\nHost: s1.hashcodcodespace.dev\r\nConnection: Upgrade\r\nUpgrade: echo\r\nCookie: ${cookie}\r\n\r\n`));
      let data = ''; sock.on('data', d => { data += d; if (data.includes('\r\n\r\n') && !data.includes('ping')) sock.write('ping'); if (data.includes('ping')) { sock.destroy(); resolve(data); } });
      sock.on('error', reject); setTimeout(() => reject(new Error('ws timeout: ' + data)), 5000);
    });
    assert.match(echoed, /^HTTP\/1\.1 101/); assert.match(echoed, /ping$/);

    // Public: anyone. App down → a clear 502 page.
    await post('/api/nodes', { action: 'settings', id: s.id, port: appPort, visibility: 'public' }, A);
    await agent.stopAndWait(); agent = runAgent([]); await agent.waitFor(/público/);
    assert.equal((await gw('/')).status, 200, 'public server open to anyone');
    // Apps that listen on localhost = ::1 only (Vite, Next…) are found too.
    const v6 = http.createServer((q, rs) => rs.end('hola por ipv6'));
    await new Promise((res2, rej2) => v6.once('error', rej2).listen(appPort + 1, '::1', res2)).catch(() => null);
    if (v6.listening) {
      await post('/api/nodes', { action: 'settings', id: s.id, port: appPort + 1, visibility: 'public' }, A);
      await agent.stopAndWait(); agent = runAgent([]); await agent.waitFor(/público/);
      for (let i = 0; i < 40 && (r = await gw('/')).body !== 'hola por ipv6'; i++) await sleep(250);
      assert.equal(r.body, 'hola por ipv6', 'an app on ::1 is reached');
      v6.close();
      await post('/api/nodes', { action: 'settings', id: s.id, port: appPort, visibility: 'public' }, A);
      await agent.stopAndWait(); agent = runAgent([]); await agent.waitFor(/público/);
    }
    await new Promise(rs => app.close(rs));
    r = await gw('/'); assert.equal(r.status, 503, 'not 502: Cloudflare would hide the page'); assert.match(r.body, new RegExp(`puerto ${appPort}`));

    // Suspension: the edge answers 503 even if the agent keeps running; the agent stops cloudflared.
    const ADMIN_IP = '38.196.115.4', ticket = php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', ADMIN_IP);
    const adminPost = body => new Promise((resolve, reject) => { const data = JSON.stringify(body); const q = http.request({ host: '127.0.0.1', port, path: '/api/admin/node', method: 'POST', headers: { Host: 'hashcodcodespace.dev', Origin: 'https://hashcodcodespace.dev', 'X-L8-Render-CF-IP': ADMIN_IP, Cookie: `__Host-hashcod_admin_ticket=${ticket}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, res => { let t2 = ''; res.on('data', c => { t2 += c; }); res.on('end', () => resolve(JSON.parse(t2))); }); q.on('error', reject); q.write(data); q.end(); });
    assert((await adminPost({ id: s.id, action: 'suspend', reason: 'prueba' })).ok);
    assert.deepEqual(cf.configs.get(tunnelId).config.ingress[0], { hostname: 's1.hashcodcodespace.dev', service: 'http_status:503' }, 'suspended at the edge');
    assert.equal((await post('/api/nodes', { action: 'open', id: s.id }, A)).status, 409);
    await adminPost({ id: s.id, action: 'resume' });
    assert.equal(cf.configs.get(tunnelId).config.ingress[0].service, 'http://127.0.0.1:47616', 'resumed at the edge');

    // Missing cloudflared is reported to the account.
    await agent.stopAndWait();
    const cfgNow = JSON.parse(fs.readFileSync(cfgFile, 'utf8')); delete cfgNow.tunnelToken; fs.writeFileSync(cfgFile, JSON.stringify(cfgNow), { mode: 0o600 });
    agent = runAgent([], { HASHCOD_CLOUDFLARED: path.join(tmp, 'no-such-cloudflared') });
    await agent.waitFor(/Falta cloudflared/);
    let reported = '';
    for (let i = 0; i < 40 && (reported = (await mine())[0].tunnel) !== 'missing'; i++) await sleep(250);
    assert.equal(reported, 'missing', 'the account learns that cloudflared is missing');

    // Delete: DNS record and tunnel removed at Cloudflare.
    await agent.stopAndWait(); agent = null;
    assert((await post('/api/nodes', { action: 'delete', id: s.id }, A)).ok);
    const [dnsId] = cf.dns.keys();
    assert(cf.deleted.includes(`/zones/${ZONE}/dns_records/${dnsId}`) && cf.deleted.includes(`/accounts/${ACCOUNT}/cfd_tunnel/${tunnelId}`), JSON.stringify(cf.deleted));
    console.log('OK hashcod servers phase 2: tunnel + DNS + ingress, agent gateway + cloudflared, private entry links, cookie isolation, WebSocket, public, app-down page (503), suspend at the edge, missing cloudflared, delete cleanup, sibling-origin guard');
  } finally {
    if (agent) await agent.stopAndWait().catch(() => {});
    server.kill(); cfServer.close(); app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
