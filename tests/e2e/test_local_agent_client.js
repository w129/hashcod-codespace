// The Bash page's client for the local agent, driven in a REAL Chromium from the production origin against a real agent:
// CORS, WebSocket Origin, https page -> loopback http/ws, pairing, a live shell, and refusal for other sites.
const assert = require('assert');
const path = require('path');
const { chromium } = require('playwright');
const esbuild = require(path.resolve(__dirname, '../../bash-vm-build/node_modules/esbuild'));
const { createLocalTerminalServer, DEFAULT_PORT } = require('../../local-agent/terminal-server');

const GOOD = 'https://hashcodcodespace.dev';
const EVIL = 'https://evil.example';

(async () => {
  const bundle = (await esbuild.build({ entryPoints: [path.resolve(__dirname, '../../bash-vm-build/src/local-agent.js')], bundle: true, format: 'iife', globalName: 'HLA', write: false })).outputFiles[0].text;
  let answer = true; const asked = [];
  const agent = createLocalTerminalServer({ allowedOrigins: [GOOD], approve: async (o) => { asked.push(o); return answer; }, shell: '/bin/sh', cwd: '/tmp', usePty: false, denyCooldownMs: 0 });
  const port = await agent.listen(DEFAULT_PORT, 10);
  const browser = await chromium.launch();
  try {
    const open = async (origin, grant = true) => {
      // Chromium (Local Network Access) asks the user before a public site may reach 127.0.0.1; here the user "accepts" for the given origin.
      const ctx = await browser.newContext(); if (grant) await ctx.grantPermissions(['local-network-access'], { origin }); const page = await ctx.newPage();
      await page.route(origin + '/**', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>t</title>' }));
      await page.goto(origin + '/t'); await page.addScriptTag({ content: bundle }); return { page, ctx };
    };

    // 1) production origin: detect -> pair -> live shell
    const good = await open(GOOD);
    const found = await good.page.evaluate(() => HLA.detectAgent());
    assert(found && found.base === `http://127.0.0.1:${port}`, 'agent detected from the production origin (CORS + https->loopback allowed)');
    const out = await good.page.evaluate(async (base) => {
      const { token } = await HLA.pairAgent(base);
      return await new Promise((resolve, reject) => {
        let text = ''; let ready = '';
        const s = HLA.openSession(base, token, { cols: 90, rows: 30, onReady: (b) => { ready = b; s.send('echo browser-$((6*7))\n'); }, onOutput: (t) => { text += t; if (text.includes('browser-42')) { s.resize(100, 40); s.close(); resolve({ ready, text }); } }, onClose: () => {} });
        setTimeout(() => reject(new Error('no shell output')), 8000);
      });
    }, found.base);
    assert.strictEqual(out.ready, 'pipe'); assert(out.text.includes('browser-42'), 'a live shell answers from the browser');
    assert.deepStrictEqual(asked, [GOOD], 'the agent asked its user exactly once, for the production origin');

    // 2) the user says no
    answer = false;
    const denied = await good.page.evaluate(async (base) => { try { await HLA.pairAgent(base); return 'paired'; } catch (e) { return e.code; } }, found.base);
    assert.strictEqual(denied, 'denied', 'a refusal on the user machine surfaces as "denied"');
    answer = true;

    // 2b) the user did not accept the browser's local-network prompt: the page just cannot see the agent (no crash, Bash keeps working)
    const noPerm = await open(GOOD, false);
    assert.strictEqual(await noPerm.page.evaluate(() => HLA.detectAgent({ timeoutMs: 600 })), null, 'without the browser local-network permission the agent is not detected');
    await noPerm.ctx.close();

    // 3) another website cannot even find the agent, nor pair, nor open a session
    const evil = await open(EVIL);   // even with the browser permission granted to it, the AGENT refuses (Origin allowlist)
    assert.strictEqual(await evil.page.evaluate(() => HLA.detectAgent({ timeoutMs: 600 })), null, 'another site does not detect the agent (agent sends no CORS for it)');
    const before = asked.length;
    const evilPair = await evil.page.evaluate(async (base) => { try { await HLA.pairAgent(base); return 'paired'; } catch (e) { return e.code; } }, found.base);
    assert.strictEqual(evilPair, 'network', 'another site cannot pair (agent refuses its Origin)');
    const evilWs = await evil.page.evaluate((base) => new Promise((resolve) => { const w = new WebSocket(base.replace('http', 'ws') + '/hashcod-agent/term'); w.onopen = () => resolve('open'); w.onerror = () => resolve('refused'); w.onclose = () => resolve('refused'); setTimeout(() => resolve('timeout'), 4000); }), found.base);
    assert.strictEqual(evilWs, 'refused', 'another site cannot open a WebSocket');
    assert.strictEqual(asked.length, before, 'the user was never prompted by the other site');

    // 4) no agent running: detection resolves to null, quickly
    await agent.close();
    const t0 = Date.now(); const none = await good.page.evaluate(() => HLA.detectAgent({ timeoutMs: 500 }));
    assert.strictEqual(none, null, 'without an agent detection returns null (the browser Bash stays the default)'); assert(Date.now() - t0 < 3000);
    console.log('Cliente del agente local en Chromium real: detección, aprobación, shell en vivo y rechazo de otros sitios OK');
  } finally { await browser.close(); await agent.close().catch(() => {}); }
})().catch((e) => { console.error(e); process.exit(1); });
