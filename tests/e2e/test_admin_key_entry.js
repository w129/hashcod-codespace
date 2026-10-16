// The administrator entry window (components/admin-device.js): shows the one-time text to sign, sends the pasted signature, hands out a NEW challenge after
// a refusal (a used challenge is burned), and unlocks the admin tools only when the server accepts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const js = fs.readFileSync(path.join(__dirname, '../../components/admin-device.js'), 'utf8');
const goodSignature = 'G'.repeat(6000);

(async () => {
  const guard = setTimeout(() => { console.error('TIMEOUT'); process.exit(2); }, 40000);
  const browser = await chromium.launch({ headless: true });
  const page = await (await browser.newContext()).newPage();
  let issued = 0; const answers = [];
  await page.route('http://localhost:9999/**', async route => {
    const u = route.request().url();
    if (u.endsWith('/')) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body><script src="/components/admin-device.js"></script></body>' });
    if (u.includes('admin-device.js')) return route.fulfill({ contentType: 'application/javascript', body: js });
    if (u.includes('/status')) return route.fulfill({ json: { ok: true, ipAllowed: true, authenticated: false, keyEntry: true } });
    if (u.includes('/admin-device/key-challenge')) { issued++; return route.fulfill({ json: { ok: true, message: `HASHCOD-ADMIN-V1|38.196.115.4|${'0'.repeat(31)}${issued}|1900000000`, token: 'tok' + issued, expiresIn: 120 } }); }
    if (u.includes('/admin-device/key')) {
      const body = JSON.parse(route.request().postData()); answers.push(body);
      return body.signature.replace(/\s+/g, '') === goodSignature && body.token === 'tok2'
        ? route.fulfill({ json: { ok: true, authenticated: true, expiresIn: 600 } })
        : route.fulfill({ status: 403, json: { ok: false, error: 'Firma no válida. Pide un reto nuevo e inténtalo otra vez.' } });
    }
    return route.fulfill({ status: 404, body: '' });
  });
  await page.goto('http://localhost:9999/');
  await page.waitForFunction(() => window.HashcodAdmin);
  const entry = page.evaluate(() => window.HashcodAdmin.keyEntry());
  const challenge = page.locator('#hashcodAdminChallenge'); await challenge.waitFor();
  await page.waitForFunction(() => document.querySelector('#hashcodAdminChallenge').value.startsWith('HASHCOD-ADMIN-V1|'));
  assert.equal(await challenge.getAttribute('readonly') !== null, true, 'the text to sign is read-only');
  assert.match(await challenge.inputValue(), /1\|1900000000$/, 'the first challenge is shown');
  const signature = page.locator('#hashcodAdminSignature');
  await signature.fill('short'); await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('Pega la firma completa.').waitFor();
  assert.equal(answers.length, 0, 'a too-short answer is not even sent');
  await signature.fill('B'.repeat(6000)); await page.getByRole('button', { name: 'Entrar' }).click();
  await page.getByText('Firma no válida').waitFor();
  await page.waitForFunction(() => document.querySelector('#hashcodAdminChallenge').value.endsWith('2|1900000000'));
  assert.equal(await signature.inputValue(), '', 'the field is cleared and a NEW challenge is issued after a refusal');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.adminAuthenticated), 'false', 'tools stay locked after a refusal');
  await signature.fill(goodSignature.slice(0, 3000) + '\n' + goodSignature.slice(3000)); await page.getByRole('button', { name: 'Entrar' }).click();
  assert.equal(await entry, true, 'the accepted answer resolves the entry');
  assert.equal(answers.at(-1).token, 'tok2', 'the answer carries the token of the challenge that was shown');
  assert.equal(await page.locator('#hashcodAdminKey').count(), 0, 'the window closes');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.adminAuthenticated), 'true', 'admin tools unlock');
  clearTimeout(guard); await browser.close();
  console.log('OK admin challenge window');
})().catch(e => { console.error(e); process.exit(1); });
