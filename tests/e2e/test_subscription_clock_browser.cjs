const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');

async function main() {
  const serverNow = 1792547200, expiresAt = serverNow + 86400;
  let subscription = { tier: 'pro', expiresAt }, mutations = 0;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/components/center-empty-state.bundle.js') {
      response.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      return response.end(fs.readFileSync(process.env.CLOCK_TEST_BUNDLE || path.join(root, 'center-empty-state-build/dist/center-empty-state.iife.js')));
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-period'
        ? { ok: true, state: 'active', serverNow, expiresAt, subscription }
        : url.pathname === '/api/platform-auth'
          ? { ok: true, required: true, signedIn: true }
          : { ok: true, files: [], requests: [] }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${serverNow}"><main><div id="d5CenterEmptyStateMount"></div></main><script src="/components/center-empty-state.bundle.js"></script></body>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const yearOffset of [1, -1, 0]) {
      subscription = { tier: 'pro', expiresAt };
      const page = await browser.newPage();
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(now => { const realNow = Date.now; const offset = now - realNow(); Date.now = () => realNow() + offset; }, (serverNow + yearOffset * 365 * 86400) * 1000);
      await page.goto(`http://127.0.0.1:${server.address().port}`);
      await page.waitForFunction(() => document.querySelector('.hpa-panel')?.dataset.state === 'pro');
      await page.locator('#d5CenterEmptyStateAction').waitFor({ timeout: 4000 });
      await page.locator('#d5CenterEmptyStateAction').click();
      assert.equal(await page.locator('#hashcodEntryCheckout').count(), 0, 'Server-confirmed Pro opens the editor regardless of device clock');
      await page.waitForFunction(() => document.querySelector('#d5CenterEmptyStateAction')?.getAttribute('aria-expanded') === 'true');

      // Refresh using the real API producer; revocation must still remove paid tools.
      subscription = { tier: 'free', trial: { active: false } };
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.waitForFunction(() => !document.querySelector('#d5CenterEmptyStateAction'));
      assert.equal(await page.locator('.hpa-panel').getAttribute('data-state'), 'free');
      subscription = { tier: 'free', trial: { active: true } };
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await page.locator('#d5CenterEmptyStateAction').waitFor();
      await page.locator('#d5CenterEmptyStateAction').click();
      await page.locator('#hashcodEntryCheckout').waitFor();
      assert.deepEqual(errors, []);
      await page.close();
    }
    assert.equal(mutations, 0, 'Clock checks do not grant or mutate a subscription');
    console.log('PASS: actual workspace bundle uses server time with device clocks ahead/behind, opens Pro tools, applies revocation, and keeps paid tools locked during trial.');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
