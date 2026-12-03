'use strict';
// OpenCode (Toolbook circle 12, slot 3-4): dark chat UI + agent loop whose tools run in the SAME real v86
// Linux VM that powers Hashcod Bash (needs apps/bash/ built, see test_bash_vm_browser.js) and apps/opencode/
// (opencode-build/build.mjs). The LLM relay (/api/pi-agent/chat) is mocked here — same split as the Anatomy
// browser test mocking /api/anatomy/generate — so this proves the REAL VM boot and REAL tool execution
// without needing a real provider key; pi-agent.php itself is covered by tests/test_pi_agent.php.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { openToolbookTools } = require('./lib/toolbook');   // la Toolbook es una tooldock: las herramientas, en su botón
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
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // This test is specifically about the BYOK relay path (see test_opencode_webllm_browser.js for the free
    // local-model path); force navigator.gpu off so an unconfigured key always lands on the key form,
    // regardless of whether this sandbox happens to report WebGPU support.
    await context.addInitScript(() => Object.defineProperty(navigator, 'gpu', { get: () => undefined }));
    const exp = Math.floor(Date.now() / 1000) + 86400, host = `127.0.0.1:${appPort}`;
    await context.addCookies([
      { name: 'hashcod_platform_period_v1', value: seal({ kind: 'platform-period-v1', host, state: 'active', days: 10, expiresAt: exp, token: 't' }), url: target, httpOnly: true, sameSite: 'Strict' },
      { name: 'hashcod_policy_consent_v1', value: seal({ kind: 'policy-consent-v1', host, version: '2026.09.18-2', receipt: '0b9c1f3e-1a2b-4c3d-8e4f-5a6b7c8d9e0f', acceptedAt: Math.floor(Date.now() / 1000) }), url: target, httpOnly: true, sameSite: 'Strict' }]);
    const page = await context.newPage();
    await page.route('**/api/platform-period', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, state: 'active', days: 10, expiresAt: exp, serverNow: Math.floor(Date.now() / 1000) }) }));
    await page.route('**/api/hashcod-shared-*', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, files: [], state: {}, text: '', updatedAt: 0 }) }));
    for (let i = 0; i < 60; i++) { try { if ((await fetch(target + 'robots.txt')).ok) break; } catch {} await sleep(150); }

    // Key form: /api/pi-agent/status says not configured first, then /api/pi-agent/key "validates" it (same shared cookie as Pi/Anatomy).
    let configured = false;
    const keyCalls = [], chatCalls = [];
    await page.route('**/api/pi-agent/status', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, configured }) }));
    await page.route('**/api/pi-agent/key', route => { keyCalls.push(route.request().postDataJSON()); configured = true; route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, provider: 'anthropic', model: 'claude-sonnet-5-5', expiresAt: Math.floor(Date.now() / 1000) + 1800 }) }); });
    // Scripted agent turns: (1) a bash tool call then a final text answer, (2) a remember + use_skill tool
    // call then a final text answer — see the "Memory + Skills" section below.
    await page.route('**/api/pi-agent/chat', route => {
      const body = route.request().postDataJSON();
      chatCalls.push(body);
      if (chatCalls.length === 1) {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: '', toolCalls: [{ id: 'call_1', name: 'bash', input: { command: 'echo hola-opencode > /workspace/nota.txt; cat /workspace/nota.txt' } }], stop: 'tool', usage: { input: 10, output: 5 } }) });
      } else if (chatCalls.length === 2) {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: 'Listo: escribí hola-opencode en /workspace/nota.txt.', toolCalls: [], stop: 'end', usage: { input: 20, output: 10 } }) });
      } else if (chatCalls.length === 3) {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: '', toolCalls: [{ id: 'call_2', name: 'remember', input: { note: 'prefiere respuestas breves' } }, { id: 'call_3', name: 'use_skill', input: { name: 'saludo' } }], stop: 'tool', usage: { input: 10, output: 5 } }) });
      } else {
        route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, text: 'Anotado y saludo aplicado.', toolCalls: [], stop: 'end', usage: { input: 10, output: 5 } }) });
      }
    });

    await page.goto(target, { waitUntil: 'domcontentloaded' });
    await openToolbookTools(page);
    const slot = '.htb-slot--tool[data-slot="3-4"]';
    await page.waitForSelector(slot, { timeout: 20000 });
    assert.equal(await page.getAttribute(slot, 'aria-label'), 'Abrir OpenCode', 'Toolbook circle 12 (row 3, column 4) is OpenCode');
    let proRequired = false; await page.exposeFunction('markProRequired', () => { proRequired = true; });
    await page.evaluate(() => window.addEventListener('hashcod:pro-required', () => window.markProRequired()));
    await page.click(slot);
    await page.waitForSelector('#d5OpenCodeTool iframe');
    assert.equal(proRequired, false, 'no Pro needed: a FREE period opens it, same as Hashcod Bash and Espacio de agentes');
    const f = page.frameLocator('#d5OpenCodeTool iframe');

    // Key gate first (shared BYOK cookie, same shape as Anatomy/Pi).
    await f.locator('#key-form').waitFor();
    await f.locator('#key-value').fill('sk-ant-test-' + 'x'.repeat(32));
    await f.locator('#key-consent').check();
    await f.locator('#key-go').click();
    await f.locator('#key').waitFor({ state: 'hidden', timeout: 10000 });
    assert.equal(keyCalls.length, 1, 'the key was validated through the shared pi-agent endpoint');
    assert.equal(keyCalls[0].provider, 'anthropic');

    // Real VM boot (same image as Hashcod Bash: heavy, same generous timeout as its own test). Waited for
    // directly on the composer, not on "#boot hidden" — that element starts hidden by its own HTML `hidden`
    // attribute before any JS runs, so waiting for "hidden" right after load can resolve on that initial
    // state instead of the real boot finishing.
    await f.locator('#composer:not([disabled])').waitFor({ timeout: 240000 });

    // One real round trip: the agent calls the REAL bash tool, which runs inside the REAL VM; the tool-call
    // line renders in the UI and the model's final text is shown after the VM actually executed the command.
    await f.locator('#composer').fill('escribe hola-opencode en un archivo y muéstramelo');
    await f.locator('#send').click();
    await f.locator('.tool-line:has-text("bash")').waitFor({ timeout: 15000 });
    await f.locator('.msg--assistant:has-text("Listo: escribí hola-opencode")').waitFor({ timeout: 20000 });
    assert.equal(chatCalls.length, 2, 'two model turns: the tool call, then the final answer');
    const secondTurnResults = chatCalls[1].messages.at(-1);
    assert.equal(secondTurnResults.role, 'tool');
    assert.match(secondTurnResults.results[0].content, /hola-opencode/, 'the tool result sent back to the model carries the REAL VM output, not a canned string');
    assert.equal(secondTurnResults.results[0].isError, false);

    // Memory + Skills (storage.js, inspired by two Cindy — github.com/makecindy/cindy — ideas, folded into
    // the system prompt): add a skill through the UI, then have the agent call its own "remember" and
    // "use_skill" tools and verify BOTH mid-conversation system-prompt updates and cross-reopen persistence.
    await f.locator('#mem-open').click();
    await f.locator('.oc-mem-tab[data-tab="skills"]').click();
    await f.locator('#skill-name').fill('saludo');
    await f.locator('#skill-desc').fill('cómo saludar');
    await f.locator('#skill-body').fill('Saluda siempre con un emoji de sol.');
    await f.locator('#skill-form button[type=submit]').click();
    await f.locator('#skill-list li:has-text("saludo")').waitFor({ timeout: 5000 });
    await f.locator('#mem-close').click();

    await f.locator('#composer').fill('recuerda que prefiero respuestas breves y usa el skill saludo');
    await f.locator('#send').click();
    await f.locator('.tool-line:has-text("remember")').waitFor({ timeout: 15000 });
    await f.locator('.tool-line:has-text("use_skill")').waitFor({ timeout: 10000 });
    await f.locator('.msg--assistant:has-text("Anotado y saludo aplicado")').waitFor({ timeout: 15000 });
    assert.equal(chatCalls.length, 4, 'four model turns in total across the two sends');
    assert.match(chatCalls[2].system, /saludo: cómo saludar/, 'the skill added through the UI reached the system prompt of the round that used it');
    assert.match(chatCalls[3].system, /prefiere respuestas breves/, 'the memory note the agent itself just saved is already in the VERY NEXT round\'s system prompt, mid-conversation');

    // Persistence across a full close/reopen: both the note (from the agent) and the skill (from the UI) survive in this browser's IndexedDB.
    await page.click('#d5OpenCodeTool .hoc-frame-close');
    await page.waitForSelector('#d5OpenCodeTool', { state: 'detached' });
    await page.click(slot);
    await page.waitForSelector('#d5OpenCodeTool iframe');
    const f2 = page.frameLocator('#d5OpenCodeTool iframe');
    await f2.locator('#composer:not([disabled])').waitFor({ timeout: 240000 });
    await f2.locator('#mem-open').click();
    await f2.locator('#mem-text').waitFor();
    assert.match(await f2.locator('#mem-text').inputValue(), /prefiere respuestas breves/, 'the memory note survives closing and reopening the tool');
    await f2.locator('.oc-mem-tab[data-tab="skills"]').click();
    await f2.locator('#skill-list li:has-text("saludo")').waitFor({ timeout: 5000 });

    // closing: the frame holds focus (composer), so the close button is used (same as the Hashcod Bash test) rather than Escape.
    await page.click('#d5OpenCodeTool .hoc-frame-close');
    await page.waitForSelector('#d5OpenCodeTool', { state: 'detached' });

    // server side: static files only, behind a platform period, own strict CSP (same shape as Hashcod Bash's)
    const api = context.request;
    const index = await api.get(target + 'apps/opencode/');
    assert.equal(index.status(), 200);
    const csp = index.headers()['content-security-policy'] || '';
    assert(csp.includes("'wasm-unsafe-eval'") && !csp.includes("'unsafe-eval'") && csp.includes("default-src 'none'") && csp.includes("frame-ancestors 'self'"), 'own strict CSP (WebAssembly only, embeddable only by this origin)');
    assert.equal((await api.get(target + 'apps/opencode/source.tar.gz')).status(), 200, 'source offer');
    const anon = await browser.newContext({ viewport: { width: 800, height: 600 } });
    assert.notEqual((await anon.request.get(target + 'apps/opencode/')).status(), 200, 'without a platform period the app is not served');
    await anon.close();
    console.log('OpenCode: OK');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally { await browser.close(); app.kill(); }
})();
