'use strict';
// /ccs serves the CCS page from this server, with the MCSI editor already in the HTML.
// Without a platform period the page stays closed, same as /skills-editor.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ccs-page-'));
const port = 48000 + Math.floor(Math.random() * 1500), host = `127.0.0.1:${port}`, target = `http://${host}/`;
const env = { ...process.env, REDIS_URL: '', L8_SHARED_STATE_URL: '', HASHCOD_PEAK_OFF: '1',
  HASHCOD_SEAL_DB: path.join(tmp, 'seal.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data') };
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, stdio: 'ignore', env });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
    assert.equal((await fetch(target + 'ccs')).status, 403, 'no platform period: no page');
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const uid = crypto.randomUUID();
    const cookies = {
      hashcod_platform_period_v1: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }),
      hashcod_policy_consent_v1: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }),
      hashcod_auth_v1: seal({ kind: 'auth-v1', host, uid, email: 'ccs-page@example.com', exp, ca: 0, ep: 0 }),
    };
    const header = Object.entries(cookies).map(([n, v]) => `${n}=${v}`).join('; ');
    const page = await fetch(target + 'ccs', { headers: { Cookie: header } });
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') || '', /unsafe-inline/);
    const html = await page.text();
    assert.match(html, /hashcodSkillsEditorMount/);
    assert.match(html, /4d532b00fd1bb31a8ea924ccec9921dd315989eb/);
    assert.equal(html.includes('src="/components/skills-editor.bundle.js"'), false, 'editor script is in the page');
    assert.match(html, /hashcodSkillsEditorMount/);
    assert.ok(html.length > 100000, 'page carries the editor');
    console.log('ccs page ok', html.length);
  } finally {
    server.kill();
  }
})().catch(err => { console.error(err); server.kill(); process.exit(1); });
