'use strict';
// Visual builder (Toolbook circle 8, slot 2-4) against the real PHP router. The API is an in-memory twin of the Edge Function built on the REAL
// document model (sanitizeSite) with optimistic revisions and a storage quota, so editing, saving, publishing, export and the 402 -> Biscuit dialog are exercised end to end.
// Needs the Toolbook bundle (center-empty-state-build) and apps/builder (builder-build/build.mjs).
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path'), fs = require('node:fs'), os = require('node:os');
const root = path.resolve(__dirname, '../..');
const { openToolbookTools } = require('./lib/toolbook.js');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const model = await import(path.join(root, 'supabase/functions/hashcod-shared-cloud/builder-model.ts'));
  const sites = new Map(); let nextId = 1, allowed = 400 * 1024, extra = 0, saves = 0;
  const used = () => [...sites.values()].reduce((n, s) => n + s.size, 0);
  const status = () => ({ ok: true, used: used(), allowed: allowed + extra, locked: used() >= allowed + extra, reference: '11111111-2222-4333-8444-555555555555' });
  const meta = s => ({ id: s.id, name: s.name, revision: s.revision, size: s.size, pages: s.draft.pages.length, updatedAt: new Date().toISOString(), publishedAt: s.published ? new Date().toISOString() : null, versions: s.versions.length });
  const comments = [], shares = []; let commentId = 1, shareId = 1;
  const share = r => ({ id: r.id, label: r.label, canComment: r.canComment, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + r.days * 86400000).toISOString(), revoked: r.revoked, expired: false });
  const reviewApi = body => {
    const link = shares.find(x => x.token === body.review && !x.revoked); if (!link) return { status: 404, body: { ok: false, error: 'Enlace no válido o caducado.' } };
    if (body.action === 'view') return { status: 200, body: { ok: true, name: sites.get(link.siteId).name, canComment: link.canComment, expiresAt: share(link).expiresAt, data: sites.get(link.siteId).draft, comments } };
    if (!link.canComment) return { status: 403, body: { ok: false, error: 'Este enlace es de solo lectura.' } };
    const parent = body.parent ? comments.find(c => c.id === body.parent) : null; const c = { id: 'c' + commentId++, parent: parent ? parent.id : null, node: parent ? parent.node : body.node || '', page: parent ? parent.page : body.page || '', author: body.author, byOwner: false, body: body.body, done: false, at: new Date().toISOString() };
    comments.push(c); return { status: 200, body: { ok: true, comment: c } };
  };
  const api = (action, body) => {
    const fail = (status, error, more = {}) => ({ status, body: { ok: false, error, ...more } });
    if (action === 'list') return { status: 200, body: { ok: true, sites: [...sites.values()].map(meta) } };
    if (action === 'create') {
      const data = model.sanitizeSite(body.data), size = model.byteLength(data);
      if (used() + size > allowed + extra) return fail(402, 'Almacenamiento agotado', { code: 'storage_quota', storage: status() });
      const s = { id: `00000000-0000-4000-8000-${String(nextId++).padStart(12, '0')}`, name: data.name, draft: data, published: null, versions: [], revision: 1, size };
      sites.set(s.id, s); return { status: 200, body: { ok: true, site: meta(s), data } };
    }
    const s = sites.get(body.id); if (!s) return fail(404, 'Sitio no encontrado.');
    if (action === 'comments') return { status: 200, body: { ok: true, comments, shares: shares.filter(x => x.siteId === s.id).map(share) } };
    if (action === 'comment') { const parent = body.parent ? comments.find(c => c.id === body.parent) : null; const c = { id: 'c' + commentId++, parent: parent ? parent.id : null, node: parent ? parent.node : body.node || '', page: parent ? parent.page : body.page || '', author: 'Propietario', byOwner: true, body: body.body, done: false, at: new Date().toISOString() }; comments.push(c); return { status: 200, body: { ok: true, comment: c } }; }
    if (action === 'comment.done') { const c = comments.find(x => x.id === body.cid); c.done = body.done === true; return { status: 200, body: { ok: true, comment: c } }; }
    if (action === 'comment.delete') { for (let i = comments.length - 1; i >= 0; i--) if (comments[i].id === body.cid || comments[i].parent === body.cid) comments.splice(i, 1); return { status: 200, body: { ok: true, id: body.cid } }; }
    if (action === 'share.create') { const r = { id: 's' + shareId++, siteId: s.id, token: ('T' + shareId).padEnd(43, 'x'), label: body.label || '', canComment: body.canComment !== false, days: body.days || 14, revoked: false }; shares.push(r); return { status: 200, body: { ok: true, token: r.token, share: share(r) } }; }
    if (action === 'share.revoke') { const r = shares.find(x => x.id === body.sid); r.revoked = true; return { status: 200, body: { ok: true, share: share(r) } }; }
    if (action === 'get') return { status: 200, body: { ok: true, site: meta(s), data: s.draft, published: s.published ? { pages: s.published.pages.length } : null, versions: s.versions.map((v, i) => ({ index: i, at: new Date().toISOString(), pages: v.pages.length })) } };
    if (action === 'delete') { sites.delete(s.id); return { status: 200, body: { ok: true, id: s.id } }; }
    if (body.revision !== s.revision) return fail(409, 'Este sitio se modificó en otra pestaña.');
    if (action === 'save') {
      const data = model.sanitizeSite(body.data), size = model.byteLength(data) + (s.published ? model.byteLength(s.published) : 0);
      if (size > s.size && used() - s.size + size > allowed + extra) return fail(402, 'Almacenamiento agotado', { code: 'storage_quota', storage: status() });
      saves++; Object.assign(s, { draft: data, name: data.name, size, revision: s.revision + 1 }); return { status: 200, body: { ok: true, site: meta(s) } };
    }
    if (action === 'publish') { if (s.published) s.versions.unshift(s.published); s.published = s.draft; s.size = model.byteLength(s.draft) * 2; s.revision++; return { status: 200, body: { ok: true, site: meta(s) } }; }
    return fail(400, 'Unsupported builder action.');
  };

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'es-ES', acceptDownloads: true });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' },
    ]);
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e))); page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|favicon|first-screen-branched-menu|file-vault-totp/.test(m.text())) errors.push(m.text()); });
    const hosts = new Set(); context.on('request', r => hosts.add(new URL(r.url()).host));
    for (const h of ['https://www.youtube-nocookie.com/**', 'https://example.com/**']) await context.route(h, route => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>embed</title>' }));
    await context.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await context.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    await context.route('**/api/hashcod-shared-storage', route => {
      if (route.request().method() === 'POST') { const b = JSON.parse(route.request().postData()); if (b.biscuit === 'biscuit:' + 'A'.repeat(60)) { extra += 5 * 1048576; return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(status()) }); } return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Token Biscuit no válido.' }) }); }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(status()) });
    });
    const reviewContextRoute = route => { const b = JSON.parse(route.request().postData() || '{}'); const out = reviewApi(b); return route.fulfill({ status: out.status, contentType: 'application/json', body: JSON.stringify(out.body) }); };
    await context.route('**/api/hashcod-builder-review', reviewContextRoute);
    await context.route('**/api/hashcod-builder', route => {
      const b = JSON.parse(route.request().postData() || '{}'); let out;
      try { out = api(b.action, b); } catch (e) { out = { status: e.status || 500, body: { ok: false, error: e.message } }; }
      return route.fulfill({ status: out.status, contentType: 'application/json', body: JSON.stringify(out.body) });
    });
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    // --- headers of the served app: strict CSP, https images allowed, source offer
    const idx = await fetch(target + 'apps/builder/', { headers: { cookie: (await context.cookies()).map(c => `${c.name}=${c.value}`).join('; ') } });
    assert.equal(idx.status, 200); const csp = idx.headers.get('content-security-policy') || '';
    assert(/img-src 'self' data: blob: https:/.test(csp) && /default-src 'none'/.test(csp) && !/script-src[^;]*unsafe-inline/.test(csp) && /frame-src https:/.test(csp) && /script-src 'self' 'wasm-unsafe-eval' 'sha256-[A-Za-z0-9+\/]{43}='/.test(csp), 'strict CSP: https pictures/frames, one hashed inline script (the fixed runtime): ' + csp);
    assert.equal((await fetch(target + 'apps/builder/')).status === 200, false, 'no period, no builder');

    // --- Toolbook circle 8 opens it in a FREE period
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="2-4"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Constructor visual');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot);
    await page.waitForSelector('#d5BuilderTool iframe');
    assert.equal(proRequired, false, 'a FREE period opens the builder');
    const f = page.frameLocator('#d5BuilderTool iframe');
    await f.locator('.hbd-app').waitFor({ timeout: 20000 });
    assert.equal(sites.size, 1, 'first visit creates a starter site in the database');
    const canvas = f.frameLocator('iframe.hbd-frame');
    await canvas.locator('h1').first().waitFor();
    assert(/Haz crecer tu negocio/.test(await canvas.locator('h1').first().innerText()), 'starter hero is on the canvas');

    // --- select + edit text from the inspector
    await canvas.locator('h1').first().click();
    const text = f.locator('.hbd-inspector textarea').first();
    await text.fill('Titular editado'); 
    await canvas.locator('h1', { hasText: 'Titular editado' }).waitFor();
    // --- add a ready-made section by click; it lands after the selection's parent flow
    const before = await canvas.locator('section').count();
    await f.locator('.hbd-item', { hasText: 'Precios (3 planes)' }).click();
    await canvas.locator('section#precios').waitFor();
    assert.equal(await canvas.locator('section').count(), before + 1);
    // --- drag & drop from the palette into the canvas (HTML5 DnD across the frame)
    const hrs = await canvas.locator('hr').count();
    await f.locator('.hbd-item', { hasText: 'Separador' }).dragTo(canvas.locator('section#precios'), { targetPosition: { x: 40, y: 120 } });
    await sleep(300);
    assert.equal(await canvas.locator('hr').count(), hrs + 1, 'dropping a palette item on the canvas inserts it');
    // --- more elements: accordion (open <details>), map (box in the canvas, real iframe only in the export), review comments
    await f.locator('.hbd-search input').fill('Preguntas y respuestas');
    await f.locator('.hbd-item', { hasText: /^Preguntas y respuestas$/ }).click();
    await canvas.locator('details').first().waitFor();
    assert(await canvas.locator('details[open]').count() >= 3, 'accordion items are open (selectable) in the editor');
    await f.locator('.hbd-search input').fill('Mapa');
    await f.locator('.hbd-item', { hasText: /^Mapa$/ }).click();
    await canvas.locator('.b-embed').waitFor();
    assert.equal(await canvas.locator('iframe').count(), 0, 'no third-party frame is loaded inside the editor');
    await f.locator('.hbd-search input').fill('');
    assert((await f.locator('.hbd-item').count()) >= 45, 'the palette offers at least 45 elements and sections');
    // --- comments: threads with replies and mentions, resolve, and a review link for someone WITHOUT an account (second browser context, no cookies)
    await f.locator('button', { hasText: 'Comentarios' }).click();
    await f.locator('.hbd-modal textarea').fill('Revisar la dirección del mapa @Marta');
    await f.locator('.hbd-modal button', { hasText: 'Añadir comentario' }).click();
    const thread = f.locator('.hbd-thread', { hasText: 'Revisar la dirección del mapa' }); await thread.waitFor();
    assert.equal(await thread.locator('mark.hbd-mention').innerText(), '@Marta', 'mentions are highlighted');
    await thread.locator('input[aria-label="Responder"]').fill('Ya está corregida'); await thread.locator('button', { hasText: 'Responder' }).click(); await thread.locator('.hbd-reply', { hasText: 'Ya está corregida' }).waitFor();
    await f.locator('.hbd-modal [role=tab]', { hasText: 'Enlaces de revisión' }).click();
    await f.locator('.hbd-modal input[placeholder="Cliente, diseñador…"]').fill('Cliente'); await f.locator('.hbd-modal button', { hasText: 'Crear enlace' }).click();
    const reviewUrl = await f.locator('.hbd-fresh input').inputValue(); assert(reviewUrl.startsWith(target + 'builder-review/#') && reviewUrl.split('#')[1].length === 43, 'the link keeps its secret in the fragment: ' + reviewUrl);
    const guest = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'es-ES' }), guestPage = await guest.newPage(), guestErrors = []; guestPage.on('pageerror', e => guestErrors.push(String(e)));
    await guest.route('**/api/hashcod-builder-review', reviewContextRoute);
    const guestHosts = new Set(); guest.on('request', r => guestHosts.add(new URL(r.url()).host));
    const reviewPage = await fetch(target + 'builder-review/'); assert.equal(reviewPage.status, 200, 'the review page needs no platform period'); const reviewCsp = reviewPage.headers.get('content-security-policy') || '';
    assert(/default-src 'none'/.test(reviewCsp) && !/frame-src/.test(reviewCsp) && !/sha256-/.test(reviewCsp) && /noindex/.test(reviewPage.headers.get('x-robots-tag') || ''), 'review page: strict CSP, no frames, no runtime, noindex: ' + reviewCsp);
    await guestPage.goto(reviewUrl, { waitUntil: 'domcontentloaded' });
    await guestPage.locator('.hbd-review').waitFor({ timeout: 20000 });
    await guestPage.locator('.hbd-thread', { hasText: 'Revisar la dirección del mapa' }).first().waitFor(); assert(await guestPage.locator('.hbd-thread .hbd-reply', { hasText: 'Ya está corregida' }).count() === 1, 'the reviewer sees the owner\'s thread with its reply');
    const gcanvas = guestPage.frameLocator('iframe.hbd-frame'); await gcanvas.locator('h1').first().waitFor();
    await gcanvas.locator('h1').first().click();
    await guestPage.locator('.hbd-review-side input[autocomplete="name"]').fill('Marta Gil'); await guestPage.locator('.hbd-review-side textarea').fill('Me gusta este titular, ¿podemos acortarlo?');
    await guestPage.locator('.hbd-review-side button', { hasText: 'Enviar comentario' }).click();
    await guestPage.locator('.hbd-thread', { hasText: 'podemos acortarlo' }).waitFor();
    assert(await guestPage.locator('.hbd-review [aria-label="Texto"], .hbd-review textarea[maxlength="5000"]').count() === 0, 'a reviewer cannot edit the site'); assert.equal(await guestPage.locator('.hbd-publish, .hbd-item').count(), 0, 'no editor controls on the review page');
    assert.deepEqual([...guestHosts].filter(h => h !== new URL(target).host), [], 'the review page loads nothing from third parties'); assert.deepEqual(guestErrors, []);
    await f.locator('.hbd-modal button[aria-label="Cerrar"]').click();
    await f.locator('button', { hasText: 'Comentarios' }).click(); await f.locator('.hbd-thread', { hasText: 'podemos acortarlo' }).waitFor();
    assert.equal(await f.locator('.hbd-thread', { hasText: 'podemos acortarlo' }).locator('strong').first().innerText(), 'Marta Gil', 'the owner sees who commented');
    await f.locator('.hbd-thread', { hasText: 'podemos acortarlo' }).locator('button', { hasText: 'Resolver' }).click();
    await f.locator('.hbd-modal [role=tab]', { hasText: 'Enlaces de revisión' }).click(); await f.locator('.hbd-modal li', { hasText: 'Cliente' }).locator('button', { hasText: 'Revocar' }).click();
    await f.locator('.hbd-modal li', { hasText: 'Revocado' }).waitFor();
    await guestPage.reload({ waitUntil: 'domcontentloaded' }); await guestPage.locator('[role=alert]', { hasText: 'no es válido o ha caducado' }).waitFor({ timeout: 10000 });
    await guest.close();
    await f.locator('.hbd-modal button[aria-label="Cerrar"]').click();
    await f.locator('button .hbd-count', { hasText: '1' }).waitFor();
    // --- interactive elements in «Probar»: the platform's fixed runtime brings tabs, counter, slider, hotspots, carousel and real embeds to life
    const addByName = async name => { await f.locator('.hbd-left [role=tab]', { hasText: 'Estructura' }).click(); await f.locator('.hbd-layer').first().click(); await f.locator('.hbd-left [role=tab]', { hasText: 'Añadir' }).click(); await f.locator('.hbd-search input').fill(name); await f.locator('.hbd-item', { hasText: new RegExp('^' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).click(); };
    for (const name of ['Pestañas', 'Antes y después', 'Contador', 'Puntos sobre imagen', 'Carrusel']) await addByName(name);
    await addByName('Vídeo');
    await f.locator('.hbd-inspector textarea').first().fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await f.locator('.hbd-inspector textarea').first().press('Enter');
    await canvas.locator('.b-embed', { hasText: 'Vídeo (se ve' }).waitFor();
    await addByName('Incrustar (Embed)');
    await f.locator('.hbd-inspector textarea').first().fill('<iframe src="https://example.com/widget?a=1&amp;b=2" width="300"></iframe>');
    await f.locator('.hbd-inspector textarea').first().press('Enter');
    await f.locator('.hbd-search input').fill('');
    await f.locator('button', { hasText: 'Probar' }).click();
    const live = f.frameLocator('iframe[title^="Prueba"]');
    await live.locator('[data-b="tab"]').first().waitFor();
    assert.equal(await live.locator('[data-b="panel"]:not([hidden])').count(), 1, 'tabs: one panel visible');
    await live.locator('[data-b="tab"]').nth(1).click();
    assert.equal(await live.locator('[data-b="tab"][aria-selected="true"]').innerText(), 'Detalles'); assert.match(await live.locator('[data-b="panel"]:not([hidden])').innerText(), /segunda/);
    await live.locator('.b-range').waitFor(); await live.locator('.b-range').fill('20');
    assert.equal(await live.locator('[data-b="compare"]').evaluate(el => el.style.getPropertyValue('--p')), '20%', 'before/after slider moves');
    await live.locator('[data-b="hotspot"]').first().click(); await live.locator('.b-pop:not([hidden])').waitFor();
    assert.match(await live.locator('.b-pop:not([hidden])').innerText(), /Primer punto/); await live.locator('body').click({ position: { x: 5, y: 5 } }); assert.equal(await live.locator('.b-pop:not([hidden])').count(), 0, 'pop-over closes on outside click');
    await live.locator('.b-nav button').first().waitFor(); assert.equal(await live.locator('.b-nav button').count(), 2, 'carousel buttons');
    assert((await live.locator('iframe[src^="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"]').count()) === 1 && (await live.locator('iframe[src="https://example.com/widget?a=1&b=2"]').count()) === 1, 'real embeds are loaded in the test mode');
    // The counter animates once, the first time it scrolls into view (which may happen during the scrolls below on a
    // slow runner): record every value it shows from now on instead of sampling afterwards.
    await live.locator('[data-b="counter"]').first().evaluate(el => { const seen = new Set([el.textContent]); el.ownerDocument.defaultView.__counterSeen = seen; new MutationObserver(() => seen.add(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true }); });
    await live.locator('iframe[src^="https://www.youtube-nocookie.com"]').scrollIntoViewIfNeeded(); await live.locator('iframe[src^="https://example.com"]').scrollIntoViewIfNeeded(); await sleep(800);
    const counter = live.locator('[data-b="counter"]').first(); await counter.scrollIntoViewIfNeeded();
    await live.locator('[data-b="counter"]').first().evaluate(el => new Promise(resolve => { const end = Date.now() + 4000; (function wait() { if (el.textContent.trim() === '1.250' && el.ownerDocument.defaultView.__counterSeen.size >= 2 || Date.now() > end) resolve(); else setTimeout(wait, 50); })(); }));
    const seen = await live.locator('[data-b="counter"]').first().evaluate(el => [...el.ownerDocument.defaultView.__counterSeen]);
    assert(seen.length >= 2 && (await counter.innerText()) === '1.250', 'counter animates and ends on the written value: ' + seen.join(','));
    await f.locator('button', { hasText: 'Probar' }).click();
    await f.frameLocator('iframe.hbd-frame').locator('h1').first().waitFor();
    // --- per-breakpoint style: mobile font size of the selected h1
    await canvas.locator('h1').first().click();
    await f.locator('.hbd-inspector [role=tab]', { hasText: 'Estilo' }).click();
    if (process.env.HASHCOD_BUILDER_SCREENSHOT) await page.screenshot({ path: process.env.HASHCOD_BUILDER_SCREENSHOT });
    await f.locator('.hbd-states button', { hasText: 'Móvil' }).click();
    await f.locator('.hbd-field', { hasText: 'Tamaño' }).locator('input[type=text]').fill('20px');
    await f.locator('.hbd-field', { hasText: 'Tamaño' }).locator('input[type=text]').press('Enter');
    await f.locator('.hbd-group-box button[aria-label="Móvil"]').click();
    await sleep(300);
    const mobileSize = await canvas.locator('h1').first().evaluate(el => getComputedStyle(el).fontSize);
    assert.equal(mobileSize, '20px', 'mobile override applies in the mobile canvas');
    await f.locator('.hbd-group-box button[aria-label="Escritorio"]').click();
    await sleep(300);
    assert.equal(await canvas.locator('h1').first().evaluate(el => getComputedStyle(el).fontSize), '56px', 'desktop keeps the base size');
    // invalid values are refused locally
    await f.locator('.hbd-states button', { hasText: 'Escritorio' }).click();
    const gap = f.locator('.hbd-field', { hasText: 'Separación' }).locator('input[type=text]');
    await gap.fill('url(javascript:1)'); await gap.press('Enter');
    assert.equal(await gap.getAttribute('data-invalid'), 'true', 'hostile CSS value is flagged and not applied');
    // --- undo / redo
    await f.locator('button[aria-label="Deshacer"]').click(); await f.locator('button[aria-label="Rehacer"]').click();
    // --- autosave to the database
    await f.locator('.hbd-save[data-state=saved]').waitFor({ timeout: 8000 });
    const saved = [...sites.values()][0];
    assert(saved.draft.pages[0].root.c.some(n => JSON.stringify(n).includes('Titular editado')), 'edited text reached the database');
    assert(JSON.stringify(saved.draft).includes('"mobile":{"fontSize":"20px"}'), 'mobile style reached the database');
    assert(JSON.stringify(saved.draft).includes('Planes y precios'));
    // --- reload: work comes back from the database
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    await page.click(slot); await page.waitForSelector('#d5BuilderTool iframe');
    const f2 = page.frameLocator('#d5BuilderTool iframe'), canvas2 = f2.frameLocator('iframe.hbd-frame');
    await canvas2.locator('h1', { hasText: 'Titular editado' }).waitFor({ timeout: 20000 });
    // --- publish + versions
    await f2.locator('.hbd-publish').click();
    await f2.locator('.hbd-toast', { hasText: 'Versión publicada' }).waitFor();
    await f2.locator('button', { hasText: 'Versiones' }).click();
    await f2.locator('.hbd-modal li', { hasText: 'Publicada actualmente' }).waitFor();
    await f2.locator('.hbd-modal button[aria-label="Cerrar"]').click();
    assert.ok([...sites.values()][0].published, 'publish stored a stable version');
    // --- export a page as HTML: standalone, no scripts
    await f2.locator('button', { hasText: 'Compartir' }).click();
    const [dl] = await Promise.all([page.waitForEvent('download'), f2.locator('[role=menuitem]', { hasText: 'Esta página' }).click()]);
    const html = fs.readFileSync(await dl.path(), 'utf8');
    assert(html.startsWith('<!doctype html>') && html.includes('Titular editado') && (html.match(/<script/gi) || []).length === 1 && html.includes('data-b="tabs"'), 'exported page is standalone HTML with only the platform runtime as script');
    assert(/<iframe [^>]*src="https:\/\/www\.openstreetmap\.org\/export\/embed\.html\?bbox=/.test(html) && !html.includes('b-embed') && !html.includes('Revisar la dirección'), 'export has the real map frame, no editor box and no review comments');
    assert(/<details [^>]*>/.test(html), 'export has the accordion');
    const [zdl] = await Promise.all([page.waitForEvent('download'), (async () => { await f2.locator('button', { hasText: 'Compartir' }).click(); await f2.locator('[role=menuitem]', { hasText: '.zip' }).click(); })()]);
    const zipPath = path.join(os.tmpdir(), 'builder-test-' + process.pid + '.zip'); await zdl.saveAs(zipPath);
    assert.equal(execFileSync('python3', ['-c', "import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print(','.join(sorted(z.namelist())))", zipPath], { encoding: 'utf8' }).trim(), 'index.html,inicio.html', 'ZIP is valid and has index.html');
    fs.unlinkSync(zipPath);
    // --- preview dialog renders the document without scripts
    await f2.locator('button[aria-label="Vista previa"]').click();
    await f2.frameLocator('.hbd-modal iframe').locator('h1', { hasText: 'Titular editado' }).waitFor();
    await f2.locator('.hbd-modal button[aria-label="Cerrar"]').click();

    // --- quota: fill the allowance -> save refused (402) -> locked + unlock dialog -> bad token -> good token -> saving resumes
    allowed = used() + 200;               // almost nothing left
    await canvas2.locator('h1').first().click();
    await f2.locator('.hbd-inspector textarea').first().fill('Titular '.repeat(120));
    await f2.locator('.hbd-modal[aria-label="Almacenamiento agotado"]').waitFor({ timeout: 10000 });
    assert(await f2.locator('.hbd-save[data-state=locked]').count() === 1, 'save status shows locked');
    const savesBefore = saves;
    await f2.locator('.hbd-modal textarea').fill('x'.repeat(60)); await f2.locator('.hbd-modal button', { hasText: 'Desbloquear' }).click();
    await f2.locator('.hbd-modal .hbd-error').waitFor();
    await f2.locator('.hbd-modal textarea').fill('biscuit:' + 'A'.repeat(60)); await f2.locator('.hbd-modal button', { hasText: 'Desbloquear' }).click();
    await f2.locator('.hbd-modal .hbd-ok').waitFor();
    await f2.locator('.hbd-modal button', { hasText: 'Seguir editando' }).click();
    await f2.locator('.hbd-save[data-state=saved]').waitFor({ timeout: 8000 });
    assert(saves > savesBefore, 'saving resumed after the Biscuit unlock');
    assert(JSON.stringify([...sites.values()][0].draft).includes('Titular Titular Titular'), 'the pending edit was saved after unlocking');

    // --- my sites dialog: create a second site, switch, delete
    await f2.locator('button', { hasText: 'Páginas' }).first().click();
    await f2.locator('.hbd-modal button', { hasText: 'Mis sitios' }).click();
    await f2.locator('.hbd-modal button', { hasText: 'Nuevo sitio' }).click();
    await f2.locator('.hbd-modal').waitFor({ state: 'detached' });
    assert.equal(sites.size, 2);
    await f2.locator('button', { hasText: 'Páginas' }).first().click();
    await f2.locator('.hbd-modal button', { hasText: 'Mis sitios' }).click();
    await f2.locator('.hbd-modal li').first().locator('button', { hasText: 'Borrar' }).click();
    await f2.locator('.hbd-modal button', { hasText: 'Confirmar borrado' }).click();
    await sleep(600); assert.equal(sites.size, 1);

    // --- only the platform origin was contacted
    assert.deepEqual([...hosts].filter(h => h !== host).sort(), ['example.com', 'www.youtube-nocookie.com'], 'only the embeds the test added were requested (in the test mode)');
    assert.deepEqual(errors, [], 'no console/page errors: ' + errors.join(' | '));
    console.log('Builder UI: Toolbook slot 2-4 (free), edit, insert, drag and drop, breakpoints, autosave, reload, publish, export, 402 -> Biscuit unlock, sites OK');
  } finally { await browser.close(); app.kill(); }
})().catch(error => { console.error(error); app.kill(); process.exit(1); });
