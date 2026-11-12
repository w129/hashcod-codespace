// Vim Motion Studio installed with scripts/install.py in a REAL JupyterLab 4 server (not JupyterLite), served over HTTPS with a
// throwaway certificate, driven in Chromium: the extension loads, Vim turns on from the status bar, modes and an operator work
// on a .py file, and the Launcher shows the card. Usage: JUPYTER_PY=/path/to/python node tests/local-jupyterlab.cjs
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { chromium } = require('playwright');
const py = process.env.JUPYTER_PY || 'python3';
(async () => {
  execFileSync(py, [path.join(__dirname, '..', 'scripts', 'install.py')], { stdio: 'inherit' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vms-local-'));
  fs.writeFileSync(path.join(dir, 'prueba.py'), 'x = 1\ny = 2\n');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=127.0.0.1', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem')], { stdio: 'ignore' });
  const port = 8800 + Math.floor(Math.random() * 90);
  const server = spawn(py, ['-m', 'jupyter', 'lab', '--no-browser', `--port=${port}`, '--ip=127.0.0.1', '--ServerApp.token=', '--ServerApp.password=', '--ServerApp.disable_check_xsrf=True',
    `--ServerApp.root_dir=${dir}`, `--ServerApp.certfile=${path.join(dir, 'c.pem')}`, `--ServerApp.keyfile=${path.join(dir, 'k.pem')}`, '--LabApp.news_url=', '--LabApp.check_for_updates_class=jupyterlab.NeverCheckForUpdate', ...(process.getuid && process.getuid() === 0 ? ['--allow-root'] : [])],
    { env: { ...process.env, JUPYTER_CONFIG_DIR: path.join(dir, 'cfg'), JUPYTER_RUNTIME_DIR: path.join(dir, 'rt') }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', d => log += d); server.stderr.on('data', d => log += d);
  let browser;
  try {
    for (let i = 0; i < 120 && !/Jupyter Server .* is running|http.*:\d+\/lab/.test(log); i++) await new Promise(r => setTimeout(r, 500));
    browser = await chromium.launch();
    const page = await (await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    await page.goto(`https://127.0.0.1:${port}/lab/tree/prueba.py`, { waitUntil: 'domcontentloaded' });
    const status = page.locator('.vms-status');
    await status.waitFor({ timeout: 120000 });
    assert.equal(await status.getAttribute('data-mode'), 'DISABLED');
    await status.click();
    const editor = page.locator('.jp-FileEditor .cm-content').first();
    await editor.waitFor({ timeout: 60000 });
    await editor.click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('.vms-status')?.dataset.mode === 'NORMAL', null, { timeout: 15000 });
    await page.keyboard.type('i'); await page.waitForFunction(() => document.querySelector('.vms-status')?.dataset.mode === 'INSERT');
    await page.keyboard.press('Escape');
    await page.keyboard.type('ggdd');
    await page.waitForFunction(() => document.querySelector('.jp-FileEditor .cm-content').cmView.view.state.doc.toString() === 'y = 2\n', null, { timeout: 10000 });
    await page.keyboard.type('u');
    await page.waitForFunction(() => document.querySelector('.jp-FileEditor .cm-content').cmView.view.state.doc.toString() === 'x = 1\ny = 2\n', null, { timeout: 10000 });
    await page.goto(`https://127.0.0.1:${port}/lab`, { waitUntil: 'domcontentloaded' });
    await page.locator('.jp-LauncherCard:has-text("Vim Motion Studio")').waitFor({ timeout: 60000 });
    assert.equal(await page.locator('.vms-status').getAttribute('data-mode') !== 'DISABLED', true, 'the setting was saved by the real server (user-settings)');
    assert.deepEqual(errors, []);
    console.log('OK Vim Motion Studio in a real JupyterLab ' + execFileSync(py, ['-c', 'import jupyterlab;print(jupyterlab.__version__)']).toString().trim() + ' over HTTPS: installed, on/off, modes, dd/u, Launcher, settings saved');
  } catch (e) {
    console.error(log.split('\n').slice(-15).join('\n'));
    throw e;
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch(e => { console.error(e); process.exit(1); });
