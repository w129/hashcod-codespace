'use strict';
// Espacio de agentes in the real platform page: Toolbook circle 6 (slot 2-2) for a FREE period, bring-your-own-key relay (provider mocked), agent loop with tools, plan, local persistence.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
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
    const slot = '.htb-slot--tool[data-slot="2-2"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir Espacio de agentes', 'Toolbook circle 6 (row 2, column 2) is the agent workspace');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot);
    await page.waitForSelector('#d5PiTool');
    assert.equal(proRequired, false, 'no Pro needed: a FREE period opens it');
    await page.waitForSelector('.hpi-side select option', { state: 'attached' });
    assert.equal(await page.locator('.hpi-composer button[type=submit]').isDisabled(), true, 'cannot send before connecting a key');
    // bring your own key (validated by the server, never shown again)
    await page.waitForSelector('.hpi-key');
    await page.fill('.hpi-key input[type=password]', 'sk-ant-' + 'x'.repeat(30));
    await page.click('.hpi-key [aria-label=Consentimiento]');
    await page.click('.hpi-key button[type=submit]');
    await page.waitForSelector('.htk-notice:has-text("Clave validada")');
    assert.equal(keyBody.provider, 'anthropic'); assert.equal(keyBody.consent, true);
    await page.waitForFunction(() => !document.querySelector('.hpi-key input[type=password]'), null, { timeout: 5000 });   // the key field is gone once saved
    // agent turn: plan + write_file, then a final answer
    await page.fill('.hpi-composer textarea', 'Crea unas notas de bienvenida');
    await page.click('.hpi-composer button[type=submit]');
    await page.waitForSelector('.hpi-msg--assistant:has-text("creé")', { timeout: 20000 });
    assert.equal(chats.length, 2, 'two model turns: tool use, then the answer');
    assert(chats[0].tools.some(t => t.name === 'write_file') && chats[0].system.includes('Mi primer proyecto') && chats[0].messages.length === 1, 'the relay gets the system prompt, the tools and the conversation');
    assert(chats[1].messages.length === 3 && chats[1].messages[2].role === 'tool' && chats[1].messages[2].results.map(r => r.id).join() === 'toolu_a,toolu_b' && chats[1].messages[2].results.every(r => !r.isError), 'tool results are sent back to the model');
    assert((await page.locator('.hpi-tool').allInnerTexts()).join('|').includes('Escribir'), 'tool calls are shown as cards');
    // the file exists in the virtual project and in the user's IndexedDB
    await page.waitForSelector('.hpi-tree button:has-text("docs/notas.md")');
    await page.click('.hpi-tree button:has-text("docs/notas.md")');
    assert.equal(await page.inputValue('.hpi-editor textarea'), '# Notas\n\nHola desde el agente.', 'the file the agent wrote');
    await page.click('.hpi-tabs [role=tab]:has-text("Plan")');
    assert((await page.locator('.hpi-plan').innerText()).includes('Escribir notas.md'), 'the plan is shown');
    const stored = await page.evaluate(async () => {
      const db = await new Promise((res, rej) => { const q = indexedDB.open('hashcod-pi'); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const get = s => new Promise((res, rej) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      const out = { projects: await get('projects'), sessions: await get('sessions') }; db.close(); return out;
    });
    assert.equal(stored.projects[0].files['docs/notas.md'], '# Notas\n\nHola desde el agente.', 'project files persist locally');
    assert(stored.sessions[0].messages.length === 4 && stored.sessions[0].title.startsWith('Crea unas notas') && stored.sessions[0].usage.input === 200, 'the session (messages, title, token usage) persists locally');
    // edit by hand, close and reopen: everything is still there
    await page.click('.hpi-tabs [role=tab]:has-text("Archivos")');
    await page.fill('.hpi-editor textarea', '# Notas editadas');
    await page.click('.hpi-editor button:has-text("Guardar")');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#d5PiTool').count(), 0, 'Escape closes it');
    await page.click(slot); await page.waitForSelector('#d5PiTool');
    await page.waitForSelector('.hpi-msg--user:has-text("Crea unas notas")');
    await page.waitForSelector('.hpi-tree button:has-text("docs/notas.md")');
    await page.click('.hpi-tree button:has-text("docs/notas.md")');
    assert.equal(await page.inputValue('.hpi-editor textarea'), '# Notas editadas', 'edits and the conversation survive closing the tool');
    // projects and sessions
    await page.click('.hpi-head button:has-text("Nueva")');
    await page.waitForFunction(() => document.querySelectorAll('.hpi-sessions li').length === 2);
    await page.click('.hpi-sessions li >> nth=1 >> .hpi-x');
    await page.waitForFunction(() => document.querySelectorAll('.hpi-sessions li').length === 1);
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
    // with Pro (Files mounted) the same tool opens with the user's Files available to import (each file asks for its own code)
    const pro = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await pro.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, proExpiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      (await page.context().cookies()).find(c => c.name === 'hashcod_policy_consent_v1')]);
    const pp = await pro.newPage();
    await pp.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', subscription: { tier: 'pro', expiresAt: exp + 800000 }, days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await pp.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    await pp.route(/hashcod-(shared-files|file-vault)[^/]*\?action=list/, route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, files: [{ id: 'f1', name: 'notas.txt', type: 'text/plain', size: 40, cloud: true }, { id: 'f2', name: 'foto.png', type: 'image/png', size: 900, cloud: true }] }) }));
    await pp.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: false }) }));
    await pp.goto(target, { waitUntil: 'domcontentloaded' });
    await pp.waitForSelector(slot, { timeout: 20000 });
    await pp.evaluate(() => { window.HashcodFileVaultTotp = { ...window.HashcodFileVaultTotp, preview: async () => new Blob(['contenido de las notas'], { type: 'text/plain' }) }; });
    await pp.click(slot); await pp.waitForSelector('#d5PiTool .hpi-cloud summary', { timeout: 20000 });
    await pp.click('#d5PiTool .hpi-cloud summary');
    assert.equal(await pp.locator('#d5PiTool .hpi-cloud li').count(), 1, 'only text files of Files are offered (the image is not)');
    await pp.click('#d5PiTool .hpi-cloud li button');
    await pp.waitForSelector('#d5PiTool .htk-notice:has-text("Importado notas.txt")');
    await pp.waitForSelector('#d5PiTool .hpi-tree button:has-text("notas.txt")');
    await pro.close();
    console.log('Pi workspace: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
