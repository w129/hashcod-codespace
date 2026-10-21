const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const assets = [
  'universal-cloud-persistence.js', 'workspace-media-bootstrap.js',
  'file-vault-commit-recovery.js', 'file-vault-totp.bundle.js', 'file-vault-totp.css',
  'file-vault-fast-upload-v5.js', 'product-image-cloud-sync.js', 'workspace-image-vault-sync.js',
];
const release = '20261021-runtime-cache1';
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'hashcod-runtime-cache-'));
const processes = [];

async function port() {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return value;
}
async function launch(command, args, portNumber) {
  const process = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  processes.push(process);
  let log = '';
  process.stderr.on('data', data => { log += data; });
  for (let i = 0; i < 100; i++) {
    if (process.exitCode !== null) throw new Error(log);
    try { await fetch(`http://127.0.0.1:${portNumber}/components/${assets[0]}`); return; } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error('Fixture server failed to start: ' + log);
}
function scriptEnvironment(required) {
  const nodes = [], listeners = {};
  const body = { dataset: { hashcodCodeAccessRequired: required ? '1' : '0', hashcodCodeAccessAuthorized: '0' }, style: {} };
  const document = {
    body, documentElement: { dataset: {} }, readyState: 'complete',
    getElementById: () => null, querySelectorAll: () => [], querySelector: () => null,
    createElement: tagName => ({ tagName, dataset: {}, addEventListener(name, callback) { this[name] = callback; } }),
    head: { appendChild(node) { nodes.push(node); } },
    addEventListener() {},
  };
  const window = {
    addEventListener(name, callback) { listeners[name] = callback; },
    dispatchEvent(event) { listeners[event.type]?.(event); },
  };
  const storage = { getItem: () => null, setItem() {}, length: 0 };
  const context = vm.createContext({ window, document, localStorage: storage, sessionStorage: storage,
    CustomEvent: function(type) { this.type = type; }, Blob, Date, setTimeout: () => 0,
    clearTimeout() {}, setInterval: () => 0,
    fetch: async () => ({ ok: true, json: async () => ({ ok: true, entries: {}, revision: 0 }) }),
  });
  return { nodes, listeners, body, context };
}
function testRequests() {
  for (const required of [false, true]) {
    const env = scriptEnvironment(required);
    vm.runInContext(fs.readFileSync(path.join(root, 'components/mldsa-access-gate-loader.js'), 'utf8'), env.context);
    if (required) {
      assert.equal(env.nodes.length, 0, 'Credential gate must still own authorization');
      env.listeners['hashcod:code-access-granted']();
      assert.equal(env.body.dataset.hashcodCodeAccessAuthorized, '0', 'Loader must never grant a required credential');
    }
    env.nodes.find(node => /file-vault-commit-recovery/.test(node.src))?.load();
    env.nodes.find(node => /file-vault-totp.bundle/.test(node.src))?.load();
    assert.equal(env.nodes.length, 6);
    for (const node of env.nodes) assert.equal(new URL(node.src || node.href, 'http://localhost').searchParams.get('v'), release, 'Existing cached child URLs must be replaced');
  }
  for (const filename of ['universal-cloud-persistence.js', 'workspace-media-bootstrap.js']) {
    const env = scriptEnvironment(true);
    vm.runInContext(fs.readFileSync(path.join(root, 'components', filename), 'utf8'), env.context);
    env.listeners['hashcod:code-access-granted']();
    assert.ok(env.nodes.length > 0);
    for (const node of env.nodes) assert.equal(new URL(node.src, 'http://localhost').searchParams.get('v'), release, 'Nested image sync must escape old cache too');
  }
}
async function testHeaders(portNumber, label) {
  for (const name of assets) {
    for (const method of ['GET', 'HEAD']) {
      const response = await fetch(`http://127.0.0.1:${portNumber}/components/${name}?v=historical-label`, {
        method, headers: { 'If-None-Match': '*', 'If-Modified-Since': 'Fri, 01 Jan 2100 00:00:00 GMT' },
      });
      assert.equal(response.status, 200, `${label}: old validators must not suppress current ${name}`);
      assert.equal(response.headers.get('cache-control'), 'no-store, max-age=0, must-revalidate', `${label}: ${name}`);
      assert.equal(response.headers.get('etag'), null);
      assert.equal(response.headers.get('last-modified'), null);
      assert.equal(await response.text(), method === 'GET' ? name : '');
    }
  }
}
async function main() {
  fs.mkdirSync(path.join(temporary, 'components'));
  for (const name of assets) fs.writeFileSync(path.join(temporary, 'components', name), name);
  fs.writeFileSync(path.join(temporary, 'components/plain.js'), 'plain');
  fs.copyFileSync(path.join(root, 'entry-assets.php'), path.join(temporary, 'entry-assets.php'));
  const router = fs.readFileSync(path.join(root, 'router.php'), 'utf8').match(/^function l8_serve_static_asset\b[\s\S]*?^\}/m)?.[0];
  assert.ok(router, 'Test must exercise the actual shared PHP static handler');
  fs.writeFileSync(path.join(temporary, 'router.php'), `<?php\n${router}\n$uri=parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH); l8_serve_static_asset(__DIR__.$uri,$uri);`);
  const phpPort = await port();
  await launch(process.env.PHP_BINARY || 'php', ['-S', `127.0.0.1:${phpPort}`, '-t', temporary, path.join(temporary, 'router.php')], phpPort);
  await testHeaders(phpPort, 'PHP/desktop');
  const caddyPort = await port();
  const config = fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8')
    .replaceAll('/var/www/html', temporary).replace('http://:{$PORT:8000}', `http://127.0.0.1:${caddyPort}`);
  fs.writeFileSync(path.join(temporary, 'Caddyfile'), config);
  await launch(process.env.CADDY_BINARY || 'caddy', ['run', '--config', path.join(temporary, 'Caddyfile'), '--adapter', 'caddyfile'], caddyPort);
  await testHeaders(caddyPort, 'Caddy/hosted');
  const plain = await fetch(`http://127.0.0.1:${caddyPort}/components/plain.js`);
  assert.equal(plain.headers.get('cache-control'), 'public, max-age=86400, stale-while-revalidate=604800', 'Static fallback must be a real response header');
  testRequests();
  console.log('PASS: hosted and desktop runtime cache parity, GET/HEAD, old validators, migration URLs and credential gate.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  for (const process of processes) process.kill();
  fs.rmSync(temporary, { recursive: true, force: true });
});
