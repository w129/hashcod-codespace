'use strict';
// Confirms the EXISTING sanctioned "AI chat the user chooses" path (mcp/hashcod-agent, a local stdio MCP
// server the user runs themselves, driving window.HashcodWebMCP — see components/hashcod-webmcp.js) can
// already open OpenCode (Toolbook slot 3-4) and drive its chat, with no new server-side endpoint: /mcp and
// /mcp/* are deliberately 404'd from the public internet (Caddyfile's @privateMcp block, security.php's
// suspicious-path list), so this platform never exposes a remote MCP server — the bridge only ever runs
// inside a browser tab that mcp/hashcod-agent itself opened on the user's own machine.
//
// This drives window.HashcodWebMCP.execute(...) directly (same calls mcp/hashcod-agent/src/browser.ts
// makes via page.evaluate), instead of loading the compiled TypeScript server — exercising the real,
// already-built platform (router.php + the real OpenCode VM boot) rather than a minimal fixture.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('node:child_process');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const appPort = 41000 + Math.floor(Math.random() * 4000);
const app = spawn('php', ['-S', `127.0.0.1:${appPort}`, 'router.php'], { cwd: root, stdio: 'ignore' });
const target = `http://127.0.0.1:${appPort}/`;
const seal = o => execFileSync('php', ['-r', "require 'mldsa-access.php'; echo mldsaSeal(json_decode($argv[1],true));", JSON.stringify(o)], { cwd: root, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.12.03-1', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: true }) }));
    let chatCalls = 0;
    await page.route('**/api/pi-agent/chat', route => {
      chatCalls++;
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: 'Hola, soy OpenCode respondiendo a MCP.', toolCalls: [], stop: 'end', usage: { input: 5, output: 5 } }) });
    });
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !!window.HashcodWebMCP, { timeout: 10000 });
    const exec = (name, args) => page.evaluate(([n, a]) => window.HashcodWebMCP.execute(n, a), [name, args || {}]);

    // hashcod_open_tool only knows the top-toolbar buttons; Toolbook tools (incl. OpenCode) are found like any
    // other visible, labelled control through hashcod_get_view once scrolled into view — the same way a human
    // would need to scroll to see them. No special-casing needed in hashcod-webmcp.js for this to work.
    assert.equal((await exec('hashcod_scroll', { direction: 'down', amount: 800 })).ok, true);
    let view = await exec('hashcod_get_view');
    const openControl = view.controls.find(c => /^Abrir OpenCode$/.test(c.label || ''));
    assert.ok(openControl, 'hashcod_get_view finds the OpenCode Toolbook slot as a labelled, clickable control');
    assert.equal((await exec('hashcod_click', { ref: openControl.ref })).ok, true);
    // OpenCodeTool.jsx only renders the <iframe> once its own HEAD probe to /apps/opencode/ resolves, and the
    // iframe itself then needs a moment to finish its own navigation before webmcp can read into it.
    await page.waitForSelector('#d5OpenCodeTool iframe', { timeout: 10000 });
    await page.waitForFunction(() => {
      const iframe = document.querySelector('#d5OpenCodeTool iframe');
      return !!iframe?.contentDocument?.getElementById('composer');
    }, { timeout: 15000 });

    view = await exec('hashcod_get_view');
    const frame = view.frames.find(f => f.name === 'OpenCode');
    assert.ok(frame, 'the OpenCode iframe is listed in hashcod_get_view');
    assert.equal(frame.access, 'same-origin', 'webmcp can read into it (no browser-handoff needed)');

    // The VM needs to finish booting (same as a human user) before the composer is enabled.
    // Same generous VM-boot budget as test_opencode_tool_browser.js / test_bash_vm_browser.js (this sandbox's
    // boot time is genuinely variable, not just on the direct path).
    let composer = null;
    for (let i = 0; i < 240; i++) {
      view = await exec('hashcod_get_view');
      composer = view.controls.find(c => c.frame === 'OpenCode' && /Pide algo al agente/.test(c.label || ''));
      if (composer && !composer.disabled) break;
      await sleep(1000);
    }
    assert.ok(composer && !composer.disabled, 'the composer inside OpenCode becomes fillable once the VM finishes booting');

    assert.equal((await exec('hashcod_fill', { ref: composer.ref, value: 'hola desde un chat MCP externo' })).ok, true);
    view = await exec('hashcod_get_view');
    const sendButton = view.controls.find(c => c.frame === 'OpenCode' && /^Enviar$/.test(c.label || ''));
    assert.ok(sendButton && !sendButton.disabled, 'the Enviar button is reachable and enabled');
    assert.equal((await exec('hashcod_click', { ref: sendButton.ref })).ok, true);

    await page.waitForFunction(() => {
      const iframe = document.querySelector('#d5OpenCodeTool iframe');
      const doc = iframe && iframe.contentDocument;
      return !!doc && /Hola, soy OpenCode respondiendo a MCP\./.test(doc.body.innerText || '');
    }, { timeout: 20000 });
    assert.equal(chatCalls, 1, 'driving the composer through window.HashcodWebMCP really reached the real agent loop');

    // Read-only confirmation: the rendered reply text is readable back through hashcod_get_view too.
    view = await exec('hashcod_get_view');
    assert.match(view.text, /Hola, soy OpenCode respondiendo a MCP\./, 'the reply is visible to hashcod_get_view (plain page text, no private-field leakage)');

    console.log('WebMCP -> OpenCode: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
