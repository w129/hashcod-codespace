import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { platformOrigin, cdpEndpoint } from '../dist/browser.js';
import { HASHCOD_TOOLS, validateArgs } from '../dist/stdio.js';

const base = dirname(dirname(fileURLToPath(import.meta.url)));

test('Command page and stdio tool schemas stay identical', async () => {
  const window = { dispatchEvent() {} };
  runInNewContext(await readFile(join(base, '../../components/hashcod-webmcp.js'), 'utf8'), {
    window, document: {}, navigator: {}, structuredClone,
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
  });
  const schema = input => JSON.parse(JSON.stringify({ ...input, required: input.required || [] }));
  for (const tool of window.HashcodWebMCP.listTools().filter(tool => tool.name.startsWith('hashcod_command_'))) {
    assert.deepEqual(schema(HASHCOD_TOOLS.find(item => item.name === tool.name).inputSchema), schema(tool.inputSchema));
  }
  assert.deepEqual(Array.from(window.HashcodWebMCP.listTools().find(tool => tool.name === 'hashcod_open_tool').inputSchema.properties.tool.enum).sort(), HASHCOD_TOOLS.find(tool => tool.name === 'hashcod_open_tool').inputSchema.properties.tool.enum.slice().sort());
});

test('origin and CDP configuration restrict credentials, paths and remote CDP', () => {
  assert.equal(platformOrigin(), 'https://hashcodcodespace.dev');
  assert.equal(platformOrigin('http://127.0.0.1:4312'), 'http://127.0.0.1:4312');
  assert.equal(platformOrigin('https://example.test'), 'https://example.test');
  for (const url of ['http://example.test', 'https://user:password@example.test', 'https://example.test/path', 'https://example.test?token=private', 'file:///etc/passwd']) {
    assert.throws(() => platformOrigin(url));
  }
  assert.equal(cdpEndpoint('http://127.0.0.1:9222'), 'http://127.0.0.1:9222/');
  for (const url of ['https://example.test:9222', 'http://localhost.evil.test:9222', 'http://user:password@localhost:9222']) assert.throws(() => cdpEndpoint(url));
});

test('tool boundaries reject arbitrary URLs, selectors, code and invalid inputs', () => {
  assert.equal(HASHCOD_TOOLS.length, 14);
  assert.deepEqual(validateArgs('hashcod_click', { ref: 'hc-1' }), { ref: 'hc-1' });
  assert.deepEqual(validateArgs('hashcod_command_inspect', { language: 'zig', offset: 0, limit: 12000 }), { language: 'zig', offset: 0, limit: 12000 });
  assert.equal(validateArgs('hashcod_command_prepare', { source: 'x'.repeat(70000) }).source.length, 70000);
  assert.equal(validateArgs('hashcod_open_tool', { tool: 'command' }).tool, 'command');
  assert.equal(validateArgs('hashcod_open_tool', { tool: 'magpie' }).tool, 'magpie');
  assert.deepEqual(validateArgs('hashcod_scroll', { direction: 'down', amount: 2000, ref: 'hc-child' }), { direction: 'down', amount: 2000, ref: 'hc-child' });
  for (const [name, args] of [
    ['hashcod_get_view', { url: 'https://example.test' }],
    ['hashcod_click', { selector: '#submit' }],
    ['hashcod_fill', { ref: 'hc-1', value: 'x', code: 'alert(1)' }],
    ['hashcod_fill', { ref: 'hc-1', value: 'x'.repeat(16001) }],
    ['hashcod_scroll', { direction: 'down', amount: NaN }],
    ['hashcod_scroll', { direction: 'down', amount: 2001 }],
    ['hashcod_click', { ref: 'x'.repeat(81) }],
    ['hashcod_scroll', { direction: 'up', amount: 0 }],
    ['hashcod_scroll', { direction: 'down', ref: 'x'.repeat(81) }],
    ['hashcod_open_tool', { tool: 'arbitrary-command' }],
    ['hashcod_command_inspect', { language: '../private' }],
    ['hashcod_command_inspect', { language: 'zig', offset: 0.5 }],
    ['hashcod_command_inspect', { language: 'zig', limit: 12001 }],
    ['hashcod_command_inspect', { offset: 0 }],
    ['hashcod_command_prepare', { source: 'x'.repeat(70001) }],
    ['hashcod_command_prepare', { source: '' }],
    ['hashcod_command_execute', { revision: '' }],
    ['hashcod_command_execute', { revision: 'fresh', source: 'hashcod ayuda' }],
    ['hashcod_dialog', { action: 'automatic' }],
    ['hashcod_dialog', { action: 'accept', promptText: 'x'.repeat(16001) }],
    ['hashcod_dialog', { action: 'accept', defaultValue: 'do-not-read' }],
    ['hashcod_scroll', { direction: 'left' }],
    ['evaluate', { code: 'document.cookie' }],
    ['hashcod_click', []]
  ]) assert.throws(() => validateArgs(name, args));
  for (const args of [
    { ref: 'hc-1', name: '/etc/passwd', base64: 'dGVzdA==' },
    { ref: 'hc-1', name: '..\\secret.txt', base64: 'dGVzdA==' },
    { ref: 'hc-1', name: 'ok.txt', base64: 'not base64' },
    { ref: 'hc-1', name: 'ok.txt', base64: Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64') },
    { ref: 'hc-1', name: 'ok.txt', base64: 'dGVzdA==', path: '/etc/passwd' }
  ]) assert.throws(() => validateArgs('hashcod_attach_file', args));
  assert.deepEqual(validateArgs('hashcod_attach_file', { ref: 'hc-1', name: 'analysis.txt', base64: 'dGVzdA==' }), { ref: 'hc-1', name: 'analysis.txt', base64: 'dGVzdA==' });
  const maximumFile = { ref: 'hc-1', name: 'analysis.bin', base64: Buffer.alloc(5 * 1024 * 1024).toString('base64') };
  assert.equal(validateArgs('hashcod_attach_file', maximumFile).base64.length, 6990508);
});

test('optional pinned Exa process supplies its real search/fetch schemas without making a search', { timeout: 30000 }, async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(base, 'server.mjs')],
    env: { ...process.env, HASHCOD_EXA_ENABLED: '1', EXA_API_KEY: 'test-placeholder-not-a-real-key' }, stderr: 'pipe' });
  const client = new Client({ name: 'hashcod-exa-integration-test', version: '1.0' });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.equal(tools.length, 16);
    assert.deepEqual(tools.filter(tool => tool.name.startsWith('exa_')).map(tool => tool.name).sort(), ['exa_web_fetch_exa', 'exa_web_search_exa']);
    assert.ok(tools.find(tool => tool.name === 'exa_web_search_exa').inputSchema.properties.query);
  } finally {
    await client.close();
    await transport.close();
  }
});

test('stdio client interacts with real Chromium, private pixels stay masked and pause blocks reading', { skip: !process.env.CHROMIUM_PATH, timeout: 60000 }, async () => {
  let externalHits = 0;
  const external = createServer((req, res) => { externalHits++; res.end('Outside platform'); });
  await new Promise(resolve => external.listen(0, '127.0.0.1', resolve));
  const externalOrigin = `http://127.0.0.1:${external.address().port}`;
  const fixture = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    if (req.url === '/embedded') {
      res.end('<!doctype html><html><body style="margin:0;background:#f0fff0"><h2>VISIBLE-EMBEDDED-APP-ONE</h2><input value="FRAME-SECRET"><div data-webmcp-private style="height:35px">FRAME-PRIVATE</div><iframe src="/nested" style="width:500px;height:100px"></iframe></body></html>');
      return;
    }
    if (req.url === '/nested') {
      res.end('<!doctype html><html><body style="margin:0;background:#fff0f0"><h3>VISIBLE-NESTED-APP</h3><input value="NESTED-SECRET"><div data-webmcp-private>NESTED-PRIVATE</div></body></html>');
      return;
    }
    res.end(`<!doctype html><html><body style="margin:0;background:white"><h1>Hashcod fixture</h1>
      <button id="normal">Open library</button><input value="FIRST-PRIVATE-VALUE"><div data-webmcp-private style="background:red;width:300px;height:80px">PRIVATE-TEXT-ONE</div>
      <div id="custom" style="width:200px;height:50px;background:blue">CUSTOM-SECRET</div>
      <iframe id="embedded" src="/embedded" style="display:block;width:700px;height:300px"></iframe>
      <script>
      let paused = false;
      window.addEventListener('load', () => {
      window.HashcodWebMCP = {
        version:'1',privacySelectors:['#custom'],status:()=>({paused}),listTools:()=>['hashcod_get_view'],
        execute:async(name,args)=>{
          if(paused) return {ok:false,error:'AI access is paused'};
          if(name==='hashcod_click' && args.ref==='confirm') return {ok:true,confirmed:confirm('Apply the requested change?')};
          if(name==='hashcod_click' && args.ref==='prompt') {
            const supplied = prompt('Enter the requested value', 'DO-NOT-EXPOSE-PROMPT-DEFAULT');
            return {ok:true,promptProvided:supplied!==null,promptMatched:supplied==='write-only-test-value'};
          }
          if(name==='hashcod_click' && args.ref==='pause-dialog') {
            paused=true; window.dispatchEvent(new Event('hashcod:webmcp-status'));
            return {ok:true,confirmed:confirm('PRIVATE-MESSAGE-AFTER-PAUSE')};
          }
          if(name==='hashcod_click' && args.ref==='private-change'){
            document.querySelector('input').value='SECOND-PRIVATE-VALUE';
            document.querySelector('[data-webmcp-private]').textContent='PRIVATE-TEXT-TWO';
            document.querySelector('#custom').textContent='CHANGED-CUSTOM-SECRET';
            const child = document.querySelector('#embedded').contentDocument;
            child.querySelector('input').value='CHANGED-FRAME-SECRET';
            child.querySelector('[data-webmcp-private]').textContent='CHANGED-FRAME-PRIVATE';
            const nested = child.querySelector('iframe').contentDocument;
            nested.querySelector('input').value='CHANGED-NESTED-SECRET';
            nested.querySelector('[data-webmcp-private]').textContent='CHANGED-NESTED-PRIVATE';
          }
          if(name==='hashcod_click' && args.ref==='public-change') document.querySelector('#embedded').contentDocument.querySelector('h2').textContent='VISIBLE-EMBEDDED-APP-TWO';
          if(name==='hashcod_click' && args.ref==='pause') paused=true;
          if(name==='hashcod_click' && args.ref==='navigate') location.href='${externalOrigin}/';
          return {name,args,title:document.querySelector('h1').textContent};
        }
      };
      });
      </script></body></html>`);
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  const port = fixture.address().port;
  const profile = await mkdtemp(join(tmpdir(), 'hashcod-mcp-test-'));
  const env = { ...process.env, HASHCOD_PLATFORM_ORIGIN: `http://127.0.0.1:${port}`, HASHCOD_BROWSER_PROFILE: profile, HASHCOD_MCP_HEADLESS: '1', HASHCOD_EXA_ENABLED: '0' };
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(base, 'server.mjs')], env, stderr: 'pipe' });
  const client = new Client({ name: 'hashcod-companion-test', version: '1.0' });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.deepEqual(tools.map(tool => tool.name), HASHCOD_TOOLS.map(tool => tool.name));
    const invalid = await client.callTool({ name: 'hashcod_click', arguments: { selector: '#normal' } });
    assert.equal(invalid.isError, true);
    const connected = await client.callTool({ name: 'hashcod_connect', arguments: {} });
    assert.equal(JSON.parse(connected.content[0].text).connected, true);
    const view = await client.callTool({ name: 'hashcod_get_view', arguments: {} });
    assert.equal(JSON.parse(view.content[0].text).title, 'Hashcod fixture');
    const filled = await client.callTool({ name: 'hashcod_fill', arguments: { ref: 'hc-1', value: 'Analysis name' } });
    assert.deepEqual(JSON.parse(filled.content[0].text).args, { ref: 'hc-1', value: 'Analysis name' });
    const attached = await client.callTool({ name: 'hashcod_attach_file', arguments: { ref: 'file-1', name: 'analysis.txt', mimeType: 'text/plain', base64: 'dGVzdA==' } });
    assert.deepEqual(JSON.parse(attached.content[0].text).args, { ref: 'file-1', name: 'analysis.txt', mimeType: 'text/plain', base64: 'dGVzdA==' });
    const scrolled = await client.callTool({ name: 'hashcod_scroll', arguments: { direction: 'down', amount: 300, ref: 'frame-control-1' } });
    assert.deepEqual(JSON.parse(scrolled.content[0].text).args, { direction: 'down', amount: 300, ref: 'frame-control-1' });
    await client.callTool({ name: 'hashcod_click', arguments: { ref: 'navigate' } });
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(externalHits, 0, 'Cross-origin document navigation was blocked before the request reached its destination');
    const reconnected = await client.callTool({ name: 'hashcod_connect', arguments: {} });
    assert.equal(JSON.parse(reconnected.content[0].text).connected, true);
    const clickConfirm = await client.callTool({ name: 'hashcod_click', arguments: { ref: 'confirm' } });
    const pendingConfirm = JSON.parse(clickConfirm.content[0].text);
    assert.equal(pendingConfirm.operationPending, true);
    assert.deepEqual(pendingConfirm.dialog, { type: 'confirm', message: 'Apply the requested change?' });
    const pendingConnect = await client.callTool({ name: 'hashcod_connect', arguments: {} });
    assert.equal(JSON.parse(pendingConnect.content[0].text).dialog.type, 'confirm');
    const pendingScreenshot = await client.callTool({ name: 'hashcod_screenshot', arguments: {} });
    assert.equal(pendingScreenshot.isError, true);
    assert.match(pendingScreenshot.content[0].text, /native dialog is pending/);
    const badPrompt = await client.callTool({ name: 'hashcod_dialog', arguments: { action: 'accept', promptText: 'not-a-prompt' } });
    assert.equal(badPrompt.isError, true);
    const blockedDuringDialog = await client.callTool({ name: 'hashcod_get_view', arguments: {} });
    assert.equal(blockedDuringDialog.isError, true);
    const dismissedConfirm = await client.callTool({ name: 'hashcod_dialog', arguments: { action: 'dismiss' } });
    assert.equal(JSON.parse(dismissedConfirm.content[0].text).result.confirmed, false, 'Original action resumes only after explicit dialog handling');
    await client.callTool({ name: 'hashcod_click', arguments: { ref: 'confirm' } });
    const acceptedConfirm = await client.callTool({ name: 'hashcod_dialog', arguments: { action: 'accept' } });
    assert.equal(JSON.parse(acceptedConfirm.content[0].text).result.confirmed, true);
    const clickPrompt = await client.callTool({ name: 'hashcod_click', arguments: { ref: 'prompt' } });
    const pendingPrompt = JSON.parse(clickPrompt.content[0].text);
    assert.deepEqual(pendingPrompt.dialog, { type: 'prompt', message: 'Enter the requested value' });
    assert.equal(clickPrompt.content[0].text.includes('DO-NOT-EXPOSE-PROMPT-DEFAULT'), false);
    const acceptedPrompt = await client.callTool({ name: 'hashcod_dialog', arguments: { action: 'accept', promptText: 'write-only-test-value' } });
    assert.equal(JSON.parse(acceptedPrompt.content[0].text).result.promptMatched, true);
    assert.equal(acceptedPrompt.content[0].text.includes('write-only-test-value'), false);
    const noDialog = await client.callTool({ name: 'hashcod_dialog', arguments: { action: 'dismiss' } });
    assert.equal(noDialog.isError, true);
    const screenshot1 = await client.callTool({ name: 'hashcod_screenshot', arguments: {} });
    assert.equal(screenshot1.content[0].type, 'image');
    const png = Buffer.from(screenshot1.content[0].data, 'base64');
    assert.equal(png.readUInt32BE(16), 1440);
    await client.callTool({ name: 'hashcod_click', arguments: { ref: 'private-change' } });
    const screenshot2 = await client.callTool({ name: 'hashcod_screenshot', arguments: {} });
    assert.equal(screenshot1.content[0].data, screenshot2.content[0].data, 'All changed secret pixels remain identically masked');
    await client.callTool({ name: 'hashcod_click', arguments: { ref: 'public-change' } });
    const screenshot3 = await client.callTool({ name: 'hashcod_screenshot', arguments: {} });
    assert.notEqual(screenshot2.content[0].data, screenshot3.content[0].data, 'Same-origin embedded app public content remains visible');
    const pauseDialog = await client.callTool({ name: 'hashcod_click', arguments: { ref: 'pause-dialog' } });
    assert.equal(pauseDialog.content[0].text.includes('PRIVATE-MESSAGE-AFTER-PAUSE'), false, 'Manual pause also suppresses native dialog text');
    const pausedDialogResponse = await client.callTool({ name: 'hashcod_dialog', arguments: { action: 'accept' } });
    assert.equal(pausedDialogResponse.isError, true);
    assert.equal(JSON.parse(pausedDialogResponse.content[0].text).error, 'paused');
    const pausedShot = await client.callTool({ name: 'hashcod_screenshot', arguments: {} });
    assert.equal(pausedShot.isError, true);
    assert.equal(pausedShot.content[0].type, 'text');
    const pausedView = await client.callTool({ name: 'hashcod_get_view', arguments: {} });
    assert.equal(pausedView.isError, true, 'Bridge permission failures propagate as MCP tool errors');
  } finally {
    await client.close();
    await transport.close();
    await new Promise(resolve => fixture.close(resolve));
    await new Promise(resolve => external.close(resolve));
    await rm(profile, { recursive: true, force: true });
  }
});

