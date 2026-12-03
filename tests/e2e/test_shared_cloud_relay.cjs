'use strict';
// Files uploads must reach the cloud. Two halves:
//  1. Server (real PHP router): /api/hashcod-shared-upload?action=relay only accepts signed *upload* URLs
//     of the Files edge project (no other hosts, no traversal), caps the size, needs the platform session,
//     and the page CSP allows the edge project's storage origin even without SUPABASE_URL.
//  2. Browser (fast-upload-v5 on the real page): when the direct PUT to the signed URL fails (network /
//     CSP), the same bytes go through the relay and the upload completes in the cloud — it is NOT saved
//     only on this device. prepare/relay/complete are answered by stubs (the real edge needs a live period).
// Run: node tests/e2e/test_shared_cloud_relay.cjs
const assert = require('node:assert/strict');
const { spawn, execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '../..');
const port = 8600 + Math.floor(Math.random() * 300);
const origin = `http://127.0.0.1:${port}`;
const host = `127.0.0.1:${port}`;
const EDGE = 'https://azzzmfwoqcbvsfjvmqyz.supabase.co';
const seal = p => execFileSync(process.env.PHP_BIN || 'php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(p)], { cwd: root, encoding: 'utf8' }).trim();

(async () => {
  const server = spawn(process.env.PHP_BIN || 'php', ['-d', 'upload_max_filesize=100M', '-d', 'post_max_size=100M', '-S', host, 'router.php'], { cwd: root, stdio: 'ignore' });
  let browser;
  try {
    await new Promise(r => setTimeout(r, 800));
    const now = Math.floor(Date.now() / 1000);
    const cookies = [
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, proExpiresAt: now + 86400, token: 'relay-test' }), url: origin, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: crypto.randomUUID(), acceptedAt: now }), url: origin, httpOnly: true, sameSite: 'Strict' },
    ];
    const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
    const relay = async (target, body, withSession = true) => {
      const r = await fetch(`${origin}/api/hashcod-shared-upload?action=relay`, { method: 'POST', body, headers: { ...(withSession ? { Cookie: cookieHeader } : {}), 'X-Requested-With': 'XMLHttpRequest', Origin: origin, 'Content-Type': 'application/octet-stream', 'X-Upload-Url': target } });
      return { status: r.status, body: await r.json().catch(() => ({})) };
    };
    const small = crypto.randomBytes(4096);
    for (const bad of ['https://evil.example.com/storage/v1/object/upload/sign/x', `${EDGE}/storage/v1/object/sign/x`, `${EDGE}/storage/v1/object/upload/sign/../../admin`, `${EDGE}/storage/v1/object/upload/sign/%2E%2E/x`, `${EDGE}/rest/v1/files`]) {
      const r = await relay(bad, small);
      assert.equal(r.status, 400, 'refused target: ' + bad);
    }
    assert.equal((await relay(`${EDGE}/storage/v1/object/upload/sign/x`, Buffer.alloc(96 * 1048576))).status, 413, 'over 95 MB refused');
    assert.notEqual((await relay(`${EDGE}/storage/v1/object/upload/sign/x`, small, false)).status, 200, 'needs the platform session');
    const reached = await relay(`${EDGE}/storage/v1/object/upload/sign/hashcod-shared/files/fv_x?token=invalid`, small);
    assert.ok([502, 503].includes(reached.status), 'a fake signed URL is forwarded to Storage and refused there (502), or Storage is unreachable here (503)');
    const csp = (await fetch(origin + '/', { headers: { Cookie: cookieHeader } })).headers.get('content-security-policy') || '';
    assert.match(csp, /connect-src[^;]*https:\/\/azzzmfwoqcbvsfjvmqyz\.storage\.supabase\.co/, 'CSP allows the edge project storage origin');

    // Browser half.
    browser = await chromium.launch();
    const context = await browser.newContext();
    await context.addCookies(cookies);
    const page = await context.newPage();
    const seen = { prepare: 0, direct: 0, relay: null, complete: 0 };
    await page.route('**/api/platform-period', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: now + 864000 }, days: 10, expiresAt: now + 86400, serverNow: now }) }));
    await page.route('**/api/hashcod-shared-upload?action=prepare', r => { seen.prepare++; r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, uploadUrl: `${EDGE}/storage/v1/object/upload/sign/hashcod-shared/files/fv_t?token=t`, ticket: 'ticket-1' }) }); });
    await page.route(`${EDGE}/storage/**`, r => { seen.direct++; r.abort('blockedbyclient'); });
    await page.route('**/api/hashcod-shared-upload?action=relay', r => { const q = r.request(); seen.relay = { url: q.headers()['x-upload-url'], type: q.headers()['x-upload-type'], size: (q.postDataBuffer() || Buffer.alloc(0)).length }; r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"relayed":true}' }); });
    await page.route('**/api/hashcod-shared-upload?action=complete', r => { seen.complete++; r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, file: { id: 'fv_t', name: 'informe.pdf', size: 5000, cloud: true, accessProtection: 'access-code' } }) }); });
    await page.goto(origin + '/');
    await page.waitForFunction(() => window.HashcodFileVaultFastUpload && typeof window.HashcodFileVaultFastUpload.upload === 'function', null, { timeout: 30000 }).catch(() => {});
    const api = await page.evaluate(() => Object.keys(window.HashcodFileVaultFastUpload || {}));
    assert.ok(api.includes('upload'), 'fast-upload API exposed: ' + api.join(','));
    const result = await page.evaluate(async () => {
      const file = new File([new Uint8Array(5000).fill(7)], 'informe.pdf', { type: 'application/pdf' });
      return window.HashcodFileVaultFastUpload.upload(file, 'fv_t', 'HC-ABCDE-FGHJK-MNPQR', null, null, null);
    });
    assert.equal(seen.prepare, 1);
    assert.ok(seen.direct >= 1, 'the direct PUT was attempted first');
    assert.deepEqual(seen.relay, { url: `${EDGE}/storage/v1/object/upload/sign/hashcod-shared/files/fv_t?token=t`, type: 'application/pdf', size: 5000 }, 'the same bytes went through the relay');
    assert.equal(seen.complete, 1, 'the cloud index was finalised');
    assert.notEqual(result.storage, 'device', 'the file is in the cloud, not only on this device');
    assert.equal(result.cloud === false, false);
    console.log('OK shared-cloud relay: target/size/session checks, CSP origin, browser direct-PUT failure -> relay -> cloud');
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(error => { console.error(error); process.exit(1); });
