'use strict';
// The gateway the internet reaches (Cloudflare Tunnel → 127.0.0.1:47616), in front of the user's own app.
//  - Private servers: only the owner, who enters through a 2-minute link signed by the platform with this server's
//    access key (HMAC-SHA256). The gateway then sets its own host-only session cookie (12 h).
//  - The user's app never sets cookies for the parent domain (the platform's): Domain attributes are removed.
//  - The gateway's own cookie never reaches the app. WebSockets are proxied after the same checks.
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');

const GATEWAY_PORT = 47616;
const COOKIE = '__Host-hashcod_srv';
const SESSION_SECONDS = 12 * 3600;
const RATE_PER_MINUTE = Number(process.env.HASHCOD_GATEWAY_RATE) || 600;   // requests per visitor IP per minute
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');
const mac = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');
const sameMac = (a, b) => typeof a === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

let reportUrl = '';   // set by createGateway from the platform's plan; shown on every gateway page
function page(res, status, title, text) {
  const report = reportUrl ? `<p class="r">¿Contenido abusivo en este servidor? <a href="${reportUrl}" rel="noreferrer">Denúncialo a Hashcod</a>.</p>` : '';
  const body = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title>`
    + '<style>:root{color-scheme:light dark}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:16px;background:#f5f5f4;color:#171717;font:15px/1.55 Inter,system-ui,sans-serif}'
    + '@media(prefers-color-scheme:dark){body{background:#0c0c0c;color:#f5f5f5}.c{background:#171717!important;border-color:#2a2a2a!important}}'
    + '.r{margin-top:14px;padding-top:10px;border-top:1px solid #e7e5e4;font-size:12.5px}.r a{color:inherit}'
    + '.c{width:min(440px,100%);padding:26px;border:1px solid #e7e5e4;border-radius:16px;background:#fff}small{display:block;color:#8a8a8a;font:700 10px/1 ui-monospace,monospace;letter-spacing:.08em;text-transform:uppercase;margin-bottom:8px}h1{margin:0 0 8px;font-size:21px;letter-spacing:-.02em}p{margin:0;color:#6b6b6b}</style>'
    + `</head><body><main class="c"><small>Hashcod · Servidor</small><h1>${title}</h1><p>${text}</p>${report}</main></body></html>`;
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function cookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); }
  return out;
}
function withoutOurCookie(header) {
  return String(header || '').split(';').map(p => p.trim()).filter(p => p && !p.startsWith(COOKIE + '=')).join('; ');
}
/** Set-Cookie from the app: host-only always (no Domain), never our own name. */
function safeSetCookies(list) {
  return (Array.isArray(list) ? list : list ? [list] : [])
    .filter(c => !String(c).trim().startsWith(COOKIE + '='))
    .map(c => String(c).split(';').filter(p => !/^\s*domain\s*=/i.test(p)).join(';'));
}

function createGateway({ getState, port = GATEWAY_PORT, log = () => {} }) {
  const used = new Map();   // entry nonces already used (2-minute links are single-use)
  let bytes = 0;            // traffic served (request + response bodies), reported to the platform for the monthly limit
  const hits = new Map();   // visitor IP → { minute, count }
  const limited = (req) => {
    const ip = String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '');
    const minute = Math.floor(Date.now() / 60000);
    const h = hits.get(ip);
    if (!h || h.minute !== minute) { hits.set(ip, { minute, count: 1 }); if (hits.size > 5000) hits.clear(); return false; }
    h.count += 1;
    return h.count > RATE_PER_MINUTE;
  };
  const keyOf = () => { const s = getState(); return s && /^[a-f0-9]{64}$/.test(s.accessKey || '') ? Buffer.from(s.accessKey, 'hex') : null; };
  const numberOf = (s) => Number(/^s(\d+)\./.exec(s.hostname || '')?.[1] || 0);

  function sessionValid(req, state) {
    const key = keyOf(); const raw = cookies(req.headers.cookie)[COOKIE];
    if (!key || !raw) return false;
    const [payload, sig] = raw.split('.');
    if (!payload || !sameMac(sig, mac(key, 'session|' + payload))) return false;
    try { const d = JSON.parse(unb64u(payload)); return d.n === numberOf(state) && d.exp > Date.now() / 1000; } catch { return false; }
  }
  function allowed(req, state) { return state.visibility === 'public' || sessionValid(req, state); }

  function enter(req, res, state, url) {
    const key = keyOf(); const [payload, sig] = String(url.searchParams.get('t') || '').split('.');
    let data = null;
    try { data = key && payload && sameMac(sig, mac(key, payload)) ? JSON.parse(unb64u(payload)) : null; } catch { data = null; }
    const now = Date.now() / 1000;
    for (const [nonce, exp] of used) if (exp < now) used.delete(nonce);
    if (!data || data.n !== numberOf(state) || !(data.exp > now) || used.has(data.r)) return page(res, 403, 'Enlace no válido o caducado', 'Vuelve a abrir el servidor desde «Mis servidores» en Hashcod.');
    used.set(data.r, data.exp);
    const session = b64u(JSON.stringify({ n: data.n, u: data.u, exp: Math.floor(now) + SESSION_SECONDS }));
    res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store', 'Set-Cookie': `${COOKIE}=${session}.${mac(key, 'session|' + session)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}` });
    res.end();
  }

  const server = http.createServer((req, res) => {
    const state = getState();
    reportUrl = state?.reportUrl || '';
    res.setHeader('X-Hashcod-Server', 'Hashcod · servidor de un usuario');
    if (reportUrl) res.setHeader('X-Hashcod-Report', reportUrl);
    if (limited(req)) { res.setHeader('Retry-After', '60'); return page(res, 429, 'Demasiadas visitas seguidas', 'Espera un minuto y vuelve a intentarlo.'); }
    if (!state || !state.port) return page(res, 503, 'Servidor no publicado', 'Este servidor de Hashcod está pausado o no tiene una app publicada.');
    const url = new URL(req.url || '/', 'https://' + (state.hostname || 'localhost'));
    if (url.pathname === '/__hashcod/enter') return enter(req, res, state, url);
    if (!allowed(req, state)) return page(res, 401, 'Servidor privado', 'Solo su dueño puede abrirlo: entra desde «Mis servidores» en Hashcod.');
    const headers = {};
    for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k.toLowerCase())) headers[k] = v;
    headers.cookie = withoutOurCookie(req.headers.cookie); if (!headers.cookie) delete headers.cookie;
    headers['x-forwarded-proto'] = 'https'; headers['x-forwarded-host'] = state.hostname || '';
    const upstream = http.request({ host: state.appHost || '127.0.0.1', port: state.port, method: req.method, path: req.url, headers }, (ur) => {
      const out = { ...ur.headers };
      for (const h of Object.keys(out)) if (HOP.has(h.toLowerCase())) delete out[h];
      if (out['set-cookie']) out['set-cookie'] = safeSetCookies(out['set-cookie']);
      res.writeHead(ur.statusCode || 502, out);
      ur.on('data', (c) => { bytes += c.length; });
      ur.pipe(res);
    });
    // 503, not 502: Cloudflare replaces an origin's 502/504 with its own generic page, hiding this explanation.
    upstream.on('error', () => { if (!res.headersSent) page(res, 503, 'La app no responde', `La app de este servidor no responde en el puerto ${state.port} del equipo. Revisa que esté en marcha.`); else res.destroy(); });
    req.on('data', (c) => { bytes += c.length; });
    req.pipe(upstream);
  });

  server.on('upgrade', (req, socket, head) => {
    const state = getState();
    if (!state || !state.port || !allowed(req, state) || limited(req)) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return; }
    const app = net.connect(state.port, state.appHost || '127.0.0.1', () => {
      const lines = [`${req.method} ${req.url} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        const k = req.rawHeaders[i];
        if (k.toLowerCase() === 'cookie') { const c = withoutOurCookie(req.rawHeaders[i + 1]); if (c) lines.push(`Cookie: ${c}`); continue; }
        lines.push(`${k}: ${req.rawHeaders[i + 1]}`);
      }
      app.write(lines.join('\r\n') + '\r\n\r\n'); if (head?.length) app.write(head);
      app.on('data', (c) => { bytes += c.length; }); socket.on('data', (c) => { bytes += c.length; });
      app.pipe(socket); socket.pipe(app);
    });
    app.on('error', () => socket.destroy()); socket.on('error', () => app.destroy());
  });

  return {
    server,
    /** Bytes served since the last call (the caller reports them and puts them back if the report fails). */
    takeBytes() { const b = bytes; bytes = 0; return b; },
    get pendingBytes() { return bytes; },
    giveBack(b) { bytes += b; },
    listen: () => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { log(`Puerta de enlace en 127.0.0.1:${port}`); resolve(port); }); }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

module.exports = { createGateway, GATEWAY_PORT, COOKIE, safeSetCookies };
