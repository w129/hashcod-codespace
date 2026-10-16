'use strict';
// The edge function only answers the platform's PHP once HASHCOD_GATEWAY_SECRET is set: the gate itself (TypeScript, as deployed) and the header PHP sends.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const execFile = require('node:util').promisify(require('node:child_process').execFile);   // async: the stand-in upstream lives in this process
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
const module_ = { exports: {} };
new Function('module', 'exports', esbuild.transformSync(fs.readFileSync(path.join(root, 'supabase/functions/hashcod-shared-cloud/gateway.ts'), 'utf8'), { loader: 'ts', format: 'cjs' }).code)(module_, module_.exports);
const { gatewayAllowed } = module_.exports;
assert.equal(gatewayAllowed(null, undefined), true, 'no secret configured: as before');
assert.equal(gatewayAllowed(null, ''), true);
assert.equal(gatewayAllowed('anything', undefined), true);
const secret = 's'.repeat(40) + 'x';
assert.equal(gatewayAllowed(secret, secret), true, 'the right secret');
for (const bad of [null, '', 'x', secret.slice(1), secret + 'x', secret.replace('x', 'y'), 'S'.repeat(41)]) assert.equal(gatewayAllowed(bad, secret), false, 'refused: ' + String(bad).slice(0, 12));
const index = fs.readFileSync(path.join(root, 'supabase/functions/hashcod-shared-cloud/index.ts'), 'utf8');
assert(/action === 'health'[^\n]*\n[^\n]*\n\s*if \(!gatewayAllowed\(request\.headers\.get\('x-hashcod-gateway'\)/.test(index), 'the gate runs right after `health` and before any other action');

(async () => {
  const seen = [];
  const upstream = http.createServer((req, res) => { seen.push(req.headers['x-hashcod-gateway'] ?? null); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const run = async extra => (await execFile('php', ['-r', "define('HCS_LIBRARY_ONLY', true); require 'hashcod-shared-cloud.php'; echo hcsCall('state', null)['status'];"], { cwd: root, encoding: 'utf8', env: { ...process.env, HASHCOD_SHARED_CLOUD_URL: 'http://127.0.0.1:' + upstream.address().port, ...extra } })).stdout;
  assert.equal(await run({}), '200'); assert.equal(seen.at(-1), null, 'without the variable PHP sends no header');
  assert.equal(await run({ HASHCOD_EDGE_GATEWAY_SECRET: secret }), '200'); assert.equal(seen.at(-1), secret, 'with the variable PHP sends it');
  upstream.close();
  console.log('OK edge gateway');
})().catch(e => { console.error(e); process.exit(1); });
