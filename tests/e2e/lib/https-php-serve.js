'use strict';
// CLI for the PHP test suites: serve one PHP script over HTTPS (php-cgi behind a local HTTPS server, no HTTP anywhere).
//   HASHCOD_TEST_TLS_DIR=<dir with key.pem/cert.pem> node https-php-serve.js <script.php> <cwd>
// Prints the https://127.0.0.1:<port> URL on the first line of stdout and serves until killed.
const path = require('node:path');
const { trustedTls, httpsPhp } = require('./https-front');
if (!process.env.HASHCOD_TEST_TLS_DIR) { console.error('HASHCOD_TEST_TLS_DIR is required'); process.exit(2); }
const [script, cwd] = process.argv.slice(2);
httpsPhp({ script: path.resolve(script), cwd: path.resolve(cwd || path.dirname(script)), tls: trustedTls() })
  .then(server => { process.stdout.write(server.url + '\n'); });
