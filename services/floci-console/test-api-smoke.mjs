import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp, readFile, rm, symlink} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

const [binaryInput, frontendInput] = process.argv.slice(2);
if (!binaryInput || !frontendInput) throw new Error('Usage: test-api-smoke.mjs COMPILED_SERVER FRONTEND_DIST');
const binary = path.resolve(binaryInput);
const frontend = path.resolve(frontendInput);
await readFile(path.join(frontend, 'index.html'));
const portProbe = createServer();
await new Promise(resolve => portProbe.listen(0, '127.0.0.1', resolve));
const port = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));
const directory = await mkdtemp(path.join(tmpdir(), 'hashcod-floci-smoke-'));
await symlink(frontend, path.join(directory, 'public'), 'dir');
const token = randomBytes(32).toString('hex');
const child = spawn(binary, [], {
  cwd: directory,
  env: {PATH: process.env.PATH, HOME: directory, PORT: String(port), HASHCOD_FLOCI_GATEWAY_TOKEN: token,
    FLOCI_ENDPOINT: 'http://127.0.0.1:1', FLOCI_AZURE_ENDPOINT: 'http://127.0.0.1:1',
    FLOCI_GCP_ENDPOINT: 'http://127.0.0.1:1', FLOCI_OCI_ENDPOINT: 'http://127.0.0.1:1'},
  stdio: ['ignore', 'ignore', 'ignore'],
});
const base = `http://127.0.0.1:${port}`;
const headers = {Authorization: `Bearer ${token}`};
try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (child.exitCode !== null) throw new Error('Compiled server exited before readiness');
    try {
      const health = await fetch(`${base}/api/health`, {headers, signal: AbortSignal.timeout(1000)});
      if (health.status === 200) {await health.arrayBuffer(); ready = true; break;}
    } catch { /* startup is bounded by the loop */ }
    await delay(100);
  }
  assert.equal(ready, true, 'compiled server became ready');
  for (const route of ['/api/health', '/', '/assets/untrusted.js']) {
    const response = await fetch(base + route, {signal: AbortSignal.timeout(2000)});
    assert.equal(response.status, 403, `private auth required for ${route}`);
    await response.arrayBuffer();
  }
  const wrong = await fetch(`${base}/api/health`, {headers: {Authorization: `Bearer ${'b'.repeat(64)}`}});
  assert.equal(wrong.status, 403);
  await wrong.arrayBuffer();
  const page = await fetch(base + '/', {headers});
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>Hashcod Cloud Services<\/title>/);
  const asset = html.match(/src="(\/cloud-services\/assets\/[^" ]+\.js)"/);
  assert.ok(asset, 'built assets retain the browser base path');
  const script = await fetch(base + asset[1].replace('/cloud-services', ''), {headers});
  assert.equal(script.status, 200);
  assert.ok((await script.arrayBuffer()).byteLength > 100);
  const clouds = await fetch(base + '/api/clouds', {headers, signal: AbortSignal.timeout(5000)});
  assert.equal(clouds.status, 200);
  assert.ok(Array.isArray(await clouds.json()));
  const status = await fetch(base + '/api/clouds/aws/status', {headers, signal: AbortSignal.timeout(5000)});
  assert.equal(status.status, 200);
  assert.equal((await status.json()).runtime, 'unavailable', 'unreachable emulator is never reported ready');
  const previewRoute = '/api/clouds/aws/services/storage/resources/example/object?key=photo.png&hashcod_thumbnail=768';
  const deniedPreview = await fetch(base + previewRoute);
  assert.equal(deniedPreview.status, 403, 'preview keeps private gateway authentication');
  await deniedPreview.arrayBuffer();
  const badPreview = await fetch(base + '/api/health?hashcod_thumbnail=768', {headers});
  assert.equal(badPreview.status, 400, 'compiled handler intercepts invalid preview requests');
  assert.equal((await badPreview.json()).code, 'invalid_preview');
  const missingPreview = await fetch(base + previewRoute, {headers});
  assert.equal(missingPreview.status, 422, 'missing source is not an inline thumbnail');
  assert.equal(missingPreview.headers.get('x-hashcod-thumbnail'), null);
  await missingPreview.arrayBuffer();
  console.log('PASS: actual compiled Bun API auth/health, private static serving, built base path and disconnected runtime');
} finally {
  child.kill('SIGTERM');
  for (let attempt = 0; attempt < 20 && child.exitCode === null; attempt++) await delay(50);
  if (child.exitCode === null) child.kill('SIGKILL');
  await rm(directory, {recursive: true, force: true});
}

