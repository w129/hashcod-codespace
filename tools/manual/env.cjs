// Starts the platform locally over HTTPS with sample data (a Pro account, constancias, a published project) for the manual's screenshots.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require(root + '/tests/e2e/lib/https-front');
module.exports = async function start() {
  const tls = trustedTls();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manual-'));
  const tsaDir = path.join(tmp, 'tsa'); fs.mkdirSync(tsaDir);
  execFileSync('bash', ['-c', `cd ${tsaDir} && openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out cacert.pem -subj '/CN=Test CA' -days 2 2>/dev/null && openssl req -newkey rsa:2048 -nodes -keyout tsa.key -out tsa.csr -subj '/CN=Test TSA' 2>/dev/null && printf 'extendedKeyUsage=critical,timeStamping\\n' > ext.cnf && openssl x509 -req -in tsa.csr -CA cacert.pem -CAkey ca.key -CAcreateserial -out tsa.crt -days 2 -extfile ext.cnf 2>/dev/null && echo 01 > tsaserial`], { stdio: 'pipe' });
  fs.writeFileSync(path.join(tsaDir, 'tsa.cnf'), `[ tsa ]\ndefault_tsa = t\n[ t ]\ndir = ${tsaDir}\nserial = $dir/tsaserial\ncrypto_device = builtin\nsigner_cert = $dir/tsa.crt\ncerts = $dir/cacert.pem\nsigner_key = $dir/tsa.key\nsigner_digest = sha256\ndefault_policy = 1.2.3.4.1\ndigests = sha256, sha512\naccuracy = secs:1\nordering = yes\ntsa_name = yes\ness_cert_id_alg = sha256\n`);
  const tsa = await httpsPhp({ script: path.join(root, 'tests/fixtures/local-tsa.php'), cwd: tsaDir, env: { TSA_DIR: tsaDir }, tls });
  const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_ED25519_SEED_B64: crypto.randomBytes(32).toString('base64'),
    HASHCOD_TSA_URL: tsa.url + '/', HASHCOD_TSA2_URL: 'off', HASHCOD_TSA_CA_FILE: path.join(tsaDir, 'cacert.pem'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev',
    RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40), APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'),
    CLOUDFLARE_API_TOKEN: 'manual', CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_ZONE_ID: 'b'.repeat(32), HASHCOD_STATE_DATABASE_URL: '' };
  const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
  const base = app.url, host = base.replace('https://', '');
  const php = (code, args = []) => execFileSync('php', ['-r', code, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
  const seal = o => php("require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", [JSON.stringify(o)]);
  const ADMIN_IP = '38.196.115.4';
  const gate = '__Host-hashcod_admin_ticket=' + php('require "admin-device.php"; echo adminIssueTicket($argv[1]);', [ADMIN_IP]);
  const exp = Math.floor(Date.now() / 1000) + 86400;
  const uid = '11111111-2222-4333-8444-555555555555', email = 'ana@ejemplo.com';
  const cookies = [
    { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
    { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
    { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid, email, exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }];
  const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
  return { base, host, env, php, gate, ADMIN_IP, cookies, cookieHeader, uid, email, exp, tmp, close() { app.close(); tsa.close(); fs.rmSync(tmp, { recursive: true, force: true }); } };
};
