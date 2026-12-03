'use strict';
// drawDB in the real platform page: Toolbook slot 1-4, the app running from the platform's own files under its own CSP, local persistence, source offer.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    const page = await context.newPage();
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await page.context().addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    const external = [], problems = [];
    page.on('request', r => { const u = r.url(); if (!/^(http:\/\/127\.0\.0\.1|data:|blob:)/.test(u)) external.push(u); });
    page.on('console', m => { if (m.type() === 'error') problems.push(m.text().slice(0, 200)); });
    page.on('pageerror', e => problems.push(String(e).slice(0, 200)));
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="1-4"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir drawDB', 'Toolbook slot 1-4 (fourth circle) is drawDB');
    assert.ok(await page.locator('.htb-slot--tool').count() >= 18, 'the platform tools are in the Toolbook menu');
    await page.click(slot);
    await page.waitForSelector('#d5DrawdbTool iframe.hdd-frame', { timeout: 20000 });
    const frame = page.frameLocator('iframe.hdd-frame');
    await frame.locator('text=Choose a database').waitFor({ timeout: 30000 });
    // build a small schema through the real UI
    await frame.locator('text=PostgreSQL').first().click();
    await frame.locator('button:has-text("Confirm")').click();
    await frame.locator('button:has-text("Add table")').click();
    await frame.locator('text=Tables (1)').waitFor({ timeout: 15000 });
    // the "Code" (DBML) view uses Monaco: it must come from our own files
    await frame.locator('text=Code').first().click();
    await frame.locator('.monaco-editor').first().waitFor({ timeout: 30000 });
    await frame.locator('.monaco-editor:has-text("increment")').first().waitFor({ timeout: 20000 });   // generated DBML rendered by the locally served Monaco
    // persistence: the diagram is saved in the user browser (IndexedDB inside the platform origin)
    await sleep(1500);
    const dbs = await page.evaluate(async () => (await indexedDB.databases()).map(d => d.name));
    assert(dbs.some(n => /drawdb/i.test(n)), 'the diagram store lives in IndexedDB: ' + dbs.join(','));
    assert.deepEqual(external, [], 'no request leaves the platform origin (fonts, CDN, analytics): ' + external.join(' '));
    assert.deepEqual(problems.filter(t => /Content Security Policy/i.test(t) || /apps\/drawdb/.test(t)), [], 'no CSP violations');
    // diagram as saved by the app (read straight from IndexedDB, as the Toolbook backup does)
    const saved = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => { const q = indexedDB.open('drawDB'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const rows = await new Promise((res, rej) => { const q = db.transaction('diagrams').objectStore('diagrams').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      db.close(); return rows;
    });
    assert.equal(saved.length, 1, 'one diagram saved locally');
    // share + version backend (gist API implemented by the platform)
    const diagram = saved[0];
    const shareJson = JSON.stringify({ title: 'Compartido', tables: diagram.tables, relationships: diagram.references || [], notes: diagram.notes || [], subjectAreas: diagram.areas || [], database: diagram.database, transform: diagram.transform || { zoom: 1, pan: { x: 0, y: 0 } } });
    const api = await page.evaluate(async content => {
      const call = async (method, path, body) => { const r = await fetch('/api/drawdb-share/gists' + path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
      const created = await call('POST', '', { public: false, filename: 'versionned.json', content: JSON.stringify({ v: 1 }) });
      const id = created.json.data.id;
      await call('PATCH', '/' + id, { filename: 'versionned.json', content: JSON.stringify({ v: 2 }) });
      await call('PATCH', '/' + id, { filename: 'share.json', content });
      const latest = await call('GET', '/' + id);
      const versions = await call('GET', `/${id}/file-versions/versionned.json?limit=1`);
      const all = await call('GET', `/${id}/file-versions/versionned.json?limit=10`);
      const old = await call('GET', `/${id}/${all.json.data[1].version}`);
      const cmp = await call('GET', `/${id}/file/versionned.json/compare/${all.json.data[0].version}/${all.json.data[1].version}`);
      const bad = await call('POST', '', { filename: '../evil', content: 'x' });
      const missing = await call('GET', '/' + '0'.repeat(32));
      const noOrigin = (await fetch('/api/drawdb-share/gists', { method: 'POST', credentials: 'same-origin', mode: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status;
      const unshare = await call('PATCH', '/' + id, { filename: 'share.json' });
      const last = await call('PATCH', '/' + id, { filename: 'versionned.json' });
      const gone = await call('GET', '/' + id);
      return { id, created: created.status, latest: latest.json.data.files, versions: versions.json, all: all.json.data.length, old: old.json.data.files, cmp: cmp.json.data, bad: bad.status, missing: missing.status, noOrigin, unshare: unshare.json, last: last.json, gone: gone.status };
    }, shareJson);
    assert.equal(api.created, 201); assert(/^[a-f0-9]{32}$/.test(api.id), 'unguessable id');
    assert(JSON.parse(api.latest['versionned.json'].content).v === 2 && api.latest['share.json'].content === shareJson, 'GET returns the latest version of every file');
    assert(api.versions.data.length === 1 && api.versions.pagination.hasMore === true && api.all === 2, 'file-versions paginates, newest first');
    assert(JSON.parse(api.old['versionned.json'].content).v === 1, 'an old version can be read by its id');
    assert(JSON.parse(api.cmp.contentA).v === 2 && JSON.parse(api.cmp.contentB).v === 1, 'compare returns both contents');
    assert.equal(api.bad, 422, 'only drawDB file names are accepted'); assert.equal(api.missing, 404);
    assert.equal(api.unshare.deleted, false); assert.equal(api.last.deleted, true, 'removing the last file deletes the gist'); assert.equal(api.gone, 404);
    // a shared diagram opens from its link
    const shareId = await page.evaluate(async content => (await (await fetch('/api/drawdb-share/gists', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: 'share.json', content }) })).json()).data.id, shareJson);
    const sp = await page.context().newPage();
    await sp.goto(`${target}apps/drawdb/editor?shareId=${shareId}`, { waitUntil: 'domcontentloaded' });
    await sp.locator('text=Tables (1)').waitFor({ timeout: 30000 });
    await sp.close();
    // Toolbook backup: wipe the local diagrams, restore them from the backup file, the editor reloads with them
    const backup = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => { const q = indexedDB.open('drawDB'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const get = store => new Promise((res, rej) => { const q = db.transaction(store).objectStore(store).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const data = { format: 'hashcod-drawdb-backup', version: 1, exportedAt: new Date().toISOString(), diagrams: await get('diagrams'), templates: (await get('templates')).filter(t => t.custom === 1) };
      await new Promise((res, rej) => { const tx = db.transaction('diagrams', 'readwrite'); tx.objectStore('diagrams').clear(); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
      db.close(); return JSON.stringify(data);
    });
    await page.setInputFiles('#d5DrawdbTool input[type=file]', { name: 'drawdb-copia.json', mimeType: 'application/json', buffer: Buffer.from(backup) });
    await page.waitForSelector('.htk-notice:has-text("Restaurado: 2 diagrama")', { timeout: 20000 });
    await page.setInputFiles('#d5DrawdbTool input[type=file]', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
    await page.waitForSelector('.htk-error:has-text("no es una copia")', { timeout: 10000 });
    // a locale that Intl rejects no longer blanks the editor: a context WITHOUT an explicit locale uses this machine's (en-US@POSIX on CI)
    const plain = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    await plain.addCookies(await page.context().cookies());
    const lp = await plain.newPage();
    const lerrors = []; lp.on('pageerror', e => lerrors.push(String(e)));
    const locale = await lp.evaluate(() => navigator.language);
    await lp.goto(target + 'apps/drawdb/editor', { waitUntil: 'domcontentloaded' });
    await lp.locator('text=PostgreSQL').first().click({ timeout: 30000 });
    await lp.locator('button:has-text("Confirm")').click();
    await lp.locator('button:has-text("Add table")').click();
    await lp.locator('text=Tables (1)').waitFor({ timeout: 15000 });   // creating a diagram navigates and formats dates: this is where the old build went blank
    await sleep(2500);
    assert.deepEqual(lerrors, [], `no page errors with locale ${locale}`);
    assert((await lp.locator('body').innerText()).includes('Tables (1)'), 'the editor is still on screen (not blanked)');
    await plain.close();
    // app and licence files, source offer, 404 for missing assets, own CSP
    const info = await page.evaluate(async () => {
      const get = async (u, o) => { const r = await fetch(u, { credentials: 'same-origin', ...o }); return { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), xfo: r.headers.get('x-frame-options'), text: u.endsWith('.tar.gz') ? '' : (await r.text()).slice(0, 80), size: u.endsWith('.tar.gz') ? (await r.arrayBuffer()).byteLength : 0 }; };
      return { license: await get('/apps/drawdb/LICENSE'), source: await get('/apps/drawdb/source.tar.gz'), missing: await get('/apps/drawdb/assets/nope.js'), deep: await get('/apps/drawdb/editor/diagrams/1'), trav: await get('/apps/drawdb/..%2f..%2frouter.php'), post: (await fetch('/apps/drawdb/', { method: 'POST', credentials: 'same-origin' })).status };
    });
    assert(info.license.status === 200 && /AFFERO/.test(info.license.text), 'AGPL licence text is served');
    assert(info.source.status === 200 && info.source.type === 'application/gzip' && info.source.size > 100000, 'Corresponding Source offered as tar.gz (' + info.source.size + ' bytes)');
    assert.equal(info.missing.status, 404, 'a missing asset is a 404, not the app');
    assert(info.deep.status === 200 && /html/.test(info.deep.type) && /default-src 'none'/.test(info.deep.csp) && info.deep.xfo === 'SAMEORIGIN', 'client routes fall back to the app under its own strict CSP');
    assert(info.trav.status !== 200 || !/<\?php/.test(info.trav.text), 'no path traversal');
    assert.equal(info.post, 405, 'only GET/HEAD');
    // no platform period at all: closed. A FREE period (no Pro subscription): drawDB (AGPL software) stays usable, paid tools stay closed
    const anon = await browser.newContext(); const ap = await anon.newPage();
    const status = (await ap.goto(target + 'apps/drawdb/editor')).status();
    assert.equal(status === 403 || status === 401 || status === 302, true, 'no platform period: closed (' + status + ')');
    await anon.close();
    const free = await browser.newContext({ locale: 'en-US' });
    const exp2 = Math.floor(Date.now() / 1000) + 86400, host2 = `127.0.0.1:${appPort}`;
    await free.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host: host2, state: 'active', days: 10, expiresAt: exp2, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      (await page.context().cookies()).find(c => c.name === 'hashcod_policy_consent_v1')]);
    const fp = await free.newPage();
    const opened = await fp.goto(target + 'apps/drawdb/editor');
    assert.equal(opened.status(), 200, 'free period: drawDB opens (' + opened.status() + ')');
    const freeApi = await fp.evaluate(async () => ({
      share: (await fetch('/api/drawdb-share/gists', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filename: 'share.json', content: '{}' }) })).status,
      paid: (await fetch('/api/backend-runtime/status', { credentials: 'same-origin' })).status,
    }));
    assert.equal(freeApi.share, 201, 'free period: the share backend works');
    assert.equal(freeApi.paid, 403, 'free period: Pro tools stay closed (the guard still distinguishes)');
    // the Toolbook circle 1-4 opens the tool for a free period too (no "requires Pro" interception)
    const up = await free.newPage();
    await up.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp2, serverNow: Math.floor(Date.now() / 1000) }) }));
    await up.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    let proRequired = false; await up.exposeFunction('markProRequired', () => { proRequired = true; });
    await up.addInitScript(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await up.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(up);
    await up.waitForSelector('.htb-slot--tool[data-slot="1-4"]', { timeout: 20000 });
    await up.click('.htb-slot--tool[data-slot="1-4"]');
    await up.waitForSelector('#d5DrawdbTool iframe.hdd-frame', { timeout: 20000 });
    assert.equal(proRequired, false, 'drawDB does not ask for Pro');
    await free.close();
    await page.keyboard.press('Escape');
    console.log('drawDB tool: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
