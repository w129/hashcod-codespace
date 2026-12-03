'use strict';
// Hashcod · Jupyter (button left of the Manual): the platform over HTTPS (php-cgi gateway) serving a REAL JupyterLite build at
// /jupyter/ (jupyter-app.php). Chromium, desktop and phone: the button sits first in its row with the Jupyter logo; it opens
// JupyterLab full-screen; the welcome notebook runs Python in the browser (Pyodide); «Abrir en pestaña» is hashcodcodespace.dev/jupyter;
// /jupyter is closed without a platform period, refuses paths outside its folder, carries its own CSP, and says when it is not built.
// Needs a build: JUPYTER_BUILD_DIR, or `jupyter lite` on PATH (pip install jupyterlite-core jupyterlite-pyodide-kernel jupyter-server).
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const { trustedTls, httpsPhp } = require('./lib/https-front');
const tls = trustedTls();
const { chromium } = require('playwright');
const shots = process.env.JUPYTER_SHOT_DIR || os.tmpdir();

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jupyter-ui-'));
  let build = process.env.JUPYTER_BUILD_DIR;
  if (!build) { build = path.join(tmp, 'lite'); execFileSync(process.env.JUPYTER_BIN || 'jupyter', ['lite', 'build', '--output-dir', build], { cwd: path.join(root, 'jupyter-lite'), stdio: 'ignore' }); }
  const servers = []; let browser;
  try {
    const env = { HASHCOD_SEAL_DB: path.join(tmp, 'db.sqlite'), HASHCOD_SEAL_DATA_DIR: path.join(tmp, 'data'), HASHCOD_SEAL_DOMAIN: 'hashcodcodespace.dev', RENDER: 'true', L8_AUTH_PEPPER: 'p'.repeat(40),
      APP_ENV: 'test', L8_DATA_ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), HASHCOD_OTS_CALENDARS: 'off', HASHCOD_STATE_DATABASE_URL: '', HASHCOD_JUPYTER_DIR: build, HASHCOD_ADDONS_OPEN: '1' };
    const app = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env, tls });
    const unbuilt = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: { ...env, HASHCOD_JUPYTER_DIR: path.join(tmp, 'nothing') }, tls });
    // Jupyter MFA is sold apart: an account an administrator did not assign it to neither sees the button nor gets the files
    const closed = await httpsPhp({ script: path.join(root, 'router.php'), cwd: root, env: { ...env, HASHCOD_ADDONS_OPEN: '' }, tls });
    servers.push(app, unbuilt, closed);
    const base = app.url, host = base.replace('https://', '');
    const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }).trim();
    const exp = Math.floor(Date.now() / 1000) + 86400;
    // the Toolbook rows (this button included) are shown with Hashcod Pro; /jupyter itself only needs an active period
    const period = seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' });
    const consent = seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) });
    const get = (url, cookie) => fetch(url, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });

    // production: Caddy serves *.js/*.wasm/*.css straight from <docroot><address> (Caddyfile @static), not through PHP. The build must
    // therefore sit at <docroot>/jupyter, or every script of the page answers 404 and Jupyter shows a blank screen (seen in production).
    const caddy = fs.readFileSync(path.join(root, 'Caddyfile'), 'utf8');
    assert.match(caddy, /@static \{\s*path \*\.css \*\.js[^\n]*\*\.wasm/, 'Caddy serves scripts and WebAssembly from disk');
    assert.equal(execFileSync('php', ['-r', "require 'jupyter-app.php'; echo jupyterAppRoot();"], { cwd: root, encoding: 'utf8', env: { ...process.env, HASHCOD_JUPYTER_DIR: '' } }), path.join(root, 'jupyter'), 'the build lives at /jupyter, where Caddy looks');
    assert.match(fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8'), /jupyter lite build --output-dir \/var\/www\/html\/jupyter\b/, 'the image builds it there');
    // every asset the lab page asks for exists under the build at the same relative path Caddy will look up
    const labHtml = fs.readFileSync(path.join(build, 'lab', 'index.html'), 'utf8');
    for (const ref of [...labHtml.matchAll(/(?:src|href)="([^"?#]+\.(?:js|css|svg|png|ico))[^"]*"/g)].map(m => m[1]).filter(r => !/^(https?:)?\/\//.test(r))) {
      assert(fs.existsSync(path.resolve(build, 'lab', ref)), 'asset of the lab page present in the build: ' + ref);
    }

    // the route itself
    const withPeriod = `hashcod_platform_period_v1=${period}; hashcod_policy_consent_v1=${consent}`;
    assert.notEqual((await get(base + '/jupyter/lab/index.html')).status, 200, 'closed without a platform period');
    let r = await get(base + '/jupyter', withPeriod);
    assert.equal(r.status, 302); assert.equal(new URL(r.headers.get('location'), base).pathname, '/jupyter/', 'hashcodcodespace.dev/jupyter works as an address');
    r = await get(base + '/jupyter/', withPeriod);
    assert.equal(new URL(r.headers.get('location'), base).pathname, '/jupyter/lab/index.html');
    r = await get(base + '/jupyter/lab/index.html', withPeriod);
    assert.equal(r.status, 200);
    const csp = r.headers.get('content-security-policy');
    assert.match(csp, /'wasm-unsafe-eval'/); assert.match(csp, /'sha256-[A-Za-z0-9+/=]+'/, 'inline scripts allowed only by hash');
    assert.doesNotMatch(csp, /'unsafe-inline'[^;]*;\s*worker-src/, 'script-src has no unsafe-inline');
    assert.match(csp, /frame-ancestors 'self'/);
    assert.equal((await get(base + '/jupyter/%2e%2e/router.php', withPeriod)).status, 404, 'nothing outside its folder');
    assert.equal((await get(base + '/jupyter/files/Bienvenido.ipynb', withPeriod)).headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal((await get(base + '/jupyter/files/plantilla.yaml', withPeriod)).status, 200, 'the YAML starter file opens (the .yaml deny rule does not apply to /jupyter/files/)');
    assert.equal((await get(base + '/config.yaml', withPeriod)).status, 404, 'while .yaml elsewhere stays hidden');
    assert.equal((await get(base + '/jupyter/files/%2e%2e/%2e%2e/docker-entrypoint.sh', withPeriod)).status, 404, 'and nothing escapes the folder');
    // the configuration that lists the extensions must never be served from an old cache (a deploy was invisible for an hour)
    r = await get(base + '/jupyter/jupyter-lite.json', withPeriod);
    assert.equal(r.headers.get('cache-control'), 'no-cache', 'jupyter-lite.json is always revalidated');
    assert.match(await r.text(), /@hashcod\/jupyter-formats/, 'and it lists the formats extension');
    assert.equal((await get(base + '/jupyter/lab/jupyter-lite.json', withPeriod)).headers.get('cache-control'), 'no-cache');
    const host2 = unbuilt.url.replace('https://', '');
    r = await get(unbuilt.url + '/jupyter/lab/index.html', `hashcod_platform_period_v1=${seal({ kind: 'platform-period-v1', host: host2, state: 'active', days: 10, expiresAt: exp, token: 't' })}; hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host: host2, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) })}`);
    assert.equal(r.status, 503, 'not built: said, not a blank page');
    const host3 = closed.url.replace('https://', '');
    const closedPeriod = seal({ kind: 'platform-period-v1', host: host3, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' });
    const closedCookies = `hashcod_platform_period_v1=${closedPeriod}; hashcod_policy_consent_v1=${seal({ kind: 'policy-consent-v1', host: host3, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) })}`;
    r = await get(closed.url + '/jupyter/lab/index.html', closedCookies);
    assert.equal(r.status, 403, 'Jupyter MFA not assigned: closed even with Pro');
    assert.equal((await r.json()).code, 'addon_required');

    // JupyterLite's service worker is refused on a certificate error even with ignoreHTTPSErrors: the browser trusts the test's
    // throwaway certificate for real (production has a real one)
    browser = await chromium.launch({ args: ['--ignore-certificate-errors'], ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } } : {}) });
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      await ctx.addCookies([
        { name: 'hashcod_platform_period_v1', value: period, url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_policy_consent_v1', value: consent, url: base, httpOnly: true, sameSite: 'Strict' },
        { name: 'hashcod_auth_v1', value: seal({ kind: 'auth-v1', host, uid: '33333333-2222-4333-8444-555555555555', email: 'ana@example.com', exp, ca: 0, ep: 0 }), url: base, httpOnly: true, sameSite: 'Strict' }]);
      const page = await ctx.newPage();
      const errors = []; page.on('pageerror', e => errors.push(e.message));
      if (process.env.JUPYTER_DEBUG) { page.on('console', m => console.log('console', m.type(), m.text().slice(0, 240))); page.on('requestfailed', q => console.log('failed', q.url().slice(0, 160), q.failure()?.errorText)); }
      await page.route('**/api/platform-period', rt => rt.fulfill({ json: { ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) } }));
      await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#d5JupyterTrigger', { timeout: 30000 });
      const [j, m] = await Promise.all(['#d5JupyterTrigger', '#d5ManualTrigger'].map(sel => page.locator(sel).boundingBox()));
      assert(Math.abs(j.y - m.y) < 4 && j.x < m.x, 'the Jupyter button sits left of the Manual, same row: ' + JSON.stringify([j, m]));
      assert.equal(await page.locator('#d5JupyterTrigger svg path').count(), 5, 'the Jupyter logo mark');
      if (process.env.JUPYTER_DEBUG) console.log('ROW', width, JSON.stringify(await page.locator('.hashcod-forms-row').evaluate(r => ({ sw: r.scrollWidth, cw: r.clientWidth, gap: getComputedStyle(r).gap, kids: [...r.children].map(c => Math.round(c.getBoundingClientRect().width) + '/' + getComputedStyle(c).marginLeft) }))));
      const row = await page.locator('.hashcod-forms-row').evaluate(r => ({ fits: r.scrollWidth <= r.clientWidth + 1, first: r.children[0].getBoundingClientRect().left >= r.getBoundingClientRect().left - 1 }));
      assert.deepEqual(row, { fits: true, first: true }, 'the row fits its column: the Jupyter button is not cut off');
      await page.locator('.hashcod-forms-row').screenshot({ path: path.join(shots, `jupyter-row-${width}.png`) });

      await page.click('#d5JupyterTrigger');
      await page.locator('#d5JupyterTool').waitFor();
      assert.equal(new URL(await page.locator('#d5JupyterTool a.hjup-btn').getAttribute('href'), base).pathname, '/jupyter/', '«Abrir en pestaña» opens hashcodcodespace.dev/jupyter');
      const lab = page.frameLocator('#d5JupyterTool iframe');
      if (width > 760) {   // the launcher's «Other» row: YAML, CoffeeScript and Java cards with their original logos, each creates its file
        const other = lab.locator('.jp-Launcher-section:has(.jp-Launcher-sectionTitle:text-is("Other"))');
        await other.waitFor({ timeout: 90000 });
        const cards = await other.locator('.jp-LauncherCard-label').allInnerTexts();
        for (const name of ['YAML File', 'CoffeeScript File', 'Java File', 'Julia File', 'LESS File', 'LaTeX File', 'Bun File', 'Clojure File', 'Docker Compose File', 'Dart File', 'Handlebars File', 'Shell Script File', 'Makefile', 'dotenv File', 'Gitignore File', 'Log File', 'XML File']) assert(cards.some(c => c.trim() === name), `«${name}» in Other: ` + JSON.stringify(cards));
        const card = id => other.locator(`.jp-LauncherCard:has([data-icon="hashcod-formats:${id}"])`);
        for (const [id, name, colour] of [['yaml', 'YAML File', '#CB171E'], ['coffeescript', 'CoffeeScript File', '#2F2625'], ['java', 'Java File', '#0074BD'],
          ['julia', 'Julia File', '#CB3C33'], ['less', 'LESS File', '#2A4D80'], ['latex', 'LaTeX File', 'M29.2 63H28'],
          ['bun', 'Bun File', '#FBF0DF'], ['clojure', 'Clojure File', '#91DC47'], ['docker-compose', 'Docker Compose File', '#019BC6'], ['dart', 'Dart File', '#00C4B3'], ['handlebars', 'Handlebars File', 'M49.444 48.231'],
          ['shell', 'Shell Script File', '#4FA847'], ['makefile', 'Makefile', '#A42E2B'],
          ['dotenv', 'dotenv File', '#ECD53F'], ['git', 'Gitignore File', '#F34F29'], ['log', 'Log File', '#AFB42B'], ['xml', 'XML File', '#005FAD']]) {
          assert.equal((await card(id).locator('.jp-LauncherCard-label').innerText()).trim(), name);
          assert((await card(id).locator('.jp-LauncherCard-icon').innerHTML()).toUpperCase().includes(colour), `${name} carries its original logo (${colour})`);
        }
        await other.screenshot({ path: path.join(shots, `jupyter-other-${width}.png`) });
        await card('java').click();
        await lab.locator('.jp-FileEditor .cm-content:has-text("public class Main")').waitFor({ timeout: 30000 });
        assert.equal(await lab.locator('.jp-DirListing-item:has-text("untitled.java")').count(), 1, 'the new Java file is in the file browser');
        assert.match(await lab.locator('.jp-DirListing-item:has-text("untitled.java") .jp-DirListing-itemIcon').innerHTML(), /#0074BD/i, 'and shows the Java logo there too');
        await lab.locator('.lm-TabBar-tab:has-text("Launcher")').first().click().catch(() => {});
        await card('yaml').click();
        await lab.locator('.jp-FileEditor .cm-content:has-text("proyecto: mi-app")').waitFor({ timeout: 30000 });
        for (const [id, file, text, colour] of [['julia', 'untitled.jl', 'function cuadrado(x)', '#9558B2'], ['less', 'untitled.less', '@color-marca', '#2A4D80'], ['latex', 'untitled.tex', 'documentclass', 'M29.2 63H28'],
          ['clojure', 'untitled.clj', '(defn cuadrado', '#91DC47'], ['docker-compose', 'compose.yaml', 'image: nginx', '#019BC6'], ['dart', 'untitled.dart', 'void main()', '#00C4B3'],
          ['handlebars', 'untitled.hbs', '{{#each etiquetas}}', 'M49.444 48.231'], ['bun', 'untitled.ts', 'Bun.serve', null],
          ['shell', 'untitled.sh', 'set -euo pipefail', '#4FA847'], ['makefile', 'Makefile', 'Hola desde make', '#A42E2B'],
          ['dotenv', '.env', 'APP_NOMBRE=mi-app', '#ECD53F'], ['git', '.gitignore', 'node_modules/', '#F34F29'], ['log', 'untitled.log', 'servidor iniciado', '#AFB42B'], ['xml', 'untitled.xml', '<catalogo>', '#005FAD']]) {
          await lab.locator('.lm-TabBar-tab:has-text("Launcher")').first().click().catch(() => {});
          await card(id).click();
          await lab.locator(`.jp-FileEditor .cm-content:has-text("${text}")`).waitFor({ timeout: 30000 });
          const item = lab.locator('.jp-DirListing-item').filter({ has: lab.locator('.jp-DirListing-itemText', { hasText: new RegExp('^' + file.replace('untitled.', 'untitled\\d*.').replace('.', '\\.') + '$') }) });
          await item.waitFor({ timeout: 15000 }).catch(async () => { throw new Error(`${file} not in the file browser: ` + JSON.stringify(await lab.locator('.jp-DirListing-itemText').allInnerTexts())); });
          if (colour) assert((await item.locator('.jp-DirListing-itemIcon').innerHTML()).toUpperCase().includes(colour.toUpperCase()), `${file} shows its logo in the file browser`);
          if (!['makefile', 'git', 'log'].includes(id)) assert(await lab.locator('.jp-FileEditor .cm-content [class*="ͼ"]').count() > 0, `${file} opens with syntax colouring`);   // no editor mode for Make, .gitignore or logs
        }
      }
      if (width > 760) {   // JupyterLab: file browser, open the welcome notebook
        await lab.locator('.jp-DirListing-item:has-text("Bienvenido.ipynb")').waitFor({ timeout: 90000 });
        await lab.locator('.jp-DirListing-item:has-text("Bienvenido.ipynb")').dblclick();
      } else assert.match(await page.locator('#d5JupyterTool iframe').getAttribute('src'), /\/jupyter\/notebooks\/index\.html\?path=Bienvenido\.ipynb$/, 'phone: the one-column notebook interface');
      await lab.locator('.jp-Notebook .jp-CodeCell').first().waitFor({ timeout: 60000 });
      // the kernel (Pyodide, a few MB) starts in a worker: run the first cell from the Run menu once it is idle, and wait for its output
      const first = lab.locator('.jp-Notebook .jp-CodeCell').first();
      const output = first.locator('.jp-OutputArea-output:has-text("5050")');
      for (let attempt = 0; attempt < 4 && !(await output.count()); attempt++) {
        await first.locator('.jp-InputArea-editor').click();
        await lab.locator('.lm-MenuBar-itemLabel:text-is("Run")').click();
        await lab.locator('.lm-Menu-itemLabel:text-is("Run Selected Cell")').first().click();
        try { await output.waitFor({ timeout: 60000 }); } catch (_) { if (process.env.JUPYTER_DEBUG) console.log('attempt', attempt, await first.locator('.jp-InputPrompt').innerText()); }
      }
      try { await output.waitFor({ timeout: 5000 }); }
      catch (e) { await page.screenshot({ path: path.join(shots, `jupyter-fail-${width}.png`) }); throw e; }
      assert.match(await lab.locator('.jp-CodeCell').first().locator('.jp-OutputArea').innerText(), /Hola desde Python en tu navegador[\s\S]*5050/, 'Python ran in the browser');
      await page.screenshot({ path: path.join(shots, `jupyter-tool-${width}.png`) });
      await page.click('#d5JupyterTool .hjup-close');
      await page.locator('#d5JupyterTool').waitFor({ state: 'detached' });
      assert.deepEqual(errors, [], errors.join('\n'));
      await ctx.close();
    }
    console.log('OK Jupyter: button left of the Manual with the Jupyter logo, JupyterLab at /jupyter/ (period required, own CSP, contained paths, 503 when not built), Python ran in the browser on desktop and phone');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { if (browser) await browser.close(); for (const s of servers) await s.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})();
