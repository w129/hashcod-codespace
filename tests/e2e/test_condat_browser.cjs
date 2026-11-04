// Actual Pane/parser/runtime/detector. Only identity and the parent editor-import callback are explicit fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const esbuild = require(path.join(root, 'center-empty-state-build/node_modules/esbuild'));
(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'condat-browser-'));
  let server, browser, posts = 0;
  try {
    await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import Pane from './HashcodCommandPane';import './entry.css';window.imports=[];window.importMode='apply';function importCode(value,{signal}){window.importStarted=true;if(window.importMode==='cancel')return Promise.resolve(false);if(window.importMode==='pending')return new Promise(resolve=>{const finish=()=>{if(signal.aborted){resolve(false);return;}window.imports.push(value);resolve(true)};window.finishImport=finish;signal.addEventListener('abort',()=>resolve(false),{once:true})});window.imports.push(value);return Promise.resolve(true)}createRoot(document.getElementById('root')).render(<div className="hatch-code-shell hatch-code-shell-dual" style={{height:'780px',maxHeight:'96vh',width:'96vw'}}><div className="hatch-code-grid-scroll"><Pane onCodeImport={importCode}/><section className="hatch-code-pane" data-code-pane="tsx"><textarea aria-label="Original TSX editor" defaultValue="const original = true;"/></section></div></div>);`, resolveDir: path.join(root, 'center-empty-state-build'), loader: 'jsx' }, bundle: true, outfile: path.join(temp, 'ui.js'), jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, external: ['/assets/*', '/components/markdown/*'] });
    server = http.createServer((request, response) => {
      const url = new URL(request.url, 'http://localhost');
      if (request.method === 'POST') posts++;
      if (url.pathname === '/ui.js' || url.pathname === '/ui.css') { response.writeHead(200, { 'Content-Type': url.pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' }); return response.end(fs.readFileSync(path.join(temp, url.pathname.slice(1)))); }
      if (url.pathname === '/api/platform-auth') { response.writeHead(200, { 'Content-Type': 'application/json' }); return response.end(JSON.stringify({ ok: true, signedIn: true, userId: '12345678-1234-4234-8234-123456789abc' })); }
      if (url.pathname.startsWith('/api/')) { response.writeHead(500, { 'Content-Type': 'application/json' }); return response.end('{"ok":false}'); }
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'" });
      response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><link rel="stylesheet" href="/ui.css"><script src="/ui.js"></script>');
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 850 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    const input = page.getByRole('combobox', { name: 'Escribe un comando de Hashcod' }), run = page.getByRole('button', { name: 'Ejecutar', exact: true });
    await input.waitFor();
    assert.equal(await input.evaluate(el => el.tagName), 'TEXTAREA');
    assert.equal(await page.locator('.hcc-pane').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
    const examples = [
      ['javascript', '\nconst marker = " brace } { ";\nwindow.__condatRan = true;\n'],
      ['python', '\ndef greet(name):\n    return "Hola " + name\n'],
      ['java', '\npublic class Main { public static void main(String[] args) { System.out.println("Hola"); } }\n'],
      ['css', '\nbody { color: red; background: white; }\n'],
      ['html', '\n<!doctype html>\n<html><body><script>window.__condatRan = true;</script></body></html>\n'],
      ['tsx', '\nimport React from "react";\nexport function App() { return <div>Hola</div>; }\n'],
    ];
    for (const [language, code] of examples) {
      const count = await page.evaluate(() => window.imports.length);
      await input.fill(`con.dat {${code}}`); await input.press('Control+Enter');
      await page.waitForFunction(expected => window.imports.length === expected, count + 1, { timeout: 3000 }).catch(async error => { throw new Error(language + ': ' + await page.locator('.hcc-body').innerText()); });
      assert.deepEqual(await page.evaluate(() => window.imports.at(-1)), { language, code });
    }
    assert.equal(await page.evaluate(() => window.__condatRan), undefined);
    assert.equal(await page.locator('.hcc-pane script, .hcc-pane img').count(), 0);
    await input.fill('con.dat {x = 1}');
    const languageSelect = page.getByLabel('Elige el bloque de destino');
    await languageSelect.waitFor(); assert.equal(await run.isDisabled(), true);
    await languageSelect.selectOption('python'); await run.click();
    await page.waitForFunction(() => window.imports.at(-1)?.code === 'x = 1');
    assert.equal(await page.evaluate(() => window.imports.at(-1).language), 'python');
    await input.fill('con.dat {<div>Hola</div>}'); await languageSelect.waitFor(); assert.equal(await run.isDisabled(), true);
    await languageSelect.selectOption('html'); await run.click(); await page.waitForFunction(() => window.imports.at(-1)?.code === '<div>Hola</div>');
    const countBeforeEnter = await page.evaluate(() => window.imports.length);
    await input.fill('con.dat {'); await input.press('Enter'); await input.type('const typed = true;\n}');
    assert.ok((await input.inputValue()).includes('\n')); assert.equal(await page.evaluate(() => window.imports.length), countBeforeEnter);
    await input.press('Control+Enter'); await page.waitForFunction(expected => window.imports.length === expected, countBeforeEnter + 1);
    const large = '\nconst large = "' + 'x'.repeat(5000) + '";\n';
    await input.fill(`con.dat {${large}}`); await run.click(); await page.waitForFunction(() => window.imports.at(-1)?.code.length > 5000);
    assert.equal(await page.evaluate(() => window.imports.at(-1).code), large);
    await page.evaluate(() => { window.importMode = 'cancel'; });
    const beforeCancel = await page.evaluate(() => window.imports.length);
    await input.fill('con.dat {const cancelled = true;}'); await run.click(); await page.getByText('Importación cancelada', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.imports.length), beforeCancel);
    await page.evaluate(() => { window.importMode = 'pending'; window.importStarted = false; });
    await input.fill('con.dat {const pending = true;}'); await run.click(); await page.waitForFunction(() => window.importStarted);
    assert.equal(await page.locator('.hcc-record').first().getAttribute('class'), 'hcc-record hcc-record--running');
    await page.getByRole('button', { name: 'Cancelar', exact: true }).click(); await page.evaluate(() => window.finishImport());
    await page.getByText('Consulta cancelada', { exact: true }).waitFor(); assert.equal(await page.evaluate(() => window.imports.length), beforeCancel);
    await input.fill('con.dat {fn main() { println!("unsupported"); }}'); assert.equal(await run.isDisabled(), true);
    await input.fill('con.dat {const tooLarge = "' + 'x'.repeat(65536) + '";}'); assert.equal(await run.isDisabled(), true);
    await input.fill('con.dat {const retained = true;}');
    const retained = await input.inputValue();
    assert.equal(await input.evaluate(el => { const data = new DataTransfer(); data.setData('text/plain', 'x'.repeat(70001)); return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); }), false);
    assert.equal(await input.inputValue(), retained); assert.equal(await run.isDisabled(), true);
    await input.fill('hashcod ' + 'x'.repeat(2048)); assert.equal(await run.isDisabled(), true);
    await input.fill('hashcod ayuda'); await input.press('Escape'); await input.press('Enter');
    await page.getByText('Comandos de Hashcod', { exact: true }).waitFor();

    await page.setViewportSize({ width: 375, height: 780 }); assert.ok(await page.locator('.hcc-pane').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert.equal(await page.getByRole('textbox', { name: 'Original TSX editor' }).inputValue(), 'const original = true;');
    assert.equal(posts, 0); assert.deepEqual(errors, []);
    console.log('con.dat Chromium passed: actual detection/Pane/runtime, all six targets, exact multiline and large code, ambiguity choice, no execution/API post, confirmation/cancel and light/mobile layout.');
  } finally { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
