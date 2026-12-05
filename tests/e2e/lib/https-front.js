'use strict';
// HTTPS for the local test servers with NO plain-HTTP hop anywhere: a Node HTTPS server (throwaway certificate for
// 127.0.0.1) runs each request through php-cgi (CGI/1.1 over the process's stdin/stdout), so PHP is reached without
// any HTTP server. The certificate is trusted by this test process (Node fetch), Python (SSL_CERT_FILE) and npm/pip
// (--cafile/--cert); browser contexts set ignoreHTTPSErrors. Nothing listens beyond the loopback interface.
const https = require('node:https');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawn, spawnSync } = require('node:child_process');

/** Re-runs the current test once with the test CA trusted; returns {key, cert, certPath} inside that run. */
function trustedTls() {
  if (process.env.HASHCOD_TEST_TLS_DIR) {
    const dir = process.env.HASHCOD_TEST_TLS_DIR;
    return { key: fs.readFileSync(path.join(dir, 'key.pem')), cert: fs.readFileSync(path.join(dir, 'cert.pem')), certPath: path.join(dir, 'cert.pem') };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hcod-tls-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'key.pem'), '-out', path.join(dir, 'cert.pem'), '-days', '2',
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'pipe' });
  const cert = path.join(dir, 'cert.pem');
  const run = spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], { stdio: 'inherit',
    env: { ...process.env, HASHCOD_TEST_TLS_DIR: dir, NODE_EXTRA_CA_CERTS: cert, SSL_CERT_FILE: cert, REQUESTS_CA_BUNDLE: cert } });
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(run.status ?? 1);
}

/**
 * HTTPS server on a free loopback port that executes `script` (a front controller such as router.php, or a single
 * script) with php-cgi for every request. `env` is passed to PHP. Returns {url, close}.
 */
function httpsPhp({ script, cwd, env = {}, tls, phpArgs = [], port = 0, proxy = {} }) {
  const server = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    // Like Caddy in production: some prefixes go to another local service (same Host, the scheme as a private header), streamed as it
    // arrives, never buffered. Example: { '/api/ai-chat/': 'http://127.0.0.1:8095' } for the AI relay (ai-relay/).
    const target = Object.entries(proxy).find(([prefix]) => req.url.startsWith(prefix));
    if (target) {
      // a target can be { url, strip: true }: like the Caddyfile's OpencriptG block (/admin/opencriptg/), the prefix is removed
      // (`uri strip_prefix`), Host becomes the upstream's and the cookies and client-IP headers are not passed on
      const spec = typeof target[1] === 'function' ? target[1]() : target[1];
      const strip = typeof spec === 'object' && spec.strip;
      const up = new URL(typeof spec === 'object' ? spec.url : spec);
      const fwdPath = strip ? req.url.slice(target[0].replace(/\/$/, '').length) || '/' : req.url;
      const headers = { ...req.headers, 'x-l8-railway-proto': 'https', 'x-l8-railway-real-ip': '127.0.0.1' };
      if (strip) { headers.host = up.host; for (const h of ['cookie', 'x-real-ip', 'x-forwarded-for']) delete headers[h]; }
      const fwd = require('node:http').request({ host: up.hostname, port: up.port, path: fwdPath, method: req.method, headers }, upRes => {
        res.writeHead(upRes.statusCode, upRes.headers);
        upRes.pipe(res);
      });
      fwd.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.pipe(fwd);
      return;
    }
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks), url = new URL(req.url, 'https://127.0.0.1');
      const cgi = { ...process.env, ...env, GATEWAY_INTERFACE: 'CGI/1.1', SERVER_SOFTWARE: 'hashcod-test-https', SERVER_PROTOCOL: 'HTTP/1.1',
        SERVER_NAME: '127.0.0.1', SERVER_ADDR: '127.0.0.1', SERVER_PORT: String(server.address().port), HTTPS: 'on', REQUEST_SCHEME: 'https',
        REQUEST_METHOD: req.method, REQUEST_URI: req.url, QUERY_STRING: url.search.replace(/^\?/, ''), SCRIPT_FILENAME: script,
        SCRIPT_NAME: '/' + path.basename(script), DOCUMENT_ROOT: cwd, REMOTE_ADDR: '127.0.0.1', REMOTE_PORT: String(req.socket.remotePort || 0),
        REDIRECT_STATUS: '200', CONTENT_LENGTH: String(body.length), CONTENT_TYPE: req.headers['content-type'] || '' };
      for (const [name, value] of Object.entries(req.headers)) {
        if (name === 'content-type' || name === 'content-length') continue;
        cgi['HTTP_' + name.toUpperCase().replace(/-/g, '_')] = Array.isArray(value) ? value.join(', ') : String(value);
      }
      // PHP's own HTTPS calls (curl, streams) trust the test certificate too
      const php = spawn('php-cgi', ['-d', 'cgi.force_redirect=0', '-d', 'output_buffering=0', '-d', `curl.cainfo=${tls.certPath}`, '-d', `openssl.cafile=${tls.certPath}`, ...phpArgs], { cwd, env: cgi });
      const out = [];
      php.stdout.on('data', c => out.push(c));
      php.stderr.on('data', () => {});
      php.on('error', () => { res.writeHead(502); res.end('php-cgi not available'); });
      php.on('close', () => {
        const raw = Buffer.concat(out), split = raw.indexOf('\r\n\r\n'), sep = split >= 0 ? 4 : 2, at = split >= 0 ? split : raw.indexOf('\n\n');
        const head = at >= 0 ? raw.subarray(0, at).toString('latin1') : '', rest = at >= 0 ? raw.subarray(at + sep) : raw;
        let status = 200; const headers = {};
        for (const line of head.split(/\r?\n/)) {
          const i = line.indexOf(':'); if (i < 1) continue;
          const name = line.slice(0, i).trim(), value = line.slice(i + 1).trim();
          if (name.toLowerCase() === 'status') { status = parseInt(value, 10) || 200; continue; }
          const key = name.toLowerCase();
          // repeated headers are combined like any web server does (e.g. Vary: Cookie + Vary: Accept-Encoding); cookies stay separate
          if (key === 'set-cookie') (headers[key] = headers[key] || []).push(value); else headers[key] = headers[key] ? `${headers[key]}, ${value}` : value;
        }
        if (headers.location && status === 200) status = 302;
        delete headers['content-length'];
        res.writeHead(status, headers);
        res.end(req.method === 'HEAD' ? undefined : rest);
      });
      php.stdin.on('error', () => { /* PHP may answer and exit before reading a request body it does not need (EPIPE): its answer still stands */ });
      php.stdin.end(body);
    });
  });
  // WebSocket (wss://) to a proxied prefix, like Caddy's reverse_proxy: the upgrade request goes to the local service as is (with the
  // same private scheme/IP headers) and then both sockets are piped. Example: { '/gitdock/api/ws': 'http://127.0.0.1:8095' }.
  server.on('upgrade', (req, socket, head) => {
    const target = Object.entries(proxy).find(([prefix]) => req.url.startsWith(prefix));
    if (!target) { socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); return; }
    const spec = typeof target[1] === 'function' ? target[1]() : target[1];
    const up = new URL(typeof spec === 'object' ? spec.url : spec);
    const upstream = require('node:net').connect(Number(up.port), up.hostname, () => {
      const headers = { ...req.headers, 'x-l8-railway-proto': 'https', 'x-l8-railway-real-ip': '127.0.0.1' };
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(headers).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join('\r\n') + '\r\n\r\n');
      if (head && head.length) upstream.write(head);
      upstream.pipe(socket); socket.pipe(upstream);
    });
    const end = () => { upstream.destroy(); socket.destroy(); };
    upstream.on('error', end); socket.on('error', end); upstream.on('close', end); socket.on('close', end);
  });
  return new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve({ url: `https://127.0.0.1:${server.address().port}`, port: server.address().port, close: () => server.close() })); });
}

/** php CLI arguments that make PHP's own HTTPS calls (curl, streams) trust the test certificate. */
const phpTlsArgs = tls => ['-d', `curl.cainfo=${tls.certPath}`, '-d', `openssl.cafile=${tls.certPath}`];

module.exports = { trustedTls, httpsPhp, phpTlsArgs };
