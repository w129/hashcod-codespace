'use strict';
// Hashcod · Ubuntu (button right of Cloudroom): the platform over HTTPS (php-cgi gateway), the REAL local terminal agent
// (local-agent/terminal-server.js) in-process, and a stand-in `multipass` on PATH that behaves like Canonical's CLI
// (info/launch/shell/stop). Chromium, desktop and phone: without the agent the setup screen shows how to install it; with it,
// the page pairs (the "user" approves), launches the VM, shows the Ubuntu Server console, runs a command in it, and shuts it down.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const { createLocalTerminalServer, DEFAULT_PORT } = require('../../local-agent/terminal-server');
const shots = process.env.UBUNTU_SHOT_DIR || os.tmpdir();

const FAKE_MULTIPASS = `#!/bin/bash
# stand-in for Canonical's multipass CLI (tests only)
state="$MP_STATE"
case "$1" in
  info) [ -f "$state/$2" ] || { echo "info failed: The following errors occurred:" >&2; echo "instance \\"$2\\" does not exist" >&2; exit 2; }; echo "Name: $2"; echo "State: Running";;
  launch) name=""; while [ $# -gt 0 ]; do [ "$1" = --name ] && name="$2"; shift; done; echo "Retrieving image: 24.04"; echo "Launched: $name"; touch "$state/$name"; echo launch >> "$state/log";;
  shell) echo "Welcome to Ubuntu 24.04.1 LTS (GNU/Linux 6.8.0-45-generic x86_64)"; echo; echo " * Documentation:  https://help.ubuntu.com"; echo " * Management:     https://landscape.canonical.com"; echo " * Support:        https://ubuntu.com/pro"
    while printf 'ubuntu@%s:~$ ' "$2"; IFS= read -r line; do [ "$line" = exit ] && { echo logout; exit 0; }; [ "$line" = "lsb_release -d" ] && printf 'Description:\\tUbuntu 24.04.1 LTS\\n' || echo "$line"; done;;
  stop) echo stop >> "$state/log";;
esac
`;

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ubuntu-ui-'));
  const bin = path.join(tmp, 'bin'), mp = path.join(tmp, 'mp');
  fs.mkdirSync(bin); fs.mkdirSync(mp);
  fs.writeFileSync(path.join(bin, 'multipass'), FAKE_MULTIPASS, { mode: 0o755 });
  process.env.PATH = bin + path.delimiter + process.env.PATH; process.env.MP_STATE = mp;   // what the agent's shell inherits
  const servers = []; let browser, agent;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    servers.push(app);
    const base = app.url, host = base.replace('https://', '');
    assert(base.startsWith('https://'), 'HTTPS only');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    browser = await chromium.launch();
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      for (const f of fs.readdirSync(mp)) fs.rmSync(path.join(mp, f));
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      await ctx.grantPermissions(['local-network-access'], { origin: base });
      await ctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: '33333333-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      await page.route('**/api/platform-period', r => r.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5UbuntuTrigger', { timeout: 30000 });
      const [c, u] = await Promise.all(['#d5CloudroomTrigger', '#d5UbuntuTrigger'].map(sel => page.locator(sel).boundingBox()));
      // with Jupyter first in the row: desktop, Ubuntu right of Cloudroom on one line; phone (two lines of five), Ubuntu opens the second line
      if (width > 1179) assert(Math.abs(c.y - u.y) < 4 && u.x > c.x, 'the Ubuntu button sits right of Cloudroom, same row: ' + JSON.stringify([c, u]));
      else assert(u.y > c.y + 20 && u.x < c.x, 'on a phone Ubuntu opens the second line: ' + JSON.stringify([c, u]));
      assert.equal(await page.evaluate(() => document.querySelector('#d5CloudroomTrigger').nextElementSibling.id), 'd5UbuntuTrigger', 'Ubuntu comes right after Cloudroom');
      assert(await page.locator('#d5UbuntuTrigger svg path').count() === 1, 'the supplied circle-of-friends icon');

      // 1) no agent on this computer: the setup screen
      await page.click('#d5UbuntuTrigger');
      const frame = page.frameLocator('#d5UbuntuTool iframe');
      await frame.locator('.ubu-card h1:has-text("Ubuntu Server en tu equipo")').waitFor({ timeout: 20000 });
      await frame.locator('.ubu-steps code:has-text("sudo snap install multipass")').waitFor({ timeout: 10000 });
      assert.equal(await frame.locator('.ubu-steps code').nth(1).innerText(), `curl -fsSL "${base}/servidor/terminal.sh" | sh`, 'one line opens the local terminal (no repository needed)');
      assert.equal(await frame.locator('.ubu-status').getAttribute('data-state'), 'off');
      const cardOverflow = await frame.locator('body').evaluate(b => [...b.querySelectorAll('.ubu-card *')].filter(n => n.getBoundingClientRect().right > innerWidth + 1).map(n => n.tagName));
      assert.deepEqual(cardOverflow, [], 'the setup card fits the screen');
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(shots, `ubuntu-setup-${width}.png`) });

      // 2) the user starts the agent and approves: the real VM console
      const asked = [];
      agent = createLocalTerminalServer({ allowedOrigins: [base], approve: async o => { asked.push(o); return true; }, shell: '/bin/bash', cwd: tmp, usePty: false, denyCooldownMs: 0 });
      await agent.listen(DEFAULT_PORT, 10);
      await frame.locator('button:has-text("Buscar de nuevo")').click();
      await frame.locator('.ubu-status[data-state="on"]').waitFor({ timeout: 20000 });
      assert.deepEqual(asked, [base], 'the agent asked its user once, for this site');
      const rows = () => frame.locator('.xterm-rows').innerText();
      for (let i = 0; i < 80 && !(await rows()).includes('ubuntu@hashcod-ubuntu:~$'); i++) await page.waitForTimeout(150);
      let text = await rows();
      assert(text.includes('Welcome to Ubuntu 24.04') && text.includes('ubuntu@hashcod-ubuntu:~$'), 'the Ubuntu Server console is up: ' + text.slice(-400));
      assert.equal(fs.readFileSync(path.join(mp, 'log'), 'utf8').trim(), 'launch', 'the VM was launched once');
      assert.equal(await frame.locator('.ubu-title').innerText(), 'ubuntu@hashcod-ubuntu: ~');
      await frame.locator('.xterm-helper-textarea').focus();
      await page.keyboard.type('lsb_release -d'); await page.keyboard.press('Enter');
      for (let i = 0; i < 40 && !(await rows()).includes('Description:'); i++) await page.waitForTimeout(150);
      text = await rows();
      assert(/Description:\s+Ubuntu 24\.04\.1 LTS/.test(text), 'a command runs inside the VM (typed once): ' + text.slice(-300));
      assert.equal((text.match(/lsb_release -d/g) || []).length <= 2, true, 'keystrokes are not duplicated');
      await page.screenshot({ path: path.join(shots, `ubuntu-console-${width}.png`) });
      if (width === 390) {
        const overflow = await frame.locator('body').evaluate(b => [...b.querySelectorAll('.ubu-panel *')].filter(n => n.getBoundingClientRect().right > innerWidth + 1).map(n => n.className));
        assert.deepEqual(overflow, [], 'the panel fits a phone');
      }

      // 3) «Apagar Ubuntu»: leaves the VM, stops it, ends the shell
      await frame.locator('.ubu-panel-action:has-text("Apagar Ubuntu")').click();
      await frame.locator('.ubu-card h1:has-text("La sesión terminó")').waitFor({ timeout: 15000 });
      assert.deepEqual(fs.readFileSync(path.join(mp, 'log'), 'utf8').trim().split('\n'), ['launch', 'stop'], 'the VM was stopped');
      // the panel's × closes the tool
      await frame.locator('.ubu-btn--close').click();
      await page.waitForSelector('#d5UbuntuTool', { state: 'detached', timeout: 5000 });
      await agent.close?.(); agent = null;
      // the app keeps its own CSP: scripts only from itself, connections only to the local agent's loopback ports
      const res = await ctx.request.get(base + '/apps/ubuntu/');
      const csp = res.headers()['content-security-policy'] || '';
      assert.equal(res.status(), 200);
      assert(/connect-src[^;]*ws:\/\/127\.0\.0\.1:47615/.test(csp) && /connect-src[^;]*http:\/\/127\.0\.0\.1:47624/.test(csp), 'connect-src allows only the agent ports: ' + csp);
      assert(!/script-src[^;]*'unsafe-inline'/.test(csp) && !/connect-src[^;]*(?:\*|https?:\/\/(?!127\.0\.0\.1))/.test(csp.replace(/'self'/g, '')), 'no inline scripts, no other hosts: ' + csp);
      await ctx.close();
    }
    console.log('Ubuntu (HTTPS, Chromium, real local agent + stand-in multipass): button right of Cloudroom; setup screen without the agent; pairing approved once; Ubuntu 24.04 console launched, command typed once, shut down with multipass stop; × closes; desktop and phone');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { try { await agent?.close?.(); } catch {} if (browser) await browser.close(); servers.forEach(s => s.close()); fs.rmSync(tmp, { recursive: true, force: true }); setImmediate(() => process.exit(process.exitCode || 0)); }
})();
