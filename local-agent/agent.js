#!/usr/bin/env node
'use strict';
// node agent.js [--origin https://hashcodcodespace.dev] [--port 47615] [--cwd <folder>]
//               [--connect HCN-XXXX-XXXX] [--name "Mi PC"] [--forget-server] [--server-only] [--terminal-only] [--link-only] [--yes] [--log FILE]
// Starts the local terminal agent on 127.0.0.1 only. Each new site must be approved here, on this machine.
// --connect links this machine to your Hashcod account as a server (asked here first); afterwards the agent reports
// that it is online every 30 s. The platform cannot run anything on this machine through that link.
const readline = require('node:readline');
const os = require('node:os');
const link = require('./node-link');
const fs = require('node:fs');
const util = require('node:util');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const origin = opt('--origin', 'https://hashcodcodespace.dev');
// --log FILE: the agent writes its own log in UTF-8 (shell redirection on Windows PowerShell 5 garbles accents).
const logFile = opt('--log', '');
if (logFile) {
  try { if (fs.statSync(logFile).size > 1048576) fs.renameSync(logFile, logFile + '.old'); } catch { /* no log yet */ }
  const write = (...parts) => { try { fs.appendFileSync(logFile, `${new Date().toISOString()} ${util.format(...parts)}\n`, 'utf8'); } catch { /* disk full: keep running */ } };
  console.log = write; console.error = write;
}
if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) { console.error('--origin must be an https origin (or loopback for development)'); process.exit(2); }

async function approve(requestOrigin, scope='terminal') {
  if (!process.stdin.isTTY) return false;                       // nobody to ask: deny
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = (q) => new Promise((r) => rl.question(q, r));
  // An empty line is not an answer: on Windows the Enter that pasted the install command can still be waiting in the console,
  // and it used to count as «no» (then 30 s of «recently denied»). Ask again until the user types an answer.
  let answer = (await ask(`\n¿Permitir que ${requestOrigin} ${scope==='virtualbox'?'controle VirtualBox y capture sus pantallas':'abra una terminal'} en ESTE equipo (con tus permisos de usuario)? [s/N] `)).trim();
  while (answer === '') answer = (await ask('Escribe s (sí) o n (no) y pulsa Intro: ')).trim();
  rl.close();
  return /^(s|si|sí|y|yes)$/i.test(answer);
}

async function confirm(question) {
  if (args.includes('--yes')) return true;
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((r) => rl.question(question, r));
  rl.close();
  return /^(s|si|sí|y|yes)$/i.test(answer.trim());
}

async function serverLink() {
  // --terminal-only: just the local terminal (the one-line terminal installer). A linked machine already runs its server in the
  // background; starting it a second time here would fight over the gateway port (EADDRINUSE).
  if (args.includes('--terminal-only')) return null;
  if (args.includes('--forget-server')) { console.log(link.forgetConfig() ? 'Este equipo dejó de estar vinculado (se borró ' + link.CONFIG + ').' : 'Este equipo no estaba vinculado.'); }
  const code = opt('--connect', '');
  if (code) {
    const info = link.machineInfo();
    const ok = await confirm(`\n¿Conectar ESTE equipo («${opt('--name', info.name)}», ${info.os}) como servidor de tu cuenta en ${origin}?\n` +
      'La plataforma verá su nombre, sistema y si está en línea. No podrá ejecutar nada aquí. [s/N] ');
    if (!ok) { console.log('Vinculación cancelada.'); process.exit(1); }
    try { const c = await link.claim(origin, code, { name: opt('--name', '') }); console.log(`Vinculado: servidor #${c.number} «${c.name}». Token guardado en ${link.CONFIG}.`); }
    catch (e) { console.error('No se pudo vincular: ' + e.message); process.exit(1); }
    if (args.includes('--link-only')) process.exit(0);   // the installer starts the agent in the background afterwards
  }
  const config = link.readConfig();
  if (!config) { if (args.includes('--server-only')) { console.error('Este equipo no está vinculado. Usa --connect HCN-XXXX-XXXX.'); process.exit(1); } return null; }
  if (config.platform !== origin) { console.log(`Aviso: este equipo está vinculado a ${config.platform}, no a ${origin}.`); }
  return link.heartbeat(config, { log: (m) => console.log('[servidor] ' + m) });
}

let presence = null;
const linked = serverLink().then((p) => { presence = p; return p; });
if (args.includes('--server-only')) {
  linked.then((p) => p && p.done.then(() => process.exit(0)));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { presence?.stop(); process.exit(0); });
  return;
}

// The local terminal needs the npm dependencies (npm install). Without them the server link above keeps working:
// the agent says so instead of crashing.
let terminal = null;
try { terminal = require('./terminal-server'); }
catch (e) {
  if (e.code !== 'MODULE_NOT_FOUND') throw e;
  console.log('[agent] Terminal local desactivada: falta ejecutar «npm install» en esta carpeta. El servidor de Hashcod sigue funcionando.');
}
const { createLocalTerminalServer, DEFAULT_PORT } = terminal || {};
if (!terminal) linked.then((p) => { if (!p) console.log('Este equipo no está vinculado a ningún servidor. Usa: node agent.js --connect HCN-XXXX-XXXX --server-only'); });
const server = terminal ? createLocalTerminalServer({ allowedOrigins: [origin], approve, cwd: opt('--cwd', os.homedir()), log: (m) => console.log('[agent] ' + m) }) : null;
server?.listen(Number(opt('--port', DEFAULT_PORT))).then((port) => {
  console.log(`Hashcod local agent escuchando solo en 127.0.0.1:${port}\nSitio permitido: ${origin}\nCtrl+C para cerrar.`);
}).catch((e) => { console.error('No se pudo iniciar: ' + e.message); process.exit(1); });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { presence?.stop(); (server ? server.close() : Promise.resolve()).then(() => process.exit(0)); });   // ends every shell (and its children) before exiting
