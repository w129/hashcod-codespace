'use strict';
// Espacio de agentes in the real platform page: Toolbook circle 6 (slot 2-2) for a FREE period, bring-your-own-key relay (provider mocked), agent loop with tools, plan, local persistence.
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await page.context().addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    const chats = [];
    // the provider-facing relay is mocked at the API boundary; status/key mimic a not-yet-configured user
    let configured = false;
    await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(configured ? { ok: true, configured: true, provider: 'anthropic', model: 'claude-sonnet-5-5', expiresAt: exp } : { ok: true, configured: false }) }));
    let keyBody = null;
    await page.route('**/api/pi-agent/key', route => { keyBody = route.request().postDataJSON(); configured = true; route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, provider: 'anthropic', model: keyBody.model, expiresAt: exp }) }); });
    await page.route('**/api/pi-agent/chat', route => {
      const body = route.request().postDataJSON(); chats.push(body);
      const turn = chats.length === 1
        ? { text: 'Voy a crear las notas.', toolCalls: [{ id: 'toolu_a', name: 'update_plan', input: { items: [{ text: 'Escribir notas.md', status: 'en_curso' }] } }, { id: 'toolu_b', name: 'write_file', input: { path: 'docs/notas.md', content: '# Notas\n\nHola desde el agente.' } }] }
        : { text: 'Listo: creé **docs/notas.md**.', toolCalls: [] };
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, ...turn, stop: turn.toolCalls.length ? 'tool' : 'end', usage: { input: 100, output: 20 } }) });
    });
    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="2-2"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Espacio de agentes', 'Toolbook circle 6 (row 2, column 2) is the agent workspace');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot);
    await page.waitForSelector('#d5PiTool');
    assert.equal(proRequired, false, 'no Pro needed: a FREE period opens it');
    const f = page.frameLocator('#d5PiTool iframe');
    await f.locator('textarea.composer-input').waitFor({ timeout: 20000 });
    assert.equal(await f.locator('html').getAttribute('data-theme'), 'dark', 'PI-Desktop dark theme');
    // bring your own key: sending without one sends the user to Settings > Models (validated by the server, never shown again)
    await f.locator('textarea.composer-input').fill('Crea unas notas de bienvenida');
    await f.locator('button.send-btn').click();
    await f.locator('.model-provider-row[data-provider-id="anthropic"]').click();
    await f.locator('.provider-setup-dialog input[type=password]').fill('sk-ant-' + 'x'.repeat(30));
    await f.locator('.provider-setup-dialog .btn-primary').click();
    await f.locator('.provider-setup-dialog').waitFor({ state: 'detached', timeout: 10000 });
    assert.equal(keyBody.provider, 'anthropic'); assert.equal(keyBody.consent, true);
    await f.locator('.settings-back').click();
    // agent turn: plan + write_file, then a final answer
    await f.locator('textarea.composer-input').fill('Crea unas notas de bienvenida');
    await f.locator('button.send-btn').click();
    await f.locator('.prose-chat:has-text("creé")').first().waitFor({ timeout: 20000 });
    await f.locator('.send-btn').waitFor();
    await sleep(800);
    assert.equal(await f.locator('.prose-chat:has-text("creé")').count(), 1, 'the final answer is rendered once');
    assert.equal(chats.length, 2, 'two model turns: tool use, then the answer');
    assert(chats[0].tools.some(t => t.name === 'write_file') && chats[0].system.includes('Mi primer proyecto') && chats[0].messages.length === 1, 'the relay gets the system prompt, the tools and the conversation');
    assert(chats[1].messages.length === 3 && chats[1].messages[2].role === 'tool' && chats[1].messages[2].results.map(r => r.id).join() === 'toolu_a,toolu_b' && chats[1].messages[2].results.every(r => !r.isError), 'tool results are sent back to the model');
    // the file exists in the virtual project (Files tab) and in the user's IndexedDB
    await f.locator('.file-tree-row:has-text("docs")').click();
    await f.locator('.file-tree-row:has-text("notas.md")').click();
    await f.locator('.file-viewer-code, .file-viewer').first().waitFor();
    assert((await f.locator('body').innerText()).includes('Hola desde el agente.'), 'the file the agent wrote');
    const stored = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => { const q = indexedDB.open('hashcod-pi'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const get = s => new Promise((res, rej) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const out = { projects: await get('projects'), sessions: await get('sessions') }; db.close(); return out;
    });
    assert.equal(stored.projects[0].files['docs/notas.md'], '# Notas\n\nHola desde el agente.', 'project files persist locally');
    assert(stored.sessions[0].messages.length === 4 && stored.sessions[0].title.startsWith('Crea unas notas') && stored.sessions[0].usage.input === 200, 'the session (messages, title, token usage) persists locally');
    // close and reopen: the conversation is still there
    await page.click('#d5PiTool .hpi-frame-close');
    assert.equal(await page.locator('#d5PiTool').count(), 0, 'the close button closes it');
    await page.click(slot); await page.waitForSelector('#d5PiTool');
    await page.frameLocator('#d5PiTool iframe').locator('.message-row.user:has-text("Crea unas notas")').waitFor({ timeout: 20000 });
    // the app, its licence and the source offer are served; the app is not Pro-gated
    const api0 = page.context().request;
    for (const p of ['apps/pi/', 'apps/pi/LICENSE', 'apps/pi/source.tar.gz']) assert.equal((await api0.get(target + p)).status(), 200, p);
    // real server guards (free period, no key cookie): relay refuses without a key, needs the same-origin header, paid tools stay closed
    const api = page.context().request, origin = new URL(target).origin, json = { system: 's', messages: [{ role: 'user', content: 'x' }] };
    const guards = {
      noKey: (await api.post(target + 'api/pi-agent/chat', { data: json, headers: { Origin: origin, 'X-Requested-With': 'XMLHttpRequest' } })).status(),
      noHeader: (await api.post(target + 'api/pi-agent/chat', { data: json, headers: { Origin: origin } })).status(),
      foreign: (await api.post(target + 'api/pi-agent/chat', { data: json, headers: { Origin: 'https://evil.example', 'X-Requested-With': 'XMLHttpRequest' } })).status(),
      status: (await api.get(target + 'api/pi-agent/status')).status(),
      paid: (await api.get(target + 'api/backend-runtime/status')).status(),
    };
    assert.equal(guards.noHeader, 403, 'same-origin header required'); assert.equal(guards.paid, 403, 'Pro tools stay closed for a free period');
    assert.equal(guards.noKey, 401, 'no key cookie: the relay refuses'); assert.equal(guards.foreign, 403, 'a foreign origin is refused'); assert.equal(guards.status, 200, 'status works for a free period');
    console.log('Pi workspace: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
