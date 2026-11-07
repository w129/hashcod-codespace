'use strict';
// The one-line installer of the Hashcod local terminal (/servidor/terminal.sh | .ps1), used by Ubuntu and Hashcod Bash ›
// «Terminal: este equipo»: what the platform serves (its address baked in, only the agent's own files) and the real
// `curl … | sh` on this Linux machine — agent downloaded from the platform, npm dependencies installed, the terminal
// running in the window and answering on 127.0.0.1 only.
// Run: node tests/e2e/test_terminal_install.cjs
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const root = path.resolve(__dirname, '../..');
const port = 9500 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`;   // loopback test server only; the real platform is https
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'hterm-install-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const server = spawn('php', ['-S', `127.0.0.1:${port}`, 'router.php'], { cwd: root, env: { ...process.env, HASHCOD_STATE_DATABASE_URL: 'off' }, stdio: 'ignore' });
  let install;
  try {
    for (let i = 0; i < 60; i++) { try { await fetch(origin + '/robots.txt'); break; } catch { await sleep(120); } }
    let r = await fetch(origin + '/servidor/terminal.ps1'); let text = await r.text();
    assert(r.ok && text.includes(`$Platform = '${origin}'`) && text.includes("'terminal-server.js'") && !text.includes('__PLATFORM__'), 'PowerShell installer with the address baked in');
    assert(!/&&/.test(text.split('\n').filter(l => !l.trim().startsWith('#')).join('\n')), 'no && (Windows PowerShell 5.1 does not accept it)');
    for (const f of ['terminal-server.js', 'package-lock.json']) assert((await fetch(`${origin}/servidor/agente/${f}`)).ok, f + ' is served');
    assert.equal((await fetch(`${origin}/servidor/agente/..%2Frouter.php`)).status, 404, 'only the agent files');

    // like the owner's PC: this machine is already a linked server (its server runs in the background on its own)
    fs.mkdirSync(path.join(home, '.hashcod'), { recursive: true });
    fs.writeFileSync(path.join(home, '.hashcod/server.json'), JSON.stringify({ platform: origin, token: 'n' + 'a'.repeat(10) + '.' + 'b'.repeat(64), number: 1, name: 'Emil' }));
    let out = '';
    install = spawn('/bin/sh', ['-c', `curl -fsSL "${origin}/servidor/terminal.sh" | sh`], { env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    install.stdout.on('data', d => { out += d; }); install.stderr.on('data', d => { out += d; });
    for (let i = 0; i < 600 && !out.includes('escuchando solo en 127.0.0.1'); i++) { if (install.exitCode !== null) break; await sleep(200); }
    assert(out.includes('escuchando solo en 127.0.0.1') && out.includes(`Sitio permitido: ${origin}`), 'the terminal runs after a one-line install:\n' + out.slice(-1500));
    const agentPort = Number(/127\.0\.0\.1:(\d+)/.exec(out.slice(out.indexOf('escuchando')))[1]);
    const hello = await (await fetch(`http://127.0.0.1:${agentPort}/hashcod-agent/hello`, { headers: { Origin: origin } })).json();
    assert.equal(hello.name, 'hashcod-local-agent');
    await sleep(1500);
    assert(!out.includes('[servidor]') && !out.includes('EADDRINUSE'), 'the terminal does not start the server a second time:\n' + out.slice(-800));
    assert(fs.existsSync(path.join(home, '.hashcod/terminal/agent/node_modules/ws')), 'dependencies installed in ~/.hashcod/terminal');
    console.log('Terminal local: one-line installer served with the address baked in (PowerShell without &&), real curl | sh install, agent answering on 127.0.0.1:' + agentPort);
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { try { process.kill(-install.pid, 'SIGTERM'); } catch {} server.kill(); await sleep(300); fs.rmSync(home, { recursive: true, force: true }); }
})();
