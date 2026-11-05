'use strict';
// HTTPS in front of the local test servers (php -S speaks plain HTTP only): a throwaway certificate for 127.0.0.1,
// trusted by this test process (Node fetch), Python (SSL_CERT_FILE) and Playwright contexts (ignoreHTTPSErrors not
// needed when the browser gets the CA, but contexts may set it). Nothing listens beyond the loopback interface.
const https = require('node:https'), http = require('node:http');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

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

/** HTTPS on a free loopback port, forwarding to http://127.0.0.1:<port> with the original Host and X-Forwarded-Proto. */
function httpsFront(port, tls) {
  const server = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    const upstream = http.request({ host: '127.0.0.1', port, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, up => {
      res.writeHead(up.statusCode, up.headers); up.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ url: `https://127.0.0.1:${server.address().port}`, close: () => server.close() })));
}

module.exports = { trustedTls, httpsFront };
