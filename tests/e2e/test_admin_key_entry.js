// The administrator key window (components/admin-device.js): wrong key shows the server message and clears the field, the right key unlocks the admin tools.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const js = fs.readFileSync(path.join(__dirname, '../../components/admin-device.js'), 'utf8');
const right = 'R'.repeat(40) + 'right-key';

(async () => {
  const guard = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 40000);
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext()).newPage();
  const sent = [];
  await page.route('http://localhost:9999/**', async route => {
    const u = route.request().url();
    if (u.endsWith('/')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><script src="/components/admin-device.js"></script></body>' });
    if (u.includes('admin-device.js')) return route.fulfill({ contentType: 'application/javascript', body: js });
    if (u.includes('/status')) return route.fulfill({ json: { ok: true, ipAllowed: true, authenticated: false, keyEntry: true } });
    if (u.includes('/admin-device/key')) {
      const key = JSON.parse(route.request().postData()).key.replace(/\s+/g, ''); sent.push(key);   // the server ignores whitespace too
      return key === right ? route.fulfill({ json: { ok: true, authenticated: true, expiresIn: 600 } }) : route.fulfill({ status: 403, json: { ok: false, error: 'Clave incorrecta.' } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('http://localhost:9999/');
  await page.waitForFunction(() => window.HashcodAdmin);
  const entry = page.evaluate(() => window.HashcodAdmin.keyEntry());
  const input = page.locator('#hashcodAdminKeyInput'); await input.waitFor();
  assert.equal(await input.getAttribute('type'), 'password', 'the key is typed into a password field');
  await input.fill('short'); await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('Pega la clave completa.').waitFor();
  assert.equal(sent.length, 0, 'a too-short key is not even sent');
  await input.fill('W'.repeat(60)); await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('Clave incorrecta.').waitFor();
  assert.equal(await input.inputValue(), '', 'the field is cleared after a wrong key');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.adminAuthenticated), 'false', 'tools stay locked after a wrong key');
  await input.fill('  ' + right.slice(0, 20) + '\n' + right.slice(20) + '  '); await page.getByRole('button', { name: 'Entrar' }).click();
  assert.equal(await entry, true, 'the right key resolves the entry');
  assert.equal(await page.locator('#hashcodAdminKey').count(), 0, 'the window closes');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.adminAuthenticated), 'true', 'admin tools unlock');
  clearTimeout(guard); await browser.close();
  console.log('OK admin key entry window');
})().catch(e => { console.error(e); process.exit(1); });
