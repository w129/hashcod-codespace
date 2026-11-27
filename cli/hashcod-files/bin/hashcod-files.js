#!/usr/bin/env node
'use strict';
// hashcod-files — tus archivos de Files (Hashcod Codespace) desde el terminal. Solo los de tu cuenta: cada petición lleva tu token
// personal y la plataforma devuelve únicamente los archivos vinculados a ella. Para descargar se pide el código de cada archivo,
// el mismo que en la web. Sin dependencias; Node 18 o superior. Solo HTTPS.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

const VERSION = require('../package.json').version;
const CONFIG = path.join(os.homedir(), '.hashcod', 'files.json');
const HELP = `hashcod-files ${VERSION} — tus archivos de Hashcod Codespace desde el terminal

Uso:
  hashcod-files login <token>              guarda tu token en este equipo (créalo en Files › Terminal)
  hashcod-files ls                         lista tus archivos (solo los de tu cuenta)
  hashcod-files get <nombre|id> [--out carpeta] [--code CÓDIGO]
                                           descarga uno; pide su código sin mostrarlo
  hashcod-files link <nombre> [--code CÓDIGO]
                                           vincula a tu cuenta un archivo que subiste antes de usar el terminal
  hashcod-files whoami                     tu cuenta y cuántos archivos tienes vinculados
  hashcod-files logout                     borra el token de este equipo

Opciones:
  --json             salida en JSON (para scripts y agentes)
  --origin <url>     otra plataforma (https://…); por defecto, la que sirvió este paquete
  --code <código>    el código del archivo sin preguntarlo (o HASHCOD_FILE_CODE)
  -h, --help         esta ayuda          -v, --version    la versión
Variables: HASHCOD_TOKEN (en lugar de login), HASHCOD_ORIGIN.

Ejemplos:
  npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz login hcf_…
  npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz ls
  npx -y https://hashcodcodespace.dev/npm/hashcod-files.tgz get "informe.pdf" --out descargas
Salida: 0 bien · 1 error · 2 uso incorrecto · 3 token no válido · 4 código incorrecto`;

class CliError extends Error { constructor(message, code = 1) { super(message); this.exit = code; } }

function parse(argv) {
  const args = [], opts = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') opts.json = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '-v' || a === '--version') opts.version = true;
    else if (['--origin', '--out', '--code'].includes(a)) { if (i + 1 >= argv.length) throw new CliError(`Falta el valor de ${a}.`, 2); opts[a.slice(2)] = argv[++i]; }
    else if (a.startsWith('--')) throw new CliError(`Opción desconocida: ${a}. Usa --help.`, 2);
    else args.push(a);
  }
  return { args, opts };
}
function readConfig() { try { return JSON.parse(fs.readFileSync(CONFIG, 'utf8')); } catch { return {}; } }
function writeConfig(data) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG, JSON.stringify(data, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CONFIG, 0o600); } catch { /* Windows */ }
}
function defaultOrigin() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'origin.json'), 'utf8')).origin; } catch { return 'https://hashcodcodespace.dev'; } }
function origin(opts, config) {
  const value = String(opts.origin || process.env.HASHCOD_ORIGIN || config.origin || defaultOrigin()).replace(/\/+$/, '');
  if (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(value)) throw new CliError('La plataforma debe ser una dirección https:// (solo conexiones cifradas).', 2);
  return value;
}
function token(config) {
  const value = process.env.HASHCOD_TOKEN || config.token;
  if (!value) throw new CliError('Primero guarda tu token: hashcod-files login <token> (créalo en Files › Terminal).', 3);
  return value;
}
async function api(base, tok, method, action, body) {
  let response;
  try {
    response = await fetch(`${base}/api/files-cli${method === 'GET' ? `?action=${action}` : ''}`, { method, redirect: 'error',
      headers: { Authorization: `Bearer ${tok}`, Accept: 'application/json, application/octet-stream', 'User-Agent': `hashcod-files/${VERSION}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify({ action, ...body }) : undefined });
  } catch (error) { throw new CliError(`No se pudo conectar con ${base} (${error.cause?.code || error.message}).`); }
  const type = response.headers.get('content-type') || '';
  if (!type.includes('application/json')) {
    if (!response.ok) throw new CliError(`La plataforma respondió ${response.status}.`);
    return { binary: Buffer.from(await response.arrayBuffer()) };
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok !== true) throw new CliError(data.error || `La plataforma respondió ${response.status}.`, response.status === 401 ? (data.reason === 'token' ? 3 : 4) : 1);
  return data;
}
function askHidden(question) {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    process.stderr.write(question);
    if (!input.isTTY) {   // sin terminal interactivo: se lee una línea de la entrada
      let data = ''; input.setEncoding('utf8');
      input.on('data', chunk => { data += chunk; if (data.includes('\n')) { input.pause(); resolve(data.split('\n')[0].trim()); } });
      input.on('end', () => resolve(data.trim())); input.on('error', reject); return;
    }
    let value = ''; input.setRawMode(true); input.resume(); input.setEncoding('utf8');
    const done = result => { input.setRawMode(false); input.pause(); input.removeListener('data', onData); process.stderr.write('\n'); result instanceof Error ? reject(result) : resolve(result); };
    const onData = ch => {
      if (ch === '\u0003') return done(new CliError('Cancelado.', 1));
      if (ch === '\r' || ch === '\n') return done(value.trim());
      if (ch === '\u007f' || ch === '\b') { value = value.slice(0, -1); return; }
      value += ch;
    };
    input.on('data', onData);
  });
}
async function fileCode(opts, name) {
  const code = opts.code || process.env.HASHCOD_FILE_CODE || await askHidden(`Código de «${name}»: `);
  if (!code) throw new CliError('Hace falta el código del archivo.', 2);
  return code;
}
const human = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`;
function safeName(name) { return (path.basename(String(name)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'archivo').slice(0, 200); }
function freePath(dir, name) {
  const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
  let candidate = path.join(dir, name);
  for (let i = 1; fs.existsSync(candidate); i++) candidate = path.join(dir, `${stem} (${i})${ext}`);
  return candidate;
}
function out(opts, data, text) { process.stdout.write(opts.json ? JSON.stringify(data, null, 2) + '\n' : text + '\n'); }

async function main(argv) {
  const { args, opts } = parse(argv);
  if (opts.version) return out(opts, { version: VERSION }, VERSION);
  const [command, ...rest] = args;
  if (opts.help || !command) return out(opts, { help: HELP }, HELP);
  const config = readConfig(), base = origin(opts, config);
  if (command === 'login') {
    const tok = rest[0];
    if (!tok || !/^hcf_[A-Za-z0-9_-]{32}$/.test(tok)) throw new CliError('Uso: hashcod-files login <token> (empieza por hcf_).', 2);
    const who = await api(base, tok, 'GET', 'whoami');
    writeConfig({ token: tok, origin: base });
    return out(opts, { ok: true, dni: who.dni, linked: who.linked, saved: CONFIG }, `Sesión guardada para ${who.dni} en ${CONFIG}. Archivos vinculados: ${who.linked}.\nPrueba: hashcod-files ls`);
  }
  if (command === 'logout') { try { fs.unlinkSync(CONFIG); } catch { /* ya no estaba */ } return out(opts, { ok: true }, 'Token borrado de este equipo. Para invalidarlo del todo, revócalo en Files › Terminal.'); }
  const tok = token(config);
  if (command === 'whoami') { const who = await api(base, tok, 'GET', 'whoami'); return out(opts, who, `Cuenta ${who.dni} · ${who.linked} archivos vinculados · token «${who.token.label}» (${base})`); }
  if (command === 'ls') {
    const { files } = await api(base, tok, 'GET', 'files');
    if (opts.json) return out(opts, files, '');
    if (!files.length) return out(opts, files, 'No tienes archivos vinculados. Sube uno en Files o vincula uno anterior: hashcod-files link "<nombre>"');
    const rows = files.map(f => [f.name, human(f.size), (f.uploadedAt || '').slice(0, 10), f.id]);
    const w = rows.reduce((m, r) => Math.max(m, r[0].length), 6);
    return out(opts, files, ['NOMBRE'.padEnd(w) + '  TAMAÑO     FECHA       ID', ...rows.map(r => `${r[0].padEnd(w)}  ${r[1].padEnd(9)}  ${r[2].padEnd(10)}  ${r[3]}`)].join('\n'));
  }
  if (command === 'get') {
    const wanted = rest[0];
    if (!wanted) throw new CliError('Uso: hashcod-files get <nombre|id> [--out carpeta]', 2);
    const { files } = await api(base, tok, 'GET', 'files');
    const matches = files.filter(f => f.id === wanted || f.name === wanted);
    if (!matches.length) throw new CliError(`No tienes ningún archivo «${wanted}». Mira tus archivos con: hashcod-files ls`);
    if (matches.length > 1) throw new CliError(`Hay ${matches.length} archivos con ese nombre: usa su id (hashcod-files ls).`, 2);
    const file = matches[0], code = await fileCode(opts, file.name);
    const { binary } = await api(base, tok, 'POST', 'download', { id: file.id, code });
    if (!binary) throw new CliError('La plataforma no devolvió el archivo.');
    const dir = path.resolve(opts.out || '.'); fs.mkdirSync(dir, { recursive: true });
    const target = freePath(dir, safeName(file.name));
    fs.writeFileSync(target, binary, { flag: 'wx' });
    return out(opts, { ok: true, id: file.id, name: file.name, bytes: binary.length, path: target }, `Descargado: ${target} (${human(binary.length)})`);
  }
  if (command === 'link') {
    const name = rest[0];
    if (!name) throw new CliError('Uso: hashcod-files link "<nombre exacto>"', 2);
    const code = await fileCode(opts, name);
    const { linked } = await api(base, tok, 'POST', 'link', { name, code });
    return out(opts, { ok: true, linked }, `Vinculado a tu cuenta: ${linked.name} (${linked.id})`);
  }
  throw new CliError(`Comando desconocido: ${command}. Usa --help.`, 2);
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`hashcod-files: ${error.message}\n`);
  process.exitCode = error.exit || 1;
});
