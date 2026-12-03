'use strict';
// Hashcod Craft AutoSave (Toolbook circle 10) in Chromium against the real PHP router: AutoSave is off until switched on; once on, the document is kept in the
// platform database (here the file store: HASHCOD_CRAFT_DIR), the view state follows, and after closing and reopening the editor the document comes back
// where it was left. Needs the Toolbook bundle (center-empty-state-build) and the committed wordcraft-build/dist.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const appPort = 45000 + Math.floor(Math.random() * 4000);
const store = fs.mkdtempSync(path.join(os.tmpdir(), 'craft-store-'));
const app = spawn('php', ['-d', 'post_max_size=100M', '-d', 'upload_max_filesize=100M', '-d', 'memory_limit=512M', '-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore', env: { ...process.env, HASHCOD_CRAFT_DIR: store, HASHCOD_ADDONS_OPEN: '1' } });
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
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
    ]);
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }
    const api = (page, body) => page.evaluate(async b => { const r = await fetch('/api/hashcod-craft', b ? { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) } : { credentials: 'same-origin' }); return { status: r.status, json: await r.json().catch(() => null) }; }, body || null);
    const open = async () => {
      const page = await context.newPage();
      await page.goto(target, { waitUntil: 'domcontentloaded' });
      await openToolbookTools(page);
      await page.waitForSelector('.htb-slot--tool[data-slot="3-2"]', { timeout: 20000 });
      await page.click('.htb-slot--tool[data-slot="3-2"]'); await page.waitForSelector('#d5WordcraftTool iframe');
      await page.waitForFunction(() => { const fr = document.querySelector('#d5WordcraftTool iframe'); return fr && fr.contentDocument && !fr.contentDocument.getElementById('wordcraft_loading') && fr.contentDocument.getElementById('wordcraft_canvas'); }, null, { timeout: 120000 });
      await sleep(2500);
      return { page, frame: page.frames().find(x => x.url().includes('/apps/wordcraft/')) };
    };
    const clip = async page => page.screenshot({ clip: await page.locator('#d5WordcraftTool iframe').boundingBox() });

    const form = o => { const f = new FormData(); for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, v); return f; };
    const post = (page, fields, bytes) => page.evaluate(async ([fields, bytes]) => {
      const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v);
      if (bytes) f.set('doc', new Blob([Uint8Array.from(atob(bytes), c => c.charCodeAt(0))]), 'doc.docx');
      const r = await fetch('/api/hashcod-craft', { method: 'POST', credentials: 'same-origin', body: f }); return { status: r.status, json: await r.json().catch(() => null) };
    }, [fields, bytes || null]);
    const postBig = (page, id, mb) => page.evaluate(async ([id, mb]) => {
      const u = new Uint8Array(mb << 20); u[0] = 0x50; u[1] = 0x4b;
      const f = new FormData(); f.set('id', id); f.set('name', 'grande.docx'); f.set('autosave', '1'); f.set('state', ''); f.set('doc', new Blob([u]), 'doc.docx');
      const r = await fetch('/api/hashcod-craft', { method: 'POST', credentials: 'same-origin', body: f }); return { status: r.status, json: await r.json().catch(() => null) };
    }, [id, mb]);
    const json = (page, body) => page.evaluate(async b => { const r = await fetch('/api/hashcod-craft', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, json: await r.json().catch(() => null) }; }, body);
    const list = async page => (await page.evaluate(async () => (await fetch('/api/hashcod-craft', { credentials: 'same-origin' })).json()));
    const bytesOf = (page, id) => page.evaluate(async id => { const r = await fetch('/api/hashcod-craft?id=' + id, { credentials: 'same-origin' }); return { status: r.status, length: (await r.arrayBuffer()).byteLength }; }, id);
    const xmlOf = async (page, id) => { const f = path.join(os.tmpdir(), 'craft-' + process.pid + '.docx'); const r = await page.evaluate(async id => { const x = await fetch('/api/hashcod-craft?id=' + id, { credentials: 'same-origin' }); const u = new Uint8Array(await x.arrayBuffer()); let out = ''; for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(out); }, id); fs.writeFileSync(f, Buffer.from(r, 'base64')); try { return execFileSync('unzip', ['-p', f, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 1 << 26 }); } finally { fs.unlinkSync(f); } };

    // --- API guards
    const anon = await fetch(target + 'api/hashcod-craft'); assert.equal(anon.status, 403, 'no period cookie: no cloud copy');
    let { page, frame } = await open();
    let l = await list(page); assert.deepEqual([l.ok, l.docs, l.latest], [true, [], null], 'nothing stored yet');
    const fakeId = 'a'.repeat(16);
    assert.equal((await post(page, { id: fakeId, name: 'x.docx', autosave: '1', state: '' }, Buffer.from('not a zip').toString('base64'))).status, 422, 'only real .docx files are stored');
    assert.equal((await post(page, { id: fakeId, name: 'x.docx', autosave: '1', state: '' })).status, 409, 'a view-only update needs a stored copy');
    assert.equal((await post(page, { id: fakeId, name: 'x.docx', autosave: '1', state: '{bad' }, 'UEsDBA==')).status, 422, 'the view state must be JSON');
    assert.equal((await post(page, { id: 'zz', name: 'x.docx', autosave: '1', state: '' }, 'UEsDBA==')).status, 422, 'ids are checked');

    // --- AutoSave is off: editing sends nothing
    const box = await frame.locator('#wordcraft_canvas').boundingBox();
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45); await sleep(300);
    await page.keyboard.type('zqx-previa', { delay: 30 }); await sleep(3000);
    assert.deepEqual((await list(page)).docs, [], 'AutoSave off: nothing is saved');

    // --- switch AutoSave on: saved at once, and again soon after each edit (a second or so, not several)
    await page.mouse.click(272, 19);
    const first = await until(async () => (await list(page)).latest, 20000, 'the first cloud save');
    assert.match(first.name, /\.docx$/); assert.equal(first.autosave, true);
    assert((await xmlOf(page, first.id)).includes('zqx-previa'), 'the text typed before switching AutoSave on is in the first save');
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45); await sleep(300);
    const typedAt = Date.now(); await page.keyboard.type('zqx-nube', { delay: 30 });
    await until(async () => (await xmlOf(page, first.id)).includes('zqx-nube'), 12000, 'the save after editing');
    assert(Date.now() - typedAt < 9000, 'saves follow the typing closely: ' + (Date.now() - typedAt) + ' ms');
    l = await list(page); if (!l.docs) console.log('LIST', JSON.stringify(l)); assert.equal(l.docs.length, 1, 'edits update the same document');

    // --- the view state follows: scrolling is sent (without re-sending the whole document)
    const sizeBefore = l.docs[0].size;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, 400); await sleep(800);
    if (process.env.CRAFT_DEBUG) { await sleep(6000); console.log('STATE', JSON.stringify((await list(page)).latest)); }
    const scrolled = await until(async () => { const d = (await list(page)).latest; try { return d && JSON.parse(d.state).scroll[1] > 50 ? d : null; } catch { return null; } }, 20000, 'the scroll position');
    assert.equal((await list(page)).docs[0].size, sizeBefore, 'a scroll only updates the view state');
    await sleep(500); fs.writeFileSync(path.join(os.tmpdir(), 'craft-before.png'), await clip(page));

    // --- close and open again: the document is back, with AutoSave on, where it was left
    await page.close();
    ({ page, frame } = await open());
    const saved = await frame.evaluate(() => { const s = window.__hashcodCraft && window.__hashcodCraft.saved; return s ? { id: s.id, name: s.name, bytes: s.bytes.length, autosave: s.autosave } : null; });
    assert(saved && saved.id === first.id && saved.bytes > 1000 && saved.autosave === true, 'the page received the cloud copy: ' + JSON.stringify(saved));
    await sleep(2500); fs.writeFileSync(path.join(os.tmpdir(), 'craft-after.png'), await clip(page));
    const diff = execFileSync('python3', ['-W', 'ignore', '-c', "import sys;from PIL import Image,ImageChops;a=Image.open(sys.argv[1]).convert('L');b=Image.open(sys.argv[2]).convert('L');d=ImageChops.difference(a,b).point(lambda v:255 if v>40 else 0);print(sum(1 for v in d.getdata() if v)/ (a.width*a.height))", path.join(os.tmpdir(), 'craft-before.png'), path.join(os.tmpdir(), 'craft-after.png')], { encoding: 'utf8' });
    assert(parseFloat(diff) < 0.02, 'the reopened editor looks like it did when closed (differing pixels ' + diff.trim() + ')');

    // --- big documents and several documents (the old 4 MB / one-document limits are gone)
    const big = await postBig(page, 'b'.repeat(16), 6); assert.equal(big.status, 200, '6 MB documents are kept: ' + JSON.stringify(big.json));
    assert.equal((await postBig(page, 'c'.repeat(16), 26)).status, 413, 'a document over 25 MB is refused with a clear message');
    l = await list(page); assert.equal(l.docs.length, 2, 'several documents'); assert(l.usedBytes > 6 << 20);
    assert.equal((await bytesOf(page, 'b'.repeat(16))).status, 200);
    // the bridge hands the list to File › Open, and "open" returns a document to open
    const viaBridge = await frame.evaluate(async () => { await window.__hashcodCraft.action('refresh', ''); const docs = window.__hashcodCraft.docs.map(d => d.id); const opened = await window.__hashcodCraft.action('open', docs[docs.length - 1]); return { docs: docs.length, opened: opened && opened.bytes.length }; });
    assert.equal(viaBridge.docs, 2); assert(viaBridge.opened > 1000, 'open returns the document bytes');

    // --- an upload the last tab did not finish is completed on the next visit
    const staleId = first.id; await page.close();
    const p3 = await context.newPage(); await p3.goto(target, { waitUntil: 'domcontentloaded' });
    const before = (await list(p3)).docs.find(d => d.id === staleId).updatedAt;
    await p3.evaluate(async ([id, nameB64]) => {
      const r = await fetch('/api/hashcod-craft?id=' + id, { credentials: 'same-origin' }); const bytes = new Uint8Array(await r.arrayBuffer());
      await new Promise((ok, no) => { const q = indexedDB.open('hashcod-craft-cloud', 1); q.onupgradeneeded = () => q.result.createObjectStore('pending', { keyPath: 'id' }); q.onsuccess = () => { const t = q.result.transaction('pending', 'readwrite'); t.objectStore('pending').put({ id, name: 'recuperado.docx', bytes, state: '', autosave: true, at: Date.now() + 60000 }); t.oncomplete = ok; t.onerror = no; }; q.onerror = no; });
    }, [staleId, '']);
    await p3.close();
    ({ page, frame } = await open());
    const after = await until(async () => { const d = (await list(page)).docs.find(x => x.id === staleId); return d && d.name === 'recuperado.docx' ? d : null; }, 20000, 'the pending save to go up');
    assert(after.updatedAt >= before);

    // --- recovery code: another session takes over a copy of the documents
    const code = (await json(page, { action: 'recovery.create' })).json.code; assert.match(code, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
    const other = await browser.newContext({ viewport: { width: 800, height: 600 } });
    await other.addCookies([{ name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: token + '-other' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    const op = await other.newPage(); await op.goto(target + 'robots.txt');
    assert.deepEqual((await list(op)).docs, [], 'a new session starts empty');
    assert.equal((await json(op, { action: 'recovery.use', code: 'AAAAA-AAAAA-AAAAA-AAAAA' })).status, 404, 'a wrong code recovers nothing');
    const rec = await json(op, { action: 'recovery.use', code }); assert.equal(rec.json.ok, true); assert.equal(rec.json.docs.length, 2, 'both documents came over');
    assert.equal((await bytesOf(op, 'b'.repeat(16))).status, 200);
    await other.close();

    // --- switch AutoSave off: the copy stays (flagged off), later edits are not sent, and it is no longer reopened by itself
    await page.mouse.click(272, 19);
    await until(async () => { const d = (await list(page)).docs.find(x => x.id === staleId); return d && d.autosave === false; }, 20000, 'AutoSave off in the database');
    const box2 = await frame.locator('#wordcraft_canvas').boundingBox();
    await page.mouse.click(box2.x + box2.width * 0.5, box2.y + box2.height * 0.35); await sleep(300);
    await page.keyboard.type('zqx-fuera', { delay: 30 }); await sleep(4000);
    assert(!(await xmlOf(page, staleId)).includes('zqx-fuera'), 'with AutoSave off the copy is not updated');
    await page.close();
    ({ page, frame } = await open());
    assert.equal(await frame.evaluate(() => window.__hashcodCraft.saved), null, 'a copy whose AutoSave is off is not reopened by itself');
    assert((await frame.evaluate(() => window.__hashcodCraft.docs.length)) >= 2, 'but it is still listed for File › Open');
    // --- delete and clear
    const del = await json(page, { action: 'delete', id: 'b'.repeat(16) }); assert.equal(del.json.docs.length, 1);
    assert.equal((await json(page, { action: 'clear' })).json.docs.length, 0);
    console.log('OK craft cloud autosave browser');
  } finally { await browser.close(); app.kill(); fs.rmSync(store, { recursive: true, force: true }); }
})().catch(e => { console.error(e); process.exit(1); });
