'use strict';
// Links this machine to a Hashcod account as one of its servers (phase 1: registration + presence).
// The platform learns the server's name, OS, agent version and that it is online — nothing else; it cannot run
// anything here. The token lives in ~/.hashcod/server.json (permissions 0600) and is only sent to that platform.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const AGENT_VERSION = require('./package.json').version;
const CONFIG = process.env.HASHCOD_SERVER_CONFIG || path.join(os.homedir(), '.hashcod', 'server.json');

function validPlatform(url) {
  return /^https:\/\/[a-z0-9.-]+$/i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(url);
}
function machineInfo() {
  return { name: os.hostname().slice(0, 60), os: `${os.type()} ${os.release()} (${os.arch()})`.slice(0, 60), agent: AGENT_VERSION };
}
function readConfig(file = CONFIG) {
  try { const c = JSON.parse(fs.readFileSync(file, 'utf8')); return c && validPlatform(c.platform) && /^n[a-z0-9]{10}\.[a-f0-9]{64}$/.test(c.token) ? c : null; } catch { return null; }
}
function writeConfig(config, file = CONFIG) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
}
function forgetConfig(file = CONFIG) { try { fs.unlinkSync(file); return true; } catch { return false; } }

async function call(platform, body, token) {
  const response = await fetch(`${platform}/api/nodes/agent`, {
    method: 'POST', redirect: 'error',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': `hashcod-local-agent/${AGENT_VERSION}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

/** Claims a pairing code; returns the saved config or throws with a readable message. */
async function claim(platform, code, { name, port } = {}, file = CONFIG) {
  if (!validPlatform(platform)) throw new Error('La plataforma debe ser una dirección https.');
  const info = machineInfo();
  const { status, data } = await call(platform, { action: 'claim', code, name: name || info.name, os: info.os, agent: info.agent, ...(Number.isInteger(port) ? { port } : {}) });
  if (status !== 200 || !data.ok) throw new Error(data.error || `La plataforma respondió ${status}.`);
  const config = { platform, id: data.id, number: data.number, name: data.name, token: data.token, linkedAt: new Date().toISOString() };
  writeConfig(config, file);
  return config;
}

/** Reports presence until stopped. onState({state, message}) on every answer; resolves when the server is gone. */
function heartbeat(config, { log = () => {}, onState = () => {}, file = CONFIG } = {}) {
  let timer = null, stopped = false, last = '';
  const started = Date.now();
  const say = (key, text) => { if (key !== last) { last = key; log(text); } };
  const tick = () => new Promise(resolve => {
    const info = machineInfo();
    call(config.platform, { action: 'heartbeat', os: info.os, agent: info.agent, uptime: Math.round((Date.now() - started) / 1000) }, config.token).then(({ status, data }) => {
      if (status === 401) { forgetConfig(file); say('gone', 'Este equipo fue eliminado de tu cuenta de Hashcod. Vuelve a conectarlo con un código nuevo.'); onState({ state: 'gone' }); resolve('gone'); return; }
      if (status !== 200 || !data.ok) { say('err' + status, `La plataforma no aceptó la señal (${status}). Se reintentará.`); resolve(60); return; }
      onState({ state: data.state, message: data.message });
      if (data.state === 'suspended') say('suspended', 'Servidor #' + data.number + ' suspendido por el administrador. ' + (data.message || ''));
      else if (data.state === 'paused') say('paused', 'Servidor #' + data.number + ' pausado desde tu cuenta.');
      else say('active', `Servidor #${data.number} «${data.name}» en línea en ${config.platform}.`);
      resolve(data.state === 'suspended' ? 300 : Math.max(10, Number(data.heartbeatSeconds) || 30));
    }).catch(() => { say('net', 'Sin conexión con la plataforma. Se reintentará.'); resolve(60); });
  });
  const done = new Promise(resolve => {
    const loop = async () => { if (stopped) return resolve('stopped'); const next = await tick(); if (next === 'gone') return resolve('gone'); if (!stopped) timer = setTimeout(loop, next * 1000); else resolve('stopped'); };
    loop();
  });
  return { done, stop() { stopped = true; clearTimeout(timer); } };
}

module.exports = { CONFIG, validPlatform, machineInfo, readConfig, writeConfig, forgetConfig, claim, heartbeat };
