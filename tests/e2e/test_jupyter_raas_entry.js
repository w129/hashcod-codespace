'use strict';
// Jupyter MFA with RaaS (2026-12-02), through the real PHP router and its real guards (no HASHCOD_JUPYTER_OPEN, no HASHCOD_ADDONS_OPEN):
//  - open to every signed-in account without an assignment; a visitor without an account is still refused;
//  - an entry is US$0.50, charged by the server when an app page (lab/index.html) is loaded — not on the HEAD the platform's window
//    sends first, and not again on a reload inside three hours;
//  - the charge belongs to the account: another browser of the same account sees it in /api/platform-raas.
// The JupyterLite build is a two-page stand-in folder (HASHCOD_JUPYTER_DIR): this test is about access and billing, not JupyterLab.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jupyter-raas-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = 45000 + Math.floor(Math.random() * 3000), host = `127.0.0.1:${port}`, target = `http://${host}/`;
const lite = path.join(tmp, 'lite');
fs.mkdirSync(path.join(lite, 'lab'), { recursive: true });
fs.writeFileSync(path.join(lite, 'index.html'), '<!doctype html><title>JupyterLite</title>');
fs.writeFileSync(path.join(lite, 'lab', 'index.html'), '<!doctype html><title>JupyterLab</title><p>lab</p>');
const env = { ...process.env, REDIS_URL: '', L8_SHARED_STATE_URL: '', HASHCOD_ADDONS_OPEN: '', HASHCOD_JUPYTER_OPEN: '', HASHCOD_JUPYTER_DIR: lite,
  HASHCOD_SEAL_DB: path.join(tmp, 'seal.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data') };
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env }).trim();
const server = spawn('php', ['-S', host, 'router.php'], { cwd: root, stdio: 'ignore', env });
const uid = crypto.randomUUID();
const bucket = crypto.createHash('sha256').update('raas-account:' + uid).digest('hex').slice(0, 32);
const raasDir = path.join(root, 'data_storage', 'platform-raas');

(async () => {
  try {
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
    const exp = Math.floor(Date.now() / 1000) + 86400;
    const period = seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' });   // no Pro: the free month
    const consent = seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) });
    const auth = seal({ kind: 'auth-v1', host, uid, email: 'jupyter-raas@example.com', exp, ca: 0, ep: 0 });
    const visitor = id => seal({ kind: 'visitor-v1', host, id });
    const base = `hashcod_platform_period_v1=${period}; hashcod_policy_consent_v1=${consent}`;
    const browserA = `${base}; hashcod_auth_v1=${auth}; hashcod_visitor_v1=${visitor(crypto.randomBytes(16).toString('hex'))}`;
    const browserB = `${base}; hashcod_auth_v1=${auth}; hashcod_visitor_v1=${visitor(crypto.randomBytes(16).toString('hex'))}`;
    const anonymous = `${base}; hashcod_visitor_v1=${visitor(crypto.randomBytes(16).toString('hex'))}`;
    const lab = (cookie, method = 'GET') => fetch(target + 'jupyter/lab/index.html', { method, redirect: 'manual', headers: { Cookie: cookie } });
    const raas = async cookie => (await (await fetch(target + 'api/platform-raas', { headers: { Cookie: cookie, Origin: target.slice(0, -1), 'X-Requested-With': 'XMLHttpRequest' } })).json());
    const jupyterLine = async cookie => ((await raas(cookie)).items || []).find(i => i.key === 'm-jupyter') || null;

    const refused = await lab(anonymous);
    assert.equal(refused.status, 403, 'a visitor without an account does not get Jupyter MFA');
    assert.equal((await refused.json()).addon, 'jupyter');

    assert.equal((await lab(browserA, 'HEAD')).status, 200, 'the window\'s access check (HEAD) answers');
    assert.equal(await jupyterLine(browserA), null, 'and costs nothing');

    const first = await lab(browserA);
    assert.equal(first.status, 200, 'an account without Pro and without any assignment enters Jupyter MFA');
    assert.match(await first.text(), /<p>lab<\/p>/);
    assert.deepEqual(await jupyterLine(browserA), { key: 'm-jupyter', label: 'Jupyter MFA', count: 1, price: 0.50, usd: 0.50 }, 'one entry: US$0.50');

    assert.equal((await lab(browserA)).status, 200);
    assert.equal((await lab(browserB)).status, 200, 'a second browser of the same account inside three hours');
    assert.equal((await jupyterLine(browserA)).count, 1, 'reloads and a second tab inside three hours are the same entry');

    assert.equal((await jupyterLine(browserB)).usd, 0.50, 'the charge is the account\'s: another browser of it sees it');
    assert.equal(await jupyterLine(anonymous), null, 'and a browser without that account does not');

    // Move the initial expiry close to now and verify that opening another browser does not extend it.
    const entry = path.join(raasDir, bucket + '.m-jupyter.entry');
    assert.ok(fs.existsSync(entry), 'the entry window is kept per account');
    assert.ok(Number(fs.readFileSync(entry, 'utf8').split(':')[1]) >= exp - 86400 + 10800);
    const almostExpired = `expires:${Math.floor(Date.now() / 1000) + 30}`;
    fs.writeFileSync(entry, almostExpired);
    assert.equal((await lab(browserB)).status, 200);
    assert.equal(fs.readFileSync(entry, 'utf8'), almostExpired, 'the expiry is fixed from the initial charge');
    fs.writeFileSync(entry, `expires:${Math.floor(Date.now() / 1000) - 1}`);
    assert.equal((await lab(browserB)).status, 200);
    const after = await jupyterLine(browserA);
    assert.deepEqual([after.count, after.usd], [2, 1], 'after the original three hours, a second entry brings the total to US$1');
    console.log('Jupyter MFA RaaS: open to every account, US$0.50 per entry charged by the server on the app page, HEAD and reloads inside three hours free, billed to the account OK');
  } finally {
    server.kill();
    for (const f of [bucket + '.json', bucket + '.m-jupyter.entry']) fs.rmSync(path.join(raasDir, f), { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); server.kill(); process.exit(1); });
