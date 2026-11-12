'use strict';
// https in front of a local http service, on the loopback only: node tls-front.cjs <key> <cert> <https port> <http port>.
// Used by bootstrap.sh so the platform reaches the test Dokploy over https, as it does in production.
const https = require('node:https'), http = require('node:http'), fs = require('node:fs');
const [key, cert, port, target] = process.argv.slice(2);
https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
  const upstream = http.request({ host: '127.0.0.1', port: Number(target), path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${target}` } }, up => {
    res.writeHead(up.statusCode || 502, up.headers);
    up.pipe(res);
  });
  upstream.on('error', () => { res.writeHead(502); res.end(); });
  req.pipe(upstream);
}).listen(Number(port), '127.0.0.1');
