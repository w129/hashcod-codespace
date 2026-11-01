'use strict';
// Runs `cloudflared tunnel run` with the token the platform hands this server (env TUNNEL_TOKEN, never on the command
// line), restarts it with back-off, and reports: stopped | starting | running | missing (not installed) | error.
const { spawn } = require('node:child_process');

function createTunnel({ log = () => {}, binary = process.env.HASHCOD_CLOUDFLARED || 'cloudflared' } = {}) {
  let child = null, state = 'stopped', token = '', failures = 0, timer = null, wanted = false;
  const start = () => {
    clearTimeout(timer);
    if (!wanted || child) return;
    state = 'starting';
    const proc = spawn(binary, ['tunnel', '--no-autoupdate', 'run'], { env: { ...process.env, TUNNEL_TOKEN: token }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    child = proc;
    const watch = (chunk) => { if (child === proc && /Registered tunnel connection|Connection [a-f0-9-]+ registered/i.test(String(chunk)) && state !== 'running') { state = 'running'; failures = 0; log('Túnel de Cloudflare conectado.'); } };
    proc.stdout.on('data', watch); proc.stderr.on('data', watch);
    proc.on('error', (e) => { if (child === proc && e.code === 'ENOENT') { state = 'missing'; wanted = false; log('Falta cloudflared en este equipo: instálalo para publicar (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/).'); } });
    proc.on('exit', () => {
      if (child !== proc) return;   // a process we already replaced or stopped
      child = null;
      if (!wanted) { if (state !== 'missing') state = 'stopped'; return; }
      failures += 1; state = 'error';
      timer = setTimeout(start, Math.min(60000, 2000 * 2 ** Math.min(failures, 5)));
    });
  };
  return {
    get state() { return state; },
    get failures() { return failures; },
    run(nextToken) {
      if (state === 'missing' && nextToken === token) return;
      if (nextToken !== token) { token = nextToken; failures = 0; if (child) { wanted = false; child.kill(); child = null; } }
      wanted = true; start();
    },
    stop() { wanted = false; clearTimeout(timer); if (child) { child.kill(); child = null; } if (state !== 'missing') state = 'stopped'; },
    retryMissing() { if (state === 'missing') state = 'stopped'; },
  };
}

module.exports = { createTunnel };
