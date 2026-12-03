'use strict';
// Hashcod Bash (Toolbook circle 7, slot 2-3): a real Bash 5 + bash-it in a Linux VM inside the page. Needs `apps/bash/` built
// (sh bash-vm-build/build-image.sh apps/bash/image && node bash-vm-build/build.mjs ../apps/bash) and the Toolbook bundle (center-empty-state-build).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES' });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    const hosts = new Set(), apiCalls = []; context.on('request', r => { const u = new URL(r.url()); hosts.add(u.host); if (u.pathname.startsWith('/api/')) apiCalls.push(u.pathname); });
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="2-3"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Hashcod Bash', 'Toolbook circle 7 (row 2, column 3) is the Bash terminal');
    assert((await page.locator(`${slot} svg path[fill="#ededed"]`).count()) >= 1, 'it shows the supplied hexagon icon');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot);
    await page.waitForSelector('#d5BashTool iframe');
    assert.equal(proRequired, false, 'no Pro needed: a FREE period opens it');
    const f = page.frameLocator('#d5BashTool iframe');
    const bootStart = Date.now();
    await f.locator('#boot').waitFor({ state: 'hidden', timeout: 240000 });
    const firstBoot = (Date.now() - bootStart) / 1000;
    const screen = () => f.locator('.xterm-rows').innerText();
    const until = async (re, ms = 20000) => { const t0 = Date.now(); let text = ''; while (Date.now() - t0 < ms) { text = await screen(); if (re.test(text)) return text; await sleep(300); } throw new Error(`terminal never showed ${re}; got:\n${text.slice(-600)}`); };
    const type = async text => { await f.locator('#term').click(); await page.keyboard.type(text + '\n'); };

    // a real Bash with bash-it and composure
    await type('echo "v=$BASH_VERSION"; type bash-it | head -1; type draft | head -1');
    const first = await until(/v=5\.\d[\s\S]*draft is a function/);
    assert(/bash-it is a function/.test(first) && /draft is a function/.test(first), 'bash-it and composure (draft / write) are loaded');
    await type('echo $((6*7)) > /workspace/nota.txt; cat /workspace/nota.txt; echo "ñ é" | wc -c');
    await until(/\n42\n/);

    // create a command with the page's editor and run it
    await f.locator('[data-panel=commands]').click();
    await f.locator('#cmd-new').click();
    await f.locator('#cmd-name').fill('saluda');
    await f.locator('#cmd-about').fill('Saluda a alguien');
    await f.locator('#cmd-body').fill('echo "hola $1 desde saluda"');
    await f.locator('#cmd-save').click();
    await f.locator('#panel-body .hb-list li b:has-text("saluda")').waitFor({ timeout: 20000 });
    await type('saluda mundo');
    await until(/hola mundo desde saluda/);
    // and with composure (bash-it) from the terminal: draft turns the last command into a function, revise's editor opens, the user leaves it
    await type('echo hola-draft');
    await until(/\nhola-draft\n/);
    await type('draft despedir');
    await until(/GNU nano/, 30000);
    await page.keyboard.press('Control+x');
    await until(/Git Comment:/, 30000);
    await page.keyboard.type('primer borrador\n');
    await sleep(2000);
    await type('despedir; ls ~/.local/share 2>/dev/null; ls /mnt/hv/data/composure');
    await until(/despedir\.inc/);
    // bash-it catalog: toggle an alias set on
    await f.locator('[data-panel=catalog]').click();
    await f.locator('.hb-tabs button[data-kind=alias]').click();
    await f.locator('#filter').fill('docker');
    await f.locator('.hb-switch[data-name="docker"]').click();
    await sleep(3000);
    await type('ls ~/.bash_it/enabled | grep -c docker');
    await until(/\n1\n/, 30000);
    await f.locator('#panel-close').click();

    // folders of the user's computer: import one (file-picker path, node_modules skipped), copy /workspace back through a directory handle
    const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-proj-'));
    fs.mkdirSync(path.join(proj, 'sub')); fs.mkdirSync(path.join(proj, 'node_modules')); fs.writeFileSync(path.join(proj, 'sub', 'a.txt'), 'desde mi equipo\n'); fs.writeFileSync(path.join(proj, 'node_modules', 'x.js'), 'no'); fs.writeFileSync(path.join(proj, 'raiz.md'), '# raiz\n');
    await f.locator('[data-panel=files]').click();
    await f.locator('body').evaluate(() => { window.showDirectoryPicker = undefined; });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), f.locator('#f-folder-in').click()]);
    await chooser.setFiles(proj);
    await f.locator('#panel-close').click();
    const projName = path.basename(proj);
    await until(/Importados 2 archivos/, 40000);
    await type(`cat sub/a.txt raiz.md; ls /workspace/${projName} | grep -c node_modules`);
    await until(/desde mi equipo[\s\S]*# raiz[\s\S]*\n0\n/);
    const written = {};
    await f.locator('body').evaluate(() => {
      const handle = (path) => ({ async getDirectoryHandle(n) { return handle(path + n + '/'); }, async getFileHandle(n) { return { async createWritable() { const chunks = []; return { async write(d) { chunks.push(d); }, async close() { window.__written[path + n] = new TextDecoder().decode(chunks[0]); } }; } }; } });
      window.__written = {}; window.showDirectoryPicker = async () => Object.assign(handle(''), { name: 'destino' });
    });
    page.on('dialog', d => d.accept());
    await f.locator('[data-panel=files]').click();
    await f.locator('#f-folder-out').click();
    await f.locator('.hb-toast:has-text("Copiados")').waitFor({ timeout: 60000 });
    const out = await f.locator('body').evaluate(() => window.__written);
    assert.equal(out[`${projName}/sub/a.txt`], 'desde mi equipo\n', 'the workspace is copied back into the chosen folder');
    assert.equal(out['saluda'], undefined);
    await f.locator('#panel-close').click();

    // everything is saved in this browser: wait for the saved copy, then reopen from scratch
    await type('echo guardado > /workspace/persist.txt');
    await sleep(14000);
    const saved = await page.evaluate(() => new Promise(res => { const q = indexedDB.open('hashcod-bash'); q.onsuccess = () => { try { const g = q.result.transaction('kv').objectStore('kv').get('state'); g.onsuccess = () => res(g.result ? g.result.length : 0); } catch { res(-1); } }; q.onerror = () => res(-2); }));
    // the frame's origin is the platform's, so the page itself sees the same IndexedDB
    assert(saved > 200, `state saved in IndexedDB (${saved} bytes)`);
    const snaps = await page.evaluate(() => new Promise(res => { const q = indexedDB.open('hashcod-bash'); q.onsuccess = () => { const g = q.result.transaction('kv').objectStore('kv').getAllKeys(); g.onsuccess = () => res(g.result.filter(k => String(k).startsWith('snap:')).length); }; q.onerror = () => res(-1); }));
    assert.equal(snaps, 1, 'a quick-start snapshot of the booted machine is kept');
    await page.click('#d5BashTool .hbash-frame-close');
    assert.equal(await page.locator('#d5BashTool').count(), 0, 'the close button closes it');
    const reopen = Date.now();
    await page.click(slot); await page.waitForSelector('#d5BashTool iframe');
    const g = page.frameLocator('#d5BashTool iframe');
    await g.locator('#boot').waitFor({ state: 'hidden', timeout: 240000 });
    const secondBoot = (Date.now() - reopen) / 1000;
    console.log(`boot: first ${firstBoot.toFixed(1)} s, with the saved quick start ${secondBoot.toFixed(1)} s`);
    assert(secondBoot < firstBoot * 0.75, 'the quick start is faster than the first boot');
    const screen2 = () => g.locator('.xterm-rows').innerText();
    await g.locator('#term').click(); await page.keyboard.type('cat /workspace/persist.txt /workspace/nota.txt; saluda otra; despedir; ls ~/.bash_it/enabled | grep -c docker\n');
    for (let i = 0; i < 80; i++) { const t = await screen2(); if (/hola otra desde saluda/.test(t) && /hola-draft/.test(t) && /guardado/.test(t)) break; await sleep(500); if (i === 79) throw new Error('state not restored:\n' + t.slice(-600)); }
    const t2 = await screen2();
    assert(/\n42\n/.test(t2) && /guardado/.test(t2), 'workspace files survive a reload');

    // optional development pack (Python, make, tcc) + more memory, applied on restart
    await g.locator('[data-panel=settings]').click();
    await g.locator('#set-dev').check();
    await g.locator('#set-save').click();
    await sleep(2500);
    await g.locator('#boot').waitFor({ state: 'hidden', timeout: 300000 });
    await g.locator('#term').click();
    await page.keyboard.type(`python3 -c "print(6*7)"; printf 'int main(){return 42;}' > /tmp/t.c && tcc /tmp/t.c -o /tmp/t && /tmp/t; echo rc=$?; grep MemTotal /proc/meminfo; cat /workspace/persist.txt\n`);
    for (let i = 0; i < 100; i++) { const t = await screen2(); if (/rc=42/.test(t) && /MemTotal/.test(t) && /guardado/.test(t)) break; await sleep(500); if (i === 99) throw new Error('dev pack missing:\n' + t.slice(-600)); }
    const t3 = await screen2();
    assert(/\n42\n/.test(t3), 'python3 runs');
    assert(/MemTotal:\s+[4-9]\d{5}/.test(t3), 'the VM got 512 MB');

    // nothing leaves the browser: only the platform's own files were requested and no terminal API exists
    assert.deepEqual([...hosts].filter(h => h !== host), [], 'only same-origin requests');
    assert(!apiCalls.some(p => p.startsWith('/api/bash')), 'the terminal never calls /api/bash');
    // server side: static files only, behind a platform period, own strict CSP
    const api = context.request;
    const index = await api.get(target + 'apps/bash/');
    assert.equal(index.status(), 200);
    const csp = index.headers()['content-security-policy'] || '';
    assert(csp.includes("'wasm-unsafe-eval'") && !csp.includes("'unsafe-eval'") && csp.includes("default-src 'none'"), 'own strict CSP (WebAssembly only)');
    assert.equal((await api.get(target + 'apps/bash/source.tar.gz')).status(), 200, 'source offer');
    assert.equal((await api.get(target + 'apps/bash/NOTICES.txt')).status(), 200, 'licence notices');
    const anon = await browser.newContext({ viewport: { width: 800, height: 600 } });
    assert.notEqual((await anon.request.get(target + 'apps/bash/')).status(), 200, 'without a platform period the app is not served');
    await anon.close();
    console.log('Bash VM: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
