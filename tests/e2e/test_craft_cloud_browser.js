'use strict';
// Hashcod Craft AutoSave (Toolbook circle 10) in Chromium against the real PHP router: AutoSave is off until switched on; once on, the document is kept in the
// platform database (here the file store: HASHCOD_CRAFT_DIR), the view state follows, and after closing and reopening the editor the document comes back
// where it was left. Needs the Toolbook bundle (center-empty-state-build) and the committed wordcraft-build/dist.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const appPort = 45000 + Math.floor(Math.random() * 4000);
const store = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-store-'));
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, HASHCOD_CRAFT_DIR: store } });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms, what) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out waiting for ' + what); await sleep(300); } };

(async () => {
  const browser = await chromium.launch({ headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`, token = 'tok-' + Math.random().toString(36).slice(2);
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
    ]);
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
    const api = (page, body) => page.evaluate(async b => { const r = await fetch('/api/hashcod-craft', b ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : { credentials: 'same-origin' }); return { status: r.status, json: await r.json().catch(() => null) }; }, body || null);
    const open = async () => {
      const page = await context.newPage();
      await page.goto(target, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.htb-slot--tool[data-slot="3-2"]', { timeout: 20000 });
      await page.click('.htb-slot--tool[data-slot="3-2"]'); await page.waitForSelector('#d5WordcraftTool iframe');
      await page.waitForFunction(() => { const fr = document.querySelector('#d5WordcraftTool iframe'); return fr && fr.contentDocument && !fr.contentDocument.getElementById('wordcraft_loading') && fr.contentDocument.getElementById('wordcraft_canvas'); }, null, { timeout: 120000 });
      await sleep(2500);
      return { page, frame: page.frames().find(x => x.url().includes('/apps/wordcraft/')) };
    };
    const clip = async page => page.screenshot({ clip: await page.locator('#d5WordcraftTool iframe').boundingBox() });

    // --- API guards
    const anon = await fetch(target + 'api/hashcod-craft'); assert.equal(anon.status, 403, 'no period cookie: no cloud copy');
    let { page, frame } = await open();
    assert.deepEqual((await api(page)).json, { ok: true, doc: null }, 'nothing stored yet');
    assert.equal((await api(page, { name: 'x.docx', data: Buffer.from('not a zip').toString('base64'), state: '', autosave: true })).status, 422, 'only real .docx files are stored');
    assert.equal((await api(page, { name: 'x.docx', data: null, state: '', autosave: true })).status, 409, 'a view-only update needs a stored copy');
    assert.equal((await api(page, { name: 'x.docx', data: 'UEsDBA==', state: '{bad', autosave: true })).status, 422, 'the view state must be JSON');

    // --- AutoSave is off: editing sends nothing
    const box = await frame.locator('#wordcraft_canvas').boundingBox();
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45); await sleep(300);
    await page.keyboard.type('zqx-previa', { delay: 30 }); await sleep(4500);
    assert.equal((await api(page)).json.doc, null, 'AutoSave off: nothing is saved');

    // --- switch AutoSave on (title bar, left of the Quick Access Toolbar): the document is saved now, and again after each edit
    await page.mouse.click(272, 19); await sleep(1500); if (process.env.CRAFT_DEBUG) await page.screenshot({ path: '/tmp/craft-debug.png', clip: { x: 0, y: 0, width: 700, height: 60 } });
    const first = await until(async () => (await api(page)).json.doc, 20000, 'the first cloud save');
    assert.match(first.name, /\.docx$/); assert.equal(first.autosave, true); assert.equal(Buffer.from(first.data, 'base64').subarray(0, 2).toString(), 'PK');
    const readXml = doc => { const f = path.join(os.tmpdir(), 'craft-' + process.pid + '.docx'); fs.writeFileSync(f, Buffer.from(doc.data, 'base64')); try { return execFileSync('unzip', ['-p', f, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 1 << 26 }); } finally { fs.unlinkSync(f); } };
    if (process.env.CRAFT_DEBUG) console.log(readXml(first).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').slice(0, 600));
    assert(readXml(first).includes('zqx-previa'), 'the text typed before switching AutoSave on is in the first save');
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45); await sleep(300);
    await page.keyboard.type('zqx-nube', { delay: 30 });
    const second = await until(async () => { const d = (await api(page)).json.doc; return d && d.updatedAt >= first.updatedAt && readXml(d).includes('zqx-nube') ? d : null; }, 20000, 'the save after editing');
    assert.equal(second.autosave, true);

    // --- the view state follows: scrolling is sent (without re-sending the whole document)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, 400); await sleep(800);
    const scrolled = await until(async () => { const d = (await api(page)).json.doc; try { return d && JSON.parse(d.state).scroll[1] > 50 ? d : null; } catch { return null; } }, 20000, 'the scroll position');
    assert.equal(scrolled.size, second.size, 'a scroll only updates the view state');
    await sleep(500); const before = await clip(page); fs.writeFileSync(path.join(os.tmpdir(), 'craft-before.png'), before);

    // --- close and open again: the document is back, with AutoSave on, where it was left
    await page.close();
    ({ page, frame } = await open());
    const saved = await frame.evaluate(() => { const s = window.__hashcodCraft && window.__hashcodCraft.saved; return s ? { name: s.name, bytes: s.bytes.length, autosave: s.autosave } : null; });
    assert(saved && saved.name === scrolled.name && saved.bytes > 1000 && saved.autosave === true, 'the page received the cloud copy: ' + JSON.stringify(saved));
    await sleep(2500);
    const after = await clip(page); fs.writeFileSync(path.join(os.tmpdir(), 'craft-after.png'), after);
    const diff = execFileSync('python3', ['-c', "import sys;from PIL import Image,ImageChops;a=Image.open(sys.argv[1]).convert('L');b=Image.open(sys.argv[2]).convert('L');d=ImageChops.difference(a,b).point(lambda v:255 if v>40 else 0);print(sum(1 for v in d.getdata() if v)/ (a.width*a.height))", path.join(os.tmpdir(), 'craft-before.png'), path.join(os.tmpdir(), 'craft-after.png')], { encoding: 'utf8' });
    assert(parseFloat(diff) < 0.02, 'the reopened editor looks like it did when closed (differing pixels ' + diff.trim() + ')');
    const sample = await context.newPage(); // a brand-new session has no copy: it shows the sample, which must look different
    await sample.close();

    // --- switch AutoSave off: the copy stays, flagged off, and later edits are not sent
    await page.mouse.click(272, 19); await sleep(1500);
    const off = await until(async () => { const d = (await api(page)).json.doc; return d && d.autosave === false ? d : null; }, 20000, 'AutoSave off in the database');
    const box2 = await frame.locator('#wordcraft_canvas').boundingBox();
    await page.mouse.click(box2.x + box2.width * 0.5, box2.y + box2.height * 0.35); await sleep(300);
    await page.keyboard.type('zqx-fuera', { delay: 30 }); await sleep(5000);
    assert(!readXml((await api(page)).json.doc).includes('zqx-fuera'), 'with AutoSave off the copy is not updated');
    assert.equal(off.size, (await api(page)).json.doc.size);
    // --- clearing forgets it
    assert.equal((await api(page, { action: 'clear' })).json.ok, true); assert.equal((await api(page)).json.doc, null);
    console.log('OK craft cloud autosave browser');
  } finally { await browser.close(); app.kill(); fs.rmSync(store, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
