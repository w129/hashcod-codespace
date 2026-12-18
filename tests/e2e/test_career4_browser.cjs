const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');

async function main() {
  const mutations = [], errors = [];
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://fixture');
    if (url.pathname.startsWith('/components/')) {
      const name = path.basename(url.pathname);
      if (!['center-empty-state.bundle.js', 'center-empty-state.bundle.css', 'first-screen-mobile.css'].includes(name)) return response.writeHead(404).end();
      response.setHeader('Content-Type', name.endsWith('.css') ? 'text/css' : 'application/javascript');
      return response.end(fs.readFileSync(name === 'center-empty-state.bundle.js' ? path.join(root, 'center-empty-state-build/dist/center-empty-state.iife.js') : path.join(root, 'components', name)));
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations.push(url.pathname);
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-period'
        ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } }
        : url.pathname === '/api/platform-auth' ? { ok: true, required: true, signedIn: true }
          : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0}</style><link rel="stylesheet" href="/components/center-empty-state.bundle.css"><link rel="stylesheet" href="/components/first-screen-mobile.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now()/1000)}"><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const career = page.locator('.hcareer');
    await career.waitFor();
    assert.equal(await career.evaluate(node => node.previousElementSibling.classList.contains('hfc')), true, 'Career follows the real request process');
    assert.equal(await career.getByRole('heading', { name: 'Exciting roles in modern HR' }).count(), 1);
    const titles = () => career.locator('h3').allTextContents();
    const initial = await titles();
    assert.equal(initial.length, 5);
    const choose = async (label, option) => {
      await career.getByRole('combobox', { name: label, exact: true }).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    await choose('All locations', 'United Kingdom');
    assert.deepEqual(await titles(), ['People & Culture Coordinator']);
    await choose('All types', 'Remote');
    assert.equal((await titles()).length, 0, 'Location and type filters combine');
    await career.getByText('No roles match — try adjusting your filters.', { exact: true }).waitFor();
    await career.getByRole('button', { name: 'See all open roles', exact: true }).click();
    assert.deepEqual(await titles(), initial, 'Footer restores all roles');
    await choose('All types', 'Part-time');
    assert.deepEqual(await titles(), ['HR Marketing Strategist']);
    await career.getByRole('button', { name: 'See all open roles', exact: true }).click();
    await career.getByRole('textbox', { name: 'Search roles', exact: true }).fill('MARKETING');
    assert.deepEqual(await titles(), ['HR Marketing Strategist', 'Recruitment Marketing Lead']);
    await choose('Sort by', 'Title Z–A');
    assert.deepEqual(await titles(), ['Recruitment Marketing Lead', 'HR Marketing Strategist']);
    await career.getByRole('button', { name: 'See all open roles', exact: true }).click();
    assert.equal(await career.getByRole('textbox', { name: 'Search roles', exact: true }).inputValue(), '');
    await choose('Sort by', 'Title A–Z');
    assert.deepEqual(await titles(), [...initial].sort((a,b) => a.localeCompare(b)));
    const dialog = page.waitForEvent('dialog');
    const clickApply = career.getByRole('button', { name: /^Apply/ }).first().click();
    const confirmation = await dialog;
    assert.equal(confirmation.message(), 'Applying: Employer Branding Manager');
    await confirmation.accept(); await clickApply;
    const location = career.getByRole('combobox', { name: 'All locations', exact: true });
    await location.focus(); await page.keyboard.press('Space');
    await page.getByRole('listbox').waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'option');
    await page.keyboard.press('End');
    await page.waitForFunction(() => document.activeElement?.textContent === 'United Kingdom');
    await page.keyboard.press('Enter');
    assert.deepEqual(await titles(), ['People & Culture Coordinator'], 'Location supports keyboard selection');
    await location.click(); await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'All locations');
    assert.equal(await location.evaluate(node => node === document.activeElement), true, 'Closing the menu restores focus');
    await career.getByRole('button', { name: 'See all open roles', exact: true }).click();
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await career.scrollIntoViewIfNeeded();
      const bounds = await career.boundingBox();
      assert(bounds.x >= -1 && bounds.x + bounds.width <= width + 1, `${width}: career fits viewport ${JSON.stringify(bounds)}`);
      const flow = await page.locator('.hfc').boundingBox();
      assert(bounds.y >= flow.y + flow.height, `${width}: career remains below process`);
      assert(Math.abs(bounds.x - flow.x) <= 1 && Math.abs(bounds.width - flow.width) <= 1, `${width}: career aligns with the request panel and stays in its column`);
      for (const control of await career.locator('button,input').all()) {
        const box = await control.boundingBox();
        assert(box.x >= -1 && box.x + box.width <= width + 1, `${width}: controls fit viewport`);
      }
      assert.equal(await career.evaluate(node => node.scrollWidth > node.clientWidth), false, `${width}: no content overflow`);
      const screenshotDir = process.env.CAREER4_SCREENSHOTS;
      if (screenshotDir && [390, 1440].includes(width)) {
        fs.mkdirSync(screenshotDir, { recursive: true });
        await career.screenshot({ path: path.join(screenshotDir, `career-${width}.png`), animations: 'disabled' });
        if (width === 1440) {
          await page.locator('.hfc').scrollIntoViewIfNeeded();
          await page.screenshot({ path: path.join(screenshotDir, 'career-workspace-context.png'), animations: 'disabled' });
        }
      }
      await location.click();
      const menu = await page.getByRole('listbox').boundingBox();
      assert(menu.x >= -1 && menu.x + menu.width <= width + 1, `${width}: dropdown fits viewport`);
      await page.keyboard.press('Escape');
    }
    assert.deepEqual(mutations, [], 'The sample career block makes no backend writes');
    assert.deepEqual(errors, []);
    console.log('PASS: Career 4 placement, combined filters, case-insensitive search, sorting, sample Apply confirmation, reset footer, keyboard menus and five responsive viewports.');
  } finally {
    await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
