#!/usr/bin/env node
'use strict';
// node agent.js [--origin https://hashcodcodespace.dev] [--port 47615] [--cwd <folder>]
// Starts the local terminal agent on 127.0.0.1 only. Each new site must be approved here, on this machine.
const readline = require('node:readline');
const os = require('node:os');
const { createLocalTerminalServer, DEFAULT_PORT } = require('./terminal-server');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const origin = opt('--origin', 'https://hashcodcodespace.dev');
if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) { console.error('--origin must be an https origin (or loopback for development)'); process.exit(2); }

async function approve(requestOrigin) {
  if (!process.stdin.isTTY) return false;                       // nobody to ask: deny
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((r) => rl.question(`\n¿Permitir que ${requestOrigin} abra una terminal en ESTE equipo (con tus permisos de usuario)? [s/N] `, r));
  rl.close();
  return /^(s|si|sí|y|yes)$/i.test(answer.trim());
}

const server = createLocalTerminalServer({ allowedOrigins: [origin], approve, cwd: opt('--cwd', os.homedir()), log: (m) => console.log('[agent] ' + m) });
server.listen(Number(opt('--port', DEFAULT_PORT))).then((port) => {
  console.log(`Hashcod local agent escuchando solo en 127.0.0.1:${port}\nSitio permitido: ${origin}\nCtrl+C para cerrar.`);
}).catch((e) => { console.error('No se pudo iniciar: ' + e.message); process.exit(1); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close().then(() => process.exit(0)));   // ends every shell (and its children) before exiting
