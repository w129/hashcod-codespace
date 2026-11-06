'use strict';
// Hashcod server installers against the real PHP router: what the platform serves (address + one-time code baked in,
// no injection, only the agent's own files), and the real `curl … | sh` install on this Linux machine — Node found,
// agent downloaded from the platform, machine linked, agent running in the background and online; running it again
// updates without a second server; the uninstaller stops it and removes everything.
// Run: node tests/e2e/test_nodes_install.cjs
const assert = require('node:assert/strict');
const { spawn, execFileSync, execSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const port = 9200 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`, host = `127.0.0.1:${port}`;
const env = { ...process.env, HASHCOD_STATE_DATABASE_URL: 'off' };
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hnodes-install-'));
const DIR = path.join(home, '.hashcod/servidor');
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, env, encoding: 'utf8' }).trim();
const A = 'hashcod_auth_v1=' + seal({ kind: 'auth-v1', host, uid: 'cccccccc-1111-4222-8333-444444444444', email: 'carla@example.com', exp: Math.floor(Date.now() / 1000) + 3600, ca: 0, ep: 0 });
const post = (p, body) => fetch(origin + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, 'X-Requested-With': 'XMLHttpRequest', Cookie: A }, body: JSON.stringify(body) }).then(r => r.json());
const mine = () => fetch(origin + '/api/nodes', { headers: { Cookie: A } }).then(r => r.json()).then(d => d.servers);
const sh = (cmd, extra = {}) => execSync(cmd, { shell: '/bin/bash', env: { ...process.env, HOME: home, HASHCOD_SKIP_CLOUDFLARED: '1', HASHCOD_INSTALL_YES: '1', HASHCOD_INSTALL_NO_AUTOSTART: '1', ...extra }, encoding: 'utf8', timeout: 120000 });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const agentRunning = () => { try { execSync(`pgrep -f "${DIR}/agent/[a]gent.js"`); return true; } catch { return false; } };   // [a]: pgrep must not match its own shell

(async () => {
  const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, env, stdio: 'ignore' });
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await sleep(120); } }
    const { code } = await post('/api/nodes', { action: 'pair-start' });

    // What the platform serves.
    let r = await fetch(`${origin}/servidor/instalar.sh?code=${code}`); let text = await r.text();
    assert(r.ok && text.includes(`PLATFORM='${origin}'`) && text.includes(`CODE='${code}'`), 'address and code baked in');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    text = await (await fetch(`${origin}/servidor/instalar.sh?code=${encodeURIComponent("x'; rm -rf ~; '")}`)).text();
    assert(text.includes("CODE=''") && !text.includes('rm -rf ~'), 'a malformed code is dropped, never injected');
    text = await (await fetch(`${origin}/servidor/instalar.ps1?code=${code.toLowerCase()}`)).text();
    assert(text.includes(`$Platform = '${origin}'`) && text.includes(`$Code = '${code}'`), 'PowerShell installer, code normalized');
    r = await fetch(`${origin}/servidor/instalar.cmd?code=${code}`); text = await r.text();
    assert.match(r.headers.get('content-disposition'), /attachment; filename="Instalar-servidor-Hashcod\.cmd"/);
    assert(text.includes('\r\n') && text.includes(`irm '${origin}/servidor/instalar.ps1?code=${code}' | iex`), 'double-click file');
    // «Reparar» on an offline server's card: the same installer with no code, under its own name.
    r = await fetch(`${origin}/servidor/instalar.cmd?repair=1`); text = await r.text();
    assert.match(r.headers.get('content-disposition'), /filename="Reparar-servidor-Hashcod\.cmd"/);
    assert(text.includes(`irm '${origin}/servidor/instalar.ps1' | iex`) && /Reparando/.test(text), 'repair file has no code');
    r = await fetch(`${origin}/servidor/instalar.cmd?repair=1&code=${code}`);
    assert.match(r.headers.get('content-disposition'), /Instalar-servidor-Hashcod/, 'with a code it is an install');
    for (const f of ['agent.js', 'node-link.js', 'gateway.js', 'tunnel.js', 'package.json', 'terminal-server.js', 'package-lock.json']) assert((await fetch(`${origin}/servidor/agente/${f}`)).ok, f);
    for (const bad of ['..%2Fsecrets.php', 'gateway.test.js', 'node_modules', 'install/install.sh']) assert.equal((await fetch(`${origin}/servidor/agente/${bad}`)).status, 404, 'not served: ' + bad);

    // In production Caddy serves *.js itself; /servidor/* must reach PHP or the agent files 404 (as they once did).
    const caddy = fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8');
    const staticBlock = caddy.slice(caddy.indexOf('@static {'), caddy.indexOf('handle @static'));
    assert.match(staticBlock, /not path \/servidor\/\*/, 'Caddy must not serve /servidor/* as static files');

    // The real install: curl … | sh
    const out = sh(`curl -fsSL "${origin}/servidor/instalar.sh?code=${code}" | sh`);
    assert.match(out, /Vinculado: servidor #\d+/); assert.match(out, /¡Listo!/);
    assert(fs.existsSync(path.join(home, '.hashcod/server.json')), 'token saved');
    assert.match(fs.readFileSync(path.join(DIR, 'iniciar.sh'), 'utf8'), new RegExp(`--origin "${origin}" --server-only`));
    for (let i = 0; i < 40 && !agentRunning(); i++) await sleep(250);
    assert(agentRunning(), 'the agent runs in the background');
    let servers = [];
    for (let i = 0; i < 40 && !((servers = await mine())[0]?.online); i++) await sleep(250);
    assert.equal(servers.length, 1); assert.equal(servers[0].online, true);
    for (let i = 0; i < 40 && !/en línea/.test(fs.existsSync(path.join(DIR, 'agente.log')) ? fs.readFileSync(path.join(DIR, 'agente.log'), 'utf8') : ''); i++) await sleep(250);
    assert.match(fs.readFileSync(path.join(DIR, 'agente.log'), 'utf8'), /en línea/, 'background agent logs');

    // Running it again (no code) updates the agent and keeps the same server.
    const again = sh(`curl -fsSL "${origin}/servidor/instalar.sh" | sh`);
    assert.match(again, /ya estaba vinculado/);
    for (let i = 0; i < 40 && !agentRunning(); i++) await sleep(250);
    assert(agentRunning(), 'restarted after the update');
    assert.equal((await mine()).length, 1, 'no second server');

    // The card's «arráncalo ahora» command (Mac / Linux) brings a stopped agent back online.
    sh(`pkill -f "${DIR}/agent/[a]gent.js" || true`);
    for (let i = 0; i < 40 && agentRunning(); i++) await sleep(250);
    assert(!agentRunning(), 'agent stopped');
    sh('nohup ~/.hashcod/servidor/iniciar.sh >/dev/null 2>&1 &');
    for (let i = 0; i < 40 && !agentRunning(); i++) await sleep(250);
    assert(agentRunning(), 'started again with the card command');

    // Uninstall.
    const gone = sh(`curl -fsSL "${origin}/servidor/desinstalar.sh" | sh`);
    assert.match(gone, /Listo: el agente se detuvo/);
    await sleep(500);
    assert(!agentRunning(), 'agent stopped');
    assert(!fs.existsSync(DIR) && !fs.existsSync(path.join(home, '.hashcod/server.json')), 'files and token removed');
    console.log('OK hashcod server installers: served scripts (code baked in, no injection, agent files only), curl | sh install → linked + background + online, re-run updates, uninstall');
  } finally {
    try { execSync(`pkill -f "${DIR}/agent/agent.js"`); } catch { /* not running */ }
    server.kill();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(path.join(root, 'data_storage/nodes'), { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
