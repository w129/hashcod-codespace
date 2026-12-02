'use strict';
/**
 * Hashcod local terminal agent: a loopback-only WebSocket server that gives hashcodcodespace.dev a real shell on the
 * user's own machine. Everything here is opt-in; the hosted platform keeps working without it.
 *
 * Threat model: any web page the user visits can try to reach 127.0.0.1. So every request must pass, in order:
 *   1. Host header is exactly 127.0.0.1:<port> or localhost:<port>           (blocks DNS rebinding)
 *   2. Origin is in the allowlist (exact match; a missing Origin is refused)  (blocks other sites and non-browsers)
 *   3. The user approves the pairing for that origin on THEIR machine         (a site cannot approve itself)
 *   4. A random 256-bit token bound to that origin authenticates each session (token never travels in a URL)
 * The shell never inherits secrets from this process's environment, sessions are capped and idle-limited.
 */
const http = require('node:http');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { WebSocketServer } = require('ws');
const {makeVirtualBox}=require('./virtualbox');

const DEFAULT_PORT = 47615;
const SECRET_ENV = /(TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|PRIVATE|CREDENTIAL|COOKIE|SESSION)/i;

function scrubbedEnv(base) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (SECRET_ENV.test(k) || /^(HASHCOD_|L8_)/i.test(k)) continue;
    env[k] = v;
  }
  if (!env.TERM) env.TERM = 'xterm-256color';
  return env;
}

/**
 * Ends a shell AND everything it started. The shell is the leader of its own session/process group, so the whole group is signalled and
 * any stragglers (jobs with their own group) are found by session. Windows: taskkill /T. Without this, background jobs would outlive the shell.
 */
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') { try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }); } catch { /* gone */ } return; }
  const signal = (sig) => {
    try { process.kill(-pid, sig); } catch { /* group already gone */ }
    try { spawnSync('pkill', ['-' + sig.replace('SIG', ''), '-s', String(pid)]); } catch { /* pkill not available */ }
  };
  signal('SIGTERM');
  const t = setTimeout(() => signal('SIGKILL'), 1500); t.unref();
}

/** Real PTY when node-pty is installed (needed for job control, colours, readline); plain pipes otherwise. */
function createBackend({ shell, args, cwd, env, cols, rows, usePty }) {
  if (usePty !== false) {
    try {
      const pty = require('node-pty');
      const p = pty.spawn(shell, args, { name: 'xterm-256color', cols, rows, cwd, env });
      return {
        kind: 'pty', write: (d) => p.write(d), resize: (c, r) => { try { p.resize(c, r); } catch { /* already gone */ } },
        kill: () => { killTree(p.pid); try { p.kill(); } catch { /* already gone */ } },
        onData: (fn) => p.onData(fn), onExit: (fn) => p.onExit((e) => fn(e.exitCode)),
      };
    } catch { /* node-pty not available: fall through to pipes */ }
  }
  const child = spawn(shell, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, detached: process.platform !== 'win32' });   // own session: the whole tree can be ended
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  return {
    kind: 'pipe', write: (d) => { if (!child.stdin.destroyed) child.stdin.write(d); }, resize: () => {},
    kill: () => { killTree(child.pid); },
    onData: (fn) => { child.stdout.on('data', fn); child.stderr.on('data', fn); },
    onExit: (fn) => child.on('close', (code) => fn(code ?? 0)),
  };
}

function createLocalTerminalServer(opts) {
  const o = Object.assign({
    allowedOrigins: [], approve: async () => false, shell: process.platform === 'win32' ? 'powershell.exe' : (process.env.SHELL || '/bin/sh'),
    shellArgs: process.platform === 'win32' ? ['-NoLogo'] : [], cwd: process.cwd(), maxSessions: 3, tokenTtlMs: 8 * 3600e3, authTimeoutMs: 5000,
    idleTimeoutMs: 30 * 60e3, allowPersist: true, detachedTtlMs: 12 * 3600e3, maxDetached: 3, replayBytes: 262144, maxMessageBytes: 65536, maxMessagesPerSecond: 200, denyCooldownMs: 30000, usePty: true, log: () => {},
  }, opts);
  const virtualbox=makeVirtualBox();
  const origins = new Set(o.allowedOrigins);
  const tokens = new Map();          // token -> { origin, exp }
  const live = new Map();            // session id -> Session (attached to a socket, or detached and still running)
  let port = 0; let approving = false; let deniedUntil = 0;

  const hostOk = (host) => typeof host === 'string' && (host === `127.0.0.1:${port}` || host === `localhost:${port}`);
  const originOk = (origin) => typeof origin === 'string' && origins.has(origin);

  function cors(req, res) {
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    if (!originOk(origin)) return false;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '60');
    if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
    return true;
  }
  function json(res, code, body) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  }
  function readBody(req, max) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > max) { reject(new Error('too_large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  const server = http.createServer(async (req, res) => {
    if (!hostOk(req.headers.host)) return json(res, 421, { ok: false, error: 'bad_host' });
    const allowed = cors(req, res);
    if (req.method === 'OPTIONS') { res.writeHead(allowed ? 204 : 403); return res.end(); }
    if (!allowed) return json(res, 403, { ok: false, error: 'origin_not_allowed' });
    const path = (req.url || '').split('?')[0];
    if (req.method === 'GET' && path === '/hashcod-agent/hello') return json(res, 200, { ok: true, name: 'hashcod-local-agent', version: 1, pairing: true, virtualbox: true });
    if (req.method === 'POST' && path === '/hashcod-agent/pair') {
      if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return json(res, 415, { ok: false, error: 'json_required' });
      let scope;
      try { const body=JSON.parse(await readBody(req,1024));scope=body.scope??'terminal';if(!['terminal','virtualbox'].includes(scope))return json(res,400,{error:'invalid_scope'}); } catch { return json(res,400,{error:'invalid_request'}); }
      if (Date.now() < deniedUntil) return json(res, 429, { ok: false, error: 'recently_denied' });
      if (approving) return json(res, 429, { ok: false, error: 'approval_pending' });
      approving = true;
      let yes = false;
      try { yes = (await o.approve(req.headers.origin,scope)) === true; } catch { yes = false; } finally { approving = false; }
      if (!yes) { deniedUntil = Date.now() + o.denyCooldownMs; return json(res, 403, { ok: false, error: 'denied_by_user' }); }
      const token = crypto.randomBytes(32).toString('hex');
      const exp = Date.now() + o.tokenTtlMs;
      for(const [key,value] of tokens)if(value.exp<Date.now())tokens.delete(key);
      tokens.set(token, { origin: req.headers.origin, exp, scope });
      o.log('paired ' + req.headers.origin);
      return json(res, 200, { ok: true, token, expiresAt: exp });
    }
    if(req.method==='POST'&&path==='/hashcod-agent/virtualbox'){
      if(!/^application\/json\b/i.test(req.headers['content-type']||''))return json(res,415,{error:'json_required'});
      try{const body=JSON.parse(await readBody(req,2048));const t=typeof body.token==='string'?tokens.get(body.token):null;
        if(!t||t.exp<Date.now()||t.origin!==req.headers.origin||t.scope!=='virtualbox')return json(res,403,{error:'unauthorized'});
        const result=await virtualbox(body);return json(res,200,{ok:true,...result});
      }catch{return json(res,400,{error:'virtualbox_operation_failed'});}
    }
    return json(res, 404, { ok: false, error: 'not_found' });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: o.maxMessageBytes });
  const refuse = (socket, code, text) => { socket.write(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); socket.destroy(); };

  server.on('upgrade', (req, socket, head) => {
    if ((req.url || '').split('?')[0] !== '/hashcod-agent/term') return refuse(socket, 404, 'Not Found');
    if (!hostOk(req.headers.host)) return refuse(socket, 421, 'Misdirected Request');
    if (!originOk(req.headers.origin)) return refuse(socket, 403, 'Forbidden');
    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, req.headers.origin));
  });

  // ---- sessions: a shell lives in a Session, not in a socket. With persist it survives disconnects (tab closed, network drop) and can be resumed.
  function pushBuffer(sess, text) {
    sess.buf.push(text); sess.bufBytes += Buffer.byteLength(text);
    while (sess.bufBytes > o.replayBytes && sess.buf.length > 1) sess.bufBytes -= Buffer.byteLength(sess.buf.shift());
  }
  function sendTo(sess, m) { if (sess.ws && sess.ws.readyState === 1) sess.ws.send(JSON.stringify(m)); }
  function endSession(sess) {
    if (sess.dead) return;
    sess.dead = true; clearTimeout(sess.detachedTimer);
    live.delete(sess.id);
    try { sess.backend.kill(); } catch { /* already gone */ }
    if (sess.ws) { try { sess.ws.close(1000, 'ended'); } catch { /* closed */ } }
  }
  function startDetachedTimer(sess) {
    clearTimeout(sess.detachedTimer);
    sess.detachedTimer = setTimeout(() => endSession(sess), o.detachedTtlMs); sess.detachedTimer.unref();
  }
  function createSession(origin, persist, cols, rows) {
    const backend = createBackend({ shell: o.shell, args: o.shellArgs, cwd: o.cwd, env: scrubbedEnv(process.env), cols, rows, usePty: o.usePty });
    const sess = { id: crypto.randomBytes(16).toString('hex'), origin, backend, persist, createdAt: Date.now(), lastActive: Date.now(), ws: null, buf: [], bufBytes: 0, detachedTimer: null, dead: false };
    backend.onData((d) => { const t = String(d); sess.lastActive = Date.now(); pushBuffer(sess, t); sendTo(sess, { type: 'output', data: t }); });
    backend.onExit((code) => {
      sess.dead = true; clearTimeout(sess.detachedTimer); live.delete(sess.id);
      sendTo(sess, { type: 'exit', code }); if (sess.ws) { try { sess.ws.close(1000, 'exit'); } catch { /* closed */ } }
    });
    live.set(sess.id, sess);
    return sess;
  }
  const listFor = (origin) => [...live.values()].filter((x) => x.origin === origin && x.persist).map((x) => ({ id: x.id, createdAt: x.createdAt, lastActive: x.lastActive, attached: !!x.ws, backend: x.backend.kind }));

  function onConnection(ws, origin) {
    let session = null; let authed = false; let idle = null; let burst = 0;
    const burstTimer = setInterval(() => { burst = 0; }, 1000); burstTimer.unref();
    const send = (m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };
    const resetIdle = () => { clearTimeout(idle); idle = setTimeout(() => ws.close(4408, 'idle'), o.idleTimeoutMs); idle.unref(); };
    const authTimer = setTimeout(() => { if (!authed) ws.close(4401, 'auth_timeout'); }, o.authTimeoutMs); authTimer.unref();
    const cleanup = () => {
      clearTimeout(authTimer); clearTimeout(idle); clearInterval(burstTimer);
      if (session && session.ws === ws) {
        session.ws = null;
        if (session.persist && !session.dead) startDetachedTimer(session); else endSession(session);   // persistent: keep running, wait to be resumed
      }
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);
    ws.on('message', (raw, isBinary) => {
      if (isBinary) return ws.close(1003, 'binary_not_supported');
      if (++burst > o.maxMessagesPerSecond) return ws.close(4429, 'too_many_messages');
      let m;
      try { m = JSON.parse(raw.toString('utf8')); } catch { return ws.close(1007, 'bad_json'); }
      if (!authed) {
        const t = m && m.type === 'auth' && typeof m.token === 'string' ? tokens.get(m.token) : null;
        if (!t || t.exp < Date.now() || t.origin !== origin || t.scope !== 'terminal') return ws.close(4401, 'unauthorized');
        if (m.list === true) { send({ type: 'sessions', sessions: listFor(origin) }); return ws.close(1000, 'list'); }
        const cols = Number.isInteger(m.cols) && m.cols >= 10 && m.cols <= 500 ? m.cols : 80;
        const rows = Number.isInteger(m.rows) && m.rows >= 2 && m.rows <= 200 ? m.rows : 24;
        let resumed = false;
        if (m.session !== undefined) {
          const found = typeof m.session === 'string' && /^[0-9a-f]{32}$/.test(m.session) ? live.get(m.session) : null;
          if (!found || found.dead || found.origin !== origin) return ws.close(4404, 'session_not_found');   // another origin's id looks exactly like an unknown one
          const previous = found.ws; session = found; session.ws = ws; resumed = true;
          clearTimeout(session.detachedTimer);
          if (previous && previous !== ws) { try { previous.close(4409, 'taken_over'); } catch { /* closed */ } }
          session.backend.resize(cols, rows);
        } else {
          const persist = m.persist === true && o.allowPersist;
          if (live.size >= o.maxSessions) return ws.close(4429, 'too_many_sessions');
          if (persist && [...live.values()].filter((x) => x.persist && !x.ws).length >= o.maxDetached) return ws.close(4429, 'too_many_detached');
          try { session = createSession(origin, persist, cols, rows); }
          catch (e) { send({ type: 'error', error: 'spawn_failed' }); return ws.close(1011, 'spawn_failed'); }
          session.ws = ws;
        }
        authed = true; clearTimeout(authTimer); resetIdle();
        send({ type: 'ready', backend: session.backend.kind, session: session.persist ? session.id : undefined, persist: session.persist, resumed });
        if (resumed && session.buf.length) send({ type: 'output', data: session.buf.join(''), replay: true });
        return;
      }
      resetIdle(); session.lastActive = Date.now();
      if (m.type === 'input' && typeof m.data === 'string') return session.backend.write(m.data);
      if (m.type === 'resize' && Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols >= 10 && m.cols <= 500 && m.rows >= 2 && m.rows <= 200) return session.backend.resize(m.cols, m.rows);
      if (m.type === 'end') return endSession(session);
      if (m.type === 'ping') return send({ type: 'pong' });
    });
  }

  return {
    listen(preferredPort = DEFAULT_PORT, tries = 10) {
      return new Promise((resolve, reject) => {
        let p = preferredPort; let left = tries;
        const attempt = () => {
          server.once('error', (e) => { if (e.code === 'EADDRINUSE' && --left > 0) { p++; attempt(); } else reject(e); });
          server.listen(p, '127.0.0.1', () => { server.removeAllListeners('error'); port = server.address().port; resolve(port); });
        };
        attempt();
      });
    },
    get port() { return port; },
    sessionCount: () => live.size,
    detachedCount: () => [...live.values()].filter((x) => !x.ws).length,
    revokeAll() { tokens.clear(); for (const sess of [...live.values()]) { const w = sess.ws; sess.ws = null; endSession(sess); if (w) { try { w.close(4401, 'revoked'); } catch { /* closed */ } } } },
    close() { for (const sess of [...live.values()]) { const w = sess.ws; sess.ws = null; endSession(sess); if (w) w.terminate(); } wss.close(); return new Promise((r) => server.close(r)); },
  };
}

module.exports = { createLocalTerminalServer, scrubbedEnv, DEFAULT_PORT };
