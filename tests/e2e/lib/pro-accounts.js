// Hashcod Pro is decided on the server from the account's grant (account-pro-lib.php reads app_metadata.hashcod_pro through the
// account service's admin API), never from the browser cookie. Tests that need Pro accounts start this local stand-in of that admin
// API (tests/fixtures/auth-admin-fake.php, HTTPS) and pass `env` to the platform: the listed accounts have an active grant, any
// other account has none.
const crypto = require('node:crypto'), path = require('node:path');
const { httpsPhp } = require('./https-front');

async function proAccountService({ tls, uids, port, env = {}, emails = {} }) {
  const key = crypto.randomBytes(24).toString('hex');
  const fixtures = path.resolve(__dirname, '../../fixtures');
  const server = await httpsPhp({ script: path.join(fixtures, 'auth-admin-fake.php'), cwd: fixtures, tls, ...(port ? { port } : {}),
    env: { ...env, AUTH_FAKE_KEY: key, AUTH_FAKE_PRO_UIDS: uids.join(','), AUTH_FAKE_EMAILS: Object.entries(emails).map(([u, e]) => u + '=' + e).join(',') } });
  return { server, close: () => server.close(), env: { HASHCOD_AUTH_SUPABASE_URL: server.url, HASHCOD_AUTH_SUPABASE_SERVICE_KEY: key } };
}

module.exports = { proAccountService };
