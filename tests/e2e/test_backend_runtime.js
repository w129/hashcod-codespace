'use strict';
// Farm.js-style backend primitives: health probes, cron (bearer secret) and post-response after().
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const start = (port, script, env) => spawn('php', ['-S', `127.0.0.1:${port}`, script], { cwd: root, stdio: 'ignore', env: { ...process.env, ...env } });
async function up(port) { for (let i = 0; i < 60; i++) { try { await fetch(`http://127.0.0.1:${port}/robots.txt`); return; } catch {} await sleep(150); } throw new Error('server did not start'); }

(async () => {
  const p1 = 42000 + Math.floor(Math.random() * 3000), p2 = p1 + 1, marker = path.join(os.tmpdir(), `after-${process.pid}.txt`);
  const secret = 'cron-secret-' + 'x'.repeat(24);
  const app = start(p1, 'router.php', { HASHCOD_CRON_SECRET: secret }), fixture = start(p2, 'tests/fixtures/after-router.php', { AFTER_MARKER: marker });
  try {
    await up(p1); await up(p2);
    const base = `http://127.0.0.1:${p1}`;
    // health
    let r = await fetch(base + '/health/live'); let j = await r.json();
    assert.equal(r.status, 200); assert.equal(j.status, 'ok'); assert.equal(r.headers.get('cache-control'), 'no-store', 'probes are never cached');
    r = await fetch(base + '/health/ready'); j = await r.json();
    assert(r.status === 200 && ['ok', 'degraded'].includes(j.status) && j.checks.storage.status === 'ok' && j.checks.crypto.status === 'ok', 'ready reports the dependency checks');
    assert(!/[\\/]home[\\/]|\.php|Exception/.test(JSON.stringify(j)), 'probes leak no paths or errors');
    r = await fetch(base + '/health/startup'); assert.equal(r.status, 200);
    r = await fetch(base + '/health/ready', { method: 'HEAD' }); assert.equal(r.status, 200); assert.equal((await r.text()), '', 'HEAD has no body');
    r = await fetch(base + '/health/ready', { method: 'POST' }); assert.equal(r.status, 405); assert.equal(r.headers.get('allow'), 'GET, HEAD');
    assert.equal((await fetch(base + '/health/other')).status !== 200, true, 'only the three probes exist');
    // cron
    r = await fetch(base + '/_cron/diagram-cleanup'); assert.equal(r.status, 401, 'no bearer: 401');
    r = await fetch(base + '/_cron/diagram-cleanup', { headers: { Authorization: 'Bearer wrong' } }); assert.equal(r.status, 401);
    r = await fetch(base + '/_cron/diagram-cleanup', { headers: { Authorization: 'Bearer ' + secret } }); j = await r.json();
    assert(r.status === 200 && j.ok && j.task === 'diagram-cleanup', 'cron task runs with the secret');
    r = await fetch(base + '/_cron/nope', { headers: { Authorization: 'Bearer ' + secret } }); assert.equal(r.status, 404);
    r = await fetch(base + '/_cron/..%2Frouter', { headers: { Authorization: 'Bearer ' + secret } }); assert.notEqual(r.status, 200, 'task names are whitelisted');
    // cron is closed when no secret is configured
    const closed = start(p1 + 2, 'router.php', {}); await up(p1 + 2);
    r = await fetch(`http://127.0.0.1:${p1 + 2}/_cron/diagram-cleanup`, { headers: { Authorization: 'Bearer ' + secret } }); assert.equal(r.status, 404, 'no HASHCOD_CRON_SECRET: cron does not exist');
    closed.kill();
    // after(): the client is answered before the slow callback finishes, and the callback still runs
    for (let i = 0; i < 40 && !fs.existsSync(marker); i++) await sleep(100);   // the readiness probe above already triggered one run (single-threaded server)
    fs.unlinkSync(marker);
    const t = Date.now(); r = await fetch(`http://127.0.0.1:${p2}/x`); j = await r.json(); const took = Date.now() - t;
    assert(j.ok && took < 1000, `response not delayed by after() (${took} ms)`);
    assert(!fs.existsSync(marker), 'callback had not finished when the client was answered');
    for (let i = 0; i < 40 && !fs.existsSync(marker); i++) await sleep(100);
    assert(fs.existsSync(marker), 'the post-response callback ran');
    console.log('Backend runtime: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { app.kill(); fixture.kill(); try { fs.unlinkSync(marker); } catch {} }
})();
