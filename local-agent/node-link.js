'use strict';
// Links this machine to a Hashcod account as one of its servers (phase 1: registration + presence).
// The platform learns the server's name, OS, agent version and that it is online — nothing else; it cannot run
// anything here. The token lives in ~/.hashcod/server.json (permissions 0600) and is only sent to that platform.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createGateway, GATEWAY_PORT } = require('./gateway');
const { createTunnel } = require('./tunnel');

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

function reachable(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port, timeout: 1000 }, () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false)); s.on('timeout', () => { s.destroy(); resolve(false); });
  });
}
/** Which loopback address the app answers on: many dev servers (Vite, Next…) listen on localhost = ::1 only. */
async function appHost(port) {
  if (!port) return null;
  if (await reachable('127.0.0.1', port)) return '127.0.0.1';
  if (await reachable('::1', port)) return '::1';
  return '';
}

/**
 * Phase 2: publishes this server at https://s<number>.<domain>. The platform's plan (from each heartbeat) says whether to
 * run; the gateway (127.0.0.1:47616) faces the tunnel; cloudflared runs with the platform-issued token.
 */
function createPublisher(config, { file = CONFIG, log = () => {}, gatewayPort = Number(process.env.HASHCOD_GATEWAY_PORT) || GATEWAY_PORT } = {}) {
  let plan = { enabled: false }, gateway = null, lastMissingRetry = Date.now(), host = '127.0.0.1';
  const tunnel = createTunnel({ log });
  const state = () => (plan.enabled && plan.run ? { hostname: plan.hostname, visibility: plan.visibility, port: plan.port, appHost: host, accessKey: config.accessKey, reportUrl: plan.reportUrl || '' } : null);
  const save = () => writeConfig(config, file);
  return {
    async status() {
      if (tunnel.state === 'missing' && Date.now() - lastMissingRetry > 300000) { lastMissingRetry = Date.now(); tunnel.retryMissing(); }
      const found = plan.port ? await appHost(plan.port) : null;
      if (found) host = found;
      return { tunnel: tunnel.state, hasToken: !!config.tunnelToken, hasKey: !!config.accessKey, keyId: config.keyId || '', appUp: plan.port ? !!found : null };
    },
    /** Traffic since the last accepted heartbeat; given back if the platform did not take it. */
    takeBytes() { return gateway ? gateway.takeBytes() : 0; },
    get pendingBytes() { return gateway ? gateway.pendingBytes : 0; },
    giveBack(b) { if (gateway && b > 0) gateway.giveBack(b); },
    async apply(next) {
      if (!next || !next.enabled) { plan = { enabled: false }; tunnel.stop(); return; }
      let dirty = false;
      if (next.accessKey) { config.accessKey = next.accessKey; config.keyId = next.keyId; dirty = true; }
      if (next.tunnelToken) { config.tunnelToken = next.tunnelToken; dirty = true; }
      if (dirty) save();
      const was = plan;
      plan = next;
      if (next.hostname !== was.hostname || next.visibility !== was.visibility || next.port !== was.port) {
        if (next.run) log(`Publicado en https://${next.hostname} (${next.visibility === 'public' ? 'público' : 'privado'}) → puerto ${next.port} de este equipo.`);
      }
      if (!next.run || !config.tunnelToken) { tunnel.stop(); return; }
      if (!gateway) {
        gateway = createGateway({ getState: state, port: gatewayPort, log });
        try { await gateway.listen(); } catch (e) { log(`No se pudo abrir la puerta de enlace en 127.0.0.1:${gatewayPort} (${e.code || e.message}).`); gateway = null; return; }
      }
      if (tunnel.failures >= 3) { config.tunnelToken = ''; save(); tunnel.stop(); return; }   // the platform hands a fresh token on the next beat
      tunnel.run(config.tunnelToken);
    },
    stop() { tunnel.stop(); gateway?.close(); gateway = null; },
    get gatewayPort() { return gatewayPort; },
  };
}

/** Reports presence until stopped. onState({state, message}) on every answer; resolves when the server is gone. */
function heartbeat(config, { log = () => {}, onState = () => {}, file = CONFIG } = {}) {
  let timer = null, stopped = false, last = '';
  const started = Date.now();
  const publisher = createPublisher(config, { file, log });
  const say = (key, text) => { if (key !== last) { last = key; log(text); } };
  const tick = () => new Promise(resolve => {
    const info = machineInfo();
    let sent = null, bytes = 0;
    publisher.status().then(pub => { sent = pub; bytes = publisher.takeBytes(); return call(config.platform, { action: 'heartbeat', os: info.os, agent: info.agent, uptime: Math.round((Date.now() - started) / 1000), bytes, ...pub }, config.token); }).then(async ({ status, data }) => {
      if (status !== 200) publisher.giveBack(bytes);
      if (status === 401) { publisher.stop(); forgetConfig(file); say('gone', 'Este equipo fue eliminado de tu cuenta de Hashcod. Vuelve a conectarlo con un código nuevo.'); onState({ state: 'gone' }); resolve('gone'); return; }
      if (status !== 200 || !data.ok) { say('err' + status, `La plataforma no aceptó la señal (${status}). Se reintentará.`); resolve(60); return; }
      await publisher.apply(data.publish).catch(() => {});
      onState({ state: data.state, message: data.message, publish: data.publish });
      if (data.state === 'suspended') say('suspended', 'Servidor #' + data.number + ' suspendido por el administrador. ' + (data.message || ''));
      else if (data.state === 'paused') say('paused', 'Servidor #' + data.number + ' pausado desde tu cuenta.');
      else say('active', `Servidor #${data.number} «${data.name}» en línea en ${config.platform}.`);
      // Publishing just changed (tunnel connecting, app up/down): tell the platform soon instead of in 30 s.
      await new Promise(done => setTimeout(done, 1500));
      const now = await publisher.status().catch(() => sent);
      const moved = sent && (now.tunnel !== sent.tunnel || now.appUp !== sent.appUp || now.hasToken !== sent.hasToken);
      // Traffic waiting to be counted: report it within 10 s so the monthly limit is enforced on time.
      resolve(data.state === 'suspended' ? 300 : moved ? 3 : publisher.pendingBytes > 0 ? 10 : Math.max(10, Number(data.heartbeatSeconds) || 30));
    }).catch(() => { publisher.giveBack(bytes); say('net', 'Sin conexión con la plataforma. Se reintentará.'); resolve(60); });
  });
  const done = new Promise(resolve => {
    const loop = async () => { if (stopped) return resolve('stopped'); const next = await tick(); if (next === 'gone') return resolve('gone'); if (!stopped) timer = setTimeout(loop, next * 1000); else resolve('stopped'); };
    loop();
  });
  return { done, publisher, stop() { stopped = true; clearTimeout(timer); publisher.stop(); } };
}

module.exports = { CONFIG, validPlatform, machineInfo, readConfig, writeConfig, forgetConfig, claim, heartbeat, createPublisher };
