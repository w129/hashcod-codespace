const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '../..');
const firstOwner = '12345678-1234-4234-8234-123456789abc';
let owner = firstOwner, mutations = 0;
async function main() {
  const expiresAt = Math.floor(Date.now() / 1000) + 86400;
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname.startsWith('/components/') || url.pathname === '/favicon.svg') {
      const file = path.join(root, url.pathname);
      if (!(file.startsWith(path.join(root, 'components/')) || file === path.join(root, 'favicon.svg')) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
      response.setHeader('Content-Type', file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.png') ? 'image/png' : file.endsWith('.css') ? 'text/css' : file.endsWith('.js') ? 'application/javascript' : file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
      return fs.createReadStream(file).pipe(response);
    }
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET') mutations++;
      response.setHeader('Content-Type', 'application/json');
      return response.end(JSON.stringify(url.pathname === '/api/platform-auth' ? { ok: true, required: true, signedIn: Boolean(owner), userId: owner } : url.pathname === '/api/platform-period' ? { ok: true, state: 'active', expiresAt, serverNow: Math.floor(Date.now() / 1000), subscription: { tier: 'pro', expiresAt } } : { ok: true, files: [], requests: [], user: null }));
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:; object-src 'none'");
    response.end(`<!doctype html><html lang="es"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/components/center-empty-state.bundle.css"></head><body data-hashcod-entry-intro="1" data-hashcod-policy-consent="1" data-hashcod-period-expires-at="${expiresAt}" data-hashcod-period-now="${Math.floor(Date.now() / 1000)}"><main class="access-stage"><section class="entry-empty-state-stage"><div id="d5CenterEmptyStateMount" class="entry-empty-state-mount"></div></section></main><script src="/components/center-empty-state.bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const errors = [], remote = [];
  context.on('page', page => { page.on('pageerror', error => errors.push(error.message)); if (process.env.MARKDOWN_DEBUG) { page.on('console', msg => console.log('browser:', msg.text())); page.on('requestfailed', req => console.log('failed:', req.url(), req.failure())); } });
  context.on('request', request => { if (!request.url().startsWith(`http://127.0.0.1:${server.address().port}`) && !request.url().startsWith('blob:')) remote.push(request.url()); });
  const url = `http://127.0.0.1:${server.address().port}`;
  const open = async page => {
    await page.getByRole('button', { name: 'Página 2', exact: true }).click();
    await page.getByRole('button', { name: 'Abrir Biblioteca Markdown', exact: true }).click();
    
    await page.waitForFunction(() => !document.querySelector('input[aria-label="Título del documento"]').disabled, { timeout: 60000 });
  };
  try {
    await context.addInitScript(() => {
      window.__createdUrls = []; window.__revokedUrls = [];
      const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = value => { const result = create(value); window.__createdUrls.push(result); return result; };
      URL.revokeObjectURL = value => { window.__revokedUrls.push(value); return revoke(value); };
    });
    const wav = Buffer.alloc(44 + 8000 * 2 * 120);
    wav.write('RIFF',0); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8); wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22); wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32); wav.writeUInt16LE(16,34); wav.write('data',36); wav.writeUInt32LE(wav.length-44,40);
    const page = await context.newPage(); await page.goto(url);
    const island = page.getByRole('complementary', { name: 'Isla Hashcod Codespace' });
    const open = async () => { await page.getByRole('button', { name: 'Abrir Hashcod Codespace', exact: true }).click(); };
    const tab = name => island.locator('.hni-tabs').getByRole('button', { name, exact: true });
    await open();
    assert.equal(await island.locator('.hni-wordmark').innerText(), 'Hashcod Codespace');
    assert.ok(await island.locator('.hni-wordmark').evaluate(el => Number(getComputedStyle(el).fontWeight) > Number(getComputedStyle(el.querySelector('span')).fontWeight)));
    assert.ok(['#fff','#ffffff'].includes(await island.evaluate(el => getComputedStyle(el).getPropertyValue('--hni-accent').trim())));
    assert.equal(await island.locator('.hni-mark rect').count(), 0);
    assert.equal(await island.locator('.hni-mark path').first().evaluate(el=>getComputedStyle(el).stroke), 'rgb(255, 255, 255)');
    assert.equal(await page.evaluate(() => document.body.style.overflow), '');
    assert.equal(await page.locator('main').evaluate(el => el.inert), false);
    assert.equal(await island.getAttribute('aria-modal'), null);
    assert.equal(await island.locator('.hni-mark').getAttribute('viewBox'), '0 0 512 512');
    await tab('Notas').click();
    const note = 'Entrenar y exportar minired.onnx. <img src=x onerror=alert(1)>';
    await island.getByLabel('Nota de NabyScape').fill(note);
    await island.getByLabel('Nueva tarea').fill('Exportar modelo'); await island.getByRole('button', { name: 'Añadir', exact: true }).click();
    await island.getByRole('checkbox', { name: 'Exportar modelo', exact: true }).check();
    assert.equal(await island.locator('.hni-done').innerText(), 'Exportar modelo');
    assert.equal(await island.locator('textarea').inputValue(), note);
    assert.equal(await island.locator('img').count(), 0);
    const downloadPromise = page.waitForEvent('download'); await island.getByRole('button', { name: 'Descargar notas y tareas', exact: true }).click();
    const download = await downloadPromise; assert.equal(download.suggestedFilename(), 'notas-nabyscape.md');
    assert.ok(fs.readFileSync(await download.path(), 'utf8').includes('- [x] Exportar modelo'));
    await tab('Enfoque').click(); await island.getByLabel('Duración en minutos').fill('1');
    await island.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.hni-digits').textContent === '00:59');
    await island.getByRole('button', { name: 'Pausar', exact: true }).click();
    await island.getByRole('button', { name: 'Cronómetro', exact: true }).click();
    await island.getByRole('button', { name: 'Iniciar', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.hni-digits').textContent !== '00:00');
    await island.getByRole('button', { name: 'Pausar', exact: true }).click();
    await tab('Música').click();
    await island.getByLabel('Archivos de música', { exact: true }).setInputFiles([{ name: 'Sesion uno.wav', mimeType: 'audio/wav', buffer: wav }, { name: 'Sesion dos.wav', mimeType: 'audio/wav', buffer: wav }]);
    await island.getByRole('button', { name: 'Reproducir música', exact: true }).click();
    await page.waitForFunction(() => { const audio = document.querySelector('.hni-root audio'); return !audio.paused && audio.currentTime > .1 && audio.duration === 120; });
    await island.getByLabel('Archivo de letras LRC', { exact: true }).setInputFiles({ name: 'letras.lrc', mimeType:'text/plain', buffer:Buffer.from('[00:00.00]Primera línea real\n[00:03.00]Segunda línea real\n') });
    await island.getByText('Primera línea real', { exact: true }).waitFor();
    const seek = island.getByLabel('Posición de reproducción'), box = await seek.boundingBox(); await page.mouse.click(box.x + box.width*.2, box.y + box.height/2);
    await island.getByText('Segunda línea real', { exact: true }).waitFor();
    const before = await island.locator('audio').evaluate(el => el.currentTime);
    await page.getByRole('button', { name: 'Minimizar Hashcod Codespace', exact: true }).click();
    await page.waitForFunction(value => document.querySelector('.hni-root audio').currentTime > value+.2, before);
    await open();
    await island.getByRole('button', { name: 'Canción siguiente', exact: true }).click();
    await island.getByRole('heading', { name: 'Sesion dos', exact: true }).waitFor();
    await page.waitForFunction(() => !document.querySelector('.hni-root audio').paused);
    // Move the actual non-modal island aside, then work in the real Hashcod editor.
    const grip = island.getByRole('button', { name: 'Mover isla Hashcod Codespace' }), gripBox = await grip.boundingBox();
    await page.mouse.move(gripBox.x+gripBox.width/2,gripBox.y+gripBox.height/2); await page.mouse.down(); await page.mouse.move(1400,30,{steps:5}); await page.mouse.up();
    await page.getByRole('button', { name:'Hashcod Command', exact:true }).click();
    const command = page.getByRole('combobox', {name:'Escribe un comando de Hashcod'}); await command.fill('hashcod ayuda'); await command.press('Control+Enter'); await page.getByText('Comandos de Hashcod',{exact:true}).waitFor();
    assert.equal(await island.getAttribute('class'), 'hni-root is-open'); assert.equal(await island.locator('audio').evaluate(el=>el.paused),false);
    await command.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#d5HatchCodeEditor'));
    assert.equal(await island.getAttribute('class'), 'hni-root is-open');
    await tab('Utilidades').click(); await island.getByLabel('Limpiar enlaces',{exact:true}).fill('https://example.com/?utm_source=test&keep=1'); await island.getByRole('button',{name:'Quitar seguimiento',exact:true}).click(); assert.equal(await island.getByLabel('Enlace limpio',{exact:true}).inputValue(),'https://example.com/?keep=1');
    await tab('Ajustes').click(); await island.getByLabel('Apariencia',{exact:true}).selectOption('light'); assert.equal(await island.getAttribute('data-theme'),'light');
    await island.getByRole('button',{name:'Conectar IA de la plataforma',exact:true}).click(); assert.equal(await page.locator('details.hwm-status').getAttribute('open'),'');
    await page.locator('details.hwm-status summary').click();
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>{const el=document.querySelector('.hni-root'),r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth;}, undefined, {timeout:5000});
    await island.getByRole('button',{name:'Centrar arriba',exact:true}).click();
    if(process.env.NABY_SCREENSHOT) await page.screenshot({path:process.env.NABY_SCREENSHOT});
    await page.reload(); await open(); await tab('Notas').click(); assert.equal(await island.getByLabel('Nota de NabyScape').inputValue(),note); assert.equal(await island.getByRole('checkbox',{name:'Exportar modelo',exact:true}).isChecked(),true);
    assert.equal(await island.locator('audio').getAttribute('src'),null);
    // A real short persisted deadline completes once; sleeping/reload uses its absolute time.
    await page.evaluate(owner=>{const key='hashcod:nabyscape:v1:'+owner,state=JSON.parse(localStorage.getItem(key));state.timer={deadline:Date.now()+1800,remaining:2,duration:2,phase:'Prueba'};localStorage.setItem(key,JSON.stringify(state));},firstOwner);
    await page.reload(); await open(); await island.getByText('Prueba terminado',{exact:true}).waitFor();
    await tab('Música').click(); await island.getByLabel('Archivos de música',{exact:true}).setInputFiles({name:'Sesion privada.wav',mimeType:'audio/wav',buffer:wav}); await island.getByRole('button',{name:'Reproducir música',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('.hni-root audio').paused);
    await page.evaluate(()=>{window.__oldNabyAudio=document.querySelector('.hni-root audio');window.__oldNabyUrl=window.__oldNabyAudio.src;});
    owner='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'; await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await page.getByRole('button',{name:'Abrir Hashcod Codespace',exact:true}).waitFor(); await open(); await tab('Notas').click(); assert.equal(await island.getByLabel('Nota de NabyScape').inputValue(),''); assert.equal(await island.locator('.hni-tasks li').count(),0);
    assert.equal(await page.evaluate(()=>window.__oldNabyAudio.paused),true); assert.equal(await page.evaluate(()=>window.__oldNabyAudio.getAttribute('src')),null); assert.ok(await page.evaluate(()=>window.__revokedUrls.includes(window.__oldNabyUrl)));
    owner=firstOwner; await page.evaluate(()=>window.dispatchEvent(new Event('focus'))); await page.getByRole('button',{name:'Abrir Hashcod Codespace',exact:true}).waitFor(); await open(); await tab('Notas').click(); assert.equal(await island.getByLabel('Nota de NabyScape').inputValue(),note);
    await page.evaluate(()=>document.body.classList.add('hpa-locked')); await page.waitForFunction(()=>!document.querySelector('.hni-root'));
    await page.evaluate(()=>document.body.classList.remove('hpa-locked')); await page.getByRole('button',{name:'Abrir Hashcod Codespace',exact:true}).waitFor();
    await page.evaluate(()=>{document.body.dataset.hashcodPolicyConsent='0';}); await page.waitForFunction(()=>!document.querySelector('.hni-root'));
    await page.evaluate(()=>{document.body.dataset.hashcodPolicyConsent='1';window.dispatchEvent(new Event('hashcod:policy-consent'));}); await page.getByRole('button',{name:'Abrir Hashcod Codespace',exact:true}).waitFor();
    owner=null; await page.evaluate(()=>window.dispatchEvent(new Event('focus'))); await page.waitForFunction(()=>!document.querySelector('.hni-root'));
    owner=firstOwner; await page.evaluate(()=>window.dispatchEvent(new Event('focus'))); await page.getByRole('button',{name:'Abrir Hashcod Codespace',exact:true}).waitFor(); await open(); await tab('Notas').click();
    await page.evaluate(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key.startsWith('hashcod:nabyscape:'))throw new DOMException('Quota exceeded','QuotaExceededError');return original.call(this,key,value);};});
    await island.getByLabel('Nota de NabyScape').fill('Cambios en memoria sin cuota'); await island.getByText('No se pudo guardar en este navegador. Tus cambios siguen en esta ventana; descarga las notas antes de salir.',{exact:true}).waitFor(); assert.equal(await island.getByLabel('Nota de NabyScape').inputValue(),'Cambios en memoria sin cuota');
    assert.equal(mutations,0); assert.deepEqual(remote.filter(value => !/^https:\/\/img\.icons8\.com\/\?id=[A-Za-z0-9_-]+&format=png&size=48$/.test(value)),[]); assert.deepEqual(errors,[]);
    console.log('NabyScape whole bundle passed: real WAV playback/seek/playlist/LRC, minimize continuity, notes/tasks/export/reload, focus/stopwatch, drag/mobile/light theme, simultaneous Command editing, account isolation/audio cleanup, auth gate, no uploads/new external network (existing code-pane icons allowlisted).');
  } finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });



