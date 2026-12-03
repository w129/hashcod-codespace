'use strict';
// stack_eval (opencode-build/src/tools.js + stackvm.js + stack-vm/vm.c): confirms the REAL compiled
// WebAssembly stack machine runs end to end through the real agent loop — recursion included — not just a
// canned string. The C interpreter itself is covered in isolation by tests/test_stackvm.cjs; this proves the
// browser wiring (fetch the asset, instantiate, call `run`, hand the real output back to the model).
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
    await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured: true }) }));
    const chatBodies = [];
    await page.route('**/api/pi-agent/chat', route => {
      chatBodies.push(route.request().postDataJSON());
      if (chatBodies.length === 1) {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: '', toolCalls: [{ id: 'call_1', name: 'stack_eval', input: { program: ': fact dup 1 > if dup 1 - fact * then ; 6 fact .' } }], stop: 'tool', usage: { input: 10, output: 5 } }) });
      } else {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: 'Listo: 6! = 720.', toolCalls: [], stop: 'end', usage: { input: 10, output: 5 } }) });
      }
    });
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    await page.goto(target + 'apps/opencode/', { waitUntil: 'domcontentloaded' });
    // Same generous VM-boot budget as the rest of the OpenCode suite (the composer only enables once the VM
    // is ready, even though stack_eval itself never touches the VM).
    await page.locator('#composer:not([disabled])').waitFor({ timeout: 240000 });

    await page.fill('#composer', 'calcula 6 factorial con la máquina de pilas');
    await page.click('#send');
    await page.locator('.tool-line:has-text("stack_eval")').waitFor({ timeout: 10000 });
    assert.match(await page.locator('.tool-line').last().textContent(), /Σ/, 'stack_eval gets its own glyph in the UI');
    await page.locator('.msg--assistant:has-text("Listo: 6! = 720.")').waitFor({ timeout: 10000 });
    assert.equal(chatBodies.length, 2, 'two model turns: the tool call, then the final answer');

    // The tool result sent back to the model on the second turn must carry the REAL computed "720 " from the
    // compiled C/WebAssembly interpreter — not a value scripted into this test's mock responses.
    const toolResultMessage = chatBodies[1].messages.at(-1);
    assert.equal(toolResultMessage.role, 'tool');
    assert.match(toolResultMessage.results[0].content, /720/, '6! = 720, really computed by vm.wasm');
    assert.equal(toolResultMessage.results[0].isError, false);

    console.log('OpenCode stack_eval: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
